import type { TreeNode } from "./tree";

/**
 * Live tree row anchors (B-52 handoff §3b). Each tree row has the id
 * `task-<taskId>`, and a link to `…/trees/:treeKey#task-<taskId>` opens the
 * tree on that row: its ancestors expand, it scrolls into view, and it is
 * selected and focused. The bare `#<taskId>` form that the task page used to
 * link with still lands. These helpers are pure; `TaskTree.tsx` wires them up.
 */

export const ROW_ANCHOR_PREFIX = "task-";

/** The DOM id of a task's tree row, which is also its URL fragment. */
export function rowAnchorId(taskId: string): string {
  return `${ROW_ANCHOR_PREFIX}${encodeURIComponent(taskId)}`;
}

/** The link from anywhere to one task's row in its live tree. */
export function treeRowHref(projectBase: string, treeKey: string, taskId: string): string {
  return `${projectBase}/trees/${treeKey}#${rowAnchorId(taskId)}`;
}

function decoded(value: string): string | null {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

/**
 * Which task of this tree a location hash names, or null. The `task-<id>` form
 * wins over the bare `<id>` form when both would match (a fixture id such as
 * `task-api` makes `#task-task-api` the new form and `#task-api` the old one).
 * The hash may come with or without its `#`, encoded or not.
 */
export function taskFromHash(hash: string, taskIds: ReadonlySet<string>): string | null {
  const fragment = hash.startsWith("#") ? hash.slice(1) : hash;
  if (!fragment) return null;
  const candidates: string[] = [];
  const push = (value: string | null) => {
    if (value !== null && value !== "") candidates.push(value);
  };
  if (fragment.startsWith(ROW_ANCHOR_PREFIX)) {
    const rest = fragment.slice(ROW_ANCHOR_PREFIX.length);
    push(decoded(rest));
    push(rest);
  }
  push(decoded(fragment));
  push(fragment);
  return candidates.find((id) => taskIds.has(id)) ?? null;
}

/**
 * Whether a fragment is in the row anchor form, `task-…`, whether or not it
 * names a task here. Other fragments are row anchors only in the old bare
 * form, when they name a task of this tree (see `taskFromHash`).
 */
export function isRowAnchorFragment(fragment: string): boolean {
  return fragment.replace(/^#/, "").startsWith(ROW_ANCHOR_PREFIX);
}

/** Ids of every task in the nested tree, the ones a reader can see. */
export function treeTaskIds(root: TreeNode | null): Set<string> {
  const ids = new Set<string>();
  const walk = (node: TreeNode) => {
    ids.add(node.task.id);
    for (const child of node.children) walk(child);
  };
  if (root) walk(root);
  return ids;
}

/** The ancestors of a task in the nested tree, root first; null if it is not in the tree. */
export function ancestorsOf(root: TreeNode | null, taskId: string): string[] | null {
  if (!root) return null;
  const path: string[] = [];
  const walk = (node: TreeNode): boolean => {
    if (node.task.id === taskId) return true;
    path.push(node.task.id);
    for (const child of node.children) if (walk(child)) return true;
    path.pop();
    return false;
  };
  return walk(root) ? path : null;
}

/** Open every given branch; returns the same set when nothing changes. */
export function expandAll(collapsed: ReadonlySet<string>, ids: readonly string[]): Set<string> {
  if (!ids.some((id) => collapsed.has(id))) return collapsed as Set<string>;
  const next = new Set(collapsed);
  for (const id of ids) next.delete(id);
  return next;
}

/**
 * What one navigation does to the tree. `taskId` is the row to select (null:
 * nothing selected), `expand` the branches to open so it renders, and `move`
 * whether to scroll and focus: to the row, or for a hash that names no task,
 * to the top of the tree. Back and forward select and expand but do not move:
 * scrolling on history steps is left to the browser, as everywhere else in
 * the app (ADR 0009). A location with no hash moves nothing either, so a
 * query switch (`setQuery`) never scrolls.
 */
export interface RowAnchor {
  navKey: string;
  taskId: string | null;
  expand: string[];
  move: boolean;
}

/**
 * The anchor for this navigation. It is worked out once per navigation, from
 * the tree as it stands when the tree first loads: a row that turns up later
 * through the event stream keeps the current anchor (no focus or scroll
 * stolen), so a still-current anchor is returned unchanged. Without a loaded
 * tree there is nothing to anchor yet.
 */
export function nextRowAnchor(
  current: RowAnchor | null,
  input: { navKey: string; hash: string; root: TreeNode | null; fromHistory: boolean },
): RowAnchor | null {
  if (current && current.navKey === input.navKey) return current;
  if (!input.root) return current;
  const fragment = input.hash.replace(/^#/, "");
  const taskId = taskFromHash(fragment, treeTaskIds(input.root));
  // A hash that is not a row anchor (the shell's `#main` skip link, say)
  // belongs to the page: keep the tree as it is and let the browser jump.
  if (taskId === null && fragment !== "" && !isRowAnchorFragment(fragment)) {
    return current ?? { navKey: input.navKey, taskId: null, expand: [], move: false };
  }
  const move = fragment !== "" && !input.fromHistory;
  if (taskId === null) return { navKey: input.navKey, taskId: null, expand: [], move };
  return {
    navKey: input.navKey,
    taskId,
    expand: ancestorsOf(input.root, taskId) ?? [],
    move,
  };
}

/** The parts of a row element that showing an anchor touches. */
export interface AnchorTarget {
  scrollIntoView(options: ScrollIntoViewOptions): void;
  focus(options: FocusOptions): void;
}

/**
 * Scroll the row clear of the sticky header (its `scroll-margin-top`), then
 * focus it without scrolling again. The scroll is instant, which also covers
 * `prefers-reduced-motion`: after a click the router's own hash jump runs on
 * the next frame and would cut a smooth scroll short anyway.
 */
export function showAnchoredRow(row: AnchorTarget): void {
  row.scrollIntoView({ block: "start", behavior: "instant" });
  row.focus({ preventScroll: true });
}

/** What the treegrid hands `applyRowAnchor`: its rendered rows and its roving tab stop. */
export interface AnchorTable {
  /** Row element at an index of the rendered rows, once it is in the DOM. */
  row(index: number): AnchorTarget | null;
  /** Make this row the treegrid's one `tabIndex=0` row. */
  setFocusIndex(index: number): void;
  /** Scroll the tree's scroll container to the top, and move focus to the main region. */
  showTop(): void;
}

/**
 * Show an anchor on the rendered table, in the handoff's order: the ancestors
 * were opened in the render before this, so the row is in `rowIds`; it becomes
 * the tab stop, then scrolls, then takes focus. After back or forward it only
 * becomes the tab stop, so the keyboard carries on from it. A hash that names
 * no task opens the tree at the top. Returns false while the row has not
 * rendered yet, so the caller tries again on the next render.
 */
export function applyRowAnchor(
  anchor: RowAnchor,
  rowIds: readonly string[],
  table: AnchorTable,
): boolean {
  if (anchor.taskId === null) {
    if (anchor.move) {
      table.setFocusIndex(0);
      table.showTop();
    }
    return true;
  }
  const index = rowIds.indexOf(anchor.taskId);
  if (index < 0) return false;
  if (!anchor.move) {
    table.setFocusIndex(index);
    return true;
  }
  const node = table.row(index);
  if (!node) return false;
  table.setFocusIndex(index);
  showAnchoredRow(node);
  return true;
}

/**
 * "Opens the tree at the top" for a row anchor that names no task: scroll the
 * tree's scroll container (or the page, when nothing inside scrolls) to the
 * top, and move focus to the main region without scrolling again, so the
 * keyboard starts from the top of the page's content, as after the skip link.
 */
export function landAtTop(
  scroller: { scrollTo(options: ScrollToOptions): void } | null,
  page: { scrollTo(options: ScrollToOptions): void },
  main: { focus(options: FocusOptions): void } | null,
): void {
  (scroller ?? page).scrollTo({ top: 0, behavior: "instant" });
  main?.focus({ preventScroll: true });
}
