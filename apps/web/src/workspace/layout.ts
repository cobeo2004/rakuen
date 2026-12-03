export const LAYOUT_STORAGE_KEY = "workspace.layout.v1";

export type PaneId = "terminal" | "chat" | "desktop";
export type Breakpoint = "wide" | "two" | "narrow";
export type LayoutPreset = "three" | "focus";
export type PaneMode = "open" | "strip" | "hidden";

export interface WorkspaceLayoutV1 {
  version: 1;
  /** Share of the pane row, before minimum widths. Desktop takes what remains. */
  fractions: { terminal: number; chat: number };
  collapsed: PaneId[];
  order: PaneId[];
  narrowPrimary: PaneId;
  /** Which of chat or desktop sits beside the terminal at 1024–1279. */
  lastCompanion: "chat" | "desktop";
  preset: LayoutPreset;
  focused: PaneId;
}

export const PANE_MIN = { terminal: 360, chat: 300, desktop: 400 } as const;
export const COLLAPSE_SLACK = 40;
export const STRIP_WIDTH = 36;
export const HANDLE_WIDTH = 8;
export const RESIZE_STEP = 16;

/** Defaults match the wide mock: terminal 500, chat 340, desktop flex, at a 1336px row. */
const REFERENCE_WIDTH = 1336;

export const DEFAULT_LAYOUT: WorkspaceLayoutV1 = {
  version: 1,
  fractions: { terminal: 500 / REFERENCE_WIDTH, chat: 340 / REFERENCE_WIDTH },
  collapsed: [],
  order: ["terminal", "chat", "desktop"],
  narrowPrimary: "terminal",
  lastCompanion: "chat",
  preset: "three",
  focused: "terminal",
};

export function breakpointFor(width: number): Breakpoint {
  if (width >= 1280) return "wide";
  if (width >= 1024) return "two";
  return "narrow";
}

function isPane(value: unknown): value is PaneId {
  return value === "terminal" || value === "chat" || value === "desktop";
}

export function resolvePanes(
  layout: WorkspaceLayoutV1,
  breakpoint: Breakpoint,
): Array<{ id: PaneId; mode: PaneMode }> {
  if (breakpoint === "narrow") {
    return layout.order.map((id) => ({
      id,
      mode: id === layout.narrowPrimary ? "open" : "hidden",
    }));
  }

  const strip = new Set<PaneId>();
  if (breakpoint === "two") {
    strip.add(layout.lastCompanion === "chat" ? "desktop" : "chat");
  }
  if (breakpoint === "wide" && layout.preset === "focus") {
    for (const id of layout.order) {
      if (id !== layout.focused) strip.add(id);
    }
  } else {
    for (const id of layout.collapsed) strip.add(id);
  }

  if (layout.order.every((id) => strip.has(id))) {
    strip.delete(layout.order[0] ?? "terminal");
  }

  return layout.order.map((id) => ({ id, mode: strip.has(id) ? "strip" : "open" }));
}

export function collapsePane(
  layout: WorkspaceLayoutV1,
  id: PaneId,
  breakpoint: Breakpoint,
): WorkspaceLayoutV1 {
  if (breakpoint === "narrow") return layout;
  if (layout.collapsed.includes(id)) return layout;
  const open = resolvePanes(layout, breakpoint).filter((pane) => pane.mode === "open");
  if (!open.some((pane) => pane.id === id)) return layout;
  if (open.length <= 1) return layout;
  if (layout.collapsed.length >= 2) return layout;
  const focused = open.find((pane) => pane.id !== id)?.id ?? layout.focused;
  return { ...layout, collapsed: [...layout.collapsed, id], preset: "three", focused };
}

export function expandPane(
  layout: WorkspaceLayoutV1,
  id: PaneId,
  breakpoint: Breakpoint,
): WorkspaceLayoutV1 {
  const next: WorkspaceLayoutV1 = {
    ...layout,
    collapsed: layout.collapsed.filter((pane) => pane !== id),
    preset: "three",
    focused: id,
  };
  if (breakpoint === "narrow") return { ...next, narrowPrimary: id };
  if (breakpoint === "two" && (id === "chat" || id === "desktop")) {
    return { ...next, lastCompanion: id };
  }
  return next;
}

export function widthsFor(
  open: readonly PaneId[],
  fractions: WorkspaceLayoutV1["fractions"],
  available: number,
): Record<PaneId, number> {
  const result: Record<PaneId, number> = { terminal: 0, chat: 0, desktop: 0 };
  if (open.length === 0 || available <= 0) return result;
  const only = open[0];
  if (open.length === 1 && only) {
    result[only] = available;
    return result;
  }

  const proposed: Record<PaneId, number> = { terminal: 0, chat: 0, desktop: 0 };
  if (open.includes("terminal")) proposed.terminal = fractions.terminal * available;
  if (open.includes("chat")) proposed.chat = fractions.chat * available;
  if (open.includes("desktop")) {
    proposed.desktop = available - proposed.terminal - proposed.chat;
  } else {
    const fixed = proposed.terminal + proposed.chat;
    if (fixed > 0 && fixed !== available) {
      const scale = available / fixed;
      proposed.terminal *= scale;
      proposed.chat *= scale;
    }
  }

  let sum = 0;
  for (const id of open) {
    proposed[id] = Math.max(PANE_MIN[id], proposed[id]);
    sum += proposed[id];
  }
  if (sum > available) {
    let overflow = sum - available;
    const order = [...open].sort((a, b) => proposed[b] - proposed[a]);
    for (const id of order) {
      const room = proposed[id] - PANE_MIN[id];
      const cut = Math.min(room, overflow);
      proposed[id] -= cut;
      overflow -= cut;
    }
  } else if (sum < available) {
    const grow = open.includes("desktop") ? "desktop" : open[open.length - 1];
    if (grow) proposed[grow] += available - sum;
  }
  for (const id of open) result[id] = Math.round(proposed[id]);
  const rounded = open.reduce((total, id) => total + result[id], 0);
  const last = open[open.length - 1];
  if (last && rounded !== available) result[last] += available - rounded;
  return result;
}

export function fractionFromPixels(
  fractions: WorkspaceLayoutV1["fractions"],
  id: "terminal" | "chat",
  pixels: number,
  available: number,
): WorkspaceLayoutV1["fractions"] {
  if (available <= 0) return fractions;
  const fraction = Math.min(0.85, Math.max(0.05, pixels / available));
  if (id === "terminal") return { ...fractions, terminal: fraction };
  return { ...fractions, chat: fraction };
}

export function shouldSnapCollapsed(pixels: number, id: PaneId): boolean {
  return pixels < PANE_MIN[id] - COLLAPSE_SLACK;
}

export function readLayout(raw: string | null): WorkspaceLayoutV1 {
  if (!raw) return DEFAULT_LAYOUT;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return DEFAULT_LAYOUT;
    const record = parsed as Partial<WorkspaceLayoutV1>;
    if (record.version !== 1) return DEFAULT_LAYOUT;
    const fractions = record.fractions;
    if (
      !fractions ||
      typeof fractions.terminal !== "number" ||
      typeof fractions.chat !== "number" ||
      !Number.isFinite(fractions.terminal) ||
      !Number.isFinite(fractions.chat)
    ) {
      return DEFAULT_LAYOUT;
    }
    const collapsed = Array.isArray(record.collapsed) ? record.collapsed.filter(isPane) : [];
    const order =
      Array.isArray(record.order) && record.order.length === 3 && record.order.every(isPane)
        ? [...record.order]
        : [...DEFAULT_LAYOUT.order];
    if (new Set(order).size !== 3) return DEFAULT_LAYOUT;
    const narrowPrimary = isPane(record.narrowPrimary) ? record.narrowPrimary : "terminal";
    const lastCompanion = record.lastCompanion === "desktop" ? "desktop" : "chat";
    const preset = record.preset === "focus" ? "focus" : "three";
    const focused = isPane(record.focused) ? record.focused : "terminal";
    return {
      version: 1,
      fractions: { terminal: fractions.terminal, chat: fractions.chat },
      collapsed: collapsed.slice(0, 2),
      order,
      narrowPrimary,
      lastCompanion,
      preset,
      focused,
    };
  } catch {
    return DEFAULT_LAYOUT;
  }
}

export function writeLayout(layout: WorkspaceLayoutV1): string {
  return JSON.stringify(layout);
}

export function paneTitle(id: PaneId): string {
  if (id === "terminal") return "Terminal";
  if (id === "chat") return "Chat";
  return "Desktop";
}
