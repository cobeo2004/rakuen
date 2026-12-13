/**
 * The task trees list and the evidence index (B-52): filtering, counting,
 * sorting, grouping and paging. The fake data source runs these over its
 * fixtures; yardd will answer the same queries from the store, so the screens
 * only ever see a `TreeList` or an `EvidenceIndex`.
 */

import type { Role } from "../router/routes";
import type {
  EvidenceGroup,
  EvidenceIndex,
  EvidenceKind,
  EvidenceQuery,
  EvidenceRecapture,
  EvidenceSummary,
  NodeBucket,
  TaskStatus,
  TreeList,
  TreeListItem,
  TreeListQuery,
} from "./types";

export const TREE_PAGE_SIZE = 50;
export const EVIDENCE_PAGE_SIZE = 20;

const FINISHED: readonly TaskStatus[] = ["succeeded", "failed", "cancelled"];

/** Active is any core status other than succeeded, failed or cancelled: the nav count. */
export function isActiveTree(tree: Pick<TreeListItem, "status">): boolean {
  return !FINISHED.includes(tree.status);
}

function lower(value: string): string {
  return value.toLocaleLowerCase("en-US");
}

/** "Filter by title or key": the title, the source key ("LIN-142", "#212") or the tree key. */
export function treeMatches(tree: TreeListItem, q: string | null): boolean {
  const needle = lower((q ?? "").trim());
  if (needle === "") return true;
  return [tree.title, tree.treeKey, tree.source.key ?? ""].some((value) =>
    lower(value).includes(needle),
  );
}

function time(iso: string): number {
  const value = Date.parse(iso);
  return Number.isNaN(value) ? 0 : value;
}

export function sortTrees(
  items: readonly TreeListItem[],
  sort: TreeListQuery["sort"],
): TreeListItem[] {
  const key = (tree: TreeListItem): number =>
    sort === "usage"
      ? tree.usage.tokens
      : sort === "started"
        ? time(tree.startedAt)
        : time(tree.updatedAt);
  // Stable: ties keep their order, then fall back to the tree key.
  return [...items].sort(
    (a, b) => key(b) - key(a) || (a.treeKey < b.treeKey ? -1 : a.treeKey > b.treeKey ? 1 : 0),
  );
}

function pageOf<T>(
  items: readonly T[],
  cursor: string | null,
  size: number,
): { page: T[]; next: string | null } {
  const start = cursor ? Math.max(0, Number.parseInt(cursor, 10) || 0) : 0;
  const end = start + size;
  return { page: items.slice(start, end), next: end < items.length ? String(end) : null };
}

/**
 * The trees a reader may see: every project for owners and admins, their
 * granted projects for members and viewers (`visible`, null meaning all).
 */
export function queryTrees(
  all: readonly TreeListItem[],
  query: TreeListQuery,
  visible: readonly string[] | null,
  now: number,
  pageSize = TREE_PAGE_SIZE,
): TreeList {
  const mine = all.filter((tree) => visible === null || visible.includes(tree.project));
  const scoped = mine.filter(
    (tree) =>
      (query.project === null || tree.project === query.project) &&
      (query.startedBy === null || tree.startedBy.id === query.startedBy) &&
      treeMatches(tree, query.q),
  );
  const matching = scoped.filter(
    (tree) =>
      (query.status === "all" ||
        (query.status === "active" ? isActiveTree(tree) : !isActiveTree(tree))) &&
      (!query.needs || tree.needsYou),
  );
  const sorted = sortTrees(matching, query.sort);
  const { page, next } = pageOf(sorted, query.cursor, pageSize);
  const running = mine.filter(isActiveTree);
  const finished = mine.filter((tree) => !isActiveTree(tree));
  const monthAgo = now - 30 * 24 * 60 * 60 * 1000;
  const lastFinished = sortTrees(finished, "activity")[0];
  return {
    items: page,
    nextCursor: next,
    total: sorted.length,
    counts: {
      all: scoped.length,
      active: scoped.filter(isActiveTree).length,
      finished: scoped.filter((tree) => !isActiveTree(tree)).length,
      needsYou: scoped.filter((tree) => tree.needsYou).length,
    },
    summary: {
      running: running.length,
      runningProjects: new Set(running.map((tree) => tree.project)).size,
      needsYou: mine.filter((tree) => tree.needsYou).length,
      last30Days: mine.filter((tree) => time(tree.startedAt) >= monthAgo).length,
      lastFinishedAt: lastFinished?.updatedAt ?? null,
    },
    projects: [...new Set(mine.map((tree) => tree.project))].sort(),
  };
}

/** The default view's groups: Needs you and In progress from the active rows. */
export function splitActive(items: readonly TreeListItem[]): {
  needsYou: TreeListItem[];
  inProgress: TreeListItem[];
} {
  return {
    needsYou: items.filter((tree) => tree.needsYou),
    inProgress: items.filter((tree) => !tree.needsYou),
  };
}

const BUCKET_ORDER: readonly NodeBucket[] = [
  "running",
  "waiting",
  "review",
  "succeeded",
  "failed",
  "cancelled",
  "queued",
];

/** The Nodes bar's segments, in drawing order, zero counts left out. */
export function nodeSegments(tree: Pick<TreeListItem, "nodeCounts">): {
  bucket: NodeBucket;
  count: number;
}[] {
  return BUCKET_ORDER.flatMap((bucket) => {
    const count = tree.nodeCounts[bucket] ?? 0;
    return count > 0 ? [{ bucket, count }] : [];
  });
}

/** "3 running, 1 needs input, 2 done, 3 queued": the bar's title and accessible name. */
export function nodeCountsText(tree: Pick<TreeListItem, "nodeCounts" | "statusLabel">): string {
  const words: Record<NodeBucket, string> = {
    running: "running",
    waiting: tree.statusLabel === "Rate-limited" ? "rate-limited" : "needs input",
    review: "in review",
    succeeded: "done",
    failed: "failed",
    cancelled: "cancelled",
    queued: "queued",
  };
  return nodeSegments(tree)
    .map(({ bucket, count }) => `${count} ${words[bucket]}`)
    .join(", ");
}

export function nodeTotal(tree: Pick<TreeListItem, "nodeCounts">): number {
  return nodeSegments(tree).reduce((sum, segment) => sum + segment.count, 0);
}

/** "1 min", "38 min", "4 h", "3 d". Never "0 min": under a minute reads "now". */
export function ago(iso: string, now: number): string {
  const minutes = Math.floor((now - time(iso)) / 60_000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h`;
  return `${Math.floor(hours / 24)} d`;
}

/** "38 min ago", "just now". */
export function agoText(iso: string, now: number): string {
  const short = ago(iso, now);
  return short === "now" ? "just now" : `${short} ago`;
}

/* Evidence. */

export type EvidenceBucket = Exclude<EvidenceQuery["kind"], "all">;

export function evidenceBucket(kind: EvidenceKind): EvidenceBucket {
  return kind === "coverage" || kind === "trace" || kind === "har" ? "other" : kind;
}

export function groupUnmet(group: Pick<EvidenceGroup, "criteria">): boolean {
  return group.criteria.some((criterion) => !criterion.met);
}

export function criteriaMet(group: Pick<EvidenceGroup, "criteria">): number {
  return group.criteria.filter((criterion) => criterion.met).length;
}

function itemMatches(group: EvidenceGroup, item: EvidenceSummary, q: string | null): boolean {
  const needle = lower((q ?? "").trim()).replace(/^#/, "");
  if (needle === "") return true;
  const fields = [item.label, item.taskTitle, item.id];
  if (group.pr) fields.push(String(group.pr.number), group.pr.title);
  return fields.some((value) => lower(value).includes(needle));
}

function newest(group: EvidenceGroup): number {
  return group.items.reduce((max, item) => Math.max(max, time(item.createdAt)), 0);
}

/** Groups with unmet criteria first, then by newest evidence; evidence with no PR yet last. */
export function orderGroups(groups: readonly EvidenceGroup[]): EvidenceGroup[] {
  return [...groups].sort((a, b) => {
    if ((a.pr === null) !== (b.pr === null)) return a.pr === null ? 1 : -1;
    if (groupUnmet(a) !== groupUnmet(b)) return groupUnmet(a) ? -1 : 1;
    return newest(b) - newest(a);
  });
}

export function queryEvidence(
  all: readonly EvidenceGroup[],
  query: EvidenceQuery,
  visible: readonly string[] | null,
  pageSize = EVIDENCE_PAGE_SIZE,
): EvidenceIndex {
  const pr = query.pr?.replace(/^#/, "") ?? null;
  const mine = all.filter((group) => visible === null || visible.includes(group.project));
  // Scope: project, PR, task and the text filter. The counts are taken here.
  const scoped = mine
    .filter(
      (group) =>
        (query.project === null || group.project === query.project) &&
        (pr === null || String(group.pr?.number ?? "") === pr),
    )
    .map((group) => ({
      ...group,
      items: group.items.filter(
        (item) =>
          (query.task === null || item.taskId === query.task) && itemMatches(group, item, query.q),
      ),
    }))
    .filter((group) => group.items.length > 0);
  const items = scoped.flatMap((group) => group.items);
  const count = (bucket: EvidenceBucket) =>
    items.filter((item) => evidenceBucket(item.kind) === bucket).length;
  const shown = scoped
    .filter((group) => !query.unmet || groupUnmet(group))
    .map((group) => ({
      ...group,
      items: group.items.filter(
        (item) =>
          (query.kind === "all" || evidenceBucket(item.kind) === query.kind) &&
          (!query.stale || item.stale),
      ),
    }))
    .filter((group) => group.items.length > 0);
  const { page, next } = pageOf(orderGroups(shown), query.cursor, pageSize);
  return {
    groups: page,
    nextCursor: next,
    counts: {
      all: items.length,
      screenshot: count("screenshot"),
      recording: count("recording"),
      testLog: count("test-log"),
      other: count("other"),
      unmetGroups: scoped.filter(groupUnmet).length,
      stale: items.filter((item) => item.stale).length,
    },
    projects: [...new Set(mine.map((group) => group.project))].sort(),
  };
}

/** One item the reader may see, in its group (with only that item), or null. */
export function findEvidence(
  all: readonly EvidenceGroup[],
  id: string,
  visible: readonly string[] | null,
): EvidenceGroup | null {
  for (const group of all) {
    if (visible !== null && !visible.includes(group.project)) continue;
    const item = group.items.find((candidate) => candidate.id === id);
    if (item) return { ...group, items: [item] };
  }
  return null;
}

/** "0:42", "1:15". */
export function duration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** First 8 and last 4 characters: "9c3e51a0…f07a". */
export function shortSha256(sha: string): string {
  return sha.length <= 12 ? sha : `${sha.slice(0, 8)}…${sha.slice(-4)}`;
}

/**
 * Example data's deletes and re-capture requests, applied to the fixture groups.
 * A deleted item leaves its group, and a criterion that only it proved reads
 * unproven again ("PR #49 will show AC2 as unproven until a worker captures it
 * again"). yardd does this server-side.
 */
export function applyEvidenceChanges(
  groups: readonly EvidenceGroup[],
  deleted: ReadonlySet<string>,
  recaptures: ReadonlyMap<string, EvidenceRecapture>,
): EvidenceGroup[] {
  return groups
    .map((group) => {
      const items = group.items
        .filter((item) => !deleted.has(item.id))
        .map((item) => {
          const recapture = recaptures.get(item.id);
          return recapture ? { ...item, recapture } : item;
        });
      const claimed = (list: readonly EvidenceSummary[], id: string) =>
        list.some((item) => item.claims.some((claim) => claim.id === id));
      const criteria = group.criteria.map((criterion) =>
        claimed(group.items, criterion.id) && !claimed(items, criterion.id)
          ? { ...criterion, met: false }
          : criterion,
      );
      return { ...group, items, criteria };
    })
    .filter((group) => group.items.length > 0);
}

/** Who may request a re-capture: anyone who can start work (not viewers). */
export function canRecapture(role: Role): boolean {
  return role !== "viewer";
}

/** Who may delete evidence: owners and admins (Simon, 12 Dec). */
export function canDeleteEvidence(role: Role): boolean {
  return role === "owner" || role === "admin";
}

/**
 * Who may copy a signed link. Every role that can see the item, viewers
 * included (Simon, 12 Dec): the link stops working after 15 minutes.
 */
export function canCopyEvidenceLink(_role: Role): boolean {
  return true;
}

/**
 * The normalised URL if it is absolute `https:`, else null, so a link or `window.open` never
 * runs another scheme. Any host passes: yardd must check that a PR URL is GitHub's.
 */
export function httpsUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" ? parsed.href : null;
  } catch {
    return null;
  }
}

/**
 * Which queries the trees screen runs. The default view (every state, last activity first)
 * is grouped, and pages active and finished trees apart, so a long finished history never
 * hides active rows behind a collapsed Finished group. Any other view is one list.
 */
export function treeListQueries(query: Omit<TreeListQuery, "cursor">): {
  grouped: boolean;
  main: Omit<TreeListQuery, "cursor">;
  finished: Omit<TreeListQuery, "cursor"> | null;
} {
  const grouped = query.status === "all" && query.sort === "activity";
  return grouped
    ? { grouped, main: { ...query, status: "active" }, finished: { ...query, status: "finished" } }
    : { grouped, main: query, finished: null };
}

/** The grouped view's group sizes, from the server's totals rather than the rows loaded so far. */
export function treeGroupTotals(
  counts: TreeList["counts"],
  needs: boolean,
): { needsYou: number; inProgress: number; finished: number } {
  return {
    needsYou: counts.needsYou,
    inProgress: needs ? 0 : counts.active - counts.needsYou,
    finished: needs ? 0 : counts.finished,
  };
}

/**
 * Where focus goes after deleting evidence (B-53): the item after it in the
 * gallery's order, else the one before it, else null for the list itself.
 * `ids` is the gallery as it was before the delete.
 */
export function nextAfterDelete(ids: readonly string[], deleted: string): string | null {
  const at = ids.indexOf(deleted);
  if (at < 0) return null;
  return ids[at + 1] ?? ids[at - 1] ?? null;
}
