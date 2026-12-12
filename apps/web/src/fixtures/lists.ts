/**
 * Example data for the task trees list and the evidence index (B-52). The rows
 * are the mockups' (`docs/design/trees.html`, `evidence.html`). LIN-142 is
 * derived from the live tree's fixture, so its row always matches that tree.
 * Times are minutes before `now`, so "38 min ago" stays true whenever the page
 * is opened.
 */

import { statusTone } from "../data/status";
import type {
  EvidenceGroup,
  FlatTask,
  HarnessId,
  NodeBucket,
  TaskStatus,
  TreeListItem,
  TreeSnapshot,
  UsageTotal,
} from "../data/types";
import { sumUsage } from "../data/usage";
import type { DemoState, Role } from "../router/routes";
import { fixtureTaskDetail, fixtureTasks, ROOT_ID, TREE_KEY } from "./acme";

/**
 * Projects a member or viewer is granted in example data. Owners and admins see
 * every project. (No grants exist before sign-in; this only lets the role
 * switch show the gating.)
 */
export const MEMBER_PROJECTS: readonly string[] = ["rakuen", "docs-site"];

export function visibleProjects(role: Role): readonly string[] | null {
  return role === "owner" || role === "admin" ? null : MEMBER_PROJECTS;
}

const PEOPLE = {
  simon: { id: "simon", name: "Simon N." },
  priya: { id: "priya", name: "Priya K." },
  mai: { id: "mai", name: "Mai R." },
} as const;

const MIN = 60_000;

function at(now: number, minutesAgo: number): string {
  return new Date(now - minutesAgo * MIN).toISOString();
}

function usage(tokens: number, api: number | null, notional: number | null): UsageTotal {
  return { tokens, api, notional };
}

/** LIN-142's row, from the same tasks the live tree shows. */
function lin142(state: DemoState, now: number): TreeListItem {
  const tasks = fixtureTasks(state);
  const counts: Partial<Record<NodeBucket, number>> = {};
  for (const task of tasks) {
    const bucket: NodeBucket = statusTone(task);
    counts[bucket] = (counts[bucket] ?? 0) + 1;
  }
  const total = sumUsage(tasks.map((task) => task.usage));
  const waiting = tasks.some((task) => task.status === "waiting");
  const claims = fixtureTaskDetail(state, "task-web")?.claims ?? [];
  const web = tasks.find((task) => task.id === "task-web");
  return {
    treeKey: TREE_KEY,
    rootTaskId: ROOT_ID,
    project: "rakuen",
    title: "Add two-factor sign-in (TOTP + recovery codes)",
    source: { kind: "linear", key: TREE_KEY },
    captainHarness: "claude",
    status: waiting ? "waiting" : "running",
    statusLabel: waiting ? "Needs input" : "Running",
    needsYou: waiting,
    nodeCounts: counts,
    depth: tasks.reduce((max, task) => Math.max(max, task.depth), 0),
    prs: [
      { number: 48, state: "review" },
      { number: 49, state: web?.prNumber === 49 ? "open" : "draft" },
    ],
    criteria: claims.length
      ? { met: claims.filter((claim) => claim.met).length, total: claims.length }
      : null,
    usage: usage(total.tokens, total.api || null, total.notional || null),
    startedBy: PEOPLE.simon,
    startedAt: at(now, 38),
    updatedAt: at(now, 1),
    lastError: null,
  };
}

interface Seed {
  key: string;
  project: string;
  title: string;
  source: TreeListItem["source"];
  captain: HarnessId;
  status: TaskStatus;
  label: string;
  needsYou?: boolean;
  nodes: Partial<Record<NodeBucket, number>>;
  depth: number;
  prs?: TreeListItem["prs"];
  criteria?: TreeListItem["criteria"];
  usage: UsageTotal;
  by: keyof typeof PEOPLE;
  started: number;
  updated: number;
  error?: string;
}

/** The six other active rows in the mockup. */
const ACTIVE: readonly Seed[] = [
  {
    key: "GH-212",
    project: "docs-site",
    title: "Docs: migration guide for v0.4",
    source: { kind: "github", key: "#212" },
    captain: "claude",
    status: "waiting",
    label: "Needs approval",
    needsYou: true,
    nodes: { succeeded: 3, review: 1 },
    depth: 1,
    prs: [{ number: 45, state: "open" }],
    criteria: { met: 3, total: 3 },
    usage: usage(610_000, 1.12, null),
    by: "priya",
    started: 120,
    updated: 12,
  },
  {
    key: "LIN-139",
    project: "yard-runner",
    title: "Rate-limit the public run API",
    source: { kind: "linear", key: "LIN-139" },
    captain: "codex",
    status: "running",
    label: "Running",
    nodes: { running: 2, succeeded: 2, queued: 2 },
    depth: 2,
    usage: usage(820_000, null, 4.1),
    by: "mai",
    started: 60,
    updated: 3,
  },
  {
    key: "LIN-137",
    project: "yard-runner",
    title: "Retry flaky image pulls in the runner",
    source: { kind: "linear", key: "LIN-137" },
    captain: "codex",
    status: "waiting",
    label: "Rate-limited",
    nodes: { waiting: 1, succeeded: 2 },
    depth: 1,
    prs: [{ number: 51, state: "draft" }],
    criteria: { met: 1, total: 2 },
    usage: usage(356_000, null, 1.66),
    by: "simon",
    started: 180,
    updated: 9,
  },
  {
    key: "LIN-140",
    project: "rakuen",
    title: "Token budget roll-up per subtree",
    source: { kind: "linear", key: "LIN-140" },
    captain: "claude",
    status: "running",
    label: "Running",
    nodes: { running: 2, succeeded: 1, queued: 1 },
    depth: 1,
    usage: usage(488_000, 0.71, 1.3),
    by: "simon",
    started: 52,
    updated: 14,
  },
  {
    key: "LIN-133",
    project: "mobile-companion",
    title: "Offline queue for check-ins",
    source: { kind: "linear", key: "LIN-133" },
    captain: "codex",
    status: "running",
    label: "In review",
    nodes: { review: 1, succeeded: 4 },
    depth: 2,
    prs: [{ number: 47, state: "open" }],
    criteria: { met: 4, total: 4 },
    usage: usage(1_070_000, null, 5.2),
    by: "simon",
    started: 300,
    updated: 26,
  },
  {
    key: "T-207",
    project: "rakuen",
    title: "Spike: cua ACP as a second desktop path",
    source: { kind: "dashboard", key: null },
    captain: "claude",
    status: "running",
    label: "Running",
    nodes: { running: 1, queued: 1 },
    depth: 1,
    usage: usage(96_000, 0.29, null),
    by: "mai",
    started: 120,
    updated: 31,
  },
];

const FINISHED_TITLES: readonly [string, string, TaskStatus][] = [
  ["rakuen", "Usage roll-up in the overview stats", "failed"],
  ["rakuen", "Memory review queue: keyboard shortcuts", "succeeded"],
  ["yard-runner", "Cache harness images between runs", "succeeded"],
  ["docs-site", "Docs: quick start for Codex logins", "succeeded"],
  ["rakuen", "Recording pause requests for members", "succeeded"],
  ["mobile-companion", "Push notifications for questions", "succeeded"],
  ["yard-runner", "Kill orphaned workspaces after a crash", "succeeded"],
  ["rakuen", "Code graph: callers panel", "succeeded"],
  ["docs-site", "Fix broken links in the ADR index", "succeeded"],
  ["rakuen", "Evidence gate in CI", "succeeded"],
  ["yard-runner", "Spike: Firecracker workspaces", "cancelled"],
  ["rakuen", "Sign-in lockout copy", "succeeded"],
  ["mobile-companion", "Dark mode for the companion app", "succeeded"],
  ["rakuen", "Harness health card", "succeeded"],
  ["docs-site", "Docs: memory review guide", "succeeded"],
  ["yard-runner", "Budget hand-down to sub-workers", "succeeded"],
  ["rakuen", "Task detail: tools tab", "succeeded"],
  ["rakuen", "Live tree: timeline view", "succeeded"],
  ["mobile-companion", "Retry failed check-in uploads", "failed"],
  ["yard-runner", "Durable scheduler leases", "succeeded"],
  ["rakuen", "Settings: recording and memory", "succeeded"],
  ["docs-site", "Docs: harness credentials page", "cancelled"],
  ["rakuen", "Org switcher in the sidebar", "succeeded"],
  ["yard-runner", "Spike: cua desktop provider", "succeeded"],
];

const CAPTAINS: readonly HarnessId[] = ["claude", "codex", "claude", "codex", "opencode"];
const BY: readonly (keyof typeof PEOPLE)[] = ["simon", "simon", "priya", "mai"];

/** 24 finished trees: the failed one first (4 h ago), the rest spread over the last four weeks. */
function finishedSeeds(): Seed[] {
  return FINISHED_TITLES.map(([project, title, status], index) => {
    const number = 131 - index;
    const updated = index === 0 ? 240 : 360 + index * 26 * 60;
    const nodes = 3 + (index % 5);
    const done = status === "succeeded";
    const prNumber = 44 - index;
    return {
      key: `LIN-${number}`,
      project,
      title,
      source: { kind: "linear", key: `LIN-${number}` },
      captain: CAPTAINS[index % CAPTAINS.length] ?? "claude",
      status,
      label: status === "failed" ? "Failed" : status === "cancelled" ? "Cancelled" : "Done",
      nodes:
        status === "failed"
          ? { succeeded: nodes - 1, failed: 1 }
          : status === "cancelled"
            ? { succeeded: 1, cancelled: nodes - 1 }
            : { succeeded: nodes },
      depth: 1 + (index % 2),
      ...(done && prNumber > 0
        ? {
            prs: [{ number: prNumber, state: "merged" as const }],
            criteria: { met: 2 + (index % 3), total: 2 + (index % 3) },
          }
        : {}),
      usage: usage(
        120_000 + index * 37_000,
        index % 2 === 0 ? 0.4 + index * 0.05 : null,
        index % 2 === 1 ? 0.9 + index * 0.07 : null,
      ),
      by: BY[index % BY.length] ?? "simon",
      started: updated + 90,
      updated,
      ...(index === 0
        ? { error: "pnpm test exited 1 · usage.test.ts" }
        : status === "failed"
          ? { error: "Upload retry test timed out after 60 s" }
          : {}),
    };
  });
}

function fromSeed(seed: Seed, now: number): TreeListItem {
  return {
    treeKey: seed.key,
    rootTaskId: `${seed.key.toLowerCase()}-captain`,
    project: seed.project,
    title: seed.title,
    source: seed.source,
    captainHarness: seed.captain,
    status: seed.status,
    statusLabel: seed.label,
    needsYou: seed.needsYou ?? false,
    nodeCounts: seed.nodes,
    depth: seed.depth,
    prs: seed.prs ?? [],
    criteria: seed.criteria ?? null,
    usage: seed.usage,
    startedBy: PEOPLE[seed.by],
    startedAt: at(now, seed.started),
    updatedAt: at(now, seed.updated),
    lastError: seed.error ?? null,
  };
}

/** Every tree in Acme Labs: 7 active and 24 finished. The empty state has none. */
export function fixtureTreeList(state: DemoState, now: number): TreeListItem[] {
  if (state === "empty") return [];
  return [
    lin142(state, now),
    ...[...ACTIVE, ...finishedSeeds()].map((seed) => fromSeed(seed, now)),
  ];
}

const BUCKET_STATUS: Record<NodeBucket, { status: TaskStatus; label: string; pr?: boolean }> = {
  running: { status: "running", label: "Running" },
  waiting: { status: "waiting", label: "Needs input" },
  review: { status: "running", label: "In review", pr: true },
  succeeded: { status: "succeeded", label: "Done" },
  failed: { status: "failed", label: "Failed" },
  cancelled: { status: "cancelled", label: "Cancelled" },
  queued: { status: "queued", label: "Queued" },
};

/**
 * A small live tree for a list row other than LIN-142, so every row opens a
 * tree: the Captain and one worker per counted node, flat under it.
 */
export function fixtureListTree(row: TreeListItem): TreeSnapshot {
  const rootId = row.rootTaskId;
  const total = row.usage.tokens;
  const workers = Object.entries(row.nodeCounts).flatMap(([bucket, count]) =>
    Array.from({ length: count ?? 0 }, () => bucket as NodeBucket),
  );
  // The Captain is one of the counted nodes: it takes the first.
  const [captainBucket = "running", ...rest] = workers;
  const make = (id: string, bucket: NodeBucket, index: number, captain: boolean): FlatTask => {
    const meta = BUCKET_STATUS[bucket];
    const status = captain && row.lastError ? "failed" : meta.status;
    return {
      id,
      parentId: captain ? null : rootId,
      rootId,
      depth: captain ? 0 : 1,
      title: captain ? `Captain · ${row.project}` : `${row.title}: part ${index}`,
      harness: row.captainHarness,
      role: captain ? "captain" : "worker",
      roleTag: captain ? "Captain" : null,
      status,
      statusLabel: captain && row.lastError ? "Failed" : meta.label,
      turn: status === "queued" ? 0 : 2,
      progress:
        status === "succeeded" ? 100 : status === "queued" || status === "cancelled" ? null : 50,
      usage: {
        tokens: Math.round(total / Math.max(1, workers.length)),
        usd: null,
        kind: row.usage.api ? "api" : "notional",
      },
      prNumber: meta.pr ? (row.prs[0]?.number ?? null) : null,
      lastError: captain ? row.lastError : null,
    };
  };
  return {
    rootId,
    treeKey: row.treeKey,
    title: row.title,
    startedBy: row.startedBy.name,
    startedAgo: "earlier",
    source:
      row.source.kind === "linear"
        ? "Linear"
        : row.source.kind === "github"
          ? "GitHub"
          : "the dashboard",
    budgetTokens: Math.max(1_000_000, total * 2),
    maxDepth: 3,
    tasks: [
      make(rootId, captainBucket, 0, true),
      ...rest.map((bucket, index) => make(`${rootId}-${index + 1}`, bucket, index + 1, false)),
    ],
    events: [],
    captainMessage: null,
  };
}

/* Evidence. Ids shot_31, shot_32, rec_7 and log_12 are the task page's. */

const SHA = (seed: string) =>
  Array.from({ length: 64 }, (_, index) =>
    "0123456789abcdef".charAt((seed.charCodeAt(index % seed.length) * (index + 7)) % 16),
  ).join("");

export function fixtureEvidence(state: DemoState, now: number): EvidenceGroup[] {
  if (state === "empty") return [];
  const pr = state === "pr";
  const claims = fixtureTaskDetail(state, "task-web")?.claims ?? [];
  const ac3 = claims.find((claim) => claim.id === "AC3")?.met ?? false;
  return [
    {
      pr: {
        number: 49,
        title: "Web: two-factor sign-in screens",
        state: pr ? "open" : "draft",
        headSha: "a41c9e2",
        url: "https://github.com/acme-labs/rakuen/pull/49",
      },
      project: "rakuen",
      treeKey: TREE_KEY,
      treeTitle: "Add two-factor sign-in",
      sourceKey: TREE_KEY,
      criteria: claims.map((claim) => ({ id: claim.id, text: claim.text, met: claim.met })),
      items: [
        {
          id: "shot_31",
          kind: "screenshot",
          label: "totp-step",
          taskId: "task-web",
          taskTitle: "Web: 2FA screens",
          taskHarness: "cursor",
          commitSha: "a41c9e2",
          stale: false,
          behind: null,
          claims: [{ id: "AC1", met: true }],
          createdAt: at(now, 24),
          createdBy: "worker",
          sha256: SHA("shot_31"),
          screenshot: { width: 1440, height: 900, format: "PNG" },
          sketch: "form",
        },
        {
          id: "shot_32",
          kind: "screenshot",
          label: "totp-error-state",
          taskId: "task-web",
          taskTitle: "Web: 2FA screens",
          taskHarness: "cursor",
          commitSha: "a41c9e2",
          stale: false,
          behind: null,
          claims: [{ id: "AC2", met: true }],
          createdAt: at(now, 22),
          createdBy: "worker",
          sha256: SHA("shot_32"),
          screenshot: { width: 1440, height: 900, format: "PNG" },
          sketch: "form-error",
        },
        {
          id: "rec_7",
          kind: "recording",
          label: "recovery-code-flow",
          taskId: "task-web",
          taskTitle: "Web: 2FA screens",
          taskHarness: "cursor",
          commitSha: "a41c9e2",
          stale: false,
          behind: null,
          claims: [{ id: "AC3", met: ac3 }],
          createdAt: at(now, 18),
          createdBy: "worker",
          sha256: SHA("rec_7"),
          recording: { durationSec: 42, format: "WebM" },
          sketch: "form",
        },
        {
          id: "log_12",
          kind: "test-log",
          label: "Playwright run",
          taskId: "task-web",
          taskTitle: "Web: 2FA screens",
          taskHarness: "cursor",
          commitSha: "a41c9e2",
          stale: false,
          behind: null,
          claims: [
            { id: "AC1", met: true },
            { id: "AC2", met: true },
          ],
          createdAt: at(now, 15),
          createdBy: "worker",
          sha256: SHA("log_12"),
          testLog: {
            passed: pr ? 5 : 4,
            failed: 0,
            pending: pr ? 0 : 1,
            file: "two-factor.spec.ts",
          },
        },
        {
          id: "trace_4",
          kind: "trace",
          label: "playwright-trace",
          taskId: "task-evidence",
          taskTitle: "Evidence: Playwright run on desktop",
          taskHarness: "claude",
          commitSha: "a41c9e2",
          stale: false,
          behind: null,
          claims: [],
          createdAt: at(now, 14),
          createdBy: "worker",
          sha256: SHA("trace_4"),
          other: { headline: "trace.zip", detail: "Playwright trace · 3.1 MB" },
        },
      ],
    },
    {
      pr: {
        number: 45,
        title: "Docs: migration guide for v0.4",
        state: "open",
        headSha: "5be07d1",
        url: "https://github.com/acme-labs/docs-site/pull/45",
      },
      project: "docs-site",
      treeKey: "GH-212",
      treeTitle: "Docs: migration guide for v0.4",
      sourceKey: "#212",
      criteria: [
        { id: "AC1", text: "Guide renders at desktop width", met: true },
        { id: "AC2", text: "Guide renders on a phone", met: true },
        { id: "AC3", text: "No broken links", met: true },
      ],
      items: [
        {
          id: "shot_40",
          kind: "screenshot",
          label: "guide-desktop",
          taskId: "gh-212-captain-1",
          taskTitle: "Docs: migration guide for v0.4: part 1",
          taskHarness: "claude",
          commitSha: "5be07d1",
          stale: false,
          behind: null,
          claims: [{ id: "AC1", met: true }],
          createdAt: at(now, 70),
          createdBy: "worker",
          sha256: SHA("shot_40"),
          screenshot: { width: 1440, height: 900, format: "PNG" },
          sketch: "doc",
        },
        {
          id: "shot_41",
          kind: "screenshot",
          label: "guide-mobile",
          taskId: "gh-212-captain-1",
          taskTitle: "Docs: migration guide for v0.4: part 1",
          taskHarness: "claude",
          commitSha: "5be07d1",
          stale: false,
          behind: null,
          claims: [{ id: "AC2", met: true }],
          createdAt: at(now, 68),
          createdBy: "worker",
          sha256: SHA("shot_41"),
          screenshot: { width: 390, height: 844, format: "PNG" },
          sketch: "phone",
        },
        {
          id: "log_15",
          kind: "test-log",
          label: "Link check",
          taskId: "gh-212-captain-2",
          taskTitle: "Docs: migration guide for v0.4: part 2",
          taskHarness: "claude",
          commitSha: "5be07d1",
          stale: false,
          behind: null,
          claims: [{ id: "AC3", met: true }],
          createdAt: at(now, 64),
          createdBy: "verifier",
          sha256: SHA("log_15"),
          testLog: { passed: 212, failed: 0, pending: 0, file: "link check" },
        },
      ],
    },
    {
      pr: {
        number: 48,
        title: "API: two-factor endpoints",
        state: "review",
        headSha: "7d20b4e",
        url: "https://github.com/acme-labs/rakuen/pull/48",
      },
      project: "rakuen",
      treeKey: TREE_KEY,
      treeTitle: "Add two-factor sign-in",
      sourceKey: TREE_KEY,
      criteria: [
        { id: "AC1", text: "Valid code returns a session", met: true },
        { id: "AC2", text: "Wrong code counts an attempt", met: true },
        { id: "AC3", text: "Five wrong codes lock the account for 15 minutes", met: true },
      ],
      items: [
        {
          id: "log_9",
          kind: "test-log",
          label: "API tests",
          taskId: "task-tests",
          taskTitle: "Tests: lockout and attempt caps",
          taskHarness: "gemini",
          commitSha: "7d20b4e",
          stale: false,
          behind: null,
          claims: [
            { id: "AC1", met: true },
            { id: "AC2", met: true },
          ],
          createdAt: at(now, 130),
          createdBy: "worker",
          sha256: SHA("log_9"),
          testLog: { passed: 18, failed: 0, pending: 0, file: "totp.test.ts" },
        },
        {
          id: "cov_3",
          kind: "coverage",
          label: "Coverage",
          taskId: "task-tests",
          taskTitle: "Tests: lockout and attempt caps",
          taskHarness: "gemini",
          commitSha: "7d20b4e",
          stale: false,
          behind: null,
          claims: [],
          createdAt: at(now, 128),
          createdBy: "worker",
          sha256: SHA("cov_3"),
          other: { headline: "87.4%", detail: "lines · auth/totp" },
        },
        {
          id: "log_8",
          kind: "test-log",
          label: "Rate-limit tests",
          taskId: "task-api",
          taskTitle: "API: two-factor endpoints",
          taskHarness: "codex",
          commitSha: "9f1c0d2",
          stale: true,
          behind: 2,
          claims: [{ id: "AC3", met: true }],
          createdAt: at(now, 150),
          createdBy: "worker",
          sha256: SHA("log_8"),
          testLog: { passed: 6, failed: 0, pending: 0, file: "rate-limit.test.ts" },
        },
      ],
    },
    {
      pr: null,
      project: "yard-runner",
      treeKey: "LIN-139",
      treeTitle: "Rate-limit the public run API",
      sourceKey: "LIN-139",
      criteria: [
        { id: "AC1", text: "Over the limit returns 429", met: false },
        { id: "AC2", text: "Retry-After header is set", met: false },
      ],
      items: [
        {
          id: "log_14",
          kind: "test-log",
          label: "Rate-limit tests",
          taskId: "lin-139-captain-1",
          taskTitle: "Rate-limit the public run API: part 1",
          taskHarness: "codex",
          commitSha: "c81e4f0",
          stale: false,
          behind: null,
          claims: [],
          createdAt: at(now, 6),
          createdBy: "worker",
          sha256: SHA("log_14"),
          testLog: { passed: 9, failed: 2, pending: 0, file: "ratelimit.test.ts" },
        },
        {
          id: "rec_9",
          kind: "recording",
          label: "429-response",
          taskId: "lin-139-captain-1",
          taskTitle: "Rate-limit the public run API: part 1",
          taskHarness: "codex",
          commitSha: "c81e4f0",
          stale: false,
          behind: null,
          claims: [],
          createdAt: at(now, 5),
          createdBy: "worker",
          sha256: SHA("rec_9"),
          recording: { durationSec: 75, format: "WebM" },
          sketch: "doc-error",
        },
      ],
    },
  ];
}
