import {
  currentLocation,
  rememberPushedView,
  searchHas,
  setQueries,
  setQuery,
  stepBackFromPushedView,
} from "../router/Router";
import { listPath } from "../router/routes";

/**
 * Open an evidence item from the gallery. It pushes a history entry, so the
 * phone's Back (and the browser's) returns to the gallery (handoff §4, <1024);
 * moving between items replaces it. It reads the router's latest location, not
 * the screen's route: a fast double-click lands before React re-renders and
 * must not push a second entry. It remembers the gallery's canonical path, so
 * the top bar's Back (which names `/o/:org/evidence`) steps back from the short
 * `/evidence` alias too (B-53).
 */
export function openEvidenceItem(id: string, gallery: { org: string; project: string | null }) {
  const now = currentLocation();
  if (searchHas(now.search, "item")) {
    setQuery("item", id);
    return;
  }
  rememberPushedView("item", now, listPath(gallery.org, gallery.project, "evidence"));
  setQueries({ item: id }, { push: true });
}

/** Close the item: step back to the gallery entry when it can, else clear `item` in place. */
export function closeEvidenceItem() {
  if (!stepBackFromPushedView({ key: "item" })) setQuery("item", null);
}

/** A delete waiting to move focus: the item deleted and the one to land on. */
export interface AfterDelete {
  deleted: string;
  next: string | null;
}

/**
 * Where focus lands after a delete (B-53), once the screen is ready for it:
 * `wait` while the item is still open, the list is refetching or still holds
 * the deleted item; otherwise the thumbnail to focus, or `list` for the
 * gallery itself (nothing left, or the next item went too).
 */
export function afterDeleteLanding(
  pending: AfterDelete,
  state: { itemOpen: boolean; fetching: boolean; ids: readonly string[] },
): "wait" | "list" | { thumb: string } {
  if (state.itemOpen || state.fetching || state.ids.includes(pending.deleted)) return "wait";
  return pending.next !== null && state.ids.includes(pending.next)
    ? { thumb: pending.next }
    : "list";
}

/**
 * Make `thumb` its group's one tab stop and focus it. Only the thumbnails in
 * its own grid lose their stop: each group keeps one (handoff: Tab moves to the
 * next group, arrows move within one).
 */
export function focusThumb(thumb: HTMLElement): void {
  for (const other of thumb.closest(".ev-grid")?.querySelectorAll<HTMLElement>("[data-thumb]") ??
    []) {
    other.tabIndex = other === thumb ? 0 : -1;
  }
  thumb.tabIndex = 0;
  thumb.focus();
}
