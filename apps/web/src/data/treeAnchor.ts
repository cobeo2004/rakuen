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
 * whether to scroll to it and focus it. Back and forward select and expand but
 * do not move: scrolling on history steps is left to the browser, as everywhere
 * else in the app (ADR 0009).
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
  const taskId = taskFromHash(input.hash, treeTaskIds(input.root));
  if (taskId === null) return { navKey: input.navKey, taskId: null, expand: [], move: false };
  return {
    navKey: input.navKey,
    taskId,
    expand: ancestorsOf(input.root, taskId) ?? [],
    move: !input.fromHistory,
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
