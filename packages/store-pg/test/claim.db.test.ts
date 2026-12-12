import { randomUUID } from "node:crypto";
import { type Budget, type NewTask, orgId, projectId, type Task, taskId } from "@rakuen/core";
import { sql } from "kysely";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PgStore } from "../src/index.js";

const url = process.env.TEST_DATABASE_URL;

const budget: Budget = {
  inputTokens: 1_000,
  outputTokens: 1_000,
  costUsd: 1,
  maxDepth: 2,
  maxFanout: 4,
};

const org = orgId("org-claim");
const project = projectId("proj-claim");

function root(id: string): NewTask {
  return {
    id: taskId(id),
    orgId: org,
    projectId: project,
    parentId: null,
    rootId: taskId(id),
    depth: 0,
    role: "captain",
    title: id,
    prompt: `prompt ${id}`,
    harness: "fake",
    budget,
    needsGui: false,
  };
}

/** B-10 claim against real Postgres. Same TEST_DATABASE_URL gate as store.db.test.ts. */
describe.skipIf(!url)("PgStore.claimNextTask against Postgres", () => {
  const schema = `claim_test_${randomUUID().replaceAll("-", "")}`;
  const pools: pg.Pool[] = [];
  let admin: pg.Pool;
  let store: PgStore;

  /** A connection string, as yardd gets from DATABASE_URL, pinned to the run's schema. */
  function schemaUrl(): string {
    return `${url}${url?.includes("?") ? "&" : "?"}options=-c%20search_path%3D${schema}`;
  }

  function pool(): pg.Pool {
    const p = new pg.Pool({ connectionString: url, options: `-c search_path=${schema}`, max: 4 });
    p.on("error", () => {}); // tests kill backends on purpose
    pools.push(p);
    return p;
  }

  beforeAll(async () => {
    admin = new pg.Pool({ connectionString: url, max: 1 });
    await admin.query(`CREATE SCHEMA "${schema}"`);
    store = new PgStore(pool());
    await store.migrate({ schema });
    await store.db
      .insertInto("org")
      .values({ id: org, name: "Claim", slug: `claim-${schema}` })
      .execute();
    await store.db
      .insertInto("project")
      .values({ id: project, org_id: org, name: "q", repo_url: "https://example.test/q" })
      .execute();
  });

  beforeEach(async () => {
    await store.db.deleteFrom("task").execute();
  });

  afterAll(async () => {
    for (const p of pools) await p.end();
    await admin?.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await admin?.end();
  });

  it("returns null when nothing is queued", async () => {
    expect(await store.claimNextTask()).toBeNull();
  });

  it("marks the claimed task running and claims in FIFO order", async () => {
    for (const id of ["t1", "t2", "t3"]) await store.insertTask(root(id));
    const first = await store.claimNextTask();
    expect(first).toEqual({ ...root("t1"), status: "running" });
    expect((await store.getTask(taskId("t1")))?.status).toBe("running");
    expect((await store.claimNextTask())?.id).toBe("t2");
    expect((await store.claimNextTask())?.id).toBe("t3");
    expect(await store.claimNextTask()).toBeNull();
  });

  it("finishRunningTask only changes a running task", async () => {
    await store.insertTask(root("run"));
    await store.insertTask(root("still-queued"));
    await store.claimNextTask();
    expect(await store.finishRunningTask(taskId("still-queued"), "failed")).toBe(false);
    expect(await store.finishRunningTask(taskId("run"), "succeeded")).toBe(true);
    expect(await store.finishRunningTask(taskId("run"), "failed")).toBe(false);
    expect(await store.finishRunningTask(taskId("missing"), "failed")).toBe(false);
    expect((await store.getTask(taskId("run")))?.status).toBe("succeeded");
    expect((await store.getTask(taskId("still-queued")))?.status).toBe("queued");
  });

  it("finishRunningTask leaves a task cancelled mid-turn alone", async () => {
    await store.insertTask(root("cancelled"));
    await store.claimNextTask();
    await store.updateTaskStatus(taskId("cancelled"), "cancelled");
    expect(await store.finishRunningTask(taskId("cancelled"), "failed")).toBe(false);
    expect((await store.getTask(taskId("cancelled")))?.status).toBe("cancelled");
  });

  it("skips tasks that are not queued", async () => {
    await store.insertTask(root("done"));
    await store.insertTask(root("next"));
    await store.updateTaskStatus(taskId("done"), "cancelled");
    expect((await store.claimNextTask())?.id).toBe("next");
  });

  it("never gives the same task to two concurrent claimers", async () => {
    const total = 40;
    for (let i = 0; i < total; i++) {
      await store.insertTask(root(`c${String(i).padStart(2, "0")}`));
    }
    // Two stores on two pools stand in for two yardd processes.
    const a = new PgStore(pool());
    const b = new PgStore(pool());
    const claims = await Promise.all(
      Array.from({ length: total + 10 }, (_, i) => (i % 2 === 0 ? a : b).claimNextTask()),
    );
    const ids = claims.filter((t): t is Task => t !== null).map((t) => t.id);
    expect(ids).toHaveLength(total);
    expect(new Set(ids).size).toBe(total);
    const { rows } = await admin.query<{ status: string; n: string }>(
      `SELECT status, count(*)::text AS n FROM "${schema}".task GROUP BY status`,
    );
    expect(rows).toEqual([{ status: "running", n: String(total) }]);
  });

  it("survives the server killing an idle client of its own pool", async () => {
    const seen: string[] = [];
    const owned = new PgStore(schemaUrl(), {
      onPoolError: (err) => seen.push((err as { code?: string }).code ?? err.message),
    });
    try {
      const { rows } = await sql<{ pid: number }>`SELECT pg_backend_pid() AS pid`.execute(owned.db);
      const pid = rows[0]?.pid;
      await admin.query("SELECT pg_terminate_backend($1)", [pid]);
      for (let i = 0; i < 100 && seen.length === 0; i++)
        await new Promise((r) => setTimeout(r, 10));
      expect(seen).toEqual(["57P01"]);
      // The pool drops the dead client and the next query gets a fresh one.
      await owned.insertTask(root("after-kill"));
      expect((await owned.claimNextTask())?.id).toBe("after-kill");
    } finally {
      await owned.close();
    }
  });

  it("checkSchema passes on a migrated schema and fails on an empty one", async () => {
    await expect(store.checkSchema()).resolves.toBeUndefined();
    const empty = `claim_empty_${randomUUID().replaceAll("-", "")}`;
    await admin.query(`CREATE SCHEMA "${empty}"`);
    const barePool = new pg.Pool({ connectionString: url, options: `-c search_path=${empty}` });
    pools.push(barePool);
    const bare = new PgStore(barePool);
    try {
      await expect(bare.checkSchema()).rejects.toMatchObject({ code: "42P01" });
    } finally {
      await admin.query(`DROP SCHEMA "${empty}" CASCADE`);
    }
  });

  it("keeps queued rows across a new connection pool (restart)", async () => {
    const before = new PgStore(schemaUrl());
    await before.insertTask(root("survivor"));
    await before.close();

    const after = new PgStore(schemaUrl());
    try {
      expect((await after.claimNextTask())?.id).toBe("survivor");
    } finally {
      await after.close();
    }
  });
});
