import { useState } from "react";
import { useMemory } from "../data/DashboardData";
import { filterNotes, isOwnerOrAdmin, visibleNotes } from "../data/status";
import type { GraphNode, MemoryData, MemoryNoteView } from "../data/types";
import { navigate, setQuery, useLocationState } from "../router/Router";
import type { MemoryFilter, MemoryTab, MemoryView } from "../router/routes";
import { AppShell } from "../shell/AppShell";
import { principalFrom } from "../shell/principal";
import {
  Avatar,
  Banner,
  Card,
  HarnessBadge,
  Loading,
  MemoryStatusBadge,
  PageHeader,
  ProgressBar,
  Segmented,
  Tabs,
  TriggerChip,
} from "../ui/primitives";
import { Icon } from "../workspace/icons";

export type MemoryTabWithReview = MemoryTab | "review";

export function MemoryTabs({
  value,
  counts,
  admin,
  base,
}: {
  value: MemoryTabWithReview;
  counts: MemoryData["counts"];
  admin: boolean;
  base: string;
}) {
  return (
    <Tabs<MemoryTabWithReview>
      label="Memory"
      value={value}
      onChange={(next) => {
        if (next === "review") navigate(`${base}/memory/review`);
        else navigate(`${base}/memory${next === "notes" ? "" : `?tab=${next}`}`);
      }}
      tabs={[
        { id: "notes", label: "Notes", count: counts.notes, unit: "notes" },
        { id: "decisions", label: "Decisions", count: counts.decisions },
        { id: "recaps", label: "Recaps", count: counts.recaps },
        ...(admin
          ? [
              {
                id: "review" as const,
                label: "Review",
                count: counts.review,
                countClass: "text-status-waiting",
              },
            ]
          : []),
      ]}
    />
  );
}

function NoteRow({ note, admin, base }: { note: MemoryNoteView; admin: boolean; base: string }) {
  return (
    <li
      className={`flex flex-col gap-1-5 border-b border-border-subtle px-4 py-3 ${note.status === "review" ? "tint-waiting" : ""}`}
    >
      <div className="flex flex-wrap items-center gap-2">
        <MemoryStatusBadge status={note.status} />
        {note.pinned ? <Icon name="pin" className="icon icon-sm text-fg-tertiary" /> : null}
        <span className="ring-tag">{note.scope}</span>
        {note.scopeKey ? (
          <span className="text-caption text-fg-tertiary">{note.scopeKey}</span>
        ) : null}
        <span className="grow" />
        {note.status === "review" && admin ? (
          <button
            type="button"
            className="btn sm primary"
            onClick={() => navigate(`${base}/memory/review`)}
          >
            Review
          </button>
        ) : note.readBy !== null ? (
          <span className="text-caption text-fg-tertiary">read by {note.readBy}</span>
        ) : null}
      </div>
      <p
        className={`text-body-sm ${note.status === "rejected" ? "text-fg-tertiary line-through" : "text-fg-primary"}`}
      >
        {note.body}
      </p>
      {note.triggers.length > 0 ? (
        <div className="flex flex-wrap gap-1-5">
          {note.triggers.slice(0, 3).map((trigger) => (
            <TriggerChip key={trigger} label={trigger} />
          ))}
          {note.triggers.length > 3 ? (
            <span className="text-caption text-fg-tertiary">+{note.triggers.length - 3}</span>
          ) : null}
        </div>
      ) : null}
      <p className="flex items-start gap-1-5 text-caption text-fg-tertiary">
        {note.author.harness ? (
          <HarnessBadge id={note.author.harness} short />
        ) : (
          <Avatar name={note.author.name} size={18} />
        )}
        <span className="min-w-0">
          {note.provenance}
          {note.rejectReason ? ` · ${note.rejectReason}` : ""}
        </span>
      </p>
    </li>
  );
}

function MemoryCard({
  data,
  tab,
  filter,
  admin,
  viewer,
  base,
}: {
  data: MemoryData;
  tab: MemoryTab;
  filter: MemoryFilter;
  admin: boolean;
  viewer: boolean;
  base: string;
}) {
  const { search } = useLocationState();
  const role = principalFrom(search).role;
  const [query, setQueryText] = useState("");
  const notes = filterNotes(visibleNotes(data.notes, role), filter).filter((note) =>
    note.body.toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    <Card label="Memory" className="overflow-hidden">
      <div className="border-b border-border-subtle">
        <MemoryTabs value={tab} counts={data.counts} admin={admin} base={base} />
      </div>
      <div className="flex items-center gap-2 border-b border-border-subtle px-4 py-3 max-md:flex-wrap">
        <label className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md border border-border-default bg-bg-inset px-2 max-lg:h-11 max-md:basis-full">
          <Icon name="search" className="icon icon-sm text-fg-tertiary" />
          <input
            aria-label="Search memory"
            placeholder="Search memory"
            value={query}
            onChange={(event) => setQueryText(event.target.value)}
            className="min-w-0 flex-1 border-0 bg-transparent text-body-sm text-fg-primary outline-none"
          />
        </label>
        <Segmented<MemoryFilter>
          legend="Note filter"
          value={filter}
          onChange={(next) => setQuery("filter", next === "all" ? null : next)}
          options={[
            { id: "all", label: "All" },
            { id: "live", label: "Live" },
            ...(viewer
              ? []
              : [
                  { id: "review" as const, label: "Needs review" },
                  { id: "mine" as const, label: "Mine" },
                ]),
          ]}
        />
        <button type="button" className="ib" aria-label="Filter" title="Filter">
          <Icon name="filter" className="icon icon-sm" />
        </button>
      </div>
      <div className="flex items-center gap-3 border-b border-border-subtle px-4 py-2 text-caption text-fg-secondary max-md:flex-wrap">
        Start-up budget
        <span className="flex-1">
          <ProgressBar
            tone="accent"
            value={(data.budget.tokens / data.budget.limit) * 100}
            label="Start-up budget"
          />
        </span>
        <span className="text-mono-sm text-fg-tertiary max-md:basis-full">
          {(data.budget.tokens / 1000).toFixed(1)}k / {data.budget.limit / 1000}k tok ·{" "}
          {data.budget.notes} / {data.budget.maxNotes} notes
        </span>
      </div>
      {tab === "notes" ? (
        <ul className="min-h-0 overflow-y-auto">
          {notes.map((note) => (
            <NoteRow key={note.id} note={note} admin={admin} base={base} />
          ))}
          {notes.length === 0 ? (
            <li className="px-4 py-10 text-center text-body-sm text-fg-secondary">
              {data.notes.length === 0
                ? "Notes appear when someone saves a snippet or an agent records a decision"
                : "No notes match this filter."}
            </li>
          ) : null}
        </ul>
      ) : (
        <p className="px-4 py-10 text-center text-body-sm text-fg-secondary">
          {tab === "decisions" ? data.counts.decisions : data.counts.recaps} {tab} recorded. The
          list arrives with the memory routes (B-38 wave 2).
        </p>
      )}
    </Card>
  );
}

const COLUMN_X = { caller: 20, center: 280, callee: 540 } as const;

function layoutNodes(nodes: GraphNode[]): (GraphNode & { x: number; y: number; h: number })[] {
  const byColumn = (column: GraphNode["column"]) => nodes.filter((node) => node.column === column);
  return (["caller", "center", "callee"] as const).flatMap((column) => {
    const list = byColumn(column);
    const h = column === "center" ? 56 : 44;
    const gap = list.length > 1 ? 280 / (list.length - 1) : 0;
    return list.map((node, index) => ({
      ...node,
      x: COLUMN_X[column],
      y: list.length === 1 ? 172 - h / 2 : 50 + index * gap,
      h,
    }));
  });
}

function GraphCard({ data, symbol }: { data: MemoryData["graph"]; symbol: string | null }) {
  const [mode, setMode] = useState<"calls" | "refs" | "impact">("calls");
  const placed = layoutNodes(data.nodes);
  const center = placed.find((node) => node.column === "center");
  const name = symbol ?? data.symbol;
  return (
    <Card label="Code graph" className="overflow-hidden">
      <div className="flex flex-wrap items-center gap-3 border-b border-border-subtle px-4 py-3">
        <label className="flex h-8 w-52 items-center gap-2 rounded-md border border-border-default bg-bg-inset px-2 max-lg:h-11 max-md:w-full">
          <Icon name="search" className="icon icon-sm text-fg-tertiary" />
          <input
            aria-label="Symbol"
            defaultValue={name}
            className="min-w-0 flex-1 border-0 bg-transparent text-mono text-fg-primary outline-none"
            onKeyDown={(event) => {
              if (event.key === "Enter") setQuery("symbol", event.currentTarget.value || null);
            }}
          />
          <span className="ring-tag">{data.kind}</span>
        </label>
        <Segmented
          legend="Graph query"
          value={mode}
          onChange={setMode}
          options={[
            { id: "calls", label: "Calls" },
            { id: "refs", label: "Refs" },
            { id: "impact", label: "Impact" },
          ]}
        />
        <span className="grow" />
        <span className="inline-flex h-6 items-center gap-1 rounded-sm border border-dashed border-accent px-2 text-caption text-accent-text">
          <Icon name="branch" className="icon icon-sm" />
          {data.overlay}
        </span>
      </div>
      <div className="bg-bg-inset p-2">
        <svg viewBox="0 0 760 380" className="block h-auto w-full" aria-labelledby="graph-title">
          <title id="graph-title">{`Call graph around ${name}`}</title>
          <defs>
            <marker
              id="arrow"
              viewBox="0 0 8 8"
              refX="7"
              refY="4"
              markerWidth="8"
              markerHeight="8"
              orient="auto"
            >
              <path d="M0 0 8 4 0 8z" fill="var(--fg-tertiary)" />
            </marker>
          </defs>
          <text x={20} y={34} className="graph-eyebrow">
            CALLERS
          </text>
          <text x={540} y={34} className="graph-eyebrow">
            CALLEES
          </text>
          {center
            ? placed
                .filter((node) => node.column !== "center")
                .map((node) => {
                  const fromX = node.column === "caller" ? node.x + 200 : center.x + 200;
                  const fromY =
                    node.column === "caller" ? node.y + node.h / 2 : center.y + center.h / 2;
                  const toX = node.column === "caller" ? center.x : node.x;
                  const toY =
                    node.column === "caller" ? center.y + center.h / 2 : node.y + node.h / 2;
                  const mid = (fromX + toX) / 2;
                  return (
                    <path
                      key={`edge-${node.id}`}
                      className={`graph-edge ${node.hot ? "hot" : ""}`}
                      d={`M${fromX} ${fromY} C${mid} ${fromY} ${mid} ${toY} ${toX} ${toY}`}
                      markerEnd="url(#arrow)"
                    />
                  );
                })
            : null}
          {placed.map((node) => (
            // biome-ignore lint/a11y/useSemanticElements: an SVG node cannot be a <button>
            <g
              key={node.id}
              role="button"
              tabIndex={0}
              aria-label={`${node.name} ${node.path}`}
              className={`graph-node ${node.column === "center" ? "center" : ""} ${node.changed ? "changed" : ""}`}
              onKeyDown={(event) => {
                if (event.key === "Enter") setQuery("symbol", node.name.replace(/\(\)$/, ""));
              }}
              onClick={() => setQuery("symbol", node.name.replace(/\(\)$/, ""))}
            >
              <rect x={node.x} y={node.y} width={200} height={node.h} rx={8} />
              <text x={node.x + 12} y={node.y + (node.h === 56 ? 24 : 19)} className="name">
                {node.name}
              </text>
              <text x={node.x + 12} y={node.y + (node.h === 56 ? 42 : 35)} className="path">
                {node.path}
              </text>
            </g>
          ))}
        </svg>
        <p className="flex gap-4 px-2 pb-1 text-caption text-fg-tertiary">
          <span>— calls</span>
          <span className="text-accent-text">— path in current task</span>
          <span>┅ changed in branch overlay</span>
        </p>
      </div>
      <div className="grid gap-4 border-t border-border-subtle p-4 lg:grid-cols-[1.2fr_0.9fr_1.3fr]">
        <div className="flex flex-col gap-1">
          <p className="flex items-center gap-2 text-h3">
            {name}() <span className="ring-tag">{data.kind}</span>
          </p>
          <p className="text-mono-sm text-fg-tertiary">{data.file}</p>
          <p className="text-body-sm text-fg-secondary">{data.summary}</p>
        </div>
        <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-body-sm">
          <dt className="text-fg-secondary">References</dt>
          <dd className="text-right">{data.references}</dd>
          <dt className="text-fg-secondary">Callers</dt>
          <dd className="text-right">
            {data.nodes.filter((node) => node.column === "caller").length}
          </dd>
          <dt className="text-fg-secondary">Callees</dt>
          <dd className="text-right">
            {data.nodes.filter((node) => node.column === "callee").length}
          </dd>
          <dt className="text-fg-secondary">Impact</dt>
          <dd className="text-right">{data.impact}</dd>
        </dl>
        <div className="flex flex-col gap-2">
          <p className="text-micro uppercase text-fg-tertiary">Touched by</p>
          {data.touchedBy.map((item) => (
            <p key={item.title} className="flex items-center gap-2 text-body-sm">
              <HarnessBadge id={item.harness} short />
              {item.title}
            </p>
          ))}
          <button type="button" className="btn sm self-start">
            Copy as cg.impact query
          </button>
        </div>
      </div>
    </Card>
  );
}

export function MemoryScreen({
  org,
  project,
  view,
  tab,
  filter,
  symbol,
}: {
  org: string;
  project: string;
  view: MemoryView | null;
  tab: MemoryTab;
  filter: MemoryFilter;
  symbol: string | null;
}) {
  const { search } = useLocationState();
  const principal = principalFrom(search);
  const admin = isOwnerOrAdmin(principal.role);
  const memory = useMemory(project);
  const shown: MemoryView = view ?? "split";
  const base = `/o/${org}/p/${project}`;
  return (
    <AppShell
      org={org}
      project={project}
      crumbs={[
        { label: "Acme Labs", to: `/o/${org}` },
        { label: project, to: base },
        { label: "Memory & code graph" },
      ]}
    >
      <div className="flex flex-col gap-4">
        <PageHeader
          title="Memory & code graph"
          sub="Shared by every harness at every depth through the yard-mcp context plane."
          actions={
            <Segmented<MemoryView>
              legend="Memory view"
              value={shown}
              onChange={(next) => setQuery("view", next)}
              options={[
                { id: "memory", label: "Memory" },
                { id: "graph", label: "Code graph" },
                { id: "split", label: "Split" },
              ]}
            />
          }
        />
        {memory.isError ? (
          <Banner onRetry={() => void memory.refetch()}>Couldn't load memory.</Banner>
        ) : null}
        {!memory.data ? (
          <Loading rows={4} height={88} />
        ) : (
          <div
            className={`grid gap-4 ${shown === "split" ? "xl:grid-cols-[440px_minmax(0,1fr)] lg:grid-cols-[380px_minmax(0,1fr)]" : ""}`}
          >
            {shown !== "graph" ? (
              <MemoryCard
                data={memory.data}
                tab={tab}
                filter={filter}
                admin={admin}
                viewer={principal.role === "viewer"}
                base={base}
              />
            ) : null}
            {shown !== "memory" ? <GraphCard data={memory.data.graph} symbol={symbol} /> : null}
          </div>
        )}
      </div>
    </AppShell>
  );
}
