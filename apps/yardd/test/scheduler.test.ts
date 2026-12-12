import { type Budget, type NewTask, orgId, projectId, type Task, taskId } from "@rakuen/core";
import { describe, expect, it } from "vitest";
import { MemoryStore } from "../src/memory.ts";
import {
  InMemoryScheduler,
  type Scheduler,
  SchedulerWorker,
  StoreScheduler,
} from "../src/scheduler.ts";
import { schedulerFromEnv } from "../src/scheduler-env.ts";

const budget: Budget = {
  inputTokens: 1_000,
  outputTokens: 1_000,
  costUsd: 1,
  maxDepth: 2,
  maxFanout: 4,
};

function newTask(id: string): NewTask {
  return {
    id: taskId(id),
    orgId: orgId("org-1"),
    projectId: projectId("proj-1"),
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

async function waitFor(check: () => boolean, ms = 2000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!check()) {
    if (Date.now() > deadline) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 5));
  }
}

describe("InMemoryScheduler", () => {
  it("is FIFO and hands out running tasks", async () => {
    const scheduler = new InMemoryScheduler();
    expect((await scheduler.enqueue(newTask("a"))).status).toBe("queued");
    await scheduler.enqueue(newTask("b"));
    expect(scheduler.pending()).toBe(2);
    expect(await scheduler.claimNext()).toMatchObject({ id: "a", status: "running" });
    expect(await scheduler.claimNext()).toMatchObject({ id: "b", status: "running" });
    expect(await scheduler.claimNext()).toBeNull();
  });

  it("rejects an empty task id", async () => {
    const task = { ...newTask("x"), id: "" as NewTask["id"] };
    await expect(new InMemoryScheduler().enqueue(task)).rejects.toThrow("taskId is required");
  });
});

describe("StoreScheduler", () => {
  it("queues through the store and flips the claimed task to running", async () => {
    const store = new MemoryStore();
    const scheduler = new StoreScheduler(store);
    await scheduler.enqueue(newTask("first"));
    await scheduler.enqueue(newTask("second"));

    const claimed = await scheduler.claimNext();
    expect(claimed?.id).toBe("first");
    expect((await store.getTask(taskId("first")))?.status).toBe("running");
    expect((await store.getTask(taskId("second")))?.status).toBe("queued");
    expect((await scheduler.claimNext())?.id).toBe("second");
    expect(await scheduler.claimNext()).toBeNull();
  });

  it("does not hand out a task that is no longer queued", async () => {
    const store = new MemoryStore();
    const scheduler = new StoreScheduler(store);
    await scheduler.enqueue(newTask("gone"));
    await scheduler.enqueue(newTask("kept"));
    await store.updateTaskStatus(taskId("gone"), "cancelled");
    expect((await scheduler.claimNext())?.id).toBe("kept");
  });
});

describe("SchedulerWorker", () => {
  it("claims queued tasks in order and keeps going after a handler error", async () => {
    const scheduler = new InMemoryScheduler();
    for (const id of ["a", "boom", "c"]) await scheduler.enqueue(newTask(id));
    const seen: string[] = [];
    const errors: Array<string | undefined> = [];
    const worker = new SchedulerWorker(
      scheduler,
      async (task) => {
        seen.push(task.id);
        if (task.id === "boom") throw new Error("handler failed");
      },
      { idleMs: 5, onError: (_err, task) => errors.push(task?.id) },
    );
    worker.start();
    await waitFor(() => seen.length === 3);
    await worker.stop();
    expect(seen).toEqual(["a", "boom", "c"]);
    expect(errors).toEqual(["boom"]);
    // A throwing handler leaves the task failed, not running.
    expect([...scheduler.finished]).toEqual([["boom", "failed"]]);
  });

  it("picks up a task enqueued while idle, and stop() ends the loop", async () => {
    const scheduler = new InMemoryScheduler();
    const seen: string[] = [];
    const worker = new SchedulerWorker(scheduler, async (task) => void seen.push(task.id), {
      idleMs: 5,
    });
    worker.start();
    worker.start(); // second start is a no-op
    await new Promise((r) => setTimeout(r, 20));
    await scheduler.enqueue(newTask("late"));
    await waitFor(() => seen.length === 1);
    await worker.stop();
    await scheduler.enqueue(newTask("after-stop"));
    await new Promise((r) => setTimeout(r, 20));
    expect(seen).toEqual(["late"]);
  });

  it("reports a failing claim and retries after idling", async () => {
    let calls = 0;
    const flaky: Scheduler = {
      enqueue: async () => {
        throw new Error("unused");
      },
      claimNext: async (): Promise<Task | null> => {
        calls += 1;
        if (calls === 1) throw new Error("db down");
        return null;
      },
      finish: async () => true,
    };
    const errors: string[] = [];
    const worker = new SchedulerWorker(flaky, async () => {}, {
      idleMs: 5,
      onError: (err) => errors.push((err as Error).message),
    });
    worker.start();
    await waitFor(() => calls >= 3);
    await worker.stop();
    expect(errors).toEqual(["db down"]);
  });

  it("stop() waits for the task in hand", async () => {
    const scheduler = new InMemoryScheduler();
    await scheduler.enqueue(newTask("slow"));
    let finished = false;
    let started = false;
    const worker = new SchedulerWorker(
      scheduler,
      async () => {
        started = true;
        await new Promise((r) => setTimeout(r, 30));
        finished = true;
      },
      { idleMs: 5 },
    );
    worker.start();
    await waitFor(() => started);
    await worker.stop();
    expect(finished).toBe(true);
  });
});

describe("SchedulerWorker with a store", () => {
  it("marks the task failed in the store when the handler throws", async () => {
    const store = new MemoryStore();
    const scheduler = new StoreScheduler(store);
    await scheduler.enqueue(newTask("crash"));
    let handled = false;
    const worker = new SchedulerWorker(
      scheduler,
      async () => {
        handled = true;
        throw new Error("turn failed");
      },
      { idleMs: 5, onError: () => {} },
    );
    worker.start();
    await waitFor(() => handled);
    await worker.stop();
    expect((await store.getTask(taskId("crash")))?.status).toBe("failed");
  });

  it("reports a finish() failure too, and keeps going", async () => {
    const scheduler = new InMemoryScheduler();
    await scheduler.enqueue(newTask("x"));
    await scheduler.enqueue(newTask("y"));
    scheduler.finish = async () => {
      throw new Error("finish failed");
    };
    const errors: string[] = [];
    const seen: string[] = [];
    const worker = new SchedulerWorker(
      scheduler,
      async (task) => {
        seen.push(task.id);
        if (task.id === "x") throw new Error("handler failed");
      },
      { idleMs: 5, onError: (err) => errors.push((err as Error).message) },
    );
    worker.start();
    await waitFor(() => seen.length === 2);
    await worker.stop();
    expect(errors).toEqual(["handler failed", "finish failed"]);
  });
});

describe("finish only ends a running task", () => {
  it("does not overwrite a task cancelled mid-turn", async () => {
    const store = new MemoryStore();
    const scheduler = new StoreScheduler(store);
    await scheduler.enqueue(newTask("cancel-me"));
    let handled = false;
    const worker = new SchedulerWorker(
      scheduler,
      async (task) => {
        // Someone cancels the task while its turn runs, then the turn fails.
        await store.updateTaskStatus(task.id, "cancelled");
        handled = true;
        throw new Error("turn failed after cancel");
      },
      { idleMs: 5, onError: () => {} },
    );
    worker.start();
    await waitFor(() => handled);
    await worker.stop();
    expect((await store.getTask(taskId("cancel-me")))?.status).toBe("cancelled");
  });

  it("returns true for a running task and false otherwise", async () => {
    const store = new MemoryStore();
    const scheduler = new StoreScheduler(store);
    await scheduler.enqueue(newTask("r"));
    await scheduler.enqueue(newTask("q"));
    await scheduler.claimNext();
    expect(await scheduler.finish(taskId("q"), "succeeded")).toBe(false);
    expect(await scheduler.finish(taskId("r"), "succeeded")).toBe(true);
    expect(await scheduler.finish(taskId("r"), "failed")).toBe(false);
    expect(await scheduler.finish(taskId("missing"), "failed")).toBe(false);
    expect((await store.getTask(taskId("r")))?.status).toBe("succeeded");
    expect((await store.getTask(taskId("q")))?.status).toBe("queued");
  });
});

describe("schedulerFromEnv", () => {
  it("uses the in-memory queue without DATABASE_URL", async () => {
    const picked = schedulerFromEnv({});
    expect(picked.kind).toBe("memory");
    expect(picked.scheduler).toBeInstanceOf(InMemoryScheduler);
    expect(await picked.check()).toBeNull();
    await picked.close();
  });

  it("uses the durable store scheduler when DATABASE_URL is set", async () => {
    // The pg pool is lazy, so nothing connects here.
    const picked = schedulerFromEnv({ DATABASE_URL: "postgres://nobody@127.0.0.1:1/none" });
    expect(picked.kind).toBe("postgres");
    expect(picked.scheduler).toBeInstanceOf(StoreScheduler);
    await picked.close();
  });

  it("boot check says to run db:migrate when Postgres is unreachable", async () => {
    const picked = schedulerFromEnv({ DATABASE_URL: "postgres://nobody@127.0.0.1:1/none" });
    try {
      const problem = await picked.check();
      expect(problem).toMatch(/^yardd scheduler: Postgres task table is not reachable/);
      expect(problem).toContain("Run pnpm db:migrate");
      expect(problem).not.toContain("nobody@");
    } finally {
      await picked.close();
    }
  });
});
