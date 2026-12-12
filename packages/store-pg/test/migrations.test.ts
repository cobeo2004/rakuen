import {
  type CompiledQuery,
  type DatabaseConnection,
  type Driver,
  Kysely,
  PostgresAdapter,
  PostgresIntrospector,
  PostgresQueryCompiler,
  type QueryResult,
} from "kysely";
import { describe, expect, it } from "vitest";
import { MIGRATIONS } from "../src/migrations/index.js";

/** Compile migrations to SQL without a database. */
function recordingDb(): { db: Kysely<unknown>; statements: string[] } {
  const statements: string[] = [];
  const connection: DatabaseConnection = {
    async executeQuery<R>(query: CompiledQuery): Promise<QueryResult<R>> {
      statements.push(query.sql);
      return { rows: [] };
    },
    // biome-ignore lint/correctness/useYield: the recorder never streams.
    async *streamQuery() {
      throw new Error("not supported");
    },
  };
  const driver: Driver = {
    init: async () => {},
    acquireConnection: async () => connection,
    beginTransaction: async () => {},
    commitTransaction: async () => {},
    rollbackTransaction: async () => {},
    releaseConnection: async () => {},
    destroy: async () => {},
  };
  const db = new Kysely<unknown>({
    dialect: {
      createAdapter: () => new PostgresAdapter(),
      createDriver: () => driver,
      createIntrospector: (k) => new PostgresIntrospector(k),
      createQueryCompiler: () => new PostgresQueryCompiler(),
    },
  });
  return { db, statements };
}

async function compileUp(): Promise<string> {
  const { db, statements } = recordingDb();
  for (const migration of Object.values(MIGRATIONS)) await migration.up(db);
  return statements.join(";\n");
}

describe("migrations", () => {
  it("are named NNNN_name and listed in run order", () => {
    const names = Object.keys(MIGRATIONS);
    expect(names.length).toBeGreaterThan(0);
    for (const name of names) expect(name).toMatch(/^\d{4}_[a-z0-9_]+$/);
    expect([...names].sort()).toEqual(names);
    expect(names[0]).toBe("0001_init");
    expect(names).toContain("0002_task_lease");
  });

  it("create every table the store needs, idempotently", async () => {
    const up = await compileUp();
    for (const table of ["org", "project", "task", "turn", "event", "evidence", "note"]) {
      expect(up).toContain(`CREATE TABLE IF NOT EXISTS ${table} (`);
    }
    expect(up).not.toMatch(/CREATE TABLE(?! IF NOT EXISTS)/);
    expect(up).not.toMatch(/CREATE INDEX(?! IF NOT EXISTS)/);
  });

  it("keep the task tree columns and indexes", async () => {
    const up = await compileUp();
    expect(up).toMatch(/parent_id text REFERENCES task \(id\)/);
    expect(up).toMatch(/root_id text NOT NULL REFERENCES task \(id\)/);
    expect(up).toMatch(
      /depth integer NOT NULL CONSTRAINT task_depth_nonnegative CHECK \(depth >= 0\)/,
    );
    expect(up).toContain("ON task (parent_id)");
    expect(up).toContain("ON task (root_id)");
    expect(up).toContain("ON task (status, created_at)");
  });

  it("make (task_id, seq) unique on event", async () => {
    expect(await compileUp()).toContain("CONSTRAINT event_task_id_seq_key UNIQUE (task_id, seq)");
  });

  it("leave pgvector to the compose init script", async () => {
    expect((await compileUp()).toLowerCase()).not.toContain("vector");
  });

  it("do not create an api_key table and say better-auth owns it", async () => {
    const up = await compileUp();
    expect(up).not.toMatch(/CREATE TABLE[^(]*api_key/i);
    expect(up).toMatch(/-- api_key: .*better-auth.*B-30/);
  });

  it("add the B-50 lease columns additively and idempotently", async () => {
    const { db, statements } = recordingDb();
    const lease = MIGRATIONS["0002_task_lease"];
    expect(lease).toBeDefined();
    await lease?.up(db);
    const up = statements.join(";\n");
    expect(up).toContain("ALTER TABLE task ADD COLUMN IF NOT EXISTS claimed_by text");
    expect(up).toContain("ALTER TABLE task ADD COLUMN IF NOT EXISTS lease_until timestamptz");
    expect(up).toMatch(
      /ADD COLUMN IF NOT EXISTS attempts integer NOT NULL DEFAULT 0\s+CONSTRAINT task_attempts_nonnegative CHECK \(attempts >= 0\)/,
    );
    expect(up).toContain(
      "CREATE INDEX IF NOT EXISTS task_status_lease_until_idx ON task (status, lease_until)",
    );
    // Nothing destructive on the way up, and every ADD/CREATE is guarded.
    expect(up).not.toMatch(/\bDROP\b/i);
    expect(up).not.toMatch(/ADD COLUMN(?! IF NOT EXISTS)/);
    // A B-10 row left running gets a lapsed lease so the first sweep requeues it.
    expect(up).toContain(
      "UPDATE task SET lease_until = now() WHERE status = 'running' AND lease_until IS NULL",
    );
  });
});
