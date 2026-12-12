import type {
  Evidence,
  FinishedTaskStatus,
  NewTask,
  Note,
  Org,
  OrgId,
  Project,
  ProjectId,
  Store,
  Task,
  TaskEvent,
  TaskId,
  TaskStatus,
} from "@rakuen/core";
import { Kysely, PostgresDialect, sql } from "kysely";
import pg from "pg";
import { mapAppendEventError } from "./errors.js";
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

/**
 * The B-10 claim as one statement, exported so tests can check the SQL
 * without a database. See `PgStore.claimNextTask`.
 */
export function claimNextTaskQuery(db: Kysely<Database>) {
  return db
    .updateTable("task")
    .set({ status: "running", updated_at: sql<Date>`now()` })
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
   * Fail fast when the database is unreachable or not migrated: runs
   * `SELECT 1 FROM task LIMIT 0`, which reads no rows.
   */
  async checkSchema(): Promise<void> {
    await sql`SELECT 1 FROM task LIMIT 0`.execute(this.db);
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
  async claimNextTask(): Promise<Task | null> {
    const row = await claimNextTaskQuery(this.db).executeTakeFirst();
    return row ? taskFromRow(row) : null;
  }

  /** `UPDATE ... WHERE id = $1 AND status = 'running'`; true when a row changed. */
  async finishRunningTask(id: TaskId, status: FinishedTaskStatus): Promise<boolean> {
    const result = await this.db
      .updateTable("task")
      .set({ status, updated_at: sql<Date>`now()` })
      .where("id", "=", id)
      .where("status", "=", "running")
      .executeTakeFirst();
    return result.numUpdatedRows > 0n;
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
