import type { TaskId } from "@rakuen/core";

/** Postgres SQLSTATE for a unique violation. */
export const PG_UNIQUE_VIOLATION = "23505";

/** Name of the UNIQUE (task_id, seq) constraint on `event` (migration 0001). */
export const EVENT_TASK_SEQ_CONSTRAINT = "event_task_id_seq_key";

/** `appendEvent` was given a `seq` that the task already has. */
export class DuplicateEventError extends Error {
  readonly taskId: TaskId;
  readonly seq: number;

  constructor(taskId: TaskId, seq: number, options?: { cause?: unknown }) {
    super(`event seq ${seq} already exists for task ${taskId}`, options);
    this.name = "DuplicateEventError";
    this.taskId = taskId;
    this.seq = seq;
  }
}

interface PgErrorShape {
  code?: unknown;
  constraint?: unknown;
}

function isPgError(err: unknown): err is PgErrorShape {
  return typeof err === "object" && err !== null && "code" in err;
}

/** True for the driver's unique violation on `event (task_id, seq)`. */
export function isEventSeqConflict(err: unknown): boolean {
  return (
    isPgError(err) &&
    err.code === PG_UNIQUE_VIOLATION &&
    err.constraint === EVENT_TASK_SEQ_CONSTRAINT
  );
}

/**
 * Turn a driver error from inserting an event into a typed error.
 * Only the (task_id, seq) unique violation becomes `DuplicateEventError`.
 * Everything else is returned unchanged so the caller can rethrow it.
 */
export function mapAppendEventError(err: unknown, taskId: TaskId, seq: number): unknown {
  if (isEventSeqConflict(err)) {
    return new DuplicateEventError(taskId, seq, { cause: err });
  }
  return err;
}
