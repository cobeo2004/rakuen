import { useRouterState } from "@tanstack/react-router";
import { type CSSProperties, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { useLiveTree, useTree } from "../data/DashboardData";
import { isOwnerOrAdmin, statusTone, treeSummary } from "../data/status";
import { buildTree, flattenTree, parentIndex, type TreeRow } from "../data/tree";
import {
  applyRowAnchor,
  expandAll,
  landAtTop,
  nextRowAnchor,
  type RowAnchor,
  rowAnchorId,
} from "../data/treeAnchor";
import type { HarnessId, TreeEvent } from "../data/types";
import { formatTokens, formatUsd, sumUsage, usageParts } from "../data/usage";
import { holdManualScrollRestoration, reachedByHistoryStep } from "../router/historySteps";
import { Link, navigate, setQuery, useLocationState } from "../router/Router";
import { listPath } from "../router/routes";
import { AppShell } from "../shell/AppShell";
import { principalFrom } from "../shell/principal";
import {
  Banner,
  Card,
  CardHead,
  HARNESS_LABEL,
  HarnessBadge,
  HarnessTile,
  Loading,
  NotionalAmount,
  ProgressBar,
  Segmented,
  StatusPill,
  UsageCell,
} from "../ui/primitives";
import { eventCap, OverflowMenu, useViewport } from "../ui/responsive";
import { Icon } from "../workspace/icons";
import { NotFoundScreen } from "./NotFound";

const HARNESSES: readonly HarnessId[] = ["claude", "codex", "cursor", "gemini", "opencode"];

function harnessOf(event: TreeEvent): HarnessId {
  const value = event.payload.harness;
  return typeof value === "string" && (HARNESSES as readonly string[]).includes(value)
    ? (value as HarnessId)
    : "claude";
}

function text(event: TreeEvent, key: string): string {
  const value = event.payload[key];
  return typeof value === "string" ? value : "";
}

function Guides({ row }: { row: TreeRow }) {
  if (row.depth === 0) return null;
  return (
    <>
      {row.guides.map((continues, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: guides are positional
        <span key={index} className={`guide ${continues ? "line" : ""}`} aria-hidden="true" />
      ))}
      <span className={`guide ${row.last ? "elbow" : "tee"}`} aria-hidden="true" />
    </>
  );
}

/** The tree's nearest scrolling ancestor (the shell's `main` today), or null for the page. */
function scrollerOf(table: HTMLTableElement): HTMLElement | null {
  for (let node = table.parentElement; node; node = node.parentElement) {
    const { overflowY } = getComputedStyle(node);
    if ((overflowY === "auto" || overflowY === "scroll") && node.scrollHeight > node.clientHeight) {
      return node;
    }
  }
  return null;
}

export function TreeTable({
  rows,
  org,
  project,
  onToggle,
  anchor,
  captainMessage,
}: {
  rows: TreeRow[];
  org: string;
  project: string;
  onToggle: (id: string, open?: boolean) => void;
  anchor: RowAnchor | null;
  captainMessage: string | null;
}) {
  const viewport = useViewport();
  const [focusIndex, setFocusIndex] = useState(0);
  const refs = useRef<(HTMLTableRowElement | null)[]>([]);
  const tableRef = useRef<HTMLTableElement | null>(null);
  const appliedFor = useRef<string | null>(null);
  const selectedId = anchor?.taskId ?? null;
  // Apply the anchor once per navigation (handoff §3b). Its ancestors were
  // opened in the same render as the anchor, so the row is in `rows` here.
  useEffect(() => {
    if (!anchor || appliedFor.current === anchor.navKey) return;
    const done = applyRowAnchor(
      anchor,
      rows.map((row) => row.task.id),
      {
        row: (index) => refs.current[index] ?? null,
        setFocusIndex,
        showTop: () => {
          const table = tableRef.current;
          if (table) landAtTop(scrollerOf(table), window, document.getElementById("main"));
        },
      },
    );
    if (done) appliedFor.current = anchor.navKey;
  }, [anchor, rows]);
  const focusRow = (index: number) => {
    const clamped = Math.max(0, Math.min(rows.length - 1, index));
    setFocusIndex(clamped);
    refs.current[clamped]?.focus();
  };
  return (
    <div className="flex flex-col">
      <table
        ref={tableRef}
        // biome-ignore lint/a11y/noNoninteractiveElementToInteractiveRole: WAI-ARIA treegrid on a table (handoff §6)
        role="treegrid"
        aria-label="Task tree"
        aria-readonly="true"
        className="tree-table w-full table-fixed border-collapse"
      >
        <colgroup>
          <col />
          <col className="col-status w-[150px]" />
          <col className="col-progress w-[120px] lg:w-[180px]" />
          <col className="col-usage w-[110px] lg:w-[120px]" />
        </colgroup>
        <thead>
          <tr className="h-9 border-b border-border-subtle text-left text-micro uppercase text-fg-tertiary">
            <th scope="col" className="px-3 font-semibold">
              Task
            </th>
            <th scope="col" className="px-3 font-semibold">
              Status
            </th>
            <th scope="col" className="px-3 font-semibold">
              Progress
            </th>
            <th scope="col" className="px-3 text-right font-semibold">
              Usage
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => {
            const tone = statusTone(row.task);
            const detailPath = `/o/${org}/p/${project}/tasks/${row.task.id}`;
            const usage = usageParts(row.task.usage);
            // Tablet's usage column shows tokens only; the $ part moves to the row's title (§4 c).
            const moneyTitle =
              viewport === "tablet" && usage.money
                ? `${usage.tokens} tokens · ${usage.money}${usage.notional ? " notional" : ""}`
                : undefined;
            return (
              <tr
                key={row.task.id}
                id={rowAnchorId(row.task.id)}
                ref={(node) => {
                  refs.current[index] = node;
                }}
                aria-level={row.depth + 1}
                aria-posinset={row.posInSet}
                aria-setsize={row.setSize}
                aria-expanded={row.hasChildren ? row.expanded : undefined}
                aria-selected={row.task.id === selectedId}
                tabIndex={index === focusIndex ? 0 : -1}
                data-task={row.task.id}
                title={moneyTitle}
                className="tree-row border-b border-border-subtle"
                style={{ "--line2-indent": `${row.depth * 20 + 40}px` } as CSSProperties}
                onFocus={() => setFocusIndex(index)}
                onKeyDown={(event) => {
                  if (event.target !== event.currentTarget) return;
                  if (event.key === "ArrowDown") focusRow(index + 1);
                  else if (event.key === "ArrowUp") focusRow(index - 1);
                  else if (event.key === "Home") focusRow(0);
                  else if (event.key === "End") focusRow(rows.length - 1);
                  else if (event.key === "ArrowRight") {
                    if (row.hasChildren && !row.expanded) onToggle(row.task.id, true);
                    else if (row.hasChildren) focusRow(index + 1);
                  } else if (event.key === "ArrowLeft") {
                    if (row.hasChildren && row.expanded) onToggle(row.task.id, false);
                    else focusRow(parentIndex(rows, index));
                  } else if (event.key === "Enter") navigate(detailPath);
                  else return;
                  event.preventDefault();
                }}
              >
                <td className="cell-node h-[52px] p-0 px-3">
                  <span className="flex h-full min-w-0 items-center gap-2">
                    <Guides row={row} />
                    {row.hasChildren ? (
                      <button
                        type="button"
                        tabIndex={-1}
                        className="caret"
                        aria-label={
                          row.expanded ? `Collapse ${row.task.title}` : `Expand ${row.task.title}`
                        }
                        onClick={() => onToggle(row.task.id)}
                      >
                        <Icon
                          name="chevron"
                          className={`icon icon-sm transition-transform duration-fast ${row.expanded ? "" : "-rotate-90"}`}
                        />
                      </button>
                    ) : (
                      <span className="w-4" aria-hidden="true" />
                    )}
                    <HarnessTile id={row.task.harness} />
                    {/* Phone only: the title column fills the row so tokens can sit at its
                        end. Desktop keeps main's sizing (the leaf spacer may shrink there). */}
                    <span className="flex min-w-0 flex-col max-md:flex-1">
                      <span className="flex items-center gap-2 max-md:min-w-0">
                        <Link
                          to={detailPath}
                          tabIndex={-1}
                          className="row-link truncate text-body-sm font-medium text-fg-primary hover:underline"
                        >
                          {row.task.title}
                        </Link>
                        {row.task.roleTag ? (
                          <span className="ring-tag">{row.task.roleTag}</span>
                        ) : null}
                        {/* Phone only: tokens sit at the end of the title line (§4 c). */}
                        <span
                          className="node-tokens ml-auto shrink-0 pl-2 text-caption text-fg-tertiary tabular-nums"
                          title={`${formatTokens(row.task.usage.tokens)} tokens`}
                        >
                          {formatTokens(row.task.usage.tokens)}
                        </span>
                      </span>
                      <span className="truncate text-caption text-fg-tertiary max-md:hidden">
                        {HARNESS_LABEL[row.task.harness].full} · turn {row.task.turn}
                      </span>
                      {row.task.lastError ? (
                        <span className="truncate text-caption text-status-failed">
                          {row.task.lastError}
                        </span>
                      ) : null}
                    </span>
                  </span>
                </td>
                <td className="cell-status px-3">
                  <StatusPill
                    tone={tone}
                    title={row.task.progress !== null ? `${row.task.progress}%` : undefined}
                  >
                    {row.task.statusLabel}
                  </StatusPill>
                </td>
                <td className="cell-progress px-3">
                  <span className="flex items-center gap-2">
                    <span className="flex-1">
                      <ProgressBar
                        tone={tone}
                        value={row.task.progress ?? 0}
                        label={`${row.task.title} progress`}
                      />
                    </span>
                    <span className="w-8 text-right text-mono-sm text-fg-tertiary tabular-nums">
                      {row.task.progress === null ? "—" : `${row.task.progress}%`}
                    </span>
                  </span>
                </td>
                <td className="cell-usage px-3 text-right">
                  <UsageCell usage={row.task.usage} hideMoney={viewport === "tablet"} />
                </td>
              </tr>
            );
          })}
          {rows.length === 1 && captainMessage ? (
            <tr className="border-b border-border-subtle">
              <td colSpan={4} className="px-4 py-4">
                <p className="text-body-sm font-medium">Captain is planning…</p>
                <p className="text-body-sm text-fg-secondary">{captainMessage}</p>
              </td>
            </tr>
          ) : null}
        </tbody>
      </table>
      <p className="px-4 py-3 text-caption text-fg-tertiary">
        <span className="notional">≈$</span> notional: subscription login (Claude Code, Codex), not
        billed per token. Plain $ is real API spend.
      </p>
    </div>
  );
}

function EventFeed({
  events,
  seq,
  fresh,
}: {
  events: TreeEvent[];
  seq: number;
  fresh: Set<number>;
}) {
  const cap = eventCap(useViewport());
  const [all, setAll] = useState(false);
  const shown = cap === null || all ? events : events.slice(0, cap);
  return (
    <Card className="min-h-0" label="Tree events">
      <CardHead
        title="Tree events"
        right={
          <span className="inline-flex items-center gap-1-5 text-mono-sm text-status-succeeded">
            <span className="live-dot" />
            seq {seq.toLocaleString("en-US")}
          </span>
        }
      />
      <ol aria-live="polite" className="flex flex-col overflow-y-auto">
        {shown.map((event) => (
          <li
            key={event.seq}
            data-seq={event.seq}
            className={`grid grid-cols-[48px_minmax(0,1fr)] gap-2 border-b border-border-subtle px-4 py-3 ${fresh.has(event.seq) ? "event-new" : ""}`}
          >
            <span className="text-mono-sm text-fg-tertiary tabular-nums">{event.seq}</span>
            <span className="flex min-w-0 flex-col gap-1">
              <span className="flex flex-wrap items-center gap-2">
                <HarnessBadge id={harnessOf(event)} short />
                <span className="text-mono-sm text-fg-tertiary">
                  {text(event, "label") || event.type}
                </span>
              </span>
              <span
                className={`text-body-sm ${event.type === "question" ? "text-status-waiting" : "text-fg-primary"}`}
              >
                {text(event, "text")}
              </span>
            </span>
          </li>
        ))}
      </ol>
      {shown.length < events.length ? (
        <button type="button" className="btn ghost m-3 self-start" onClick={() => setAll(true)}>
          Show all events ({events.length})
        </button>
      ) : null}
    </Card>
  );
}

function Timeline({ events }: { events: TreeEvent[] }) {
  const ordered = [...events].sort((a, b) => a.seq - b.seq);
  return (
    <ol className="flex flex-col" aria-label="Timeline">
      {ordered.map((event) => (
        <li
          key={event.seq}
          className="tl-row grid grid-cols-[72px_48px_minmax(0,1fr)] items-center gap-3 border-b border-border-subtle px-4 py-2"
        >
          <span className="text-mono-sm text-fg-tertiary">{event.ts.slice(11, 19)}</span>
          <span className="text-mono-sm text-fg-tertiary">{event.seq}</span>
          <span className="tl-text flex min-w-0 items-center gap-2">
            <HarnessBadge id={harnessOf(event)} short />
            <span className="truncate text-body-sm">{text(event, "text")}</span>
          </span>
        </li>
      ))}
    </ol>
  );
}

function SummaryValue({
  label,
  value,
  className = "",
  slot = "sum-count",
}: {
  label: string;
  value: ReactNode;
  className?: string;
  /** Where the value sits on a phone's summary strip (handoff §4 c). */
  slot?: "sum-count" | "sum-tablet";
}) {
  return (
    <div className={`${slot} flex flex-col`}>
      <span className="text-caption text-fg-tertiary">{label}</span>
      <span className={`text-body font-medium tabular-nums ${className}`}>{value}</span>
    </div>
  );
}

export function TreeScreen({
  org,
  project,
  treeKey,
  view,
}: {
  org: string;
  project: string;
  treeKey: string;
  view: "tree" | "timeline";
}) {
  const { search, hash } = useLocationState();
  const entryKey = useRouterState({
    select: ({ location }) => location.state.__TSR_key ?? location.state.key ?? "",
  });
  const href = useRouterState({ select: ({ location }) => location.href });
  const navKey = `${entryKey} ${href}`;
  const principal = principalFrom(search);
  const tree = useTree(project, treeKey);
  const live = useLiveTree(tree.data, true);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [anchor, setAnchor] = useState<RowAnchor | null>(null);
  // Back and forward within the tree must not jump to a row's id (§3b).
  useEffect(() => holdManualScrollRestoration(window.history), []);
  const initialSeqs = useMemo(
    () => new Set((tree.data?.events ?? []).map((event) => event.seq)),
    [tree.data],
  );

  const snapshot = tree.data ?? null;
  const tasks = live?.tasks ?? snapshot?.tasks ?? [];
  const rootId = snapshot?.rootId ?? "";
  const treeRoot = useMemo(() => buildTree(tasks, rootId), [tasks, rootId]);
  // The `#task-<id>` anchor (handoff §3b), worked out once per navigation
  // when the tree has loaded: open the row's ancestors and select it.
  useEffect(() => {
    if (!snapshot) return;
    const fromHistory = reachedByHistoryStep(entryKey);
    const next = nextRowAnchor(anchor, { navKey, hash, root: treeRoot, fromHistory });
    if (next === anchor || !next) return;
    setCollapsed((current) => expandAll(current, next.expand));
    setAnchor(next);
  }, [anchor, navKey, entryKey, hash, treeRoot, snapshot]);

  if (tree.isSuccess && tree.data === null) return <NotFoundScreen path={`trees/${treeKey}`} />;
  const rows = flattenTree(treeRoot, collapsed);
  const summary = treeSummary(tasks);
  const runningNow = tasks.filter((task) => statusTone(task) === "running").length;
  const spend = sumUsage(tasks.map((task) => task.usage));
  const root = tasks.find((task) => task.id === rootId);
  const fresh = new Set(
    (live?.events ?? []).map((event) => event.seq).filter((seq) => !initialSeqs.has(seq)),
  );
  const viewer = principal.role === "viewer";
  const canStop =
    isOwnerOrAdmin(principal.role) || principal.userId === (principal.startedBy ?? "simon");
  const toggle = (id: string, open?: boolean) =>
    setCollapsed((current) => {
      const next = new Set(current);
      const shouldOpen = open ?? next.has(id);
      if (shouldOpen) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <AppShell
      org={org}
      project={project}
      crumbs={[
        { label: "Acme Labs", to: `/o/${org}` },
        { label: project, to: `/o/${org}/p/${project}` },
        { label: "Task trees", to: listPath(org, project, "trees") },
        { label: snapshot?.treeKey ?? treeKey },
      ]}
    >
      <div className="flex flex-col gap-5">
        <header className="page-head">
          <div className="t">
            <p className="flex flex-wrap items-center gap-2 text-caption text-fg-tertiary">
              <span className="inline-flex h-5 items-center gap-1 rounded-xs border border-border-default px-1-5 text-caption text-fg-primary">
                <Icon name="tree" className="icon icon-sm" />
                {snapshot?.treeKey ?? treeKey}
              </span>
              {root ? <StatusPill tone={statusTone(root)}>{root.statusLabel}</StatusPill> : null}
              {snapshot
                ? `started ${snapshot.startedAgo} by ${snapshot.startedBy} via ${snapshot.source}`
                : null}
            </p>
            <h1 className="text-h1">{snapshot?.title ?? "Loading tree"}</h1>
          </div>
          <div className="tree-actions flex flex-wrap items-center gap-2">
            <Segmented
              legend="Tree view"
              value={view}
              onChange={(next) => setQuery("view", next === "tree" ? null : next)}
              options={[
                { id: "tree", label: "Tree" },
                { id: "timeline", label: "Timeline" },
                { id: "graph", label: "Graph", disabledTitle: "Graph view: Phase 2" },
              ]}
            />
            {viewer ? (
              <span className="role-chip">
                <Icon name="eye" className="icon icon-sm" />
                Viewer · read-only
              </span>
            ) : (
              <>
                <Link to={`/o/${org}/p/${project}/tasks/${rootId}?tab=messages`} className="btn">
                  <Icon name="message" className="icon icon-sm" />
                  Message captain
                </Link>
                {canStop ? (
                  <>
                    <button type="button" className="btn max-md:hidden">
                      <Icon name="pause" className="icon icon-sm" />
                      Pause tree
                    </button>
                    <button type="button" className="btn danger max-md:hidden">
                      <Icon name="stop" className="icon icon-sm" />
                      Stop
                    </button>
                    <OverflowMenu
                      label="More tree actions"
                      className="md:hidden"
                      actions={[
                        { id: "pause", label: "Pause tree", icon: "pause" },
                        { id: "stop", label: "Stop", icon: "stop", danger: true },
                      ]}
                    />
                  </>
                ) : null}
              </>
            )}
          </div>
        </header>

        <section
          aria-label="Tree summary"
          className="sum-strip flex flex-wrap items-center gap-6 rounded-lg border border-border-subtle bg-bg-surface px-4 py-3"
        >
          <SummaryValue label="Nodes" value={summary.nodes} />
          <SummaryValue label="Running" value={runningNow} className="text-status-running" />
          <SummaryValue
            label="Needs you"
            value={summary.needsYou}
            className="text-status-waiting"
          />
          <SummaryValue label="Done" value={summary.done} className="text-status-succeeded" />
          <SummaryValue
            slot="sum-tablet"
            label="Depth"
            value={
              <>
                {summary.depth}{" "}
                <span className="text-fg-tertiary">/ {snapshot?.maxDepth ?? 3} max</span>
              </>
            }
          />
          <SummaryValue slot="sum-tablet" label="Tokens" value={formatTokens(summary.tokens)} />
          <div className="sum-wide flex w-52 flex-col gap-1">
            <span className="flex justify-between text-caption text-fg-tertiary">
              Token budget
              <span className="text-fg-primary tabular-nums">
                {formatTokens(summary.tokens)} / {formatTokens(snapshot?.budgetTokens ?? 0)}
              </span>
            </span>
            <ProgressBar
              tone="accent"
              value={snapshot ? (summary.tokens / snapshot.budgetTokens) * 100 : 0}
              label="Token budget"
            />
          </div>
          <SummaryValue slot="sum-tablet" label="API spend" value={formatUsd(spend.api, "api")} />
          <SummaryValue
            slot="sum-tablet"
            label="Notional"
            value={<NotionalAmount value={formatUsd(spend.notional, "notional")} />}
          />
          <p className="sum-caption text-caption text-fg-tertiary">
            API spend {formatUsd(spend.api, "api")} · notional{" "}
            <NotionalAmount value={formatUsd(spend.notional, "notional")} />
          </p>
        </section>

        {tree.isError ? (
          <Banner onRetry={() => void tree.refetch()}>Couldn't load the task tree.</Banner>
        ) : null}

        <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
          <Card label="Task tree" className="overflow-hidden">
            {!snapshot ? (
              <Loading rows={9} height={52} />
            ) : view === "timeline" ? (
              <Timeline events={live?.events ?? snapshot.events} />
            ) : (
              <TreeTable
                rows={rows}
                org={org}
                project={project}
                onToggle={toggle}
                anchor={anchor}
                captainMessage={snapshot.captainMessage}
              />
            )}
          </Card>
          <EventFeed events={live?.events ?? []} seq={live?.lastSeq ?? 0} fresh={fresh} />
        </div>
      </div>
    </AppShell>
  );
}
