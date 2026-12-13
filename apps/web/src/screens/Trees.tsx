import { type KeyboardEvent, useEffect, useMemo, useState } from "react";
import { useTreeList } from "../data/DashboardData";
import { isNoAccess } from "../data/errors";
import {
  ago,
  agoText,
  isActiveTree,
  nodeCountsText,
  nodeSegments,
  nodeTotal,
  splitActive,
  treeGroupTotals,
  treeListQueries,
} from "../data/lists";
import { isOwnerOrAdmin } from "../data/status";
import type { NodeBucket, PrState, TreeListItem, UsageTotal } from "../data/types";
import { formatTokens, formatUsd } from "../data/usage";
import { Link, navigate, setQueries, setQuery, useLocationState } from "../router/Router";
import { enc, listPath, type Route, type TreeSort, type TreeState } from "../router/routes";
import { AppShell, type Crumb } from "../shell/AppShell";
import { principalFrom } from "../shell/principal";
import { MenuButton } from "../ui/MenuButton";
import { NoAccessState } from "../ui/NoAccess";
import { Banner, HarnessLogo, PageHeader, Segmented, Skeleton, StatusPill } from "../ui/primitives";
import { Icon } from "../workspace/icons";

type TreesRoute = Extract<Route, { name: "trees" }>;

const FINISHED_OPEN_KEY = "rakuen.trees.finished-open";

const SORTS: readonly { id: TreeSort; label: string }[] = [
  { id: "activity", label: "Last activity" },
  { id: "started", label: "Started" },
  { id: "usage", label: "Usage" },
];

const PR_PILL: Record<PrState, { label: string; tone: "cancelled" | "succeeded" | "review" }> = {
  draft: { label: "Draft", tone: "cancelled" },
  open: { label: "Open", tone: "succeeded" },
  review: { label: "In review", tone: "review" },
  merged: { label: "Merged", tone: "review" },
};

const SEGMENT_COLOUR: Record<NodeBucket, string> = {
  running: "var(--status-running)",
  waiting: "var(--status-waiting)",
  review: "var(--status-review)",
  succeeded: "var(--status-succeeded)",
  failed: "var(--status-failed)",
  cancelled: "var(--status-cancelled)",
  queued: "var(--border-strong)",
};

/** "Needs input" and friends map onto the live tree's tones. */
function treeTone(tree: TreeListItem) {
  if (tree.statusLabel === "In review") return "review" as const;
  return tree.status;
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

function sourceLabel(tree: TreeListItem): string {
  return tree.source.kind === "linear"
    ? "Linear"
    : tree.source.kind === "github"
      ? "GitHub"
      : "the dashboard";
}

function SourceKey({ tree }: { tree: TreeListItem }) {
  const icon =
    tree.source.kind === "linear" ? "linear" : tree.source.kind === "github" ? "github" : "play";
  return (
    <span className="lst-key">
      <Icon name={icon} className="icon" />
      {tree.source.key ?? "Dashboard"}
    </span>
  );
}

function treePath(org: string, tree: TreeListItem): string {
  return `/o/${enc(org)}/p/${enc(tree.project)}/trees/${enc(tree.treeKey)}`;
}

export function TreeUsage({ usage, compact = false }: { usage: UsageTotal; compact?: boolean }) {
  const money = [
    usage.api !== null ? formatUsd(usage.api, "api") : null,
    usage.notional !== null ? formatUsd(usage.notional, "notional") : null,
  ].filter((part): part is string => part !== null);
  return (
    <span
      className="inline-flex items-baseline justify-end gap-1-5 text-mono tabular-nums"
      title={money.length ? money.join(" · ") : undefined}
    >
      <span className="text-fg-primary">{formatTokens(usage.tokens)}</span>
      {compact ? null : (
        <>
          {usage.api !== null ? (
            <span className="tl-money text-fg-primary" title="API spend">
              {formatUsd(usage.api, "api")}
            </span>
          ) : null}
          {usage.notional !== null ? (
            <span
              className="tl-money notional"
              title="Notional: subscription login, not billed per token"
            >
              {formatUsd(usage.notional, "notional")}
            </span>
          ) : null}
        </>
      )}
    </span>
  );
}

function NodesBar({ tree }: { tree: TreeListItem }) {
  const text = nodeCountsText(tree);
  return (
    <div className="tl-mix" title={text}>
      <span className="bar" role="img" aria-label={text}>
        {nodeSegments(tree).map((segment) => (
          <i
            key={segment.bucket}
            style={{ flex: segment.count, ["--c" as string]: SEGMENT_COLOUR[segment.bucket] }}
          />
        ))}
      </span>
      <span className="n">
        {nodeTotal(tree)} · d{tree.depth}
      </span>
    </div>
  );
}

function PrCell({ org, tree }: { org: string; tree: TreeListItem }) {
  const first = tree.prs[0];
  if (!first) {
    return (
      <span className="text-caption text-fg-tertiary">
        {isActiveTree(tree) ? "No pull request yet" : "No pull request"}
      </span>
    );
  }
  const pill = PR_PILL[first.state];
  const criteria = tree.criteria;
  return (
    <div className="tl-pr">
      <span className="flex items-center gap-1-5">
        <StatusPill tone={pill.tone}>{pill.label}</StatusPill>
        <span className="lst-key">{tree.prs.map((pr) => `#${pr.number}`).join(", ")}</span>
      </span>
      {criteria ? (
        <Link
          to={`${listPath(org, null, "evidence")}?pr=${first.number}`}
          className={`crit ${criteria.met === criteria.total ? "lst-ok" : "lst-pend"}`}
          onClick={(event) => event.stopPropagation()}
          tabIndex={-1}
        >
          {criteria.met} of {criteria.total} criteria
        </Link>
      ) : null}
    </div>
  );
}

function TreeCaption({ tree, now }: { tree: TreeListItem; now: number }) {
  if (tree.lastError) {
    return (
      <span className="tl-cap err">
        <Icon name="alert" className="icon icon-sm" />
        <span className="shrink">{tree.lastError}</span>·<span>{tree.project}</span>·
        <span>{agoText(tree.updatedAt, now)}</span>
      </span>
    );
  }
  const by =
    tree.source.kind === "dashboard"
      ? tree.startedBy.name
      : `${tree.startedBy.name} via ${sourceLabel(tree)}`;
  return (
    <span className="tl-cap">
      <SourceKey tree={tree} />·<span>{tree.project}</span>·<span className="shrink">{by}</span>·
      <span>{agoText(tree.startedAt, now)}</span>
    </span>
  );
}

function rowName(tree: TreeListItem, now: number): string {
  return `${tree.source.key ?? tree.treeKey}, ${tree.title}, ${tree.statusLabel}, ${tree.project}, updated ${agoText(tree.updatedAt, now).replace(" ago", "")} ago`;
}

function TreeRow({
  org,
  tree,
  now,
  focusable,
}: {
  org: string;
  tree: TreeListItem;
  now: number;
  focusable: boolean;
}) {
  const href = treePath(org, tree);
  return (
    <tr
      className="tl-row"
      data-tree-row
      tabIndex={focusable ? 0 : -1}
      aria-label={rowName(tree, now)}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey) window.open(href, "_blank", "noopener");
        else navigate(href);
      }}
    >
      <td>
        <div className="tl-node">
          <HarnessLogo id={tree.captainHarness} />
          <div className="tl-nt">
            <Link to={href} className="tl-title" title={tree.title} tabIndex={-1}>
              {tree.title}
            </Link>
            <TreeCaption tree={tree} now={now} />
          </div>
        </div>
      </td>
      <td>
        <StatusPill tone={treeTone(tree)}>{tree.statusLabel}</StatusPill>
      </td>
      <td>
        <NodesBar tree={tree} />
      </td>
      <td>
        <PrCell org={org} tree={tree} />
      </td>
      <td className="r">
        <TreeUsage usage={tree.usage} />
      </td>
      <td className="r tl-when" title={new Date(tree.updatedAt).toLocaleString()}>
        {ago(tree.updatedAt, now)}
      </td>
    </tr>
  );
}

function TreeCard({ org, tree, now }: { org: string; tree: TreeListItem; now: number }) {
  const prs = tree.prs.map((pr) => `#${pr.number}`).join(", ");
  const parts = [
    plural(nodeTotal(tree), "node", "nodes"),
    prs || null,
    tree.criteria ? `${tree.criteria.met} of ${tree.criteria.total} criteria` : null,
    formatTokens(tree.usage.tokens),
  ].filter((part): part is string => part !== null);
  return (
    <li>
      <Link to={treePath(org, tree)} className="tl-card" aria-label={rowName(tree, now)}>
        <span className="l1">
          <HarnessLogo id={tree.captainHarness} />
          <span className="tl-title grow">{tree.title}</span>
          <StatusPill tone={treeTone(tree)}>{tree.statusLabel}</StatusPill>
        </span>
        <TreeCaption tree={tree} now={now} />
        <span className="l3">{parts.join(" · ")}</span>
      </Link>
    </li>
  );
}

function GroupRow({ label, count }: { label: string; count: number }) {
  return (
    <tr className="tl-grp">
      <th colSpan={6} scope="row">
        {label}
        <span className="n">{count}</span>
      </th>
    </tr>
  );
}

function useSessionFlag(key: string): [boolean, (next: boolean) => void] {
  const [value, setValue] = useState(() => {
    try {
      return sessionStorage.getItem(key) === "1";
    } catch {
      return false;
    }
  });
  return [
    value,
    (next) => {
      setValue(next);
      try {
        sessionStorage.setItem(key, next ? "1" : "0");
      } catch {
        // Private mode: the state lasts for the page instead.
      }
    },
  ];
}

/** ↑/↓, Home and End move between tree rows (group rows are skipped); Enter opens one. */
function onGridKey(event: KeyboardEvent<HTMLTableElement>) {
  const rows = [...event.currentTarget.querySelectorAll<HTMLTableRowElement>("[data-tree-row]")];
  const index = rows.indexOf(document.activeElement as HTMLTableRowElement);
  if (index < 0) return;
  let next = -1;
  if (event.key === "ArrowDown") next = Math.min(rows.length - 1, index + 1);
  if (event.key === "ArrowUp") next = Math.max(0, index - 1);
  if (event.key === "Home") next = 0;
  if (event.key === "End") next = rows.length - 1;
  if (event.key === "Enter") {
    event.preventDefault();
    rows[index]?.click();
    return;
  }
  if (next < 0) return;
  event.preventDefault();
  for (const row of rows) row.tabIndex = -1;
  const target = rows[next];
  if (target) {
    target.tabIndex = 0;
    target.focus();
  }
}

export function TreesScreen({ route }: { route: TreesRoute }) {
  const { search } = useLocationState();
  const principal = principalFrom(search);
  const viewerRole = principal.role;
  const [now] = useState(() => Date.now());
  const [filterOpen, setFilterOpen] = useState(false);
  const [finishedOpen, setFinishedOpen] = useSessionFlag(FINISHED_OPEN_KEY);
  const [text, setText] = useState(route.q ?? "");
  useEffect(() => setText(route.q ?? ""), [route.q]);

  const query = useMemo(
    () => ({
      project: route.project ?? route.projectFilter,
      status: route.status,
      needs: route.needs,
      startedBy: route.by === "me" ? principal.userId : null,
      q: route.q,
      sort: route.sort,
      viewer: { role: viewerRole, userId: principal.userId },
    }),
    [route, principal.userId, viewerRole],
  );
  const plan = useMemo(() => treeListQueries(query), [query]);
  const grouped = plan.grouped;
  const list = useTreeList(route.org, plan.main);
  const first = list.data?.pages[0];
  const items = list.data?.pages.flatMap((page) => page.items) ?? [];
  const filtered =
    route.status !== "all" ||
    route.needs ||
    route.by !== null ||
    route.q !== null ||
    route.projectFilter !== null;

  const canStart = viewerRole !== "viewer" && (first ? first.projects.length > 0 : true);
  const newTask = canStart ? (
    <button type="button" className="btn primary">
      <Icon name="play" className="icon icon-sm" />
      New task
    </button>
  ) : null;

  const crumbs: Crumb[] = [{ label: "Acme Labs", to: `/o/${enc(route.org)}` }];
  if (route.project)
    crumbs.push({ label: route.project, to: `/o/${enc(route.org)}/p/${enc(route.project)}` });
  crumbs.push({ label: "Task trees" });

  const summary = first?.summary;
  const emptyOrg = first !== undefined && first.counts.all === 0 && !filtered;
  const denied = isNoAccess(list.error) ? list.error : null;
  const caption = emptyOrg
    ? "Every issue you hand Rakuen becomes a tree: one Captain and the workers it spawns."
    : summary
      ? `${summary.running} running across ${plural(summary.runningProjects, "project", "projects")} · ${summary.needsYou} ${summary.needsYou === 1 ? "needs" : "need"} you · ${summary.last30Days} in the last 30 days`
      : "Loading…";

  const totals = first
    ? treeGroupTotals(first.counts, route.needs)
    : { needsYou: 0, inProgress: 0, finished: 0 };
  const finishedTotal = totals.finished;
  const finishedList = useTreeList(
    route.org,
    plan.finished ?? query,
    plan.finished !== null && finishedOpen && finishedTotal > 0,
  );
  const finished = finishedList.data?.pages.flatMap((page) => page.items) ?? [];
  const groups = splitActive(items);
  const needsYouTotal = totals.needsYou;
  const inProgressTotal = totals.inProgress;
  const rendered = grouped ? items.length + (finishedOpen ? finished.length : 0) : items.length;
  const matching = first ? (grouped ? first.total + finishedTotal : first.total) : 0;
  const lastFinished = summary?.lastFinishedAt;

  const projectOptions = [
    { id: "", label: "All" },
    ...(first?.projects ?? []).map((project) => ({ id: project, label: project })),
  ];

  const clearFilters = () =>
    setQueries({ status: null, needs: null, by: null, q: null, project: null });

  let focusSet = false;
  const row = (tree: TreeListItem) => {
    const focusable = !focusSet;
    focusSet = true;
    return (
      <TreeRow key={tree.treeKey} org={route.org} tree={tree} now={now} focusable={focusable} />
    );
  };

  return (
    <AppShell org={route.org} project={route.project ?? undefined} crumbs={crumbs}>
      <div className="lst-page">
        <PageHeader
          title="Task trees"
          sub={denied ? null : caption}
          actions={emptyOrg || denied ? null : newTask}
        />
        <section className="lst-card flex-1" aria-label="Task trees">
          {denied ? (
            <NoAccessState
              project={denied.project}
              what="task trees"
              allHref={listPath(route.org, null, "trees")}
            />
          ) : emptyOrg ? (
            <div className="lst-empty">
              <span className="tile">
                <Icon name="tree" />
              </span>
              <h2 className="text-h2 text-fg-primary">No task trees yet</h2>
              <p>
                Hand Rakuen an issue from Linear or GitHub, or start a task here. The Captain splits
                it into workers, and the tree shows up on this page while it runs.
              </p>
              {viewerRole === "viewer" ? null : (
                <div className="flex justify-center gap-2">
                  {newTask}
                  {isOwnerOrAdmin(viewerRole) ? (
                    <button type="button" className="btn">
                      <Icon name="linear" className="icon icon-sm" />
                      Connect Linear
                    </button>
                  ) : null}
                </div>
              )}
            </div>
          ) : (
            <>
              <div className="lst-tbar">
                <Segmented<TreeState>
                  legend="Tree state"
                  value={route.status}
                  onChange={(next) => setQuery("status", next === "all" ? null : next)}
                  options={[
                    { id: "all", label: "All", count: first ? first.counts.all : null },
                    { id: "active", label: "Active", count: first ? first.counts.active : null },
                    {
                      id: "finished",
                      label: "Finished",
                      count: first ? first.counts.finished : null,
                    },
                  ]}
                />
                <button
                  type="button"
                  className="lst-chip"
                  aria-pressed={route.needs}
                  onClick={() => setQuery("needs", route.needs ? null : "1")}
                >
                  <span className="dot" style={{ ["--c" as string]: "var(--status-waiting)" }} />
                  Needs you <b>{first ? first.counts.needsYou : "—"}</b>
                </button>
                <button
                  type="button"
                  className="btn sm icon-only lst-filters-btn"
                  aria-label="Filters"
                  aria-expanded={filterOpen}
                  onClick={() => setFilterOpen((open) => !open)}
                >
                  <Icon name="filter" className="icon icon-sm" />
                </button>
                <div className={`lst-sheet ${filterOpen ? "open" : ""}`}>
                  <span className="lst-vr" />
                  {route.project ? null : (
                    <MenuButton
                      label={`Project: ${route.projectFilter ?? "All"}`}
                      menuLabel="Project"
                      options={projectOptions}
                      value={route.projectFilter ?? ""}
                      onChange={(next) => setQuery("project", next || null)}
                    />
                  )}
                  <MenuButton
                    label={`Started by: ${route.by === "me" ? "Me" : "Anyone"}`}
                    menuLabel="Started by"
                    options={[
                      { id: "anyone", label: "Anyone" },
                      { id: "me", label: "Me" },
                    ]}
                    value={route.by ?? "anyone"}
                    onChange={(next) => setQuery("by", next === "me" ? "me" : null)}
                  />
                  <span className="grow" />
                  <label className="lst-filter tl-tbar-filter">
                    <Icon name="search" className="icon icon-sm" />
                    <input
                      aria-label="Filter by title or key"
                      placeholder="Filter by title or key"
                      value={text}
                      onChange={(event) => {
                        setText(event.target.value);
                        setQuery("q", event.target.value.trim() || null);
                      }}
                    />
                  </label>
                  <MenuButton
                    label={SORTS.find((sort) => sort.id === route.sort)?.label ?? "Last activity"}
                    menuLabel="Sort by"
                    icon="sort"
                    align="right"
                    options={SORTS}
                    value={route.sort}
                    onChange={(next) => setQuery("sort", next === "activity" ? null : next)}
                  />
                </div>
              </div>
              {list.isError && !denied ? (
                <div className="p-4">
                  <Banner onRetry={() => void list.refetch()}>
                    Couldn't load task trees. {list.error.message}
                  </Banner>
                </div>
              ) : null}
              <div className="lst-scroll">
                {list.isPending ? (
                  <table className="tl-table" aria-busy="true">
                    <tbody>
                      {Array.from({ length: 8 }, (_, index) => (
                        // biome-ignore lint/suspicious/noArrayIndexKey: static skeleton rows
                        <tr key={index} className="tl-skel">
                          <td>
                            <Skeleton height={12} className="w-3/5" />
                          </td>
                          <td style={{ width: 150 }}>
                            <Skeleton height={12} className="w-20" />
                          </td>
                          <td style={{ width: 176 }} />
                          <td style={{ width: 168 }} />
                          <td style={{ width: 176 }}>
                            <Skeleton height={12} className="ml-auto w-24" />
                          </td>
                          <td style={{ width: 96 }} />
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : items.length === 0 && first ? (
                  <div className="lst-empty">
                    <span className="tile">
                      <Icon name="search" />
                    </span>
                    <h2 className="text-h2 text-fg-primary">No trees match these filters</h2>
                    <button type="button" className="btn" onClick={clearFilters}>
                      Clear filters
                    </button>
                  </div>
                ) : first ? (
                  <>
                    <table
                      className="tl-table"
                      // biome-ignore lint/a11y/noNoninteractiveElementToInteractiveRole: handoff §6 makes the list a grid of link rows
                      role="grid"
                      aria-label="Task trees"
                      onKeyDown={onGridKey}
                    >
                      <colgroup>
                        <col />
                        <col style={{ width: 150 }} />
                        <col style={{ width: 176 }} />
                        <col style={{ width: 168 }} />
                        <col style={{ width: 176 }} />
                        <col style={{ width: 96 }} />
                      </colgroup>
                      <thead>
                        <tr>
                          <th scope="col">Tree</th>
                          <th scope="col">Status</th>
                          <th scope="col">Nodes</th>
                          <th scope="col">Pull request</th>
                          <th scope="col" className="r">
                            Usage
                          </th>
                          <th scope="col" className="r">
                            Updated
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {grouped ? (
                          <>
                            {needsYouTotal ? (
                              <GroupRow label="Needs you" count={needsYouTotal} />
                            ) : null}
                            {groups.needsYou.map(row)}
                            {inProgressTotal ? (
                              <GroupRow label="In progress" count={inProgressTotal} />
                            ) : null}
                            {groups.inProgress.map(row)}
                            {finishedTotal > 0 ? (
                              <tr className="tl-grp">
                                <th colSpan={6} scope="row">
                                  <button
                                    type="button"
                                    aria-expanded={finishedOpen}
                                    onClick={() => setFinishedOpen(!finishedOpen)}
                                  >
                                    <Icon
                                      name={finishedOpen ? "chevron" : "chevron-right"}
                                      className="icon icon-sm"
                                    />
                                    Finished
                                    <span className="n">{finishedTotal}</span>
                                  </button>
                                  <span className="hint">
                                    Done, failed and cancelled trees.
                                    {lastFinished ? ` Last one ${agoText(lastFinished, now)}.` : ""}
                                  </span>
                                </th>
                              </tr>
                            ) : null}
                            {finishedOpen ? finished.map(row) : null}
                          </>
                        ) : (
                          items.map(row)
                        )}
                      </tbody>
                    </table>
                    <ul className="tl-cards" aria-label="Task trees">
                      {(grouped
                        ? [
                            ...groups.needsYou,
                            ...groups.inProgress,
                            ...(finishedOpen ? finished : []),
                          ]
                        : items
                      ).map((tree) => (
                        <TreeCard key={tree.treeKey} org={route.org} tree={tree} now={now} />
                      ))}
                      {grouped && finishedTotal > 0 ? (
                        <li className="px-4 py-3">
                          <button
                            type="button"
                            className="btn sm"
                            aria-expanded={finishedOpen}
                            onClick={() => setFinishedOpen(!finishedOpen)}
                          >
                            {finishedOpen ? "Hide finished" : `Show finished (${finishedTotal})`}
                          </button>
                        </li>
                      ) : null}
                    </ul>
                    {list.hasNextPage ? (
                      <div className="flex justify-center p-3">
                        <button
                          type="button"
                          className="btn sm"
                          disabled={list.isFetchingNextPage}
                          onClick={() => void list.fetchNextPage()}
                        >
                          {list.isFetchingNextPage
                            ? "Loading…"
                            : grouped
                              ? "Load more active trees"
                              : "Load more"}
                        </button>
                      </div>
                    ) : null}
                    {grouped && finishedOpen && finishedList.hasNextPage ? (
                      <div className="flex justify-center p-3">
                        <button
                          type="button"
                          className="btn sm"
                          disabled={finishedList.isFetchingNextPage}
                          onClick={() => void finishedList.fetchNextPage()}
                        >
                          {finishedList.isFetchingNextPage
                            ? "Loading…"
                            : "Load more finished trees"}
                        </button>
                      </div>
                    ) : null}
                  </>
                ) : null}
              </div>
              <div className="lst-foot">
                <span className="notional">≈$</span>
                <span>
                  notional: subscription login (Claude Code, Codex), not billed per token. Plain $
                  is real API spend. Nodes: count · depth.
                </span>
                <span className="grow" />
                {first ? (
                  <span>
                    Showing {rendered} of {matching}
                  </span>
                ) : null}
              </div>
            </>
          )}
        </section>
      </div>
    </AppShell>
  );
}
