import type { BusFilter, ProjectId, TaskEvent, TaskId } from "@rakuen/core";

/** Postgres rejects a NOTIFY payload of 8000 bytes or more. Stay under it. */
export const MAX_INLINE_PAYLOAD_BYTES = 7900;

/** What travels on the channel: the whole event, or a pointer to its `event` row. */
export type BusMessage =
  | { v: 1; kind: "event"; event: TaskEvent }
  | { v: 1; kind: "ref"; id: string; taskId: TaskId; rootId: TaskId };

export function encodeMessage(event: TaskEvent): string {
  const inline = JSON.stringify({ v: 1, kind: "event", event } satisfies BusMessage);
  if (Buffer.byteLength(inline, "utf8") < MAX_INLINE_PAYLOAD_BYTES) return inline;
  return JSON.stringify({
    v: 1,
    kind: "ref",
    id: event.id,
    taskId: event.taskId,
    rootId: event.rootId,
  } satisfies BusMessage);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Parse a NOTIFY payload. Returns null for anything this bus did not write. */
export function decodeMessage(payload: string | undefined): BusMessage | null {
  if (payload === undefined) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(payload);
  } catch {
    return null;
  }
  if (!isRecord(parsed) || parsed.v !== 1) return null;
  if (parsed.kind === "event" && isRecord(parsed.event)) {
    const e = parsed.event;
    if (typeof e.taskId !== "string" || typeof e.rootId !== "string") return null;
    if (typeof e.seq !== "number") return null;
    return { v: 1, kind: "event", event: e as unknown as TaskEvent };
  }
  if (
    parsed.kind === "ref" &&
    typeof parsed.id === "string" &&
    typeof parsed.taskId === "string" &&
    typeof parsed.rootId === "string"
  ) {
    return {
      v: 1,
      kind: "ref",
      id: parsed.id,
      taskId: parsed.taskId as TaskId,
      rootId: parsed.rootId as TaskId,
    };
  }
  return null;
}

/** Every field set on the filter must match. An empty filter matches everything. */
export function matchesFilter(filter: BusFilter, ids: { taskId: TaskId; rootId: TaskId }): boolean {
  if (filter.taskId !== undefined && filter.taskId !== ids.taskId) return false;
  if (filter.rootId !== undefined && filter.rootId !== ids.rootId) return false;
  return true;
}

export interface EventRowLike {
  id: string;
  task_id: string;
  root_id: string;
  project_id: string;
  seq: string | number;
  type: string;
  ts: Date | string;
  payload: unknown;
}

/** Map an `event` row fetched for a `ref` message. Mirrors the store-pg schema. */
export function eventFromRow(row: EventRowLike): TaskEvent {
  return {
    id: row.id,
    taskId: row.task_id as TaskId,
    rootId: row.root_id as TaskId,
    projectId: row.project_id as ProjectId,
    seq: Number(row.seq),
    type: row.type as TaskEvent["type"],
    ts: row.ts instanceof Date ? row.ts.toISOString() : new Date(row.ts).toISOString(),
    payload: row.payload as TaskEvent["payload"],
  };
}
