import { randomUUID } from "node:crypto";
import {
  type Budget,
  DEFAULT_TASK_LEASE_MS,
  type NewTask,
  orgId,
  projectId,
  taskId,
} from "@rakuen/core";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createMigrator, MIGRATIONS, PgStore, RECLAIM_SEQ_RETRIES } from "../src/index.js";

const url = process.env.TEST_DATABASE_URL;

const budget: Budget = {
  inputTokens: 1_000,
  outputTokens: 1_000,
  costUsd: 1,
  maxDepth: 2,
  maxFanout: 4,
};

const org = orgId("org-lease");
const project = projectId("proj-lease");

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

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface LeaseRow {
  status: string;
  claimed_by: string | null;
  lease_until: Date | null;
  attempts: number;
}

/** B-50 leases against real Postgres. Same TEST_DATABASE_URL gate as the other DB tests. */
describe.skipIf(!url)("PgStore task leases (B-50) against Postgres", () => {
  const schema = `lease_test_${randomUUID().replaceAll("-", "")}`;
  const pools: pg.Pool[] = [];
  let admin: pg.Pool;
  let store: PgStore;

  function pool(): pg.Pool {
    const p = new pg.Pool({ connectionString: url, options: `-c search_path=${schema}`, max: 4 });
    p.on("error", () => {}); // a test ends a pool to stand in for a crash
    pools.push(p);
    return p;
  }

  async function lease(id: string): Promise<LeaseRow> {
    const { rows } = await admin.query<LeaseRow>(
      `SELECT status, claimed_by, lease_until, attempts FROM "${schema}".task WHERE id = $1`,
      [id],
    );
    const row = rows[0];
    if (!row) throw new Error(`no task ${id}`);
    return row;
  }

  /** Make a running task's lease lapse now, as if its holder stopped renewing long ago. */
  async function lapse(id: string): Promise<void> {
    await admin.query(
      `UPDATE "${schema}".task SET lease_until = now() - interval '1 second' WHERE id = $1`,
      [id],
    );
  }

  beforeAll(async () => {
    admin = new pg.Pool({ connectionString: url, max: 2 });
    await admin.query(`CREATE SCHEMA "${schema}"`);
    store = new PgStore(pool());
    await store.migrate({ schema });
    await store.db
      .insertInto("org")
      .values({ id: org, name: "Lease", slug: `lease-${schema}` })
      .execute();
    await store.db
      .insertInto("project")
      .values({ id: project, org_id: org, name: "l", repo_url: "https://example.test/l" })
      .execute();
  });

  beforeEach(async () => {
    await store.db.deleteFrom("task").execute();
  });

  afterAll(async () => {
    for (const p of pools) await p.end().catch(() => {});
    await admin?.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await admin?.end();
  });

  it("a claim records the holder, a lease on the database clock, and one attempt", async () => {
    await store.insertTask(root("l1"));
    const { rows } = await admin.query<{ now: Date }>("SELECT now() AS now");
    const dbNow = rows[0]?.now.getTime() ?? 0;
    await store.claimNextTask({ claimedBy: "worker-a", leaseMs: 60_000 });
    const row = await lease("l1");
    expect(row).toMatchObject({ status: "running", claimed_by: "worker-a", attempts: 1 });
    const ahead = (row.lease_until?.getTime() ?? 0) - dbNow;
    expect(ahead).toBeGreaterThan(55_000);
    expect(ahead).toBeLessThan(65_000);
  });

  it("a claim with no options uses the store's holder and the 5 minute default", async () => {
    await store.insertTask(root("l2"));
    await store.claimNextTask();
    const row = await lease("l2");
    expect(row.claimed_by).toBe(store.claimant);
    const ahead = (row.lease_until?.getTime() ?? 0) - Date.now();
    expect(ahead).toBeGreaterThan(DEFAULT_TASK_LEASE_MS - 30_000);
    expect(ahead).toBeLessThan(DEFAULT_TASK_LEASE_MS + 30_000);
  });

  it("only the holder renews, and only while the task is running", async () => {
    await store.insertTask(root("l3"));
    await store.claimNextTask({ claimedBy: "worker-a", leaseMs: 1_000 });
    const before = (await lease("l3")).lease_until?.getTime() ?? 0;
    expect(await store.renewTaskLease(taskId("l3"), "worker-a", 120_000)).toBe(true);
    const after = (await lease("l3")).lease_until?.getTime() ?? 0;
    expect(after - before).toBeGreaterThan(100_000);
    expect(await store.renewTaskLease(taskId("l3"), "worker-b", 120_000)).toBe(false);
    expect(await store.renewTaskLease(taskId("missing"), "worker-a", 120_000)).toBe(false);
    expect(await store.finishRunningTask(taskId("l3"), "succeeded", "worker-a")).toBe(true);
    expect(await store.renewTaskLease(taskId("l3"), "worker-a", 120_000)).toBe(false);
    // Finish clears the lease and keeps who finished it.
    expect(await lease("l3")).toMatchObject({
      status: "succeeded",
      claimed_by: "worker-a",
      lease_until: null,
    });
  });

  it("finish with a holder refuses another holder; without one it behaves as in B-10", async () => {
    await store.insertTask(root("l4"));
    await store.insertTask(root("l5"));
    await store.claimNextTask({ claimedBy: "worker-a", leaseMs: 60_000 });
    await store.claimNextTask({ claimedBy: "worker-a", leaseMs: 60_000 });
    expect(await store.finishRunningTask(taskId("l4"), "failed", "worker-b")).toBe(false);
    expect((await lease("l4")).status).toBe("running");
    expect(await store.finishRunningTask(taskId("l5"), "cancelled")).toBe(true);
    expect((await lease("l5")).status).toBe("cancelled");
  });

  it("the sweep leaves live leases alone", async () => {
    await store.insertTask(root("live"));
    await store.insertTask(root("waiting-in-queue"));
    await store.claimNextTask({ claimedBy: "worker-a", leaseMs: 60_000 });
    expect(await store.reclaimExpiredTasks({ maxAttempts: 3 })).toEqual({
      requeued: [],
      failed: [],
    });
    expect((await lease("live")).status).toBe("running");
    expect((await lease("waiting-in-queue")).status).toBe("queued");
  });

  it("a crashed worker's task is claimable again once its lease runs out", async () => {
    // Worker A runs in its own "process" (pool) and dies mid-turn.
    const crashedPool = pool();
    const a = new PgStore(crashedPool);
    await a.insertTask(root("crash"));
    await a.insertTask(root("behind"));
    const claimed = await a.claimNextTask({ claimedBy: "worker-a", leaseMs: 300 });
    expect(claimed?.id).toBe("crash");
    await crashedPool.end();

    const b = new PgStore(pool());
    // Before the lease lapses nothing is reclaimed, and B gets the next task instead.
    expect(await b.reclaimExpiredTasks({ maxAttempts: 3 })).toEqual({ requeued: [], failed: [] });
    expect((await b.claimNextTask({ claimedBy: "worker-b", leaseMs: 60_000 }))?.id).toBe("behind");
    expect(await b.claimNextTask({ claimedBy: "worker-b", leaseMs: 60_000 })).toBeNull();

    await sleep(450);
    expect(await b.reclaimExpiredTasks({ maxAttempts: 3 })).toEqual({
      requeued: ["crash"],
      failed: [],
    });
    expect(await lease("crash")).toMatchObject({
      status: "queued",
      claimed_by: null,
      lease_until: null,
      attempts: 1,
    });
    const again = await b.claimNextTask({ claimedBy: "worker-b", leaseMs: 60_000 });
    expect(again?.id).toBe("crash");
    expect(await lease("crash")).toMatchObject({
      status: "running",
      claimed_by: "worker-b",
      attempts: 2,
    });
    // A late result from the dead worker (say it was only partitioned) cannot land.
    expect(await store.renewTaskLease(taskId("crash"), "worker-a", 60_000)).toBe(false);
    expect(await store.finishRunningTask(taskId("crash"), "failed", "worker-a")).toBe(false);
    expect(await b.finishRunningTask(taskId("crash"), "succeeded", "worker-b")).toBe(true);
    expect((await lease("crash")).status).toBe("succeeded");
  });

  it("a task that keeps its lease alive is never claimed twice", async () => {
    await store.insertTask(root("kept"));
    const holder = new PgStore(pool());
    const rival = new PgStore(pool());
    expect((await holder.claimNextTask({ claimedBy: "holder", leaseMs: 250 }))?.id).toBe("kept");
    const stealing: Array<string | null> = [];
    const swept: string[] = [];
    // ~1.2s, about five lease lengths: the holder renews every 80ms while a
    // rival keeps sweeping and claiming.
    const until = Date.now() + 1_200;
    const renewals = (async () => {
      while (Date.now() < until) {
        expect(await holder.renewTaskLease(taskId("kept"), "holder", 250)).toBe(true);
        await sleep(80);
      }
    })();
    const rivalry = (async () => {
      while (Date.now() < until) {
        const result = await rival.reclaimExpiredTasks({ maxAttempts: 3 });
        swept.push(...result.requeued, ...result.failed);
        stealing.push(
          (await rival.claimNextTask({ claimedBy: "rival", leaseMs: 250 }))?.id ?? null,
        );
        await sleep(25);
      }
    })();
    await Promise.all([renewals, rivalry]);
    expect(swept).toEqual([]);
    expect(stealing.every((id) => id === null)).toBe(true);
    expect(await lease("kept")).toMatchObject({
      status: "running",
      claimed_by: "holder",
      attempts: 1,
    });
  });

  it("after N lapsed leases the task is failed with a reason event", async () => {
    await store.insertTask(root("flaky"));
    // An event the harness already wrote: the reason goes after it.
    await store.appendEvent({
      id: "flaky-e4",
      taskId: taskId("flaky"),
      rootId: taskId("flaky"),
      projectId: project,
      seq: 4,
      type: "turn.started",
      ts: new Date().toISOString(),
      payload: {},
    });
    for (let attempt = 1; attempt <= 2; attempt++) {
      expect((await store.claimNextTask({ claimedBy: `w${attempt}`, leaseMs: 60_000 }))?.id).toBe(
        "flaky",
      );
      await lapse("flaky");
      expect(await store.reclaimExpiredTasks({ maxAttempts: 3 })).toEqual({
        requeued: ["flaky"],
        failed: [],
      });
      expect((await lease("flaky")).attempts).toBe(attempt);
    }
    expect((await store.claimNextTask({ claimedBy: "w3", leaseMs: 60_000 }))?.id).toBe("flaky");
    await lapse("flaky");
    expect(await store.reclaimExpiredTasks({ maxAttempts: 3 })).toEqual({
      requeued: [],
      failed: ["flaky"],
    });
    expect(await lease("flaky")).toMatchObject({
      status: "failed",
      claimed_by: "w3",
      lease_until: null,
      attempts: 3,
    });
    const events = await store.listEvents(taskId("flaky"));
    expect(events.map((e) => [e.seq, e.type])).toEqual([
      [4, "turn.started"],
      [5, "status"],
    ]);
    expect(events[1]?.payload).toEqual({
      status: "failed",
      reason: "lease_expired",
      attempts: 3,
      claimedBy: "w3",
    });
    // A failed task is not claimable and is not swept again.
    expect(await store.claimNextTask()).toBeNull();
    expect(await store.reclaimExpiredTasks({ maxAttempts: 3 })).toEqual({
      requeued: [],
      failed: [],
    });
  });

  it("the reason event starts at seq 0 on a task with no events", async () => {
    await store.insertTask(root("quiet"));
    await store.claimNextTask({ claimedBy: "w", leaseMs: 60_000 });
    await lapse("quiet");
    expect((await store.reclaimExpiredTasks({ maxAttempts: 1 })).failed).toEqual(["quiet"]);
    expect((await store.listEvents(taskId("quiet"))).map((e) => e.seq)).toEqual([0]);
  });

  async function raceTask(id: string): Promise<void> {
    await store.insertTask(root(id));
    await store.appendEvent({
      id: `${id}-e0`,
      taskId: taskId(id),
      rootId: taskId(id),
      projectId: project,
      seq: 0,
      type: "turn.started",
      ts: new Date().toISOString(),
      payload: {},
    });
    await store.claimNextTask({ claimedBy: "dead", leaseMs: 60_000 });
    await lapse(id);
  }

  it("a sweep skips a task whose event a writer has not committed, then takes the next seq", async () => {
    await raceTask("busy");
    const writer = await pool().connect();
    try {
      await writer.query("BEGIN");
      await writer.query(
        `INSERT INTO event (id, task_id, root_id, project_id, seq, type, ts, payload)
         VALUES ('busy-e1', 'busy', 'busy', $1, 1, 'turn.output', now(), '{}'::jsonb)`,
        [project],
      );
      // The writer's foreign key check holds a key-share lock on the task row,
      // so the sweep's FOR UPDATE SKIP LOCKED passes over it instead of racing.
      expect(await store.reclaimExpiredTasks({ maxAttempts: 1 })).toEqual({
        requeued: [],
        failed: [],
      });
      await writer.query("COMMIT");
    } finally {
      writer.release();
    }
    expect(await store.reclaimExpiredTasks({ maxAttempts: 1 })).toEqual({
      requeued: [],
      failed: ["busy"],
    });
    const events = await store.listEvents(taskId("busy"));
    expect(events.map((e) => [e.seq, e.type])).toEqual([
      [0, "turn.started"],
      [1, "turn.output"],
      [2, "status"],
    ]);
  });

  /**
   * A store whose first `failures` sweep statements fail with `error` before
   * reaching Postgres. Stands in for a writer that commits seq max+1 after the
   * sweep's snapshot, a window too narrow to hit on purpose.
   */
  function storeFailingSweeps(
    failures: number,
    error: object,
  ): { store: PgStore; tries: () => number } {
    const p = pool();
    let tries = 0;
    const connect = p.connect.bind(p) as () => Promise<pg.PoolClient>;
    const patched = new WeakSet<pg.PoolClient>();
    (p as unknown as { connect: () => Promise<pg.PoolClient> }).connect = async () => {
      const client = await connect();
      if (!patched.has(client)) {
        patched.add(client);
        const query = client.query.bind(client) as (...args: unknown[]) => Promise<unknown>;
        (client as unknown as { query: (...args: unknown[]) => Promise<unknown> }).query = (
          ...args: unknown[]
        ) => {
          const text = typeof args[0] === "string" ? args[0] : "";
          if (text.includes("'lease-expired:'")) {
            tries++;
            if (tries <= failures) return Promise.reject(Object.assign(new Error("dup"), error));
          }
          return query(...args);
        };
      }
      return client;
    };
    return { store: new PgStore(p), tries: () => tries };
  }

  const seqConflict = { code: "23505", constraint: "event_task_id_seq_key" };

  it("a sweep whose reason event loses the seq race runs again", async () => {
    await raceTask("race");
    const flaky = storeFailingSweeps(2, seqConflict);
    expect(await flaky.store.reclaimExpiredTasks({ maxAttempts: 1 })).toEqual({
      requeued: [],
      failed: ["race"],
    });
    expect(flaky.tries()).toBe(3);
    expect((await store.listEvents(taskId("race"))).map((e) => e.seq)).toEqual([0, 1]);
  });

  it("a sweep gives up after RECLAIM_SEQ_RETRIES and never retries other errors", async () => {
    await raceTask("stuck");
    const always = storeFailingSweeps(Number.POSITIVE_INFINITY, seqConflict);
    await expect(always.store.reclaimExpiredTasks({ maxAttempts: 1 })).rejects.toMatchObject(
      seqConflict,
    );
    expect(always.tries()).toBe(RECLAIM_SEQ_RETRIES);
    const other = storeFailingSweeps(1, { code: "23505", constraint: "event_pkey" });
    await expect(other.store.reclaimExpiredTasks({ maxAttempts: 1 })).rejects.toMatchObject({
      constraint: "event_pkey",
    });
    expect(other.tries()).toBe(1);
    // Nothing changed: the task is still running and will be swept next time.
    expect((await lease("stuck")).status).toBe("running");
  });

  it("two sweepers at once never handle the same task twice", async () => {
    const total = 30;
    for (let i = 0; i < total; i++) {
      await store.insertTask(root(`s${String(i).padStart(2, "0")}`));
      await store.claimNextTask({ claimedBy: "dead", leaseMs: 60_000 });
    }
    await admin.query(
      `UPDATE "${schema}".task SET lease_until = now() - interval '1 second' WHERE status = 'running'`,
    );
    const a = new PgStore(pool());
    const b = new PgStore(pool());
    const results = await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        (i % 2 === 0 ? a : b).reclaimExpiredTasks({ maxAttempts: 3, limit: 7 }),
      ),
    );
    // Six sweeps of up to 7 rows may not cover all 30; finish the rest.
    results.push(await a.reclaimExpiredTasks({ maxAttempts: 3 }));
    const ids = results.flatMap((r) => r.requeued);
    expect(results.flatMap((r) => r.failed)).toEqual([]);
    expect(ids).toHaveLength(total);
    expect(new Set(ids).size).toBe(total);
    const { rows } = await admin.query<{ status: string; n: string }>(
      `SELECT status, count(*)::text AS n FROM "${schema}".task GROUP BY status`,
    );
    expect(rows).toEqual([{ status: "queued", n: String(total) }]);
  });

  it("checkSchema rejects a database migrated before 0002 with 42703", async () => {
    const old = `lease_old_${randomUUID().replaceAll("-", "")}`;
    await admin.query(`CREATE SCHEMA "${old}"`);
    const oldStore = new PgStore(
      new pg.Pool({ connectionString: url, options: `-c search_path=${old}` }),
    );
    try {
      const { error } = await createMigrator(oldStore.db, { schema: old }).migrateTo("0001_init");
      expect(error).toBeUndefined();
      await expect(oldStore.checkSchema()).rejects.toMatchObject({ code: "42703" });
    } finally {
      await oldStore.close();
      await admin.query(`DROP SCHEMA "${old}" CASCADE`);
    }
  });
});

/**
 * Migration 0002 on a database that already has 0001 and data: additive,
 * requeues a B-10 row left `running`, runs twice cleanly, and rolls back.
 */
describe.skipIf(!url)("migration 0002_task_lease on an existing database", () => {
  const schema = `lease_mig_${randomUUID().replaceAll("-", "")}`;
  let admin: pg.Pool;
  let pool: pg.Pool;
  let store: PgStore;

  beforeAll(async () => {
    admin = new pg.Pool({ connectionString: url, max: 1 });
    await admin.query(`CREATE SCHEMA "${schema}"`);
    pool = new pg.Pool({ connectionString: url, options: `-c search_path=${schema}`, max: 1 });
    store = new PgStore(pool);
  });

  afterAll(async () => {
    await store?.close();
    await pool?.end();
    await admin?.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await admin?.end();
  });

  it("upgrades 0001 data, then is a no-op, and can go down and up again", async () => {
    const migrator = createMigrator(store.db, { schema });
    expect((await migrator.migrateTo("0001_init")).error).toBeUndefined();
    await pool.query("INSERT INTO org (id, name, slug) VALUES ('o', 'O', $1)", [schema]);
    await pool.query(
      "INSERT INTO project (id, org_id, name, repo_url) VALUES ('p', 'o', 'p', 'https://example.test/p')",
    );
    for (const [id, status] of [
      ["old-queued", "queued"],
      ["old-running", "running"],
      ["old-done", "succeeded"],
    ] as const) {
      await pool.query(
        `INSERT INTO task (id, org_id, project_id, root_id, depth, role, harness, status, budget, title, prompt)
         VALUES ($1, 'o', 'p', $1, 0, 'captain', 'fake', $2, '{}', $1, $1)`,
        [id, status],
      );
    }

    expect((await store.migrate({ schema })).applied).toEqual(["0002_task_lease"]);
    expect((await store.migrate({ schema })).applied).toEqual([]);
    // The up statements are guarded, so applying them again by hand is clean too.
    await MIGRATIONS["0002_task_lease"]?.up(store.db as never);
    await expect(store.checkSchema()).resolves.toBeUndefined();

    const { rows } = await pool.query<LeaseRow & { id: string }>(
      "SELECT id, status, claimed_by, lease_until, attempts FROM task ORDER BY id",
    );
    expect(
      rows.map((r) => [r.id, r.status, r.claimed_by, r.lease_until !== null, r.attempts]),
    ).toEqual([
      ["old-done", "succeeded", null, false, 0],
      ["old-queued", "queued", null, false, 0],
      ["old-running", "running", null, true, 0],
    ]);
    // The stuck B-10 row is requeued by the first sweep, ahead of the newer queued row.
    await sleep(5);
    expect(await store.reclaimExpiredTasks({ maxAttempts: 3 })).toEqual({
      requeued: ["old-running"],
      failed: [],
    });
    expect((await store.claimNextTask({ claimedBy: "w", leaseMs: 60_000 }))?.id).toBe("old-queued");
    expect((await store.claimNextTask({ claimedBy: "w", leaseMs: 60_000 }))?.id).toBe(
      "old-running",
    );

    const down = await migrator.migrateDown();
    expect(down.error).toBeUndefined();
    expect(down.results?.[0]?.migrationName).toBe("0002_task_lease");
    const { rows: cols } = await pool.query<{ column_name: string }>(
      "SELECT column_name FROM information_schema.columns WHERE table_schema = $1 AND table_name = 'task' AND column_name IN ('claimed_by', 'lease_until', 'attempts')",
      [schema],
    );
    expect(cols).toEqual([]);
    expect((await store.migrate({ schema })).applied).toEqual(["0002_task_lease"]);
  });
});
