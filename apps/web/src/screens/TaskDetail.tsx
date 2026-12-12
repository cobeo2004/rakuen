import { useState } from "react";
import { useTaskDetail } from "../data/DashboardData";
import { statusTone } from "../data/status";
import { treeRowHref } from "../data/treeAnchor";
import type { EvidenceItem, LogLine, PullRequest, TaskDetail } from "../data/types";
import { formatTokens } from "../data/usage";
import { Link, setQuery, useLocationState } from "../router/Router";
import { listPath, type TaskTab } from "../router/routes";
import { AppShell } from "../shell/AppShell";
import { principalFrom } from "../shell/principal";
import {
  Banner,
  Card,
  CardHead,
  HARNESS_LABEL,
  HarnessBadge,
  Loading,
  Segmented,
  StatusPill,
  UsageCell,
} from "../ui/primitives";
import { OverflowMenu, useScrollRow, useViewport } from "../ui/responsive";
import { Icon, type IconName } from "../workspace/icons";
import { NotFoundScreen } from "./NotFound";

function LogStream({ lines, filter }: { lines: LogLine[]; filter: string }) {
  const needle = filter.trim().toLowerCase();
  const shown = needle
    ? lines.filter((line) => `${line.tool ?? ""}${line.message}`.toLowerCase().includes(needle))
    : lines;
  return (
    <div
      role="log"
      aria-live="off"
      aria-label="Log stream"
      // biome-ignore lint/a11y/noNoninteractiveTabindex: the log is a scrollable region (handoff §6)
      tabIndex={0}
      className="log-stream h-[440px] overflow-y-auto bg-bg-inset py-2"
    >
      {shown.map((line) =>
        line.kind === "diff" ? (
          <div
            key={`diff-${line.message}`}
            className="mx-4 my-1 ml-16 rounded-sm border border-border-subtle bg-bg-surface px-3 py-1 text-mono text-fg-secondary"
          >
            <span className="text-status-succeeded">
              {line.message.split(" ").slice(0, 2).join(" ")}
            </span>{" "}
            <span className="text-status-failed">
              {line.message.split(" ").slice(2, 4).join(" ")}
            </span>{" "}
            {line.message.split(" ").slice(4).join(" ")}
          </div>
        ) : (
          <div key={line.n} className={`log-line log-${line.kind}`}>
            <span className="n">{line.n}</span>
            <span className="t">{line.time}</span>
            <span className="k">{line.kind}</span>
            <span className="m">
              {line.tool ? <span className="tool">{line.tool}</span> : null}
              {line.message}
            </span>
          </div>
        ),
      )}
      {shown.length === 0 ? (
        <p className="px-4 text-caption text-fg-tertiary">No lines match.</p>
      ) : null}
    </div>
  );
}

function Composer({ detail, viewer }: { detail: TaskDetail; viewer: boolean }) {
  const [draft, setDraft] = useState("");
  const [queued, setQueued] = useState<string | null>(null);
  if (viewer) {
    return (
      <div className="chat-ro m-4">
        <Icon name="lock" className="icon icon-sm" />
        <span>Read-only: viewers can read this task but can't message the worker.</span>
      </div>
    );
  }
  const harness = HARNESS_LABEL[detail.task.harness].full;
  return (
    <div className="flex flex-col gap-2 border-t border-border-subtle p-4">
      {queued ? (
        <p className="notice" role="status">
          Queued for the next turn: "{queued}" (example data, not sent).
        </p>
      ) : null}
      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (draft.trim()) {
            setQueued(draft.trim());
            setDraft("");
          }
        }}
      >
        <input
          className="field sm flex-1"
          aria-label="Message this worker"
          placeholder="Message this worker… (queues for next turn)"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
        />
        <button
          type="button"
          className="btn"
          disabled={!detail.canSteer}
          title={
            detail.canSteer
              ? "Interrupt the turn with this message"
              : `${harness} can't be steered mid-turn`
          }
        >
          Steer now
        </button>
        <button type="submit" className="btn primary">
          Queue
        </button>
      </form>
    </div>
  );
}

function DesktopPane({
  detail,
  mode,
  viewer,
}: {
  detail: TaskDetail;
  mode: "view" | "control";
  viewer: boolean;
}) {
  const control = mode === "control" && !viewer;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-3 border-b border-border-subtle px-4 py-2">
        {viewer ? null : (
          <Segmented
            legend="Desktop mode"
            value={mode}
            onChange={(next) => setQuery("mode", next === "view" ? null : next)}
            options={[
              { id: "view", label: "View" },
              { id: "control", label: "Control" },
            ]}
          />
        )}
        <span className="inline-flex items-center gap-2 text-body-sm">
          {control ? (
            <>
              <span className="avatar">SN</span>
              <b>You have control</b>
            </>
          ) : (
            <>
              <HarnessBadge id={detail.task.harness} />
              <b>Agent driving</b>
            </>
          )}
        </span>
        <span className="grow" />
        <span
          className="text-mono-sm text-fg-tertiary"
          title="Round-trip input latency · frame rate · stream 1280×800"
        >
          38 ms · 24 fps
        </span>
        {viewer ? null : control ? (
          <>
            <button type="button" className="btn sm">
              Release control
            </button>
            <button type="button" className="btn sm primary">
              Hand back to agent
            </button>
          </>
        ) : (
          <button type="button" className="btn sm primary" title="Live desktop control is B-40">
            Take control
          </button>
        )}
      </div>
      <div className="flex flex-1 items-center justify-center bg-bg-inset p-4">
        <div className={`thumb w-full max-w-3xl ${control ? "control" : ""}`}>
          <div className="chrome" />
          <div className="sketch" />
          <span className="tag top-4 left-4">
            {control
              ? "Keyboard + mouse captured · Ctrl Alt Esc to release"
              : "View only · your input isn't sent"}
          </span>
          <span className="tag right-4 bottom-4">{detail.workspaceName} · static frame</span>
        </div>
      </div>
      <p
        className={`border-t border-border-subtle px-4 py-3 text-caption text-fg-secondary ${control ? "tint-waiting" : ""}`}
      >
        {control
          ? "Agent paused at turn 5 after read RecoveryStep.tsx. On hand-back it resumes with a summary of your session: 3 clicks, 14 keystrokes, 1 URL change."
          : "Taking control pauses the agent at its next safe point (between tool calls). Owners and admins can take any tree; members only trees they started; viewers watch."}
      </p>
    </div>
  );
}

function PRCard({ pr }: { pr: PullRequest | null }) {
  const state = pr
    ? pr.state === "draft"
      ? { label: "Draft", tone: "cancelled" as const }
      : pr.state === "open"
        ? { label: "Open", tone: "succeeded" as const }
        : { label: "Merged", tone: "review" as const }
    : null;
  return (
    <Card label="Linked pull request">
      <CardHead
        title="Linked pull request"
        icon="pr"
        right={
          pr ? (
            <a
              href={pr.url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-caption text-accent-text"
            >
              GitHub
              <Icon name="external" className="icon icon-sm" />
            </a>
          ) : null
        }
      />
      {pr && state ? (
        <div className="flex flex-col gap-3 p-4">
          <p className="flex items-center gap-2 text-body-sm">
            <StatusPill tone={state.tone}>{state.label}</StatusPill>
            <a
              href={pr.url}
              target="_blank"
              rel="noreferrer"
              className="font-medium text-fg-primary hover:underline"
            >
              #{pr.number} {pr.title}
            </a>
          </p>
          <p className="text-mono-sm text-fg-tertiary">
            {pr.head} → {pr.base} <span className="text-status-succeeded">+{pr.additions}</span>{" "}
            <span className="text-status-failed">−{pr.deletions}</span> · {pr.files} files
          </p>
          <ul className="flex flex-col gap-2">
            {pr.checks.map((check) => (
              <li key={check.name} className="flex items-center gap-2 text-body-sm">
                <Icon
                  name={
                    check.state === "passed" ? "check" : check.state === "failed" ? "x" : "clock"
                  }
                  className={`icon icon-sm ${check.state === "passed" ? "text-status-succeeded" : check.state === "failed" ? "text-status-failed" : "text-status-waiting"}`}
                />
                <span className="flex-1">{check.name}</span>
                <span
                  className={`text-caption ${check.state === "pending" ? "text-status-waiting" : "text-fg-tertiary"}`}
                >
                  {check.detail}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="p-4 text-body-sm text-fg-secondary">No pull request yet.</p>
      )}
    </Card>
  );
}

const EVIDENCE_ICON: Record<EvidenceItem["kind"], IconName> = {
  desktop: "monitor",
  screenshot: "camera",
  recording: "record",
  "test-log": "terminal",
};

function EvidenceThumb({ item }: { item: EvidenceItem }) {
  return (
    <figure className="flex flex-col gap-1-5">
      <div className={`thumb ${item.kind === "desktop" ? "live" : ""}`}>
        {item.kind === "test-log" ? (
          <div className="flex h-full flex-col justify-center gap-1 p-3 text-mono-sm">
            <span className="text-status-succeeded">✓ {item.passed ?? 0} passed</span>
            <span className={item.failed ? "text-status-failed" : "text-fg-tertiary"}>
              {item.failed ?? 0} failed
            </span>
          </div>
        ) : (
          <>
            <div className="chrome" />
            <div className="sketch" />
          </>
        )}
        {item.kind === "desktop" ? (
          <span className="tag top-2 left-2">
            <span className="live-dot" />
            LIVE
          </span>
        ) : null}
        {item.kind === "recording" ? (
          <>
            <span className="tag right-2 bottom-2">{item.duration}</span>
            <span className="absolute inset-0 grid place-items-center">
              <span className="grid h-7 w-7 place-items-center rounded-full bg-scrim">
                <Icon name="play" className="icon icon-sm text-fg-primary" />
              </span>
            </span>
          </>
        ) : null}
        {item.stale ? <span className="tag stale top-2 right-2">Stale · re-capture</span> : null}
      </div>
      <figcaption className="flex items-center gap-1-5 text-body-sm">
        <Icon name={EVIDENCE_ICON[item.kind]} className="icon icon-sm text-fg-secondary" />
        <span className="truncate font-medium">{item.label}</span>
        <span className="grow" />
        <span className="text-mono-sm text-fg-tertiary">
          {item.kind === "desktop" ? "agent" : item.id}
        </span>
      </figcaption>
    </figure>
  );
}

function EvidenceCard({
  detail,
  org,
  project,
}: {
  detail: TaskDetail;
  org: string;
  project: string;
}) {
  return (
    <Card label="Evidence">
      <CardHead
        title="Evidence"
        icon="image"
        right={
          <span className="inline-flex items-center gap-2">
            <span className="text-mono-sm text-fg-tertiary">on {detail.commit}</span>
            <Link
              to={`${listPath(org, project, "evidence")}?task=${encodeURIComponent(detail.task.id)}`}
              className="btn sm ghost"
            >
              See all
            </Link>
          </span>
        }
      />
      {detail.evidence.length === 0 ? (
        <p className="p-4 text-body-sm text-fg-secondary">
          No evidence yet. Workers attach screenshots, recordings and test logs as they go.
        </p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 p-4">
            {detail.evidence.map((item) => (
              <EvidenceThumb key={item.id} item={item} />
            ))}
          </div>
          <div className="flex flex-col gap-2 border-t border-border-subtle p-4">
            <p className="text-micro uppercase text-fg-tertiary">Acceptance criteria → evidence</p>
            <ul className="flex flex-col gap-2">
              {detail.claims.map((claim) => (
                <li
                  key={claim.id}
                  className="grid grid-cols-[36px_minmax(0,1fr)_auto] items-center gap-2 text-body-sm"
                >
                  <span className="text-mono-sm text-fg-tertiary">{claim.id}</span>
                  <span>{claim.text}</span>
                  <span className="inline-flex items-center gap-1-5 text-mono-sm text-fg-tertiary">
                    {claim.evidence}
                    <Icon
                      name={claim.met ? "check" : "clock"}
                      className={`icon icon-sm ${claim.met ? "text-status-succeeded" : "text-status-waiting"}`}
                    />
                    <span className="sr-only">{claim.met ? "met" : "pending"}</span>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </>
      )}
    </Card>
  );
}

export function TaskDetailScreen({
  org,
  project,
  taskId,
  tab,
  mode,
}: {
  org: string;
  project: string;
  taskId: string;
  tab: TaskTab;
  mode: "view" | "control";
}) {
  const { search } = useLocationState();
  const principal = principalFrom(search);
  const viewer = principal.role === "viewer";
  const query = useTaskDetail(taskId);
  const [filter, setFilter] = useState("");
  const [following, setFollowing] = useState(true);
  // Phone header: Open workspace is the primary action (§4 d).
  const phone = useViewport() === "phone";
  if (query.isSuccess && query.data === null) return <NotFoundScreen path={`tasks/${taskId}`} />;
  const detail = query.data ?? null;
  const task = detail?.task;
  const lines = detail?.log ?? [];
  const paneLines =
    tab === "tools"
      ? lines.filter((line) => line.kind === "tool")
      : tab === "errors"
        ? lines.filter((line) => line.kind === "error" || line.kind === "warn")
        : tab === "files"
          ? lines.filter((line) => line.kind === "diff")
          : lines;
  const base = `/o/${org}/p/${project}`;
  return (
    <AppShell
      org={org}
      project={project}
      crumbs={[
        { label: "Acme Labs", to: `/o/${org}` },
        { label: project, to: base },
        {
          label: detail?.treeKey ?? "LIN-142",
          to: `${base}/trees/${detail?.treeKey ?? "LIN-142"}`,
        },
        { label: task?.title ?? "Task" },
      ]}
    >
      {!detail || !task ? (
        <Loading rows={18} height={18} />
      ) : (
        <div className="flex h-full min-h-0 flex-col gap-4">
          <header className="page-head">
            <div className="t">
              <p className="flex flex-wrap items-center gap-2 text-caption text-fg-tertiary">
                <HarnessBadge id={task.harness} />
                <StatusPill tone={mode === "control" && !viewer ? "waiting" : statusTone(task)}>
                  {mode === "control" && !viewer
                    ? "Paused · human control"
                    : task.status === "running" && task.prNumber === null
                      ? `${task.statusLabel} · turn ${task.turn}`
                      : task.statusLabel}
                </StatusPill>
                {task.role === "captain" ? "Captain" : "Worker"} · depth {task.depth}
              </p>
              <h1 className="text-h1">{task.title}</h1>
              <div className="meta-grid flex flex-wrap items-center gap-x-3 gap-y-1 text-caption text-fg-tertiary">
                <span className="inline-flex items-center gap-1 text-mono">
                  <span className="meta-k text-micro uppercase">Branch</span>
                  <span className="inline-flex items-center gap-1">
                    <Icon name="branch" className="icon icon-sm" />
                    {detail.branch}
                  </span>
                </span>
                <span className="inline-flex items-center gap-1 text-mono">
                  <span className="meta-k text-micro uppercase">Workspace</span>
                  <span className="inline-flex items-center gap-1">
                    <Icon name="monitor" className="icon icon-sm" />
                    {detail.workspaceName} <span className="text-caption">desktop</span>
                  </span>
                </span>
                {detail.parent ? (
                  <span>
                    <span className="meta-k text-micro uppercase">Parent</span>
                    <span>
                      <span className="max-md:hidden">parent </span>
                      <Link
                        to={treeRowHref(base, detail.treeKey, task.id)}
                        className="text-accent-text"
                      >
                        {detail.parent.title}
                      </Link>
                    </span>
                  </span>
                ) : null}
                <span>
                  <span className="meta-k text-micro uppercase">Elapsed</span>
                  <span>{detail.elapsed}</span>
                </span>
                <span>
                  <span className="meta-k text-micro uppercase">Usage</span>
                  <UsageCell usage={task.usage} />
                </span>
                <span>
                  <span className="meta-k text-micro uppercase">Budget</span>
                  <span>
                    <span className="max-md:hidden">budget </span>
                    {formatTokens(detail.budgetTokens)} tokens
                  </span>
                </span>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Link
                to={`${base}/tasks/${task.id}/workspace`}
                className={phone ? "btn primary" : "btn"}
              >
                <Icon name="layout" className="icon icon-sm" />
                Open workspace
              </Link>
              <button type="button" className="btn max-md:hidden" title="Pop-out desktop is B-40">
                <Icon name="external" className="icon icon-sm" />
                Pop out desktop
              </button>
              {viewer ? null : (
                <>
                  <button type="button" className="btn max-md:hidden">
                    <Icon name="pause" className="icon icon-sm" />
                    Pause
                  </button>
                  <button type="button" className="btn danger max-md:hidden">
                    <Icon name="stop" className="icon icon-sm" />
                    Stop
                  </button>
                </>
              )}
              <OverflowMenu
                label="More task actions"
                className="md:hidden"
                actions={[
                  {
                    id: "popout",
                    label: "Pop out desktop",
                    icon: "external",
                    disabledTitle: "Pop-out desktop is B-40",
                  },
                  ...(viewer
                    ? []
                    : [
                        { id: "pause", label: "Pause", icon: "pause" as const },
                        { id: "stop", label: "Stop", icon: "stop" as const, danger: true },
                      ]),
                ]}
              />
            </div>
          </header>
          {query.isError ? (
            <Banner onRetry={() => void query.refetch()}>Couldn't load this task.</Banner>
          ) : null}
          <div className="grid min-h-0 flex-1 gap-4 xl:grid-cols-[minmax(0,1fr)_400px]">
            <Card label="Task activity" className="task-activity overflow-hidden">
              <div className="border-b border-border-subtle">
                <TabsRow
                  tab={tab}
                  counts={detail.counts}
                  onChange={(next) => setQuery("tab", next === "log" ? null : next)}
                />
              </div>
              {tab === "desktop" ? (
                <DesktopPane detail={detail} mode={mode} viewer={viewer} />
              ) : tab === "messages" ? (
                <div className="flex min-h-0 flex-1 flex-col gap-3 bg-bg-inset p-4">
                  {detail.question ? (
                    <div className="rounded-md border border-status-waiting p-3 tint-waiting">
                      <p className="text-caption text-status-waiting">
                        {HARNESS_LABEL[task.harness].full} asks · needs input
                      </p>
                      <p className="text-body">{detail.question}</p>
                    </div>
                  ) : (
                    <p className="text-body-sm text-fg-secondary">
                      The chat projection comes from /api/tasks/:id/chat. Open the workspace for the
                      live conversation.
                    </p>
                  )}
                </div>
              ) : (
                <>
                  <div className="flex items-center gap-3 border-b border-border-subtle px-4 py-2">
                    <label className="flex h-7 w-56 min-w-0 items-center max-md:h-11 max-md:flex-1 gap-2 rounded-sm border border-border-default bg-bg-inset px-2">
                      <Icon name="filter" className="icon icon-sm text-fg-tertiary" />
                      <input
                        aria-label="Filter log"
                        placeholder="Filter log"
                        className="min-w-0 flex-1 border-0 bg-transparent text-body-sm text-fg-primary outline-none"
                        value={filter}
                        onChange={(event) => setFilter(event.target.value)}
                      />
                    </label>
                    <span className="grow max-md:hidden" />
                    <span className="text-caption text-fg-tertiary max-md:hidden">
                      stream-json · seq {detail.seq.toLocaleString("en-US")}
                    </span>
                    <button
                      type="button"
                      aria-pressed={following}
                      className={`btn sm follow${following ? " on" : ""}`}
                      onClick={() => setFollowing((value) => !value)}
                    >
                      {following ? "Following" : "Paused"}
                    </button>
                  </div>
                  <LogStream lines={paneLines} filter={filter} />
                </>
              )}
              {tab === "desktop" ? null : <Composer detail={detail} viewer={viewer} />}
            </Card>
            <div className="detail-side flex min-w-0 flex-col gap-4">
              <PRCard pr={detail.pr} />
              <EvidenceCard detail={detail} org={org} project={project} />
            </div>
          </div>
        </div>
      )}
    </AppShell>
  );
}

function TabsRow({
  tab,
  counts,
  onChange,
}: {
  tab: TaskTab;
  counts: TaskDetail["counts"];
  onChange: (next: TaskTab) => void;
}) {
  const tabs: { id: TaskTab; label: string; count?: number; unit?: string; dot?: boolean }[] = [
    { id: "log", label: "Log", count: counts.log, unit: "lines" },
    { id: "desktop", label: "Desktop", dot: true },
    { id: "tools", label: "Tool calls", count: counts.tools },
    { id: "messages", label: "Messages", count: counts.messages },
    { id: "errors", label: "Errors", count: counts.errors },
    { id: "files", label: "Files changed", count: counts.files },
  ];
  const scrollRow = useScrollRow(tab);
  return (
    <div
      ref={scrollRow}
      role="tablist"
      aria-label="Task activity"
      className="hscroll tabs-pad items-center gap-5 px-4"
    >
      {tabs.map((item) => (
        <button
          key={item.id}
          type="button"
          role="tab"
          aria-selected={tab === item.id}
          aria-label={
            item.count !== undefined
              ? `${item.label}, ${item.count}${item.unit ? ` ${item.unit}` : ""}`
              : item.label
          }
          className="tab-btn"
          onClick={() => onChange(item.id)}
          onKeyDown={(event) => {
            const index = tabs.findIndex((entry) => entry.id === tab);
            const next =
              event.key === "ArrowRight"
                ? tabs[(index + 1) % tabs.length]
                : event.key === "ArrowLeft"
                  ? tabs[(index - 1 + tabs.length) % tabs.length]
                  : undefined;
            if (next) {
              event.preventDefault();
              onChange(next.id);
            }
          }}
        >
          {item.label}
          {item.count !== undefined ? <span className="c">{item.count}</span> : null}
          {item.dot ? <span className="tone-dot tone-succeeded" /> : null}
        </button>
      ))}
    </div>
  );
}
