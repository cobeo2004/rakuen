import type { FlatTask, TaskStatus, TreeEvent } from "./types";

/**
 * Keep the first event for each `seq` and drop replays.
 * TODO(B-38 wave 2): import `dedupeBySeq` from @rakuen/core once apps/web
 * depends on it. Adding that dependency changes pnpm-lock.yaml, so it waits.
 */
export function dedupeBySeq<T extends { seq: number }>(events: readonly T[]): T[] {
  const seen = new Set<number>();
  const kept: T[] = [];
  for (const event of events) {
    if (seen.has(event.seq)) continue;
    seen.add(event.seq);
    kept.push(event);
  }
  return kept;
}

export interface TreeLiveState {
  tasks: FlatTask[];
  /** Newest first, as the feed renders them. */
  events: TreeEvent[];
  lastSeq: number;
  /** How many incoming events were dropped as replays. */
  dropped: number;
}

export function initialLiveState(
  tasks: readonly FlatTask[],
  events: readonly TreeEvent[],
): TreeLiveState {
  const ordered = dedupeBySeq([...events].sort((a, b) => a.seq - b.seq));
  return {
    tasks: [...tasks],
    events: ordered.reverse(),
    lastSeq: ordered.reduce((max, event) => Math.max(max, event.seq), 0),
    dropped: 0,
  };
}

const STATUSES: readonly TaskStatus[] = [
  "queued",
  "running",
  "waiting",
  "succeeded",
  "failed",
  "cancelled",
];

function asStatus(value: unknown): TaskStatus | null {
  return typeof value === "string" && (STATUSES as readonly string[]).includes(value)
    ? (value as TaskStatus)
    : null;
}

function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function str(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function patchTask(task: FlatTask, event: TreeEvent): FlatTask {
  const p = event.payload;
  const next: FlatTask = { ...task };
  if (event.type === "status") {
    const status = asStatus(p.status);
    if (status) next.status = status;
    const label = str(p.statusLabel);
    if (label) next.statusLabel = label;
    const progress = num(p.progress);
    if (progress !== null) next.progress = Math.max(0, Math.min(100, progress));
    const turn = num(p.turn);
    if (turn !== null) next.turn = turn;
    const tokens = num(p.tokens);
    if (tokens !== null) next.usage = { ...next.usage, tokens };
    const usd = num(p.usd);
    if (usd !== null) next.usage = { ...next.usage, usd };
  } else if (event.type === "pr.opened" || event.type === "pr.updated") {
    const pr = num(p.prNumber);
    if (pr !== null) next.prNumber = pr;
  } else if (event.type === "question") {
    next.status = "waiting";
    next.statusLabel = "Needs input";
  } else if (event.type === "turn.failed") {
    next.status = "failed";
    next.statusLabel = "Failed";
    const error = str(p.error);
    if (error) next.lastError = error;
  }
  return next;
}

function spawnedTask(event: TreeEvent): FlatTask | null {
  const raw = event.payload.task;
  if (!raw || typeof raw !== "object") return null;
  const task = raw as Partial<FlatTask>;
  if (typeof task.id !== "string" || typeof task.title !== "string") return null;
  return {
    id: task.id,
    parentId: task.parentId ?? event.taskId,
    rootId: event.rootId,
    depth: task.depth ?? 1,
    title: task.title,
    harness: task.harness ?? "claude",
    role: task.role ?? "worker",
    roleTag: task.roleTag ?? null,
    status: task.status ?? "queued",
    statusLabel: task.statusLabel ?? "Queued",
    turn: task.turn ?? 0,
    progress: task.progress ?? null,
    usage: task.usage ?? { tokens: 0, usd: null, kind: "api" },
    prNumber: null,
    lastError: null,
  };
}

/**
 * Apply incoming events in `seq` order. Anything at or below `lastSeq`, or
 * repeated inside the batch, is a replay and is dropped. Pure.
 */
export function applyTreeEvents(
  state: TreeLiveState,
  incoming: readonly TreeEvent[],
): TreeLiveState {
  const sorted = [...incoming].sort((a, b) => a.seq - b.seq);
  const fresh = dedupeBySeq(sorted).filter((event) => event.seq > state.lastSeq);
  const dropped = incoming.length - fresh.length;
  if (fresh.length === 0)
    return dropped === 0 ? state : { ...state, dropped: state.dropped + dropped };
  let tasks = state.tasks;
  for (const event of fresh) {
    if (event.type === "subtask.spawned") {
      const child = spawnedTask(event);
      if (child && !tasks.some((task) => task.id === child.id)) tasks = [...tasks, child];
      continue;
    }
    tasks = tasks.map((task) => (task.id === event.taskId ? patchTask(task, event) : task));
  }
  return {
    tasks,
    events: [...fresh].reverse().concat(state.events),
    lastSeq: fresh[fresh.length - 1]?.seq ?? state.lastSeq,
    dropped: state.dropped + dropped,
  };
}
