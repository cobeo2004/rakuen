import { randomUUID } from "node:crypto";
import {
  type Budget,
  BudgetError,
  type ChildTaskRequest,
  type NewTask,
  type NewTaskEvent,
  orgId,
  projectId,
  TaskStateError,
  taskId,
} from "@rakuen/core";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createDb, lockSpawnParentQuery, PgStore } from "../src/index.js";

const url = process.env.TEST_DATABASE_URL;

const budget: Budget = {
  inputTokens: 1_000,
  outputTokens: 1_000,
  costUsd: 1,
  maxDepth: 2,
  maxFanout: 3,
};

const org = orgId("org-spawn");
const project = projectId("proj-spawn");

function task(id: string, parent: { id: string; depth: number } | null): NewTask {
  return {
    id: taskId(id),
    orgId: org,
    projectId: project,
    parentId: parent ? taskId(parent.id) : null,
    rootId: taskId("cap"),
    depth: parent ? parent.depth + 1 : 0,
    role: parent ? "worker" : "captain",
    title: id,
    prompt: `prompt ${id}`,
    harness: "fake",
    budget,
    needsGui: false,
  };
}

function child(id: string, inputTokens = 100): ChildTaskRequest {
  return {
    id: taskId(id),
    title: `child ${id}`,
    prompt: `prompt ${id}`,
    harness: "codex",
    budget: { inputTokens, outputTokens: 10, costUsd: 0.1, maxDepth: 2, maxFanout: 0 },
    needsGui: false,
  };
}

function note(taskIdValue: string, type: NewTaskEvent["type"], text: string): NewTaskEvent {
  return {
    id: randomUUID(),
    type,
    ts: new Date().toISOString(),
    taskId: taskId(taskIdValue),
    rootId: taskId("cap"),
    projectId: project,
    payload: { text },
  };
}

/** B-15 and B-16 store paths against real Postgres. Same TEST_DATABASE_URL gate as the other DB tests. */
describe.skipIf(!url)("PgStore spawn, next-seq events and ask_user (B-15, B-16)", () => {
  const schema = `spawn_test_${randomUUID().replaceAll("-", "")}`;
  const pools: pg.Pool[] = [];
  let admin: pg.Pool;
  let store: PgStore;

  function pool(): pg.Pool {
    const p = new pg.Pool({ connectionString: url, options: `-c search_path=${schema}`, max: 8 });
    pools.push(p);
    return p;
  }

  async function running(input: NewTask): Promise<void> {
    await store.insertTask(input);
    await store.updateTaskStatus(input.id, "running");
  }

  beforeAll(async () => {
    admin = new pg.Pool({ connectionString: url, max: 2 });
    await admin.query(`CREATE SCHEMA "${schema}"`);
    store = new PgStore(pool());
    await store.migrate({ schema });
    await store.db
      .insertInto("org")
      .values({ id: org, name: "Spawn", slug: `spawn-${schema}` })
      .execute();
    await store.db
      .insertInto("project")
      .values({ id: project, org_id: org, name: "s", repo_url: "https://example.test/s" })
      .execute();
  });

  beforeEach(async () => {
    await store.db.deleteFrom("event").execute();
    await store.db.deleteFrom("task").execute();
    await running(task("cap", null));
    await running(task("w1", { id: "cap", depth: 0 }));
  });

  afterAll(async () => {
    for (const p of pools) await p.end().catch(() => {});
    await admin?.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await admin?.end();
  });

  it("inserts depth 2 children, debits the parent and appends subtask.spawned on it", async () => {
    const spawned = await store.spawnChildTasks(taskId("w1"), [child("c1", 300), child("c2", 200)]);
    expect(spawned.parent.budget).toEqual({
      ...budget,
      inputTokens: 500,
      outputTokens: 980,
      costUsd: 0.8,
    });
    expect(spawned.children.map((c) => [c.id, c.depth, c.status, c.harness, c.prompt])).toEqual([
      ["c1", 2, "queued", "codex", "prompt c1"],
      ["c2", 2, "queued", "codex", "prompt c2"],
    ]);
    expect((await store.getTask(taskId("w1")))?.budget.inputTokens).toBe(500);
    expect((await store.getTask(taskId("c1")))?.budget).toEqual(child("c1", 300).budget);
    const events = await store.listEvents(taskId("w1"));
    expect(events.map((e) => [e.seq, e.type, e.payload.childId])).toEqual([
      [0, "subtask.spawned", "c1"],
      [1, "subtask.spawned", "c2"],
    ]);
    expect(spawned.events).toEqual(events);
  });

  it("writes nothing when a spawn breaks a rule", async () => {
    await expect(store.spawnChildTasks(taskId("w1"), [child("c1", 1_001)])).rejects.toThrow(
      BudgetError,
    );
    await store.spawnChildTasks(taskId("w1"), [child("c1")]);
    await expect(store.spawnChildTasks(taskId("c1"), [child("gc")])).rejects.toThrow(
      "parent task is queued, not running",
    );
    await store.updateTaskStatus(taskId("c1"), "running");
    await expect(store.spawnChildTasks(taskId("c1"), [child("gc")])).rejects.toThrow(
      "depth 3 exceeds maxDepth 2",
    );
    expect((await store.getTask(taskId("w1")))?.budget.inputTokens).toBe(900);
    expect(await store.listChildTasks(taskId("w1"))).toHaveLength(1);
    expect(await store.listEvents(taskId("w1"))).toHaveLength(1);
    expect(await store.listEvents(taskId("c1"))).toEqual([]);
  });

  it("serialises concurrent spawns under one parent, so fan-out and budget hold", async () => {
    const results = await Promise.allSettled([
      store.spawnChildTasks(taskId("w1"), [child("a1", 400), child("a2", 100)]),
      store.spawnChildTasks(taskId("w1"), [child("b1", 400), child("b2", 100)]),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(await store.listChildTasks(taskId("w1"))).toHaveLength(2);
    expect((await store.getTask(taskId("w1")))?.budget.inputTokens).toBe(500);
  });

  it("a spawn under the root does not block a spawn in another subtree", async () => {
    // Hold the root's row with the same lock a spawn under the captain takes, mid-transaction.
    // Taking it through lockSpawnParentQuery means a switch back to FOR UPDATE fails this test.
    const holder = createDb(pool());
    await holder.transaction().execute(async (trx) => {
      await lockSpawnParentQuery(trx, taskId("cap")).execute();
      const spawn = store.spawnChildTasks(taskId("w1"), [child("c1")]);
      const timeout = new Promise((_, reject) =>
        setTimeout(() => reject(new Error("spawn waited on the root lock")), 2_000),
      );
      await expect(Promise.race([spawn, timeout])).resolves.toMatchObject({
        children: [{ id: "c1", rootId: "cap" }],
      });
    });
  });

  it("appendNextEvent numbers a task's events from 0 even when writers race", async () => {
    const stored = await Promise.all(
      Array.from({ length: 20 }, (_, i) => store.appendNextEvent(note("w1", "status", `n${i}`))),
    );
    expect(stored.map((e) => e.seq).sort((a, b) => a - b)).toEqual(
      Array.from({ length: 20 }, (_, i) => i),
    );
    const listed = await store.listEvents(taskId("w1"));
    expect(listed.map((e) => e.seq)).toEqual(Array.from({ length: 20 }, (_, i) => i));
  });

  it("a spawn and a child's message landing on the parent together both get a seq", async () => {
    await running(task("w1-child", { id: "w1", depth: 1 }));
    const [spawn] = await Promise.all([
      store.spawnChildTasks(taskId("w1"), [child("c1")]),
      ...Array.from({ length: 10 }, (_, i) =>
        store.appendNextEvent(note("w1", "subtask.message", `m${i}`)),
      ),
    ]);
    expect(spawn.children).toHaveLength(1);
    const seqs = (await store.listEvents(taskId("w1"))).map((e) => e.seq);
    expect(seqs).toEqual(Array.from({ length: 11 }, (_, i) => i));
  });

  // A cancel that is mid-commit when a tool call writes: the write waits on
  // the row lock, then sees the cancel and writes nothing. Without the check
  // under the lock, these writes land after the cancel commits.
  async function whileUncommitted(
    update: string,
    write: () => Promise<unknown>,
  ): Promise<PromiseSettledResult<unknown>> {
    const client = await admin.connect();
    try {
      await client.query("BEGIN");
      await client.query(update);
      const pending = write();
      // Long enough for the write to reach the lock and wait on it.
      await new Promise((resolve) => setTimeout(resolve, 200));
      await client.query("COMMIT");
      const [settled] = await Promise.allSettled([pending]);
      return settled as PromiseSettledResult<unknown>;
    } finally {
      client.release();
    }
  }

  it("a status note from a task being cancelled waits for the cancel and is refused", async () => {
    const settled = await whileUncommitted(
      `UPDATE "${schema}".task SET status = 'cancelled' WHERE id = 'w1'`,
      () => store.appendNextEvent(note("w1", "status", "late"), { whileRunning: taskId("w1") }),
    );
    expect(settled.status).toBe("rejected");
    expect((settled as PromiseRejectedResult).reason).toBeInstanceOf(TaskStateError);
    expect((settled as PromiseRejectedResult).reason).toMatchObject({
      role: "caller",
      status: "cancelled",
    });
    expect(await store.listEvents(taskId("w1"))).toEqual([]);
  });

  it("a message from a child being cancelled waits for the cancel and is refused", async () => {
    await running(task("c1", { id: "w1", depth: 1 }));
    const settled = await whileUncommitted(
      `UPDATE "${schema}".task SET status = 'cancelled' WHERE id = 'c1'`,
      () =>
        store.appendNextEvent(note("w1", "subtask.message", "late"), {
          whileRunning: taskId("c1"),
          unlessFinished: true,
        }),
    );
    expect(settled.status).toBe("rejected");
    expect((settled as PromiseRejectedResult).reason).toMatchObject({
      role: "caller",
      status: "cancelled",
    });
    expect(await store.listEvents(taskId("w1"))).toEqual([]);
  });

  it("a message to a parent that is finishing waits for it and is refused", async () => {
    await running(task("c1", { id: "w1", depth: 1 }));
    const settled = await whileUncommitted(
      `UPDATE "${schema}".task SET status = 'failed' WHERE id = 'w1'`,
      () =>
        store.appendNextEvent(note("w1", "subtask.message", "late"), {
          whileRunning: taskId("c1"),
          unlessFinished: true,
        }),
    );
    expect(settled.status).toBe("rejected");
    expect((settled as PromiseRejectedResult).reason).toMatchObject({
      role: "target",
      status: "failed",
    });
    expect(await store.listEvents(taskId("w1"))).toEqual([]);
  });

  it("racing a cancel, no guarded write commits after it", async () => {
    await running(task("c1", { id: "w1", depth: 1 }));
    const writes = Array.from({ length: 100 }, (_, i) =>
      store
        .appendNextEvent(note("w1", "subtask.message", `m${i}`), {
          whileRunning: taskId("c1"),
          unlessFinished: true,
        })
        .then(
          () => "written",
          (error: unknown) => {
            if (error instanceof TaskStateError) return "refused";
            throw error;
          },
        ),
    );
    const cancel = (async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      await store.updateTaskStatus(taskId("c1"), "cancelled");
      return (await store.listEvents(taskId("w1"))).length;
    })();
    const [outcomes, countAtCancel] = await Promise.all([Promise.all(writes), cancel]);
    const written = outcomes.filter((o) => o === "written").length;
    expect(written + outcomes.filter((o) => o === "refused").length).toBe(100);
    // Every write that went through was committed before the cancel.
    expect((await store.listEvents(taskId("w1"))).length).toBe(written);
    expect(written).toBeLessThanOrEqual(countAtCancel);
  });

  it("setTaskWaiting moves running to waiting with its question, once", async () => {
    await store.insertTask(task("w2", { id: "cap", depth: 0 }));
    expect((await store.claimNextTask({ claimedBy: "loop-a", leaseMs: 60_000 }))?.id).toBe("w2");
    expect(await store.renewTaskLease(taskId("w2"), "loop-a", 60_000)).toBe(true);
    const question = await store.setTaskWaiting(taskId("w2"), note("w2", "question", "which?"));
    expect(question).toMatchObject({ seq: 0, type: "question", payload: { text: "which?" } });
    const { rows } = await admin.query<{ status: string; lease_until: Date | null }>(
      `SELECT status, lease_until FROM "${schema}".task WHERE id = 'w2'`,
    );
    expect(rows[0]).toEqual({ status: "waiting", lease_until: null });
    expect(await store.setTaskWaiting(taskId("w2"), note("w2", "question", "again?"))).toBeNull();
    expect(await store.listEvents(taskId("w2"))).toHaveLength(1);
    // The loop that held the claim learns the task left `running`, and the sweep skips it.
    expect(await store.renewTaskLease(taskId("w2"), "loop-a", 60_000)).toBe(false);
    expect(await store.finishRunningTask(taskId("w2"), "succeeded", "loop-a")).toBe(false);
    expect(await store.reclaimExpiredTasks({ maxAttempts: 3 })).toEqual({
      requeued: [],
      failed: [],
    });
  });
});
