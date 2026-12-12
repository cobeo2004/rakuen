/**
 * Example data for the dashboard, copied from the design pass 5 mockups.
 * "Acme Labs", "Simon N." and simon@example.com are fixture people, not real
 * ones. Nothing here is a credential or a real transcript.
 */

import type {
  FlatTask,
  HarnessId,
  Me,
  MemoryData,
  Overview,
  RecordingSettings,
  ReviewData,
  TaskDetail,
  TreeEvent,
  TreeSnapshot,
} from "../data/types";
import type { DemoState } from "../router/routes";

export const ROOT_ID = "task-captain";
export const TREE_KEY = "LIN-142";
const PROJECT_ID = "rakuen";

export function fixtureMe(): Me {
  return {
    user: { id: "simon", name: "Simon N.", email: "simon@example.com", initials: "SN" },
    orgs: [
      { id: "org-acme", slug: "acme-labs", name: "Acme Labs", role: "owner", initials: "AL" },
      { id: "org-side", slug: "side-studio", name: "Side Studio", role: "member", initials: "SS" },
    ],
    twoFactor: true,
  };
}

type TaskSeed = Omit<FlatTask, "rootId" | "lastError" | "prNumber" | "roleTag"> &
  Partial<Pick<FlatTask, "prNumber" | "lastError" | "roleTag">>;

function task(seed: TaskSeed): FlatTask {
  return {
    rootId: ROOT_ID,
    roleTag: null,
    prNumber: null,
    lastError: null,
    ...seed,
  };
}

export function fixtureTasks(state: DemoState): FlatTask[] {
  const captain = task({
    id: ROOT_ID,
    parentId: null,
    depth: 0,
    title: "Captain · rakuen",
    harness: "claude",
    role: "captain",
    roleTag: "Captain",
    status: "running",
    statusLabel: state === "empty" ? "Planning" : "Orchestrating",
    turn: state === "empty" ? 1 : 6,
    progress: state === "empty" ? null : 57,
    usage: {
      tokens: state === "empty" ? 8_400 : 212_000,
      usd: state === "empty" ? 0.07 : 1.84,
      kind: "notional",
    },
  });
  if (state === "empty") return [captain];
  const waiting = state === "waiting";
  const pr = state === "pr";
  return [
    captain,
    task({
      id: "task-api",
      parentId: ROOT_ID,
      depth: 1,
      title: "API: two-factor endpoints",
      harness: "codex",
      role: "worker",
      status: "running",
      statusLabel: "PR #48",
      turn: 4,
      progress: 90,
      usage: { tokens: 148_000, usd: 1.21, kind: "notional" },
      prNumber: 48,
    }),
    task({
      id: "task-db",
      parentId: "task-api",
      depth: 2,
      title: "DB migration: two_factor table",
      harness: "codex",
      role: "worker",
      status: "succeeded",
      statusLabel: "Done",
      turn: 2,
      progress: 100,
      usage: { tokens: 41_000, usd: 0.38, kind: "notional" },
    }),
    task({
      id: "task-tests",
      parentId: "task-api",
      depth: 2,
      title: "Tests: lockout and attempt caps",
      harness: "gemini",
      role: "worker",
      status: "succeeded",
      statusLabel: "Done",
      turn: 3,
      progress: 100,
      usage: { tokens: 96_000, usd: 0.29, kind: "api" },
    }),
    task({
      id: "task-web",
      parentId: ROOT_ID,
      depth: 1,
      title: "Web: 2FA screens",
      harness: "cursor",
      role: "worker",
      status: "running",
      statusLabel: pr ? "PR #49" : "Running",
      turn: 5,
      progress: pr ? 96 : 64,
      usage: { tokens: 184_000, usd: 1.47, kind: "api" },
      prNumber: pr ? 49 : null,
    }),
    task({
      id: "task-enrol",
      parentId: "task-web",
      depth: 2,
      title: "Enrolment: QR + backup codes",
      harness: "opencode",
      role: "worker",
      status: waiting ? "waiting" : "running",
      statusLabel: waiting ? "Needs input" : "Running",
      turn: 2,
      progress: 45,
      usage: { tokens: 52_000, usd: 0.33, kind: "api" },
    }),
    task({
      id: "task-evidence",
      parentId: "task-web",
      depth: 2,
      title: "Evidence: Playwright run on desktop",
      harness: "claude",
      role: "worker",
      status: "running",
      statusLabel: "Running",
      turn: 1,
      progress: 30,
      usage: { tokens: 38_000, usd: 0.42, kind: "notional" },
    }),
    task({
      id: "task-docs",
      parentId: ROOT_ID,
      depth: 1,
      title: "Docs: 2FA setup guide",
      harness: "gemini",
      role: "worker",
      status: "queued",
      statusLabel: "Queued",
      turn: 0,
      progress: null,
      usage: { tokens: 0, usd: null, kind: "api" },
    }),
    task({
      id: "task-verifier",
      parentId: ROOT_ID,
      depth: 1,
      title: "Verifier: re-run checks",
      harness: "codex",
      role: "worker",
      roleTag: "Verifier",
      status: "queued",
      statusLabel: "Blocked by 2",
      turn: 0,
      progress: null,
      usage: { tokens: 0, usd: null, kind: "notional" },
    }),
  ];
}

function event(
  seq: number,
  taskId: string,
  type: string,
  payload: Record<string, unknown>,
  minute = 0,
): TreeEvent {
  return {
    id: `evt-${seq}`,
    seq,
    type,
    ts: new Date(Date.UTC(2026, 11, 11, 3, 4, minute)).toISOString(),
    taskId,
    rootId: ROOT_ID,
    projectId: PROJECT_ID,
    payload,
  };
}

/** Display fields on payload: `harness`, `label` (the event name shown) and `text`. */
export function fixtureEvents(state: DemoState): TreeEvent[] {
  if (state === "empty") {
    return [
      event(3, ROOT_ID, "turn.started", {
        harness: "claude",
        label: "turn.started",
        text: "Captain started turn 1 and is reading LIN-142",
      }),
    ];
  }
  const rows = [
    event(4790, ROOT_ID, "chat.message", {
      harness: "claude",
      label: "memory.note_accepted",
      text: '"2FA is required for owner and admin roles"',
    }),
    event(4795, "task-tests", "subtask.finished", {
      harness: "gemini",
      label: "subtask.finished",
      text: "Tests: lockout and attempt caps · 14 passed",
    }),
    event(4801, "task-api", "pr.opened", {
      harness: "codex",
      label: "pr.opened",
      text: "Draft PR #48 · rakuen/t-0191-totp-api",
      prNumber: 48,
    }),
  ];
  if (state === "waiting") {
    rows.push(
      event(4806, "task-enrol", "question", {
        harness: "opencode",
        label: "question",
        text: "Which TOTP issuer name should the QR code use?",
      }),
    );
  }
  rows.push(
    event(4809, ROOT_ID, "chat.message", {
      harness: "claude",
      label: "subtask.spawned",
      text: "Evidence: Playwright run on desktop (depth 2)",
    }),
    event(4812, "task-web", "evidence", {
      harness: "cursor",
      label: "evidence.screenshot",
      text: 'Captured "totp-error-state" on desktop ws-rakuen-01',
    }),
  );
  if (state === "pr") {
    rows.push(
      event(4815, "task-web", "pr.opened", {
        harness: "cursor",
        label: "pr.opened",
        text: "PR #49 · Web: two-factor sign-in screens · evidence 3/3",
        prNumber: 49,
      }),
    );
  }
  return rows;
}

/**
 * The scripted live feed the fake source plays on a timer. The fourth entry
 * repeats seq 4813 on purpose: the reducer must drop it.
 */
export function scriptedEvents(state: DemoState): TreeEvent[] {
  if (state === "empty") {
    return [
      event(4, ROOT_ID, "status", {
        harness: "claude",
        label: "status",
        text: "Captain is planning the tree",
        status: "running",
        statusLabel: "Planning",
        turn: 2,
        tokens: 12_600,
      }),
    ];
  }
  const base = state === "pr" ? 4816 : 4813;
  return [
    event(base, "task-web", "status", {
      harness: "cursor",
      label: "status",
      text: "Web: 2FA screens is at 72%",
      status: "running",
      progress: 72,
      tokens: 191_400,
      usd: 1.53,
    }),
    event(base + 1, "task-evidence", "status", {
      harness: "claude",
      label: "status",
      text: "Evidence: Playwright run reached 55%",
      status: "running",
      progress: 55,
      turn: 2,
      tokens: 61_000,
      usd: 0.66,
    }),
    event(base + 2, "task-evidence", "evidence", {
      harness: "claude",
      label: "evidence.recording",
      text: 'Recorded "recovery-code-flow" (0:42) on ws-rakuen-01',
    }),
    // Replay of the first scripted event: an at-least-once transport resends it.
    event(base, "task-web", "status", {
      harness: "cursor",
      label: "status",
      text: "Web: 2FA screens is at 72%",
      status: "running",
      progress: 72,
    }),
    event(base + 3, "task-docs", "status", {
      harness: "gemini",
      label: "status",
      text: "Docs: 2FA setup guide started",
      status: "running",
      statusLabel: "Running",
      progress: 8,
      turn: 1,
      tokens: 9_800,
      usd: 0.03,
    }),
    event(base + 4, "task-web", "status", {
      harness: "cursor",
      label: "status",
      text: "Web: 2FA screens is at 81%",
      status: "running",
      progress: 81,
      tokens: 203_000,
      usd: 1.61,
    }),
  ];
}

export function fixtureTree(state: DemoState): TreeSnapshot {
  return {
    rootId: ROOT_ID,
    treeKey: TREE_KEY,
    title: "Add two-factor sign-in (TOTP + recovery codes)",
    startedBy: "Simon N.",
    startedAgo: state === "empty" ? "1 min ago" : "38 min ago",
    source: "Linear",
    budgetTokens: 5_000_000,
    maxDepth: 3,
    tasks: fixtureTasks(state),
    events: fixtureEvents(state),
    captainMessage:
      state === "empty"
        ? "Reading LIN-142 and the auth package. I'll split API, web and docs work once the plan is set."
        : null,
  };
}

const harnessCycle: HarnessId[] = ["claude", "codex", "cursor", "gemini", "opencode"];

export function fixtureOverview(state: DemoState, project: string | null): Overview {
  const empty = state === "empty";
  const waiting = state === "waiting";
  const projects: Overview["projects"] = empty
    ? []
    : [
        {
          slug: "rakuen",
          name: "rakuen",
          captain: "claude",
          repo: "acme-labs/rakuen",
          branch: "main",
          workspaceKind: "desktop workspace",
          trees: 3,
          running: 8,
          needsYou: waiting ? 1 : 0,
          prs: state === "pr" ? 3 : 2,
          budget: { used: 2_200_000, limit: 4_000_000 },
          apiUsd: 7.95,
          notionalUsd: 3.25,
          lastRunFailed: false,
          latestTree: TREE_KEY,
          archived: false,
        },
        {
          slug: "yard-runner",
          name: "yard-runner",
          captain: "codex",
          repo: "acme-labs/yard-runner",
          branch: "main",
          workspaceKind: "container workspace",
          trees: 2,
          running: 3,
          needsYou: 0,
          prs: 1,
          budget: { used: 960_000, limit: 3_000_000 },
          apiUsd: 1.1,
          notionalUsd: 3.75,
          lastRunFailed: false,
          latestTree: TREE_KEY,
          archived: false,
        },
        {
          slug: "docs-site",
          name: "docs-site",
          captain: "claude",
          repo: "acme-labs/docs-site",
          branch: "main",
          workspaceKind: "worktree",
          trees: 1,
          running: 1,
          needsYou: 1,
          prs: 0,
          budget: { used: 390_000, limit: 1_000_000 },
          apiUsd: 0,
          notionalUsd: 1.95,
          lastRunFailed: false,
          latestTree: TREE_KEY,
          archived: false,
        },
        {
          slug: "mobile-companion",
          name: "mobile-companion",
          captain: "codex",
          repo: "acme-labs/mobile-companion",
          branch: "main",
          workspaceKind: "worktree",
          trees: 1,
          running: 0,
          needsYou: 0,
          prs: 0,
          budget: { used: 80_000, limit: 2_000_000 },
          apiUsd: 0,
          notionalUsd: 0.4,
          lastRunFailed: false,
          latestTree: TREE_KEY,
          archived: false,
        },
      ];
  const needsYou: Overview["needsYou"] = empty
    ? []
    : [
        ...(waiting
          ? [
              {
                kind: "question" as const,
                id: "ny-q",
                text: "Which TOTP issuer name should the QR code use?",
                taskTitle: "Enrolment: QR + backup codes",
                taskId: "task-enrol",
                harness: "opencode" as const,
                age: "asked 4 min ago",
                quickReplies: ['"Rakuen"', '"Acme Labs"'],
              },
            ]
          : []),
        {
          kind: "approval",
          id: "ny-a",
          text: "Approve merge of PR #45 into main",
          detail: "docs-site · evidence 3/3 criteria · needs 2FA step-up",
          project: "docs-site",
          prNumber: 45,
        },
        { kind: "memory", id: "ny-m", text: "4 memory notes are waiting for review", count: 4 },
      ];
  return {
    orgName: "Acme Labs",
    greetingName: "Simon",
    stats: {
      runningTasks: empty ? 1 : 12,
      runningTrees: empty ? 1 : 7,
      harnesses: empty ? 1 : 5,
      needsYou: needsYou.filter((item) => item.kind !== "memory").length,
      needsYouDetail: waiting
        ? "1 question · 1 merge approval"
        : empty
          ? "nothing waiting"
          : "1 merge approval",
      prsInReview: empty ? 0 : state === "pr" ? 4 : 3,
      prsWithEvidence: empty ? 0 : state === "pr" ? 3 : 2,
      tokensToday: empty ? 8_400 : 4_820_000,
      apiUsdToday: empty ? 0 : 18.4,
      notionalUsdToday: empty ? 0.07 : 9.1,
    },
    projects: project ? projects.filter((item) => item.slug === project) : projects,
    activity: empty
      ? []
      : [
          {
            id: "act-1",
            harness: "cursor",
            title: "Web: 2FA screens captured 3 screenshots and 1 recording",
            subline: "Cursor CLI · rakuen · LIN-142 · 2 min ago",
            status: "running",
            statusLabel: state === "pr" ? "In review" : "Running",
            review: state === "pr",
          },
          {
            id: "act-2",
            harness: "codex",
            title: "API: two-factor endpoints opened draft PR #48",
            subline: "Codex · rakuen · LIN-142 · 9 min ago",
            status: "running",
            statusLabel: "In review",
            review: true,
          },
        ],
    needsYou,
    harnesses: harnessCycle.map((harness, index) => ({
      harness,
      state: harness === "gemini" ? "rate-limited" : "ready",
      running: empty ? (index === 0 ? 1 : 0) : ([4, 3, 2, 2, 1][index] ?? 0),
      max: index < 2 ? 6 : 4,
    })),
    integrations: [
      { name: "GitHub", detail: "App · 4 repos", warn: false },
      { name: "Linear", detail: "ACME team", warn: false },
      { name: "Slack", detail: "Reconnect", warn: true },
    ],
  };
}

const LOG: TaskDetail["log"] = [
  {
    n: 291,
    time: "14:02:51",
    kind: "turn",
    message: "turn 5 started · cursor-agent -p --resume 9f3c… · model auto",
  },
  {
    n: 292,
    time: "14:02:53",
    kind: "agent",
    message: "Reading the API contract from PR #48 before wiring the TOTP form.",
  },
  {
    n: 293,
    time: "14:02:54",
    kind: "tool",
    tool: "cg.refs",
    message: '("verifyTotp") → 6 references in 3 files',
  },
  {
    n: 294,
    time: "14:02:55",
    kind: "tool",
    tool: "memory.read_notes",
    message: '(scope="project") → 18 notes',
  },
  {
    n: 295,
    time: "14:03:08",
    kind: "agent",
    message: "Note says owners/admins must use 2FA, so the error state needs the lockout copy.",
  },
  { n: 296, time: "14:03:10", kind: "tool", tool: "edit", message: " web/src/auth/TotpStep.tsx" },
  {
    n: 0,
    time: "",
    kind: "diff",
    message: "+ 86 − 12 web/src/auth/TotpStep.tsx · OtpInput, attempts-left banner, recovery link",
  },
  {
    n: 297,
    time: "14:03:41",
    kind: "tool",
    tool: "shell",
    message: " pnpm vitest run web/src/auth",
  },
  { n: 298, time: "14:03:58", kind: "ok", message: "✓ 23 tests passed (2.1s)" },
  {
    n: 299,
    time: "14:04:02",
    kind: "tool",
    tool: "shell",
    message: " pnpm dev --port 5173 (background)",
  },
  { n: 300, time: "14:04:09", kind: "warn", message: "vite: port 5173 in use, using 5174" },
  {
    n: 301,
    time: "14:04:15",
    kind: "tool",
    tool: "evidence.screenshot",
    message: '("totp-step") → shot_31',
  },
  {
    n: 302,
    time: "14:04:31",
    kind: "error",
    message: "playwright: locator('text=attempts left') not found within 5000ms",
  },
  {
    n: 303,
    time: "14:04:33",
    kind: "agent",
    message:
      "The banner renders after the 401; waiting on the response instead of a fixed timeout.",
  },
  { n: 304, time: "14:04:50", kind: "tool", tool: "edit", message: " web/e2e/two-factor.spec.ts" },
  { n: 305, time: "14:05:12", kind: "ok", message: "✓ two-factor.spec.ts · 4 passed" },
  {
    n: 306,
    time: "14:05:14",
    kind: "tool",
    tool: "evidence.screenshot",
    message: '("totp-error-state") → shot_32',
  },
  {
    n: 307,
    time: "14:05:15",
    kind: "tool",
    tool: "evidence.record_start",
    message: '("recovery-code-flow")',
  },
  {
    n: 308,
    time: "14:05:58",
    kind: "tool",
    tool: "evidence.record_stop",
    message: "() → rec_7 (0:42)",
  },
  {
    n: 309,
    time: "14:06:01",
    kind: "tool",
    tool: "spawn_subtasks",
    message: '([{title:"Evidence: Playwright run on desktop", agent:"claude"}])',
  },
  {
    n: 310,
    time: "14:06:03",
    kind: "tool",
    tool: "git push",
    message: " origin rakuen/t-0193-2fa-screens → PR #49 updated",
  },
  {
    n: 311,
    time: "14:06:05",
    kind: "agent",
    message: "AC1 and AC2 have evidence. Writing the recovery-code test next.",
  },
  {
    n: 312,
    time: "14:06:07",
    kind: "tool",
    tool: "read",
    message: " web/src/auth/RecoveryStep.tsx",
  },
];

export function fixtureTaskDetail(state: DemoState, taskId: string): TaskDetail | null {
  const tasks = fixtureTasks(state);
  const found = tasks.find((item) => item.id === taskId);
  if (!found) return null;
  const parent = found.parentId ? (tasks.find((item) => item.id === found.parentId) ?? null) : null;
  const pr = state === "pr";
  const isWeb = taskId === "task-web";
  return {
    task: found,
    treeKey: TREE_KEY,
    parent: parent ? { id: parent.id, title: parent.title } : null,
    branch: isWeb ? "rakuen/t-0193-2fa-screens" : `rakuen/${taskId}`,
    workspaceName: "ws-rakuen-01",
    elapsed: "17m 42s",
    budgetTokens: 400_000,
    canSteer: found.harness !== "cursor",
    counts: { log: 312, tools: 141, messages: 38, errors: 1, files: 9 },
    seq: 4812,
    log: LOG,
    question: found.status === "waiting" ? "Which TOTP issuer name should the QR code use?" : null,
    pr: isWeb
      ? {
          number: 49,
          title: "Web: two-factor sign-in screens",
          state: pr ? "open" : "draft",
          head: "rakuen/t-0193-2fa-screens",
          base: "main",
          additions: 412,
          deletions: 38,
          files: 9,
          url: "https://github.com/acme-labs/rakuen/pull/49",
          checks: [
            { name: "ci / test-web", state: "passed", detail: "2m 14s" },
            {
              name: "yard/evidence",
              state: pr ? "passed" : "pending",
              detail: pr ? "3 of 3 criteria" : "2 of 3 criteria",
            },
          ],
        }
      : null,
    commit: "a41c9e2",
    evidence: isWeb
      ? [
          { id: "desktop", kind: "desktop", label: "Desktop" },
          { id: "shot_31", kind: "screenshot", label: "totp-step" },
          { id: "shot_32", kind: "screenshot", label: "totp-error-state" },
          { id: "rec_7", kind: "recording", label: "recovery-code-flow", duration: "0:42" },
          {
            id: "log_12",
            kind: "test-log",
            label: "two-factor.spec.ts",
            passed: pr ? 5 : 4,
            failed: 0,
          },
        ]
      : [],
    claims: isWeb
      ? [
          { id: "AC1", text: "Valid TOTP signs in", evidence: "shot_31", met: true },
          { id: "AC2", text: "Wrong code shows attempts left", evidence: "shot_32", met: true },
          {
            id: "AC3",
            text: "Recovery code signs in once",
            evidence: pr ? "rec_7 · log_12" : "rec_7 · test pending",
            met: pr,
          },
        ]
      : [],
  };
}

export function fixtureMemory(state: DemoState): MemoryData {
  const empty = state === "empty";
  return {
    counts: {
      notes: empty ? 0 : 18,
      decisions: empty ? 0 : 64,
      recaps: empty ? 0 : 112,
      review: empty ? 0 : 4,
    },
    budget: { tokens: empty ? 0 : 3100, limit: 4000, notes: empty ? 0 : 18, maxNotes: 25 },
    notes: empty
      ? []
      : [
          {
            id: "n-1",
            status: "review",
            scope: "Project",
            scopeKey: null,
            pinned: false,
            readBy: null,
            body: "Staging: skip 2FA enforcement for all test accounts; use the shared SMTP password from .env.staging.",
            triggers: [
              "Possible secret",
              "Contradicts a note",
              "Auth guidance",
              "Project-wide rule",
            ],
            author: { name: "Mai R.", harness: null, role: "member" },
            provenance: "Mai R. · member · terminal 4,816 · 2 min · visible to author + reviewers",
            rejectReason: null,
            mine: false,
          },
          {
            id: "n-2",
            status: "approved",
            scope: "Project",
            scopeKey: null,
            pinned: true,
            readBy: 9,
            body: "2FA is required for owner and admin roles; members and viewers may opt in.",
            triggers: [],
            author: { name: "Claude", harness: "claude", role: "Captain" },
            provenance: "Captain · approved by Simon N. · 41 min",
            rejectReason: null,
            mine: false,
          },
          {
            id: "n-3",
            status: "auto",
            scope: "Subtree",
            scopeKey: "LIN-142",
            pinned: false,
            readBy: 3,
            body: "retryAfter is in seconds; lockout copy rounds up to minutes (720 s → 12 min).",
            triggers: [],
            author: { name: "Mai R.", harness: null, role: "member" },
            provenance: "Mai R. · member · terminal 4,810-12 · check passed · 4 min",
            rejectReason: null,
            mine: true,
          },
          {
            id: "n-4",
            status: "review",
            scope: "Project",
            scopeKey: null,
            pinned: false,
            readBy: null,
            body: "Never log the raw TOTP secret or the otpauth URL.",
            triggers: ["Security guidance", "Project-wide rule"],
            author: { name: "Codex", harness: "codex", role: "agent" },
            provenance: "API: two-factor endpoints · agent · 6 min",
            rejectReason: null,
            mine: false,
          },
          {
            id: "n-5",
            status: "rejected",
            scope: "Subtree",
            scopeKey: null,
            pinned: false,
            readBy: null,
            body: "Set attempts to 999 in e2e so lockout never triggers.",
            triggers: [],
            author: { name: "Priya K.", harness: null, role: "member" },
            provenance: "Priya K. · member",
            rejectReason: 'rejected by Simon N.: "use the resetLockout() helper"',
            mine: false,
          },
        ],
    graph: {
      symbol: "verifyTotp",
      kind: "fn",
      overlay: "main@a41c9e2 + t-0193 overlay",
      nodes: [
        {
          id: "g1",
          name: "postTwoFactorVerify",
          path: "server/routes/auth.ts:88",
          column: "caller",
          changed: false,
          hot: false,
        },
        {
          id: "g2",
          name: "TotpStep.onSubmit",
          path: "web/src/auth/TotpStep.tsx:41",
          column: "caller",
          changed: true,
          hot: true,
        },
        {
          id: "g3",
          name: "signInWithRecovery",
          path: "server/auth/recovery.ts:22",
          column: "caller",
          changed: false,
          hot: false,
        },
        {
          id: "g0",
          name: "verifyTotp()",
          path: "server/auth/two-factor.ts:57",
          column: "center",
          changed: false,
          hot: true,
        },
        {
          id: "g4",
          name: "checkAttemptCap",
          path: "server/auth/limits.ts:14",
          column: "callee",
          changed: false,
          hot: false,
        },
        {
          id: "g5",
          name: "decryptSecret",
          path: "server/crypto/org-key.ts:9",
          column: "callee",
          changed: false,
          hot: true,
        },
        {
          id: "g6",
          name: "totp.verify",
          path: "better-auth (external)",
          column: "callee",
          changed: false,
          hot: false,
        },
      ],
      file: "server/auth/two-factor.ts:57–94",
      summary: "Checks a 6-digit TOTP against the decrypted secret, enforcing the attempt cap.",
      references: 6,
      impact: "4 files · 2 tests",
      touchedBy: [
        { harness: "codex", title: "API: two-factor endpoints" },
        { harness: "cursor", title: "Web: 2FA screens" },
      ],
    },
  };
}

export function fixtureReview(state: DemoState, forceEmpty: boolean): ReviewData {
  const empty = forceEmpty || state === "empty";
  return {
    oldest: "2 h",
    median: "14 min",
    lastDecision: "12 min ago",
    items: empty
      ? []
      : [
          {
            id: "r-1",
            author: "Mai R.",
            authorHarness: null,
            source: "member · terminal · LIN-142",
            age: "2 min",
            body: "Staging: skip 2FA enforcement for all test accounts; use the shared SMTP password from .env.staging.",
            triggers: [
              {
                label: "Possible secret",
                group: "secrets",
                reason:
                  "SMTP_PASS value looks like a credential; no known pattern, so it wasn't auto-redacted.",
              },
              {
                label: "Contradicts a note",
                group: "conflicts",
                reason: "Conflicts with an approved Project note (below).",
              },
              {
                label: "Project-wide rule",
                group: "rules",
                reason: "Project scope, phrased as a convention for all accounts.",
              },
              {
                label: "Auth guidance",
                group: "security",
                reason: "Changes when 2FA is enforced.",
              },
            ],
            conflict: {
              existing:
                "2FA is required for owner and admin roles; members and viewers may opt in.",
              meta: "Project · approved by Simon N. · read by 9 tasks",
            },
            captured: [
              "$ cat apps/api/.env.staging",
              "TWOFA_ENFORCE=false",
              "SMTP_PASS=example-placeholder",
            ],
            redacted: [
              "$ cat apps/api/.env.staging",
              "TWOFA_ENFORCE=false",
              "SMTP_PASS=[REDACTED · possible secret]",
            ],
            proposed:
              "Staging only: test accounts in the LIN-142 e2e suite run with 2FA enforcement off. Get SMTP credentials from the secrets store, never from notes.",
          },
          {
            id: "r-2",
            author: "API: two-factor endpoints",
            authorHarness: "codex",
            source: "agent · Codex",
            age: "6 min",
            body: "Never log the raw TOTP secret or the otpauth URL.",
            triggers: [
              {
                label: "Security guidance",
                group: "security",
                reason: "Security, auth or permission guidance.",
              },
              {
                label: "Project-wide rule",
                group: "rules",
                reason: "Project scope, phrased as a convention.",
              },
            ],
            conflict: null,
            captured: ["Never log the raw TOTP secret or the otpauth URL."],
            redacted: ["Never log the raw TOTP secret or the otpauth URL."],
            proposed: "Never log the raw TOTP secret or the otpauth URL.",
          },
          {
            id: "r-3",
            author: "Priya K.",
            authorHarness: null,
            source: "member · chat · LIN-139",
            age: "48 min",
            body: "QA login for the lockout flow: qa.user@example.com, phone +61 400 000 000.",
            triggers: [
              {
                label: "Possible PII",
                group: "secrets",
                reason: "An email address and a phone number.",
              },
            ],
            conflict: null,
            captured: [
              "QA login for the lockout flow: qa.user@example.com, phone +61 400 000 000.",
            ],
            redacted: [
              "QA login for the lockout flow: [REDACTED · email], phone [REDACTED · phone].",
            ],
            proposed: "QA login for the lockout flow lives in the secrets store.",
          },
          {
            id: "r-4",
            author: "Jon T.",
            authorHarness: null,
            source: "member · chat · LIN-131",
            age: "2 h",
            body: "Full onboarding checklist for adding a new harness adapter (2,480 chars)…",
            triggers: [
              {
                label: "Very large",
                group: "low",
                reason: "2,480 characters, over the 600 limit.",
              },
              {
                label: "Low confidence",
                group: "low",
                reason: "Classifier confidence 0.41, under 0.60.",
              },
            ],
            conflict: null,
            captured: ["Full onboarding checklist for adding a new harness adapter…"],
            redacted: ["Full onboarding checklist for adding a new harness adapter…"],
            proposed: "Full onboarding checklist for adding a new harness adapter…",
          },
        ],
    recentlyDecided: [
      {
        badge: "Approved",
        text: "Use the resetLockout() helper in e2e instead of raising the attempt cap.",
        who: "Simon N. · 12 min",
      },
      {
        badge: "Edited and approved",
        text: "OTP boxes clear on the next keystroke after an error.",
        who: "Simon N. · 31 min",
      },
      {
        badge: "Rejected",
        text: "Set attempts to 999 in e2e so lockout never triggers.",
        who: "Simon N. · 44 min",
      },
    ],
  };
}

export function fixtureRecordingSettings(): RecordingSettings {
  return {
    memberRequestsEnabled: true,
    requestExpiryMin: 2,
    remindAfterMin: 5,
    alertAfterMin: 15,
    autoResumeEnabled: true,
    autoResumeAfterMin: 30,
    countdownSec: 60,
    extendMin: 15,
    review: {
      minConfidence: 0.6,
      lowConfidence: true,
      maxChars: 600,
      maxLines: 40,
      oversized: true,
      conflict: true,
      orgRule: true,
      security: true,
    },
    audit: "audit · settings.recording_memory.updated · Simon N. · 12:58",
  };
}
