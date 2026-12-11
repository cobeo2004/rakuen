import { randomUUID } from "node:crypto";
import { dedupeBySeq, projectId, type TaskEvent, taskId } from "@rakuen/core";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PgBus } from "../src/index.js";

const url = process.env.TEST_DATABASE_URL;

function event(task: string, root: string, seq: number): TaskEvent {
  return {
    id: randomUUID(),
    taskId: taskId(task),
    rootId: taskId(root),
    projectId: projectId("p1"),
    seq,
    type: "turn.delta",
    ts: "2026-12-11T10:00:00.000Z",
    payload: { seq },
  };
}

async function until(check: () => boolean, ms = 2000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!check()) {
    if (Date.now() > deadline) throw new Error("timed out waiting for delivery");
    await new Promise((r) => setTimeout(r, 10));
  }
}

const settle = () => new Promise((r) => setTimeout(r, 150));

/** Runs only when TEST_DATABASE_URL points at a throwaway Postgres. */
describe.skipIf(!url)("PgBus against Postgres", () => {
  const schema = `bus_pg_test_${randomUUID().replaceAll("-", "")}`;
  let admin: pg.Pool;
  let pool: pg.Pool;
  let bus: PgBus;

  beforeAll(async () => {
    admin = new pg.Pool({ connectionString: url, max: 1 });
    await admin.query(`CREATE SCHEMA "${schema}"`);
    pool = new pg.Pool({ connectionString: url, options: `-c search_path=${schema}` });
    // The columns PgBus reads for an oversized event. store-pg owns the real table.
    await pool.query(
      "CREATE TABLE event (id text PRIMARY KEY, task_id text, root_id text, project_id text, seq bigint, type text, ts timestamptz, payload jsonb)",
    );
    // A unique channel per run keeps parallel runs apart.
    bus = new PgBus(pool, { channel: `bus_test_${randomUUID().replaceAll("-", "")}` });
    await bus.ready();
  });

  afterAll(async () => {
    await bus?.close();
    await pool?.end();
    await admin?.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await admin?.end();
  });

  it("loads an event too big for NOTIFY from the event table", async () => {
    const seen: TaskEvent[] = [];
    const sub = bus.subscribe({ taskId: taskId("big") }, (e) => seen.push(e));
    const big = { ...event("big", "root-5", 1), payload: { text: "楽".repeat(5000) } };
    await pool.query(
      "INSERT INTO event (id, task_id, root_id, project_id, seq, type, ts, payload) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)",
      [
        big.id,
        big.taskId,
        big.rootId,
        big.projectId,
        big.seq,
        big.type,
        big.ts,
        JSON.stringify(big.payload),
      ],
    );
    await bus.publish(big);
    await until(() => seen.length === 1);
    expect(seen[0]).toEqual(big);
    sub.unsubscribe();
  });

  it("delivers to subscribers filtered by taskId and by rootId", async () => {
    const byTask: TaskEvent[] = [];
    const byRoot: TaskEvent[] = [];
    const subA = bus.subscribe({ taskId: taskId("child-a") }, (e) => byTask.push(e));
    const subB = bus.subscribe({ rootId: taskId("root-1") }, (e) => byRoot.push(e));

    const a1 = event("child-a", "root-1", 1);
    const b1 = event("child-b", "root-1", 1);
    const other = event("child-z", "root-2", 1);
    await bus.publish(a1);
    await bus.publish(b1);
    await bus.publish(other);

    await until(() => byTask.length === 1 && byRoot.length === 2);
    await settle();
    expect(byTask).toEqual([a1]);
    expect(byRoot).toEqual([a1, b1]);
    subA.unsubscribe();
    subB.unsubscribe();
  });

  it("does not surface a replayed seq twice through dedupeBySeq", async () => {
    const seen: TaskEvent[] = [];
    const sub = bus.subscribe({ taskId: taskId("dup") }, (e) => seen.push(e));
    const first = event("dup", "root-3", 7);
    await bus.publish(first);
    await bus.publish({ ...first, id: randomUUID() });
    await bus.publish(event("dup", "root-3", 8));
    await until(() => seen.length === 3);
    expect(dedupeBySeq(seen).map((e) => e.seq)).toEqual([7, 8]);
    sub.unsubscribe();
  });

  it("stops delivery after unsubscribe", async () => {
    const seen: TaskEvent[] = [];
    const sub = bus.subscribe({ taskId: taskId("gone") }, (e) => seen.push(e));
    await bus.publish(event("gone", "root-4", 1));
    await until(() => seen.length === 1);
    sub.unsubscribe();
    await bus.publish(event("gone", "root-4", 2));
    await settle();
    expect(seen.map((e) => e.seq)).toEqual([1]);
  });

  it("listens again after the LISTEN connection is killed", async () => {
    const errors: unknown[] = [];
    const channel = `bus_test_${randomUUID().replaceAll("-", "")}`;
    const local = new PgBus(pool, {
      channel,
      onError: (err) => errors.push(err),
      reconnectDelayMs: 20,
    });
    const seen: TaskEvent[] = [];
    const sub = local.subscribe({ taskId: taskId("revive") }, (e) => seen.push(e));
    await local.ready();
    await local.publish(event("revive", "root-6", 1));
    await until(() => seen.length === 1);

    const killed = await admin.query<{ ok: boolean }>(
      "SELECT pg_terminate_backend(pid) AS ok FROM pg_stat_activity WHERE query = $1",
      [`LISTEN ${channel}`],
    );
    expect(killed.rows.map((r) => r.ok)).toEqual([true]);
    await until(() => errors.length > 0);

    // Publish until the fresh LISTEN connection picks one up.
    let seq = 2;
    const deadline = Date.now() + 5000;
    while (seen.length < 2) {
      if (Date.now() > deadline) throw new Error("delivery did not come back");
      await local.publish(event("revive", "root-6", seq++));
      await new Promise((r) => setTimeout(r, 50));
    }
    await local.ready();
    expect(seen[1]?.taskId).toBe("revive");
    sub.unsubscribe();
    await local.close();
  });
});
