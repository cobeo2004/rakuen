import type { FlatTask } from "./types";

export interface TreeNode {
  task: FlatTask;
  children: TreeNode[];
}

/**
 * Nest flat tasks by `parentId`. Only tasks under `rootId` are kept. Children
 * keep input order. A task whose parent is missing hangs off the root, so a
 * late or partial snapshot never drops a row. `depth` is recomputed from the
 * nesting; the stored value is a hint only.
 */
export function buildTree(tasks: readonly FlatTask[], rootId: string): TreeNode | null {
  const inTree = tasks.filter((task) => task.rootId === rootId || task.id === rootId);
  const rootTask = inTree.find((task) => task.id === rootId);
  if (!rootTask) return null;
  const nodes = new Map<string, TreeNode>();
  for (const task of inTree) nodes.set(task.id, { task, children: [] });
  const root = nodes.get(rootId);
  if (!root) return null;
  for (const task of inTree) {
    if (task.id === rootId) continue;
    const node = nodes.get(task.id);
    if (!node) continue;
    const parent = (task.parentId ? nodes.get(task.parentId) : undefined) ?? root;
    if (parent === node) continue;
    parent.children.push(node);
  }
  const fix = (node: TreeNode, depth: number) => {
    node.task = node.task.depth === depth ? node.task : { ...node.task, depth };
    for (const child of node.children) fix(child, depth + 1);
  };
  fix(root, 0);
  return root;
}

export interface TreeRow {
  task: FlatTask;
  depth: number;
  hasChildren: boolean;
  expanded: boolean;
  /** 1-based position among siblings, for `aria-posinset`. */
  posInSet: number;
  setSize: number;
  /** One entry per ancestor level: does a vertical guide continue through this row? */
  guides: boolean[];
  last: boolean;
}

/** Depth-first rows, skipping the children of collapsed nodes. */
export function flattenTree(root: TreeNode | null, collapsed: ReadonlySet<string>): TreeRow[] {
  if (!root) return [];
  const rows: TreeRow[] = [];
  const walk = (node: TreeNode, depth: number, pos: number, size: number, guides: boolean[]) => {
    const expanded = !collapsed.has(node.task.id);
    const last = pos === size;
    rows.push({
      task: node.task,
      depth,
      hasChildren: node.children.length > 0,
      expanded,
      posInSet: pos,
      setSize: size,
      guides,
      last,
    });
    if (!expanded) return;
    node.children.forEach((child, index) => {
      walk(
        child,
        depth + 1,
        index + 1,
        node.children.length,
        depth === 0 ? [] : [...guides, !last],
      );
    });
  };
  walk(root, 0, 1, 1, []);
  return rows;
}

export function maxDepth(rows: readonly { depth: number }[]): number {
  return rows.reduce((max, row) => Math.max(max, row.depth), 0);
}

/** Parent of a row in the flattened list, for ← in the treegrid. */
export function parentIndex(rows: readonly TreeRow[], index: number): number {
  const row = rows[index];
  if (!row) return -1;
  for (let i = index - 1; i >= 0; i -= 1) {
    const candidate = rows[i];
    if (candidate && candidate.depth < row.depth) return i;
  }
  return -1;
}
