import { randomUUID } from "node:crypto";
import {
  type AppendGuard,
  type ChildTaskRequest,
  DEFAULT_TASK_LEASE_MS,
  type Evidence,
  type FinishedTaskStatus,
  isFinishedTaskStatus,
  type NewTask,
  type NewTaskEvent,
  type Note,
  type Org,
  type OrgId,
  type Project,
  type ProjectId,
  planChildSpawn,
  type ReclaimedTasks,
  type SpawnedChildren,
  type Store,
  subtaskSpawnedPayload,
  type Task,
  type TaskClaim,
  type TaskEvent,
  type TaskId,
  TaskStateError,
  type TaskStatus,
} from "@rakuen/core";
import { type InsertObject, Kysely, PostgresDialect, sql, type Transaction } from "kysely";
import pg from "pg";
import { isEventSeqConflict, mapAppendEventError } from "./errors.js";
import {
  eventFromRow,
  eventToRow,
  evidenceFromRow,
  evidenceToRow,
  noteFromRow,
  noteToRow,
  orgFromRow,
  projectFromRow,
  taskFromRow,
  taskToRow,
} from "./mapping.js";
import { type MigrateOptions, type MigrateOutcome, migrate } from "./migrate.js";
import type { Database } from "./schema.js";

export {
  DuplicateEventError,
  EVENT_TASK_SEQ_CONSTRAINT,
  isEventSeqConflict,
  mapAppendEventError,
  PG_UNIQUE_VIOLATION,
} from "./errors.js";
export * from "./mapping.js";
export {
  createMigrator,
  MIGRATION_LOCK_TABLE,
  MIGRATION_TABLE,
  type MigrateOptions,
  type MigrateOutcome,
  MigrationError,
  migrate,
  migrationProvider,
} from "./migrate.js";
export { MIGRATIONS } from "./migrations/index.js";
export type { Database } from "./schema.js";

/** Tries for one sweep when its failure event loses a seq race (B-50). */
export const RECLAIM_SEQ_RETRIES = 5;

/**
 * Tries for a write that takes the task's next seq (B-15, B-16) when another
 * writer takes the same seq first.
 */
export const NEXT_SEQ_RETRIES = 5;

/** Run `attempt` again when it loses a seq race, up to `NEXT_SEQ_RETRIES` tries. */
async function retryOnSeqConflict<T>(attempt: () => Promise<T>): Promise<T> {
  for (let tries = 1; ; tries++) {
    try {
      return await attempt();
    } catch (err) {
      if (!isEventSeqConflict(err) || tries >= NEXT_SEQ_RETRIES) throw err;
    }
  }
}

/** An event row whose seq is the task's `max(seq) + 1`, worked out in the insert itself. */
function nextEventRow(event: NewTaskEvent): InsertObject<Database, "event"> {
  return {
    ...eventToRow({ ...event, seq: 0 }),
    seq: sql<string>`(SELECT COALESCE(max(e.seq), -1) + 1 FROM event AS e WHERE e.task_id = ${event.taskId})`,
  };
}

const TASK_COLUMNS = [
  "id",
  "org_id",
  "project_id",
  "parent_id",
  "root_id",
  "depth",
  "role",
  "harness",
  "status",
  "budget",
  "needs_gui",
  "title",
  "prompt",
] as const;

/** Connect timeout for a store-owned pool. */
export const DEFAULT_CONNECTION_TIMEOUT_MS = 5_000;

export interface PgStoreOptions {
  /** Connect timeout for a store-owned pool, in ms. Default 5000. */
  connectionTimeoutMillis?: number;
  /**
   * Called when an idle client of a store-owned pool errors. Defaults to a
   * console line with the error code and message only (never the connection
   * string). An injected pool is the caller's to listen on.
   */
  onPoolError?: (err: Error) => void;
}

/** Default pool error log: code and message only. */
export function logPoolError(err: Error): void {
  const code = (err as { code?: unknown }).code;
  console.error(
    `store-pg: idle client error${typeof code === "string" ? ` ${code}` : ""}: ${err.message}`,
  );
}

/** `now() + leaseMs`, on the database clock so hosts' clock skew does not matter. */
function leaseUntil(leaseMs: number) {
  return sql<Date>`now() + ${leaseMs} * interval '1 millisecond'`;
}

function assertLeaseMs(leaseMs: number): void {
  if (!Number.isSafeInteger(leaseMs) || leaseMs <= 0) {
    throw new RangeError(`lease ${String(leaseMs)}ms must be a positive whole number of ms`);
  }
}

/**
 * The B-10 claim as one statement, exported so tests can check the SQL
 * without a database. See `PgStore.claimNextTask`. It also takes the B-50
 * lease and counts the attempt.
 */
export function claimNextTaskQuery(db: Kysely<Database>, claim: TaskClaim) {
  return db
    .updateTable("task")
    .set((eb) => ({
      status: "running",
      claimed_by: claim.claimedBy,
      lease_until: leaseUntil(claim.leaseMs),
      attempts: eb("attempts", "+", 1),
      updated_at: sql<Date>`now()`,
    }))
    .where(
      "id",
      "=",
      db
        .selectFrom("task")
        .select("id")
        .where("status", "=", "queued")
        .orderBy("created_at")
        .orderBy("id")
        .limit(1)
        .forUpdate()
        .skipLocked(),
    )
    .returning(TASK_COLUMNS);
}

/**
 * The parent-row lock a spawn takes (B-15), exported so tests can check the
 * lock mode without a database. `FOR NO KEY UPDATE` queues spawns under one
 * parent but leaves the key-share locks that inserts elsewhere in the tree
 * take (through `root_id` and `parent_id`) free.
 */
export function lockSpawnParentQuery(
  db: Kysely<Database> | Transaction<Database>,
  parentId: TaskId,
) {
  return db.selectFrom("task").select(TASK_COLUMNS).where("id", "=", parentId).forNoKeyUpdate();
}

/** Build a Kysely instance over a pool. The caller owns the pool. */
export function createDb(pool: pg.Pool): Kysely<Database> {
  return new Kysely<Database>({ dialect: new PostgresDialect({ pool }) });
}

/**
 * Postgres `Store` (B-08). Same dialect from Cloudflare via a tunnel or
 * Hyperdrive (ADR 0007). Pass a `pg.Pool` to share one (tests bind it to a
 * per-run schema), or a connection string to let the store own its pool.
 * The store never reads `process.env`.
 */
export class PgStore implements Store {
  readonly id = "pg";
  /** Lease holder for a claim that names none (B-50). One per store instance. */
  readonly claimant = `pg-store:${randomUUID()}`;
  readonly db: Kysely<Database>;
  readonly #pool: pg.Pool;
  readonly #ownsPool: boolean;
  #closed = false;

  constructor(poolOrConnectionString: pg.Pool | string, options: PgStoreOptions = {}) {
    if (typeof poolOrConnectionString === "string") {
      this.#pool = new pg.Pool({
        connectionString: poolOrConnectionString,
        // A black-holed host would otherwise hang the first query (and boot).
        connectionTimeoutMillis: options.connectionTimeoutMillis ?? DEFAULT_CONNECTION_TIMEOUT_MS,
      });
      // An idle client that the server drops (restart, pg_terminate_backend)
      // emits 'error' on the pool. Without a listener Node exits. The pool
      // discards that client and opens a new one on the next query.
      this.#pool.on("error", options.onPoolError ?? logPoolError);
      this.#ownsPool = true;
    } else {
      this.#pool = poolOrConnectionString;
      this.#ownsPool = false;
    }
    this.db = createDb(this.#pool);
  }

  /** Apply pending migrations on this store's connection. */
  migrate(options?: MigrateOptions): Promise<MigrateOutcome> {
    return migrate(this.db, options);
  }

  /**
   * Fail fast when the database is unreachable or not migrated: selects the
   * task columns the scheduler needs, including the B-50 lease columns, with
   * `LIMIT 0`, so it reads no rows. A missing table is `42P01`; a database
   * migrated before `0002_task_lease` is `42703`.
   */
  async checkSchema(): Promise<void> {
    await sql`SELECT id, status, claimed_by, lease_until, attempts FROM task LIMIT 0`.execute(
      this.db,
    );
  }

  /** Release the pool if this store created it. An injected pool stays open for its owner. */
  async close(): Promise<void> {
    if (this.#closed) return;
    this.#closed = true;
    if (this.#ownsPool) await this.db.destroy();
  }

  async getOrg(id: OrgId): Promise<Org | null> {
    const row = await this.db
      .selectFrom("org")
      .select(["id", "name", "slug"])
      .where("id", "=", id)
      .executeTakeFirst();
    return row ? orgFromRow(row) : null;
  }

  async getProject(id: ProjectId): Promise<Project | null> {
    const row = await this.db
      .selectFrom("project")
      .select(["id", "org_id", "name", "repo_url"])
      .where("id", "=", id)
      .executeTakeFirst();
    return row ? projectFromRow(row) : null;
  }

  async getTask(id: TaskId): Promise<Task | null> {
    const row = await this.db
      .selectFrom("task")
      .select(TASK_COLUMNS)
      .where("id", "=", id)
      .executeTakeFirst();
    return row ? taskFromRow(row) : null;
  }

  async insertTask(input: NewTask): Promise<Task> {
    const row = await this.db
      .insertInto("task")
      .values(taskToRow(input))
      .returning(TASK_COLUMNS)
      .executeTakeFirstOrThrow();
    return taskFromRow(row);
  }

  async updateTaskStatus(id: TaskId, status: TaskStatus): Promise<void> {
    const result = await this.db
      .updateTable("task")
      .set({ status, updated_at: sql<Date>`now()` })
      .where("id", "=", id)
      .executeTakeFirst();
    if (result.numUpdatedRows === 0n) {
      throw new Error(`task ${id} not found`);
    }
  }

  /**
   * FIFO claim (B-10). One statement: pick the oldest queued row with
   * `FOR UPDATE SKIP LOCKED` on the `(status, created_at)` index, flip it to
   * `running`, return it. A concurrent claimer skips the locked row and takes
   * the next one, so two claims never return the same task. Ties on
   * `created_at` (rows inserted in one transaction) break on `id`.
   */
  async claimNextTask(claim: Partial<TaskClaim> = {}): Promise<Task | null> {
    const full: TaskClaim = {
      claimedBy: claim.claimedBy ?? this.claimant,
      leaseMs: claim.leaseMs ?? DEFAULT_TASK_LEASE_MS,
    };
    assertLeaseMs(full.leaseMs);
    const row = await claimNextTaskQuery(this.db, full).executeTakeFirst();
    return row ? taskFromRow(row) : null;
  }

  /**
   * B-50 heartbeat: push `lease_until` out by `leaseMs` from now, only while
   * the task is still `running` under this holder. A lease that has lapsed
   * but not been swept yet can still be renewed; once a sweep requeued it,
   * `claimed_by` is cleared and this returns false.
   */
  async renewTaskLease(id: TaskId, claimedBy: string, leaseMs: number): Promise<boolean> {
    assertLeaseMs(leaseMs);
    const result = await this.db
      .updateTable("task")
      .set({ lease_until: leaseUntil(leaseMs), updated_at: sql<Date>`now()` })
      .where("id", "=", id)
      .where("status", "=", "running")
      .where("claimed_by", "=", claimedBy)
      .executeTakeFirst();
    return result.numUpdatedRows > 0n;
  }

  /**
   * `UPDATE ... WHERE id = $1 AND status = 'running'` (and `claimed_by = $2`
   * when given); true when a row changed. Clears the lease and keeps
   * `claimed_by` as a record of who finished it.
   */
  async finishRunningTask(
    id: TaskId,
    status: FinishedTaskStatus,
    claimedBy?: string,
  ): Promise<boolean> {
    let query = this.db
      .updateTable("task")
      .set({ status, lease_until: null, updated_at: sql<Date>`now()` })
      .where("id", "=", id)
      .where("status", "=", "running");
    if (claimedBy !== undefined) query = query.where("claimed_by", "=", claimedBy);
    const result = await query.executeTakeFirst();
    return result.numUpdatedRows > 0n;
  }

  /**
   * B-50 sweep, one statement. Locks up to `limit` (default 100) `running`
   * rows whose `lease_until` has passed, skipping rows a holder is renewing or
   * finishing right now (`SKIP LOCKED`). Rows under `maxAttempts` go back to
   * `queued` with the lease cleared; they keep `created_at`, so they are next
   * in FIFO order. Rows at the limit become `failed`, and a `status` event
   * `{ status: "failed", reason: "lease_expired", attempts, claimedBy }` is
   * appended after the task's last event.
   */
  async reclaimExpiredTasks(options: {
    maxAttempts: number;
    limit?: number;
  }): Promise<ReclaimedTasks> {
    const { maxAttempts, limit = 100 } = options;
    if (!Number.isSafeInteger(maxAttempts) || maxAttempts < 1) {
      throw new RangeError(`maxAttempts ${String(maxAttempts)} must be a whole number >= 1`);
    }
    if (!Number.isSafeInteger(limit) || limit < 1) {
      throw new RangeError(`limit ${String(limit)} must be a whole number >= 1`);
    }
    // The failure event takes seq max(seq)+1. A concurrent appendEvent can
    // take that seq first; Postgres then rejects the whole statement (no task
    // changes either), so run it again against the new max(seq).
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.#reclaimExpiredOnce(maxAttempts, limit);
      } catch (err) {
        if (!isEventSeqConflict(err) || attempt >= RECLAIM_SEQ_RETRIES) throw err;
      }
    }
  }

  async #reclaimExpiredOnce(maxAttempts: number, limit: number): Promise<ReclaimedTasks> {
    const { rows } = await sql<{ outcome: "requeued" | "failed"; id: string }>`
      WITH expired AS (
        SELECT id, claimed_by, attempts FROM task
        WHERE status = 'running' AND lease_until < now()
        ORDER BY lease_until, id
        LIMIT ${limit}
        FOR UPDATE SKIP LOCKED
      ),
      requeued AS (
        UPDATE task AS t
        SET status = 'queued', claimed_by = NULL, lease_until = NULL, updated_at = now()
        FROM expired AS e
        WHERE t.id = e.id AND e.attempts < ${maxAttempts}
        RETURNING t.id
      ),
      failed AS (
        UPDATE task AS t
        SET status = 'failed', lease_until = NULL, updated_at = now()
        FROM expired AS e
        WHERE t.id = e.id AND e.attempts >= ${maxAttempts}
        RETURNING t.id, t.root_id, t.project_id, e.attempts, e.claimed_by
      ),
      reason AS (
        INSERT INTO event (id, task_id, root_id, project_id, seq, type, ts, payload)
        SELECT
          'lease-expired:' || f.id || ':' || f.attempts,
          f.id,
          f.root_id,
          f.project_id,
          COALESCE((SELECT max(ev.seq) FROM event AS ev WHERE ev.task_id = f.id), -1) + 1,
          'status',
          now(),
          jsonb_build_object(
            'status', 'failed',
            'reason', 'lease_expired',
            'attempts', f.attempts,
            'claimedBy', f.claimed_by
          )
        FROM failed AS f
        RETURNING task_id
      )
      SELECT 'requeued' AS outcome, id FROM requeued
      UNION ALL
      SELECT 'failed' AS outcome, id FROM failed
      ORDER BY outcome, id
    `.execute(this.db);
    const out: ReclaimedTasks = { requeued: [], failed: [] };
    for (const row of rows) out[row.outcome].push(row.id as TaskId);
    return out;
  }

  async listChildTasks(parentId: TaskId): Promise<Task[]> {
    const rows = await this.db
      .selectFrom("task")
      .select(TASK_COLUMNS)
      .where("parent_id", "=", parentId)
      .orderBy("created_at")
      .orderBy("id")
      .execute();
    return rows.map(taskFromRow);
  }

  /**
   * B-15: one transaction that locks the parent row (`FOR NO KEY UPDATE`), so
   * two spawns under the same parent run one after the other and the second
   * sees the first one's children and debit. `NO KEY` leaves the key-share
   * locks that inserts elsewhere in the tree take (through `root_id` and
   * `parent_id`) free, so a spawn never blocks a sibling subtree. `appendNextEvent` takes the same row
   * lock, so a child's `message_parent` waits its turn instead of racing.
   */
  async spawnChildTasks(
    parentId: TaskId,
    requests: readonly ChildTaskRequest[],
  ): Promise<SpawnedChildren> {
    return retryOnSeqConflict(() =>
      this.db.transaction().execute(async (trx) => {
        const row = await lockSpawnParentQuery(trx, parentId).executeTakeFirst();
        if (!row) throw new Error(`task ${parentId} not found`);
        const parent = taskFromRow(row);
        const { count } = await trx
          .selectFrom("task")
          .select((eb) => eb.fn.countAll<string>().as("count"))
          .where("parent_id", "=", parentId)
          .executeTakeFirstOrThrow();
        const plan = planChildSpawn(parent, Number(count), requests);
        const updated = await trx
          .updateTable("task")
          .set({ budget: JSON.stringify(plan.parentBudget), updated_at: sql<Date>`now()` })
          .where("id", "=", parentId)
          .returning(TASK_COLUMNS)
          .executeTakeFirstOrThrow();
        const children = await trx
          .insertInto("task")
          .values(plan.children.map(taskToRow))
          .returning(TASK_COLUMNS)
          .execute();
        const ts = new Date().toISOString();
        const events: TaskEvent[] = [];
        for (const child of plan.children) {
          events.push(
            await this.#insertNextEvent(trx, {
              id: `subtask.spawned:${child.id}`,
              type: "subtask.spawned",
              ts,
              taskId: parent.id,
              rootId: parent.rootId,
              projectId: parent.projectId,
              payload: subtaskSpawnedPayload(child),
            }),
          );
        }
        const byId = new Map(children.map((child) => [child.id, taskFromRow(child)]));
        return {
          parent: taskFromRow(updated),
          children: plan.children.map((child) => byId.get(child.id) as Task),
          events,
        };
      }),
    );
  }

  /**
   * Locks the task row first (`FOR NO KEY UPDATE`), so every next-seq write
   * on one task (this, a spawn on it, `setTaskWaiting`) runs one after the
   * other instead of racing on `max(seq) + 1`. The retry is a backstop for a
   * writer that picks its own seq with `appendEvent`.
   */
  async appendNextEvent(event: NewTaskEvent, guard: AppendGuard = {}): Promise<TaskEvent> {
    const callerId = guard.whileRunning;
    return retryOnSeqConflict(() =>
      this.db.transaction().execute(async (trx) => {
        // B-16: the caller's row FOR SHARE, so a cancel (an UPDATE) on it
        // either commits first and is seen here, or waits for this write.
        // Lock order is caller, then target, the same for every tool call.
        if (callerId !== undefined && callerId !== event.taskId) {
          const caller = await trx
            .selectFrom("task")
            .select(["id", "status"])
            .where("id", "=", callerId)
            .forShare()
            .executeTakeFirst();
          if (!caller) throw new Error(`task ${callerId} not found`);
          if (caller.status !== "running") {
            throw new TaskStateError(callerId, caller.status, "caller");
          }
        }
        const locked = await trx
          .selectFrom("task")
          .select(["id", "status"])
          .where("id", "=", event.taskId)
          .forNoKeyUpdate()
          .executeTakeFirst();
        if (!locked) throw new Error(`task ${event.taskId} not found`);
        const status = locked.status as TaskStatus;
        if (callerId === event.taskId && status !== "running") {
          throw new TaskStateError(event.taskId, status, "caller");
        }
        if (guard.unlessFinished && isFinishedTaskStatus(status)) {
          throw new TaskStateError(event.taskId, status, "target");
        }
        return this.#insertNextEvent(trx, event);
      }),
    );
  }

  /**
   * B-16 `ask_user`: `running` to `waiting` and the `question` event in one
   * transaction. The lease ends (`lease_until` cleared) so the sweep leaves
   * the task alone; `claimed_by` stays as a record of who asked.
   */
  async setTaskWaiting(id: TaskId, question: NewTaskEvent): Promise<TaskEvent | null> {
    return retryOnSeqConflict(() =>
      this.db.transaction().execute(async (trx) => {
        const moved = await trx
          .updateTable("task")
          .set({ status: "waiting", lease_until: null, updated_at: sql<Date>`now()` })
          .where("id", "=", id)
          .where("status", "=", "running")
          .returning("id")
          .executeTakeFirst();
        if (!moved) return null;
        return this.#insertNextEvent(trx, { ...question, taskId: id });
      }),
    );
  }

  async #insertNextEvent(
    db: Kysely<Database> | Transaction<Database>,
    event: NewTaskEvent,
  ): Promise<TaskEvent> {
    const row = await db
      .insertInto("event")
      .values(nextEventRow(event))
      .returningAll()
      .executeTakeFirstOrThrow();
    return eventFromRow(row);
  }

  async appendEvent(event: TaskEvent): Promise<TaskEvent> {
    try {
      const row = await this.db
        .insertInto("event")
        .values(eventToRow(event))
        .returningAll()
        .executeTakeFirstOrThrow();
      return eventFromRow(row);
    } catch (err) {
      throw mapAppendEventError(err, event.taskId, event.seq);
    }
  }

  async listEvents(taskId: TaskId, afterSeq?: number): Promise<TaskEvent[]> {
    let query = this.db.selectFrom("event").selectAll().where("task_id", "=", taskId);
    if (afterSeq !== undefined) query = query.where("seq", ">", String(afterSeq));
    const rows = await query.orderBy("seq", "asc").execute();
    return rows.map(eventFromRow);
  }

  async insertEvidence(input: Evidence): Promise<Evidence> {
    const row = await this.db
      .insertInto("evidence")
      .values(evidenceToRow(input))
      .returning([
        "id",
        "task_id",
        "commit_sha",
        "kind",
        "label",
        "uri",
        "sha256",
        "created_by",
        "claims",
      ])
      .executeTakeFirstOrThrow();
    return evidenceFromRow(row);
  }

  async listEvidence(taskId: TaskId): Promise<Evidence[]> {
    const rows = await this.db
      .selectFrom("evidence")
      .select([
        "id",
        "task_id",
        "commit_sha",
        "kind",
        "label",
        "uri",
        "sha256",
        "created_by",
        "claims",
      ])
      .where("task_id", "=", taskId)
      .orderBy("created_at")
      .orderBy("id")
      .execute();
    return rows.map(evidenceFromRow);
  }

  async insertNote(input: Note): Promise<Note> {
    const row = await this.db
      .insertInto("note")
      .values(noteToRow(input))
      .returning(["id", "project_id", "body", "status", "author_task_id"])
      .executeTakeFirstOrThrow();
    return noteFromRow(row);
  }

  async listNotes(projectId: ProjectId): Promise<Note[]> {
    const rows = await this.db
      .selectFrom("note")
      .select(["id", "project_id", "body", "status", "author_task_id"])
      .where("project_id", "=", projectId)
      .orderBy("created_at")
      .orderBy("id")
      .execute();
    return rows.map(noteFromRow);
  }
}
