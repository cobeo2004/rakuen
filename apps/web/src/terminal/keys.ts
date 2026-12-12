/**
 * The extra-keys row a touch keyboard lacks (B-51 handoff, Workspace).
 * Pure helpers: what each key sends to the PTY, and how the ctrl and alt
 * latches change what the next key sends.
 */

export type ExtraKey = "esc" | "tab" | "up" | "down" | "left" | "right" | "~" | "|" | "/" | "-";
export type Modifier = "ctrl" | "alt";

/** Off, on for the next key only, or on until tapped again. */
export type Latch = "off" | "once" | "locked";

export interface KeyDef {
  id: ExtraKey | Modifier;
  label: string;
  aria: string;
}

export const KEY_ROW: readonly KeyDef[] = [
  { id: "esc", label: "esc", aria: "Escape" },
  { id: "tab", label: "tab", aria: "Tab" },
  { id: "ctrl", label: "ctrl", aria: "Control" },
  { id: "alt", label: "alt", aria: "Alt" },
  { id: "left", label: "←", aria: "Left arrow" },
  { id: "up", label: "↑", aria: "Up arrow" },
  { id: "down", label: "↓", aria: "Down arrow" },
  { id: "right", label: "→", aria: "Right arrow" },
  { id: "~", label: "~", aria: "Tilde" },
  { id: "|", label: "|", aria: "Pipe" },
  { id: "/", label: "/", aria: "Slash" },
  { id: "-", label: "-", aria: "Hyphen" },
];

const ARROW: Record<"up" | "down" | "right" | "left", string> = {
  up: "A",
  down: "B",
  right: "C",
  left: "D",
};

/** Two taps this close together lock a modifier; a slower second tap cancels it. */
export const LOCK_WINDOW_MS = 300;

/**
 * Tap: off → once. A second tap within LOCK_WINDOW_MS locks it; a later
 * second tap turns it off again (so tapping to cancel never locks). A
 * locked key turns off on the next tap.
 */
export function nextLatch(latch: Latch, msSinceLastTap: number): Latch {
  if (latch === "off") return "once";
  if (latch === "once") return msSinceLastTap <= LOCK_WINDOW_MS ? "locked" : "off";
  return "off";
}

/**
 * One typed key: a single character, not an escape sequence. Latches apply
 * only to these, so mouse and focus reports, pastes (bracketed or plain) and
 * other multi-character input pass through untouched and don't spend a latch.
 */
export function isTypedKey(data: string): boolean {
  return [...data].length === 1 && data !== "\x1b";
}

/** A `once` latch is spent by the key it modified; a lock stays. */
export function afterKey(latch: Latch): Latch {
  return latch === "once" ? "off" : latch;
}

export interface Mods {
  ctrl: boolean;
  alt: boolean;
}

/** Ctrl and alt applied to typed text (one character), as xterm would. */
export function applyMods(data: string, mods: Mods): string {
  let out = data;
  if (mods.ctrl && out.length === 1) {
    const code = out.toUpperCase().charCodeAt(0);
    if (code >= 64 && code <= 95) out = String.fromCharCode(code - 64);
    else if (out === " " || out === "2") out = "\x00";
    else if (out === "?") out = "\x7f";
  }
  if (mods.alt && out.length > 0) out = `\x1b${out}`;
  return out;
}

/** The bytes one extra key sends, with the latched modifiers. */
export function keyData(key: ExtraKey, mods: Mods): string {
  if (key === "up" || key === "down" || key === "left" || key === "right") {
    // xterm modifier codes: 3 alt, 5 ctrl, 7 ctrl+alt.
    const code = (mods.alt ? 2 : 0) + (mods.ctrl ? 4 : 0) + 1;
    return code === 1 ? `\x1b[${ARROW[key]}` : `\x1b[1;${code}${ARROW[key]}`;
  }
  if (key === "esc") return mods.alt ? "\x1b\x1b" : "\x1b";
  if (key === "tab") return mods.alt ? "\x1b\t" : "\t";
  return applyMods(key, mods);
}

/** The terminal's text size, `--text-mono` (12/18). */
export const TERMINAL_FONT_SIZE = 12;
export const PINCH_MIN_FONT = 10;
export const PINCH_MAX_FONT = 16;

/** The text size after a pinch: the size at its start times the spread, whole px, 10 to 16. */
export function pinchFontSize(startSize: number, scale: number): number {
  const next = Math.round(startSize * (Number.isFinite(scale) && scale > 0 ? scale : 1));
  return Math.min(PINCH_MAX_FONT, Math.max(PINCH_MIN_FONT, next));
}

/**
 * Whether xterm's fit can measure this host now: it must be in the page and
 * laid out with a size (not inside a hidden tab or a collapsed pane).
 */
export function canFit(host: {
  isConnected: boolean;
  clientWidth: number;
  clientHeight: number;
}): boolean {
  return host.isConnected && host.clientWidth > 0 && host.clientHeight > 0;
}

/**
 * Unmount a terminal without xterm's "reading 'dimensions'" error: xterm's
 * viewport queues a scroll-area sync with setTimeout when it opens, and a
 * dispose before that runs leaves it reading a disposed service. Take the
 * terminal out of the page now and dispose it on a later timer, which runs
 * after the one xterm queued.
 */
export function teardownTerminal(
  term: { element?: { remove(): void } | undefined; dispose(): void },
  schedule: (run: () => void) => void = (run) => {
    globalThis.setTimeout(run, 0);
  },
): void {
  term.element?.remove();
  schedule(() => term.dispose());
}
