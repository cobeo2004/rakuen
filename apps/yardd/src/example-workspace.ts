import type { Budget, Task, TaskStatus, UserId } from "@rakuen/core";
import { orgId, projectId, taskId, userId } from "@rakuen/core";
import type { MemoryStore } from "./memory.js";
import type { SessionBook } from "./sessions.js";

export const EXAMPLE_ORG = orgId("org-acme");
export const EXAMPLE_PROJECT = projectId("proj-rakuen");
export const EXAMPLE_ROOT = taskId("task-captain");
export const EXAMPLE_WEB = taskId("task-web");
export const EXAMPLE_SIMON = userId("user-simon");

const budget: Budget = {
  inputTokens: 200_000,
  outputTokens: 40_000,
  costUsd: 8,
  maxDepth: 2,
  maxFanout: 4,
};

interface Face {
  id: ReturnType<typeof taskId>;
  title: string;
  role: "captain" | "worker";
  harness: Task["harness"];
  depth: number;
  parentId: Task["parentId"];
  status: TaskStatus;
  needsGui: boolean;
  subtitle: string;
  statusLabel: string;
  turn: number;
  session: { sessionId: string; runId?: string; turn: number } | null;
}

const faces: readonly Face[] = [
  {
    id: EXAMPLE_ROOT,
    title: "Captain · rakuen",
    role: "captain",
    harness: "claude-code",
    depth: 0,
    parentId: null,
    status: "running",
    needsGui: false,
    subtitle: "Claude Code · plans and delegates",
    statusLabel: "Running",
    turn: 6,
    session: { sessionId: "sess-captain", runId: "run-captain", turn: 6 },
  },
  {
    id: EXAMPLE_WEB,
    title: "Web: 2FA screens",
    role: "worker",
    harness: "cursor",
    depth: 1,
    parentId: EXAMPLE_ROOT,
    status: "running",
    needsGui: true,
    subtitle: "Cursor CLI · this task",
    statusLabel: "Running · turn 6",
    turn: 6,
    session: { sessionId: "sess-web-2fa", runId: "run-web-6", turn: 6 },
  },
  {
    id: taskId("task-api"),
    title: "API: two-factor endpoints",
    role: "worker",
    harness: "codex",
    depth: 1,
    parentId: EXAMPLE_ROOT,
    status: "waiting",
    needsGui: false,
    subtitle: "Codex · turn 4",
    statusLabel: "PR #48",
    turn: 4,
    session: { sessionId: "sess-api", turn: 4 },
  },
  {
    id: taskId("task-evidence"),
    title: "Evidence: Playwright run",
    role: "worker",
    harness: "claude-code",
    depth: 1,
    parentId: EXAMPLE_ROOT,
    status: "running",
    needsGui: false,
    subtitle: "Claude Code · turn 2",
    statusLabel: "Running",
    turn: 2,
    session: { sessionId: "sess-evidence", runId: "run-evidence", turn: 2 },
  },
  {
    id: taskId("task-tests"),
    title: "Tests: lockout cases",
    role: "worker",
    harness: "gemini",
    depth: 1,
    parentId: EXAMPLE_ROOT,
    status: "succeeded",
    needsGui: false,
    subtitle: "Gemini CLI · finished",
    statusLabel: "Done",
    turn: 3,
    session: { sessionId: "sess-tests", turn: 3 },
  },
];

export function exampleFaces(): readonly Face[] {
  return faces;
}

export function faceFor(id: string): Face | undefined {
  return faces.find((face) => face.id === id);
}

export async function seedExampleWorkspace(
  store: MemoryStore,
  sessions: SessionBook,
): Promise<void> {
  store.putOrg({ id: EXAMPLE_ORG, name: "Acme Labs", slug: "acme" });
  store.putProject({
    id: EXAMPLE_PROJECT,
    orgId: EXAMPLE_ORG,
    name: "rakuen",
    repoUrl: "https://github.com/example/rakuen",
  });

  for (const face of faces) {
    const queued = await store.insertTask({
      id: face.id,
      orgId: EXAMPLE_ORG,
      projectId: EXAMPLE_PROJECT,
      parentId: face.parentId,
      rootId: EXAMPLE_ROOT,
      depth: face.depth,
      role: face.role,
      title: face.title,
      prompt: face.title,
      harness: face.harness,
      budget,
      needsGui: face.needsGui,
    });
    if (face.status !== "queued") await store.updateTaskStatus(queued.id, face.status);
    if (face.session) sessions.put(face.id, face.session);
  }

  await store.appendEvent({
    id: "evt-seed-user",
    seq: 4790,
    type: "chat.message",
    ts: "2026-12-01T03:02:00.000Z",
    taskId: EXAMPLE_WEB,
    rootId: EXAMPLE_ROOT,
    projectId: EXAMPLE_PROJECT,
    payload: {
      speaker: "user",
      text: 'Use the generic lockout copy from the spec: "Too many attempts, try again in N minutes".',
      actorUserId: EXAMPLE_SIMON,
      actorName: "Simon N.",
      targetTaskId: EXAMPLE_WEB,
      targetTitle: "Web: 2FA screens",
      targetRole: "worker",
      harness: "cursor",
      mode: "queue",
      delivery: "delivered",
      turn: 5,
      reason: null,
    },
  });
  await store.appendEvent({
    id: "evt-seed-reply",
    seq: 4801,
    type: "turn.delta",
    ts: "2026-12-01T03:04:00.000Z",
    taskId: EXAMPLE_WEB,
    rootId: EXAMPLE_ROOT,
    projectId: EXAMPLE_PROJECT,
    payload: {
      text: "Updated LockoutBanner.tsx and its test. N comes from retryAfter, rounded up. Re-capturing shot_33 for AC2.",
      turn: 5,
    },
  });
  await store.appendEvent({
    id: "evt-seed-captain",
    seq: 4808,
    type: "chat.message",
    ts: "2026-12-01T03:06:00.000Z",
    taskId: EXAMPLE_WEB,
    rootId: EXAMPLE_ROOT,
    projectId: EXAMPLE_PROJECT,
    payload: {
      speaker: "captain",
      text: "AC2 evidence must be captured on the PR head (a41c9e2), not the old SHA.",
      actorName: "Captain · rakuen",
      targetTaskId: EXAMPLE_WEB,
      targetTitle: "Web: 2FA screens",
      targetRole: "worker",
      harness: "claude-code",
      delivery: "delivered",
      turn: 6,
      reason: null,
    },
  });
  await store.appendEvent({
    id: "evt-seed-queued",
    seq: 4812,
    type: "chat.message",
    ts: "2026-12-01T03:08:00.000Z",
    taskId: EXAMPLE_WEB,
    rootId: EXAMPLE_ROOT,
    projectId: EXAMPLE_PROJECT,
    payload: {
      speaker: "user",
      text: "Also check the focus ring on the disabled code boxes in dark.",
      actorUserId: EXAMPLE_SIMON,
      actorName: "Simon N.",
      targetTaskId: EXAMPLE_WEB,
      targetTitle: "Web: 2FA screens",
      targetRole: "worker",
      harness: "cursor",
      mode: "queue",
      delivery: "queued",
      turn: 7,
      reason: "Cursor CLI can't be steered mid-turn",
    },
  });
}

export function exampleStarters(): Map<string, UserId> {
  const starters = new Map<string, UserId>();
  for (const face of faces) starters.set(face.id, EXAMPLE_SIMON);
  return starters;
}
