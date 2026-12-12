/**
 * Tells back and forward apart from a click or a load, for screens that move
 * the page on arrival (the live tree's row anchor, handoff B-52 §3b). Scrolling
 * on history steps is left to the browser (ADR 0009), so those screens skip it
 * when the entry on show was reached by back or forward.
 *
 * It listens for `popstate` rather than subscribing to the router's history:
 * TanStack loads a navigation itself only while its history has no
 * subscribers, which the route tests rely on.
 */

let poppedKey: string | null = null;

/** The key TanStack stores with each history entry. */
export function historyKeyOf(state: unknown): string | null {
  if (!state || typeof state !== "object") return null;
  const record = state as { __TSR_key?: unknown; key?: unknown };
  const key = record.__TSR_key ?? record.key;
  return typeof key === "string" ? key : null;
}

/** Start listening; returns a function that stops. The browser entry calls this once. */
export function watchHistorySteps(
  target: Pick<EventTarget, "addEventListener" | "removeEventListener">,
): () => void {
  const listener = (event: Event) => {
    poppedKey = historyKeyOf((event as PopStateEvent).state);
  };
  target.addEventListener("popstate", listener);
  return () => target.removeEventListener("popstate", listener);
}

/** Whether the entry with this key is on show because of back or forward. */
export function reachedByHistoryStep(key: string | null | undefined): boolean {
  return key !== null && key !== undefined && key === poppedKey;
}
