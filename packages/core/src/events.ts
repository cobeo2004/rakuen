import type { ProjectId, TaskId } from "./ids.js";

export const EVENT_TYPES = [
  "turn.started",
  "turn.delta",
  "turn.completed",
  "turn.failed",
  "tool.call",
  "tool.result",
  "subtask.spawned",
  "subtask.finished",
  "subtask.message",
  "question",
  "evidence",
  "pr.opened",
  "pr.updated",
  "status",
  "chat.message",
] as const;

export type EventType = (typeof EVENT_TYPES)[number];

/** One normalised harness event. `seq` is the dedupe key inside a task. */
export interface NormalizedEvent {
  seq: number;
  type: EventType;
  /** ISO-8601 timestamp. */
  ts: string;
  taskId: TaskId;
  payload: Readonly<Record<string, unknown>>;
}

/** Event row the bus and the store share. */
export interface TaskEvent extends NormalizedEvent {
  id: string;
  rootId: TaskId;
  projectId: ProjectId;
}

/**
 * Keep the first event for each `seq` and drop replays.
 * Postgres NOTIFY and a JSONL tail are both at-least-once.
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
