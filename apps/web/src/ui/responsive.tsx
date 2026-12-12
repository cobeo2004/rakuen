/**
 * B-51 phone and tablet building blocks: breakpoints, sideways scroll rows,
 * bottom sheets and the overflow ("More … actions") menu.
 *
 * Breakpoints follow the handoff (§2.1): phone < 768, tablet 768–1023, then
 * the desktop shells as built. Layout itself stays in CSS (`max-md:`, `md:`);
 * these hooks are for the few places where the markup differs (a sheet on a
 * phone, a popover on a tablet).
 */

import {
  type ReactNode,
  type RefCallback,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";
import { Icon, type IconName } from "../workspace/icons";

export const PHONE_QUERY = "(max-width: 767px)";
export const TABLET_QUERY = "(min-width: 768px) and (max-width: 1023px)";
/** Where the dashboard's 56px rail shows (and so its drawer can be open). */
export const RAIL_QUERY = "(min-width: 768px) and (max-width: 1279px)";

export type Viewport = "phone" | "tablet" | "desktop";

/** The viewport class for a width, in CSS pixels. */
export function viewportFor(width: number): Viewport {
  if (width < 768) return "phone";
  if (width < 1024) return "tablet";
  return "desktop";
}

function subscribeQuery(query: string) {
  return (notify: () => void) => {
    if (typeof window === "undefined" || !window.matchMedia) return () => {};
    const list = window.matchMedia(query);
    list.addEventListener("change", notify);
    return () => list.removeEventListener("change", notify);
  };
}

export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback((notify: () => void) => subscribeQuery(query)(notify), [query]);
  return useSyncExternalStore(
    subscribe,
    () => (typeof window !== "undefined" && window.matchMedia?.(query).matches) || false,
    () => false,
  );
}

export function useViewport(): Viewport {
  const phone = useMediaQuery(PHONE_QUERY);
  const tablet = useMediaQuery(TABLET_QUERY);
  return phone ? "phone" : tablet ? "tablet" : "desktop";
}

/** The on-screen keyboard is treated as open when it takes this much height. */
export const KEYBOARD_MIN_PX = 150;

/** True while an on-screen keyboard covers this much of the layout viewport. */
export function keyboardOpen(layoutHeight: number, visualHeight: number): boolean {
  return layoutHeight - visualHeight >= KEYBOARD_MIN_PX;
}

/**
 * True while the terminal has focus with the on-screen keyboard open, so the
 * docked composer can step aside (B-51 handoff, Workspace). Reads the visual
 * viewport; a hardware keyboard never shrinks it, so the composer stays.
 */
export function useTerminalKeyboard(): boolean {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const update = () => {
      const inTerminal =
        document.activeElement instanceof Element &&
        document.activeElement.closest(".xterm") !== null;
      // Page zoom shrinks the visual viewport too; height × scale undoes it.
      setOpen(inTerminal && keyboardOpen(window.innerHeight, viewport.height * viewport.scale));
    };
    viewport.addEventListener("resize", update);
    document.addEventListener("focusin", update);
    document.addEventListener("focusout", update);
    return () => {
      viewport.removeEventListener("resize", update);
      document.removeEventListener("focusin", update);
      document.removeEventListener("focusout", update);
    };
  }, []);
  return open;
}

/** Tree events shown before "Show all events": four on a phone, six on a tablet (§4 c). */
export function eventCap(viewport: Viewport): number | null {
  return viewport === "phone" ? 4 : viewport === "tablet" ? 6 : null;
}

const ACTIVE = '[aria-selected="true"], [aria-pressed="true"], [aria-current="page"], .on, .active';

/**
 * Where a sideways row should scroll so its active item shows whole, starting
 * at the item's left edge (handoff §2.4). `null` when it already shows whole.
 * Pure, so the rule is testable without a browser.
 */
export function scrollTargetFor(
  row: { scrollLeft: number; clientWidth: number; padding: number; fade: number },
  item: { left: number; width: number },
): number | null {
  const viewStart = row.scrollLeft + row.padding;
  const viewEnd = row.scrollLeft + row.clientWidth - row.fade;
  if (item.left >= viewStart && item.left + item.width <= viewEnd) return null;
  return Math.max(0, item.left - row.padding);
}

/**
 * Where a sideways row should scroll so the active item shows whole and the
 * row's left edge starts on a whole label, never half of one (QA: "s 141").
 * `extra` is how much end space the row needs to reach that point, for an
 * item near the end. Pure, so the rule is testable without a browser.
 */
export function alignedScrollTarget(
  row: { clientWidth: number; maxScroll: number; padding: number; fade: number },
  items: readonly { left: number; width: number }[],
  activeIndex: number,
): { left: number; extra: number } | null {
  const active = items[activeIndex];
  if (!active) return null;
  const fade = activeIndex === items.length - 1 ? 0 : row.fade;
  let best: number | null = null;
  let smallest: number | null = null;
  for (let index = 0; index <= activeIndex; index += 1) {
    const left = Math.max(0, (items[index]?.left ?? 0) - row.padding);
    if (active.left + active.width > left + row.clientWidth - fade) continue;
    if (smallest === null) smallest = left;
    if (left <= row.maxScroll + 0.5) best = left;
  }
  if (best !== null) return { left: best, extra: 0 };
  if (smallest !== null) return { left: smallest, extra: Math.ceil(smallest - row.maxScroll) };
  return { left: Math.max(0, active.left - row.padding), extra: 0 };
}

/**
 * A sideways scrolling row (tabs, filter chips, the extra-keys row): never
 * wraps or clips. Sets `data-more` while items are hidden past the right edge
 * and `data-scrolled` once it has moved from its start, so CSS can fade each
 * edge, and scrolls the active item into view when `activeKey` changes.
 */
export function useScrollRow(activeKey?: string | null): RefCallback<HTMLElement> {
  const nodeRef = useRef<HTMLElement | null>(null);
  const [node, setNode] = useState<HTMLElement | null>(null);
  const ref = useCallback((next: HTMLElement | null) => {
    nodeRef.current = next;
    setNode(next);
  }, []);
  useEffect(() => {
    if (!node) return;
    const update = () => {
      const more = node.scrollLeft + node.clientWidth < node.scrollWidth - 1;
      node.toggleAttribute("data-more", more);
      node.toggleAttribute("data-scrolled", node.scrollLeft > 1);
    };
    update();
    node.addEventListener("scroll", update, { passive: true });
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    observer?.observe(node);
    return () => {
      node.removeEventListener("scroll", update);
      observer?.disconnect();
    };
  }, [node]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-run when the active item changes
  useEffect(() => {
    if (!node) return;
    const item = node.querySelector<HTMLElement>(ACTIVE);
    if (!item) return;
    node.style.paddingInlineEnd = "";
    const style = getComputedStyle(node);
    const padding = Number.parseFloat(style.scrollPaddingInlineStart) || 0;
    const box = (element: HTMLElement) => ({
      left: element.offsetLeft - node.offsetLeft,
      width: element.offsetWidth,
    });
    const target = scrollTargetFor(
      { scrollLeft: node.scrollLeft, clientWidth: node.clientWidth, padding, fade: 24 },
      box(item),
    );
    if (target === null) return;
    const children = Array.from(node.children).filter(
      (child): child is HTMLElement => child instanceof HTMLElement && child.offsetWidth > 0,
    );
    const aligned = alignedScrollTarget(
      {
        clientWidth: node.clientWidth,
        maxScroll: node.scrollWidth - node.clientWidth,
        padding,
        fade: 24,
      },
      children.map(box),
      children.indexOf(item),
    );
    if (!aligned) {
      node.scrollLeft = target;
      return;
    }
    if (aligned.extra > 0) {
      const end = Number.parseFloat(style.paddingInlineEnd) || 0;
      node.style.paddingInlineEnd = `${end + aligned.extra}px`;
    }
    node.scrollLeft = aligned.left;
  }, [node, activeKey]);
  return ref;
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * A modal sheet (handoff §3.3): from the bottom on a phone, as a side drawer
 * with `side="left"` (the tablet rail's menu). `role="dialog"`, focus moves to
 * the first row and returns to the trigger on close, Tab stays inside, and
 * Escape or a tap on the scrim closes it.
 */
/**
 * While any sheet is open, the page behind it doesn't scroll: the body, and
 * the app's own scrolling content areas (`.app-main`, the workspace), which
 * the `sheet-open` class on <html> stops in responsive.css. Counted, so a
 * sheet opened from a sheet keeps the lock until both close.
 */
let openSheets = 0;
function lockScroll(delta: 1 | -1): void {
  openSheets = Math.max(0, openSheets + delta);
  document.documentElement.classList.toggle("sheet-open", openSheets > 0);
}

export function Sheet({
  open,
  onClose,
  label,
  side = "bottom",
  children,
}: {
  open: boolean;
  onClose: () => void;
  label: string;
  side?: "bottom" | "left";
  children: ReactNode;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    if (!open) return;
    const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const first = panel.current?.querySelector<HTMLElement>(FOCUSABLE);
    (first ?? panel.current)?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab" || !panel.current) return;
      const items = [...panel.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
      const head = items[0];
      const tail = items[items.length - 1];
      if (!head || !tail) return;
      if (event.shiftKey && document.activeElement === head) {
        event.preventDefault();
        tail.focus();
      } else if (!event.shiftKey && document.activeElement === tail) {
        event.preventDefault();
        head.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    lockScroll(1);
    return () => {
      document.removeEventListener("keydown", onKey);
      lockScroll(-1);
      trigger?.focus();
    };
  }, [open]);
  if (!open || typeof document === "undefined") return null;
  return createPortal(
    <>
      <div className="sheet-scrim" aria-hidden="true" onClick={onClose} />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        tabIndex={-1}
        className={`sheet ${side === "left" ? "drawer" : ""}`}
      >
        {side === "bottom" ? <span className="grab" aria-hidden="true" /> : null}
        {children}
      </div>
    </>,
    document.body,
  );
}

export interface MenuAction {
  id: string;
  label: string;
  icon?: IconName;
  danger?: boolean;
  /** Shown as the title, and the row is inert, like the desktop button it mirrors. */
  disabledTitle?: string;
  onSelect?: () => void;
}

/**
 * The overflow button for header actions that don't fit (handoff §2.5): a
 * 44×44 `more` button that opens a bottom sheet on a phone and the popover
 * menu elsewhere. Rows are the same actions as the desktop buttons.
 */
export function OverflowMenu({
  label,
  actions,
  className = "",
  header,
}: {
  label: string;
  actions: readonly MenuAction[];
  className?: string;
  /** Shown above the rows in the phone sheet, such as the workspace's title and status. */
  header?: ReactNode;
}) {
  const viewport = useViewport();
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const id = useId();
  const wrap = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open || viewport === "phone") return;
    const close = (event: MouseEvent) => {
      if (wrap.current && !wrap.current.contains(event.target as Node)) setOpen(false);
    };
    const esc = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", esc);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", esc);
    };
  }, [open, viewport]);
  if (actions.length === 0 && !header) return null;
  const rows = (role: "menuitem" | undefined) =>
    actions.map((action) => (
      <button
        key={action.id}
        type="button"
        role={role}
        className={`sheet-row${action.danger ? " danger" : ""}`}
        aria-disabled={action.disabledTitle ? "true" : undefined}
        title={action.disabledTitle}
        onClick={() => {
          if (action.disabledTitle) {
            setNotice(action.disabledTitle);
            return;
          }
          setOpen(false);
          action.onSelect?.();
        }}
      >
        {action.icon ? <Icon name={action.icon} /> : null}
        {action.label}
      </button>
    ));
  return (
    <div className={`relative ${className}`} ref={wrap}>
      <button
        type="button"
        className="ibtn"
        aria-label={label}
        title={label}
        aria-haspopup={viewport === "phone" ? "dialog" : "menu"}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => {
          setNotice(null);
          setOpen((value) => !value);
        }}
      >
        <Icon name="more" />
      </button>
      {viewport === "phone" ? (
        <Sheet open={open} onClose={() => setOpen(false)} label={label}>
          <div id={id} className="flex flex-col">
            {header}
            {actions.length > 0 ? <p className="sheet-label">{label}</p> : null}
            {rows(undefined)}
            {notice ? (
              <p className="px-2 pt-2 text-caption text-fg-tertiary" role="status">
                {notice}
              </p>
            ) : null}
          </div>
        </Sheet>
      ) : open ? (
        <div id={id} role="menu" aria-label={label} className="overflow-pop">
          {rows("menuitem")}
          {notice ? (
            <p className="px-2 py-1 text-caption text-fg-tertiary" role="status">
              {notice}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
