import { type ReactNode, useState } from "react";
import { useOverview } from "../data/DashboardData";
import { greeting, isOwnerOrAdmin, projectTone } from "../data/status";
import type { NeedsYouItem, Overview as OverviewData, ProjectSummary } from "../data/types";
import { formatTokens, formatUsd } from "../data/usage";
import { Link, useLocationState } from "../router/Router";
import { listPath } from "../router/routes";
import { AppShell } from "../shell/AppShell";
import { principalFrom } from "../shell/principal";
import {
  Banner,
  Card,
  CardHead,
  EmptyState,
  HarnessBadge,
  HarnessTile,
  Loading,
  NotionalAmount,
  PageHeader,
  ProgressBar,
  Segmented,
  StatusPill,
  ToneDot,
} from "../ui/primitives";
import { useViewport } from "../ui/responsive";
import { Icon } from "../workspace/icons";

function Stat({
  label,
  value,
  detail,
  valueClass = "",
}: {
  label: string;
  value: ReactNode;
  detail: ReactNode;
  valueClass?: string;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1 p-4">
      <p className="text-micro uppercase text-fg-tertiary">{label}</p>
      <p className={`text-display tabular-nums ${valueClass}`}>{value}</p>
      <p className="text-caption text-fg-tertiary">{detail}</p>
    </div>
  );
}

function StatCard({ data }: { data: OverviewData }) {
  const s = data.stats;
  return (
    <section
      aria-label="Today"
      className="ov-stats grid grid-cols-2 divide-border-subtle rounded-lg border border-border-subtle bg-bg-surface xl:grid-cols-4 xl:divide-x"
    >
      <Stat
        label="Running tasks"
        value={s.runningTasks}
        detail={`across ${s.runningTrees} trees · ${s.harnesses} harnesses`}
      />
      <Stat
        label="Needs you"
        value={s.needsYou}
        valueClass="text-status-waiting"
        detail={s.needsYouDetail}
      />
      <Stat
        label="PRs in review"
        value={s.prsInReview}
        detail={`${s.prsWithEvidence} with full evidence`}
      />
      <Stat
        label="Usage today"
        value={
          <span className="nowrap">
            {formatTokens(s.tokensToday)}{" "}
            {/* Tablet's quarter-width tile says "tok", as in the mockup (§4 b). */}
            <span className="text-h3 text-fg-secondary md:max-lg:hidden">tokens</span>
            <abbr
              title="tokens"
              className="hidden text-h3 text-fg-secondary no-underline md:max-lg:inline"
            >
              tok
            </abbr>
          </span>
        }
        detail={
          <>
            {formatUsd(s.apiUsdToday, "api")} API ·{" "}
            <NotionalAmount value={formatUsd(s.notionalUsdToday, "notional")} /> notional
          </>
        }
      />
    </section>
  );
}

function ProjectCard({ org, project }: { org: string; project: ProjectSummary }) {
  return (
    <Link
      to={`/o/${org}/p/${project.slug}/trees/${project.latestTree ?? "LIN-142"}`}
      className="flex flex-col gap-3 rounded-lg border border-border-subtle bg-bg-surface p-4 text-fg-primary transition-colors duration-fast hover:border-border-strong"
    >
      <span className="flex items-center gap-2">
        <ToneDot tone={projectTone(project)} label={projectTone(project)} />
        <span className="text-h3">{project.name}</span>
        <span className="grow" />
        <HarnessBadge id={project.captain} short />
        <span className="text-caption text-fg-tertiary">captain</span>
      </span>
      <span className="text-body-sm text-fg-secondary">
        {project.repo} · {project.branch} · {project.workspaceKind}
      </span>
      <span className="flex flex-wrap gap-4 text-body-sm text-fg-secondary">
        <span>
          <b className="font-medium text-fg-primary">{project.trees}</b> trees
        </span>
        <span>
          <b className="font-medium text-fg-primary">{project.running}</b> running
        </span>
        <span>
          <b className="font-medium text-fg-primary">{project.needsYou}</b> needs you
        </span>
        <span>
          <b className="font-medium text-fg-primary">{project.prs}</b> PRs
        </span>
      </span>
      <span className="flex items-center gap-2 text-caption text-fg-secondary">
        {formatTokens(project.budget.used)}
        <span className="flex-1">
          <ProgressBar
            tone="accent"
            value={(project.budget.used / project.budget.limit) * 100}
            label={`${project.name} token budget`}
          />
        </span>
        {formatTokens(project.budget.limit)} tokens
      </span>
      <span className="text-caption text-fg-tertiary">
        {formatUsd(project.apiUsd, "api")} API ·{" "}
        <NotionalAmount value={formatUsd(project.notionalUsd, "notional")} /> notional
      </span>
    </Link>
  );
}

function NeedsYouRow({ item, viewer, org }: { item: NeedsYouItem; viewer: boolean; org: string }) {
  if (item.kind === "question") {
    return (
      <li className="flex gap-3 border-b border-border-subtle p-4 last:border-b-0">
        <Icon name="message" className="icon text-status-waiting" />
        <div className="flex min-w-0 flex-col gap-2">
          <Link
            to={`/tasks/${item.taskId}?tab=messages`}
            className="text-body-sm font-medium text-fg-primary"
          >
            {item.text}
          </Link>
          <p className="flex flex-wrap items-center gap-1 text-caption text-fg-tertiary">
            {item.taskTitle} · <HarnessBadge id={item.harness} /> · {item.age}
          </p>
          {viewer ? null : (
            <div className="flex flex-wrap gap-2">
              {item.quickReplies.map((reply) => (
                <button key={reply} type="button" className="btn sm">
                  {reply}
                </button>
              ))}
              <button type="button" className="btn sm ghost">
                Reply…
              </button>
            </div>
          )}
        </div>
      </li>
    );
  }
  if (item.kind === "approval") {
    return (
      <li className="flex gap-3 border-b border-border-subtle p-4 last:border-b-0">
        <Icon name="pr" className="icon text-status-waiting" />
        <div className="flex min-w-0 flex-col gap-2">
          <p className="text-body-sm font-medium">{item.text}</p>
          <p className="text-caption text-fg-tertiary">{item.detail}</p>
          {viewer ? null : (
            <div className="flex gap-2">
              <button
                type="button"
                className="btn sm primary"
                title="Approving asks for a 2FA step-up"
              >
                <Icon name="shield" className="icon icon-sm" />
                Approve
              </button>
              <Link
                to={`${listPath(org, null, "evidence")}?pr=${item.prNumber}`}
                className="btn sm"
              >
                View evidence
              </Link>
            </div>
          )}
        </div>
      </li>
    );
  }
  if (item.kind === "memory") {
    return (
      <li className="flex gap-3 border-b border-border-subtle p-4 last:border-b-0">
        <Icon name="notes" className="icon text-status-waiting" />
        <div className="flex min-w-0 flex-col gap-2">
          <p className="text-body-sm font-medium">{item.text}</p>
          <Link to={`/o/${org}/p/rakuen/memory/review`} className="text-caption text-accent-text">
            Open memory review
          </Link>
        </div>
      </li>
    );
  }
  return (
    <li className="flex gap-3 border-b border-border-subtle p-4 last:border-b-0">
      <Icon name="pause" className="icon text-status-waiting" />
      <p className="text-body-sm font-medium">{item.text}</p>
    </li>
  );
}

const HEALTH = {
  ready: { label: "Ready", tone: "succeeded" },
  "rate-limited": { label: "Rate-limited", tone: "waiting" },
  "no-key": { label: "No API key", tone: "failed" },
} as const;

export function OverviewScreen({ org, project }: { org: string; project: string | null }) {
  const { search } = useLocationState();
  const principal = principalFrom(search);
  const viewer = principal.role === "viewer";
  const admin = isOwnerOrAdmin(principal.role);
  const overview = useOverview(org, project);
  const [filter, setFilter] = useState<"active" | "all" | "archived">("active");
  const phone = useViewport() === "phone";
  const [allProjects, setAllProjects] = useState(false);
  const [allActivity, setAllActivity] = useState(false);
  const data = overview.data;
  const crumbs = project
    ? [
        { label: data?.orgName ?? "Acme Labs", to: `/o/${org}` },
        { label: project },
        { label: "Overview" },
      ]
    : [{ label: data?.orgName ?? "Acme Labs", to: `/o/${org}` }, { label: "Overview" }];
  const visible = (data?.projects ?? []).filter((item) =>
    filter === "archived" ? item.archived : filter === "active" ? !item.archived : true,
  );
  // A phone shows the first three projects and five activity rows (handoff §4 b).
  const projectsShown = phone && !allProjects ? visible.slice(0, 3) : visible;
  const activity = data?.activity ?? [];
  const activityShown = phone && !allActivity ? activity.slice(0, 5) : activity;
  const memberNeeds = (data?.needsYou ?? []).filter((item) => admin || item.kind !== "memory");
  return (
    <AppShell crumbs={crumbs} org={org} project={project ?? undefined}>
      <div className="flex flex-col gap-5">
        <PageHeader
          title={`${greeting(new Date().getHours())}, ${data?.greetingName ?? "Simon"}`}
          sub={
            data
              ? `${data.projects.length} projects · ${data.stats.runningTrees} task trees running · budget resets 00:00 AEDT`
              : "Loading"
          }
          actions={
            viewer ? null : (
              <>
                <button type="button" className="btn">
                  <Icon name="plus" className="icon icon-sm" />
                  New project
                </button>
                <button type="button" className="btn primary">
                  <Icon name="play" className="icon icon-sm" />
                  New task
                </button>
              </>
            )
          }
        />
        {overview.isError ? (
          <Banner onRetry={() => void overview.refetch()}>Couldn't load the overview.</Banner>
        ) : null}
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px] xl:grid-cols-[minmax(0,1fr)_360px]">
          <div className="ov-col flex min-w-0 flex-col gap-5">
            {data ? (
              <StatCard data={data} />
            ) : (
              <div className="ov-stats">
                <Loading rows={1} height={110} />
              </div>
            )}
            <section aria-labelledby="projects-h" className="flex flex-col gap-3">
              <div className="flex items-center gap-3">
                <h2 id="projects-h" className="text-h2">
                  Projects
                </h2>
                <span className="grow" />
                <Segmented
                  legend="Project filter"
                  value={filter}
                  onChange={setFilter}
                  options={[
                    { id: "active", label: "Active" },
                    { id: "all", label: "All" },
                    { id: "archived", label: "Archived" },
                  ]}
                />
              </div>
              {!data ? (
                <Loading rows={2} height={150} />
              ) : data.projects.length === 0 ? (
                <Card>
                  <EmptyState
                    title="No projects yet"
                    body="Connect a repo to start a task tree."
                    action={
                      admin ? (
                        <button type="button" className="btn primary">
                          <Icon name="plus" className="icon icon-sm" />
                          New project
                        </button>
                      ) : null
                    }
                  />
                </Card>
              ) : (
                <div className="grid gap-3 md:grid-cols-2">
                  {projectsShown.map((item) => (
                    <ProjectCard key={item.slug} org={org} project={item} />
                  ))}
                  {visible.length === 0 ? (
                    <p className="text-body-sm text-fg-tertiary">No archived projects.</p>
                  ) : null}
                  {projectsShown.length < visible.length ? (
                    <button type="button" className="btn" onClick={() => setAllProjects(true)}>
                      Show {visible.length - projectsShown.length} more
                    </button>
                  ) : null}
                </div>
              )}
            </section>
            <Card>
              <CardHead
                title="Recent activity"
                right={
                  <span className="inline-flex items-center gap-1-5 text-caption text-status-succeeded">
                    <span className="live-dot" />
                    Live
                  </span>
                }
              />
              <ul>
                {activityShown.map((row) => (
                  <li
                    key={row.id}
                    className="flex items-center gap-3 border-b border-border-subtle px-4 py-3 last:border-b-0"
                  >
                    <HarnessTile id={row.harness} />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate text-body-sm font-medium">{row.title}</span>
                      <span className="truncate text-caption text-fg-tertiary">{row.subline}</span>
                    </span>
                    <StatusPill tone={row.review ? "review" : row.status}>
                      {row.statusLabel}
                    </StatusPill>
                  </li>
                ))}
                {data && data.activity.length === 0 ? (
                  <li className="px-4 py-3 text-caption text-fg-tertiary">No activity yet.</li>
                ) : null}
              </ul>
              {activityShown.length < activity.length ? (
                <button
                  type="button"
                  className="btn ghost m-2 self-start"
                  onClick={() => setAllActivity(true)}
                >
                  View all
                </button>
              ) : null}
            </Card>
          </div>
          <div className="ov-col flex min-w-0 flex-col gap-5">
            <Card id="needs-you" label="Needs you" className="ov-needs">
              <CardHead
                title="Needs you"
                right={<span className="status waiting">{data ? data.stats.needsYou : "…"}</span>}
              />
              <ul>
                {memberNeeds.map((item) => (
                  <NeedsYouRow key={item.id} item={item} viewer={viewer} org={org} />
                ))}
                {data && memberNeeds.length === 0 ? (
                  <li className="px-4 py-3 text-caption text-fg-tertiary">
                    Nothing needs you right now.
                  </li>
                ) : null}
              </ul>
            </Card>
            <div className="ov-pair flex min-w-0 flex-col gap-5">
              <Card>
                <CardHead
                  title="Harnesses"
                  right={<span className="text-caption text-fg-tertiary">running / max</span>}
                />
                <ul>
                  {(data?.harnesses ?? []).map((row) => (
                    <li key={row.harness} className="flex items-center gap-3 px-4 py-2">
                      <HarnessBadge id={row.harness} />
                      <span className="grow" />
                      <StatusPill tone={HEALTH[row.state].tone}>
                        {HEALTH[row.state].label}
                      </StatusPill>
                      <span className="w-14 text-right text-mono text-fg-secondary">
                        {row.running} / {row.max}
                      </span>
                    </li>
                  ))}
                </ul>
              </Card>
              {admin ? (
                <Card>
                  <CardHead
                    title="Integrations"
                    right={<span className="text-caption text-fg-tertiary">Manage</span>}
                  />
                  <div className="grid grid-cols-3 gap-2 p-4 max-md:grid-cols-2">
                    {(data?.integrations ?? []).map((tile) => (
                      <div
                        key={tile.name}
                        className="flex flex-col gap-0-5 rounded-md border border-border-subtle px-3 py-2"
                      >
                        <span className="text-body-sm font-medium">{tile.name}</span>
                        <span
                          className={`text-caption ${tile.warn ? "text-accent-text" : "text-fg-tertiary"}`}
                        >
                          {tile.detail}
                        </span>
                      </div>
                    ))}
                  </div>
                </Card>
              ) : null}
            </div>
          </div>
        </div>
      </div>
    </AppShell>
  );
}
