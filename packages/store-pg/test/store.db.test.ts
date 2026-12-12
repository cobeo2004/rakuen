import { randomUUID } from "node:crypto";
import {
  type Budget,
  type NewTask,
  type OrgId,
  orgId,
  type ProjectId,
  projectId,
  type TaskEvent,
  type TaskId,
  taskId,
} from "@rakuen/core";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DuplicateEventError, PgStore } from "../src/index.js";

const url = process.env.TEST_DATABASE_URL;

const budget: Budget = {
  inputTokens: 120_000,
  outputTokens: 30_000,
  costUsd: 2.5,
  maxDepth: 2,
  maxFanout: 4,
};

/**
 * Runs only when TEST_DATABASE_URL points at a throwaway Postgres.
 * Each run migrates into its own schema and drops it afterwards.
 */
describe.skipIf(!url)("PgStore against Postgres", () => {
  const schema = `store_pg_test_${randomUUID().replaceAll("-", "")}`;
  let admin: pg.Pool;
  let pool: pg.Pool;
  let store: PgStore;
  const org: OrgId = orgId("org-1");
  const project: ProjectId = projectId("proj-1");

  function newTask(id: string, parent: TaskId | null, root: string, depth: number): NewTask {
    return {
      id: taskId(id),
      orgId: org,
      projectId: project,
      parentId: parent,
      rootId: taskId(root),
      depth,
      role: depth === 0 ? "captain" : "worker",
      title: `task ${id}`,
      prompt: `prompt for ${id}`,
      harness: "claude",
      budget,
      needsGui: depth === 1,
    };
  }

  function event(task: TaskId, seq: number, payload: Record<string, unknown>): TaskEvent {
    return {
      id: `${task}-ev-${seq}-${randomUUID()}`,
      taskId: task,
      rootId: taskId("root"),
      projectId: project,
      seq,
      type: "turn.delta",
      ts: new Date(Date.UTC(2026, 11, 11, 10, 0, seq)).toISOString(),
      payload,
    };
  }

  beforeAll(async () => {
    admin = new pg.Pool({ connectionString: url, max: 1 });
    await admin.query(`CREATE SCHEMA "${schema}"`);
    pool = new pg.Pool({ connectionString: url, options: `-c search_path=${schema}` });
    store = new PgStore(pool);
    const first = await store.migrate({ schema });
    expect(first.applied).toEqual(["0001_init", "0002_task_lease"]);
    const second = await store.migrate({ schema });
    expect(second.applied).toEqual([]);
    await pool.query("INSERT INTO org (id, name, slug) VALUES ($1, 'Acme', 'acme')", [org]);
    await pool.query(
      "INSERT INTO project (id, org_id, name, repo_url) VALUES ($1, $2, 'web', 'https://example.test/acme/web')",
      [project, org],
    );
  });

  afterAll(async () => {
    await store?.close();
    await pool?.end();
    await admin?.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await admin?.end();
  });

  it("migrates into the per-run schema only", async () => {
    const { rows } = await admin.query<{ table_name: string }>(
      "SELECT table_name FROM information_schema.tables WHERE table_schema = $1 ORDER BY table_name",
      [schema],
    );
    expect(rows.map((r) => r.table_name)).toEqual([
      "event",
      "evidence",
      "note",
      "org",
      "project",
      "rakuen_migration",
      "rakuen_migration_lock",
      "task",
      "turn",
    ]);
  });

  it("reads orgs and projects, and returns null for unknown ids", async () => {
    expect(await store.getOrg(org)).toEqual({ id: org, name: "Acme", slug: "acme" });
    expect(await store.getProject(project)).toEqual({
      id: project,
      orgId: org,
      name: "web",
      repoUrl: "https://example.test/acme/web",
    });
    expect(await store.getOrg(orgId("missing"))).toBeNull();
    expect(await store.getProject(projectId("missing"))).toBeNull();
    expect(await store.getTask(taskId("missing"))).toBeNull();
  });

  it("round-trips the task tree and starts tasks queued", async () => {
    const root = await store.insertTask(newTask("root", null, "root", 0));
    expect(root.status).toBe("queued");
    expect(root).toEqual({ ...newTask("root", null, "root", 0), status: "queued" });

    const a = await store.insertTask(newTask("child-a", taskId("root"), "root", 1));
    const b = await store.insertTask(newTask("child-b", taskId("root"), "root", 1));
    await store.insertTask(newTask("grandchild", taskId("child-a"), "root", 2));

    const fetched = await store.getTask(taskId("child-a"));
    expect(fetched).toEqual(a);
    expect(fetched?.parentId).toBe("root");
    expect(fetched?.rootId).toBe("root");
    expect(fetched?.depth).toBe(1);
    expect(fetched?.needsGui).toBe(true);
    expect(fetched?.budget).toEqual(budget);

    const children = await store.listChildTasks(taskId("root"));
    expect(children.map((t) => t.id).sort()).toEqual([a.id, b.id].sort());
    expect((await store.listChildTasks(taskId("child-a"))).map((t) => t.depth)).toEqual([2]);
    expect(await store.listChildTasks(taskId("grandchild"))).toEqual([]);
  });

  it("persists status updates and rejects unknown statuses and tasks", async () => {
    await store.updateTaskStatus(taskId("child-b"), "running");
    expect((await store.getTask(taskId("child-b")))?.status).toBe("running");
    await store.updateTaskStatus(taskId("child-b"), "succeeded");
    expect((await store.getTask(taskId("child-b")))?.status).toBe("succeeded");
    await expect(store.updateTaskStatus(taskId("nope"), "running")).rejects.toThrow(/not found/);
    await expect(store.updateTaskStatus(taskId("child-b"), "bogus" as never)).rejects.toMatchObject(
      { code: "23514" },
    );
  });

  it("rejects a duplicate (task_id, seq) with DuplicateEventError", async () => {
    const task = taskId("child-a");
    await store.appendEvent(event(task, 1, { text: "first" }));
    const dup = store.appendEvent(event(task, 1, { text: "replay" }));
    await expect(dup).rejects.toBeInstanceOf(DuplicateEventError);
    await expect(dup).rejects.toMatchObject({ taskId: task, seq: 1 });
    // The same seq on another task is fine.
    await expect(store.appendEvent(event(taskId("child-b"), 1, {}))).resolves.toMatchObject({
      seq: 1,
    });
  });

  it("lists events after a seq, in order, with payloads intact", async () => {
    const task = taskId("grandchild");
    const payloads: Record<number, Record<string, unknown>> = {
      3: { text: "three", tokens: [1, 2, 3] },
      1: { text: "one", nested: { ok: true, n: null } },
      2: { text: "two", unicode: "楽園" },
      5: {},
    };
    const written: TaskEvent[] = [];
    for (const seq of [3, 1, 5, 2]) {
      written.push(await store.appendEvent(event(task, seq, payloads[seq] ?? {})));
    }
    for (const w of written) expect(w.payload).toEqual(payloads[w.seq]);

    const all = await store.listEvents(task);
    expect(all.map((e) => e.seq)).toEqual([1, 2, 3, 5]);
    for (const e of all) {
      expect(e.payload).toEqual(payloads[e.seq]);
      expect(e.type).toBe("turn.delta");
      expect(e.projectId).toBe(project);
    }
    expect(all.find((e) => e.seq === 2)?.ts).toBe("2026-12-11T10:00:02.000Z");

    const after = await store.listEvents(task, 2);
    expect(after.map((e) => e.seq)).toEqual([3, 5]);
    expect(after[0]?.payload).toEqual(payloads[3]);
    expect(await store.listEvents(task, 5)).toEqual([]);
    expect((await store.listEvents(task, 0)).map((e) => e.seq)).toEqual([1, 2, 3, 5]);
  });

  it("round-trips evidence", async () => {
    const task = taskId("child-a");
    const first = {
      id: "ev-1",
      taskId: task,
      commitSha: "0123abc",
      kind: "test-log" as const,
      label: "unit tests",
      uri: "r2://evidence/ev-1.txt",
      sha256: "a".repeat(64),
      createdBy: "qa-bot",
      claims: ["pnpm test passes", "no live API calls"],
    };
    const second = { ...first, id: "ev-2", kind: "screenshot" as const, claims: [] };
    expect(await store.insertEvidence(first)).toEqual(first);
    expect(await store.insertEvidence(second)).toEqual(second);
    expect(await store.listEvidence(task)).toEqual([first, second]);
    expect(await store.listEvidence(taskId("root"))).toEqual([]);
  });

  it("round-trips notes", async () => {
    const active = {
      id: "note-1",
      projectId: project,
      body: "Use pnpm, not npm.",
      status: "active" as const,
      authorTaskId: null,
    };
    const pending = {
      id: "note-2",
      projectId: project,
      body: "Build before test.",
      status: "pending_review" as const,
      authorTaskId: taskId("child-a"),
    };
    expect(await store.insertNote(active)).toEqual(active);
    expect(await store.insertNote(pending)).toEqual(pending);
    expect(await store.listNotes(project)).toEqual([active, pending]);
    expect(await store.listNotes(projectId("other"))).toEqual([]);
  });
});
