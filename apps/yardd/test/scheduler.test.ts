import {
  type Budget,
  type FinishedTaskStatus,
  type NewTask,
  orgId,
  projectId,
  type ReclaimedTasks,
  type Task,
  type TaskId,
  taskId,
} from "@rakuen/core";
import { describe, expect, it } from "vitest";
import { MemoryStore } from "../src/memory.ts";
import {
  InMemoryScheduler,
  LeaseSweeper,
  LeftForSweepError,
  type Scheduler,
  SchedulerWorker,
  StoreScheduler,
} from "../src/scheduler.ts";
import { leaseSettingsFromEnv, schedulerFromEnv } from "../src/scheduler-env.ts";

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

async function waitFor(check: () => boolean | Promise<boolean>, ms = 2000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!(await check())) {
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
    // A throwing handler leaves the task failed, not running; the others succeed.
    expect([...scheduler.finished]).toEqual([
      ["a", "succeeded"],
      ["boom", "failed"],
      ["c", "succeeded"],
    ]);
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

describe("SchedulerWorker stop signal", () => {
  it("claims nothing when the signal has already fired", async () => {
    const scheduler = new InMemoryScheduler();
    await scheduler.enqueue(newTask("s1"));
    const stop = new AbortController();
    stop.abort();
    let handled = 0;
    const worker = new SchedulerWorker(scheduler, async () => void handled++, {
      idleMs: 5,
      signal: stop.signal,
    });
    worker.start();
    await new Promise((resolve) => setTimeout(resolve, 30));
    await worker.stop();
    expect(handled).toBe(0);
    expect((await scheduler.claimNext())?.id).toBe("s1");
  });

  it("stops polling when the signal fires, without stop()", async () => {
    const scheduler = new InMemoryScheduler();
    const stop = new AbortController();
    let handled = 0;
    const worker = new SchedulerWorker(scheduler, async () => void handled++, {
      idleMs: 5,
      signal: stop.signal,
    });
    worker.start();
    await new Promise((resolve) => setTimeout(resolve, 10));
    stop.abort();
    await scheduler.enqueue(newTask("s2"));
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(handled).toBe(0);
    await worker.stop();
  });

  it("records nothing for a handler that leaves the task for the sweep", async () => {
    const scheduler = new InMemoryScheduler();
    await scheduler.enqueue(newTask("s3"));
    const errors: unknown[] = [];
    const worker = new SchedulerWorker(
      scheduler,
      async () => {
        throw new LeftForSweepError("could not record");
      },
      { idleMs: 5, onError: (error) => errors.push(error) },
    );
    worker.start();
    await waitFor(() => errors.length > 0);
    await worker.stop();
    expect(errors[0]).toBeInstanceOf(LeftForSweepError);
    expect(scheduler.finished.has(taskId("s3"))).toBe(false);
    expect(await scheduler.renew(taskId("s3"))).toBe(true);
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

  it("reports every failed finish() try, retries, and keeps going", async () => {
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
      {
        idleMs: 5,
        finishAttempts: 3,
        finishRetryMs: 1,
        onError: (err) => errors.push((err as Error).message),
      },
    );
    worker.start();
    await waitFor(() => seen.length === 2);
    await worker.stop();
    expect(errors).toEqual([
      "handler failed",
      "finish failed",
      "finish failed",
      "finish failed",
      "finish failed",
      "finish failed",
      "finish failed",
    ]);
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

/** A scheduler whose renewals and sweeps a test scripts. */
class ScriptedScheduler implements Scheduler {
  leaseMs = 30;
  readonly queue: Task[] = [];
  renewals = 0;
  /** Renewals answer true until this many have happened. */
  holdFor = Number.POSITIVE_INFINITY;
  renewError: Error | null = null;
  /** With `renewError`, only the first this many renewals throw. */
  failRenewals = Number.POSITIVE_INFINITY;
  /** The first this many `finish` calls throw. */
  failFinishes = 0;
  finishCalls = 0;
  readonly finished: Array<[TaskId, FinishedTaskStatus]> = [];
  sweeps: Array<ReclaimedTasks | Error> = [];
  sweepCalls = 0;

  async enqueue(task: NewTask): Promise<Task> {
    const queued: Task = { ...task, status: "queued" };
    this.queue.push(queued);
    return queued;
  }

  async claimNext(): Promise<Task | null> {
    const next = this.queue.shift();
    return next ? { ...next, status: "running" } : null;
  }

  /** How long each renewal takes to answer. */
  renewDelayMs = 0;

  async renew(_id: TaskId): Promise<boolean> {
    this.renewals++;
    if (this.renewDelayMs > 0) await new Promise((r) => setTimeout(r, this.renewDelayMs));
    if (this.renewError && this.renewals <= this.failRenewals) throw this.renewError;
    return this.renewals <= this.holdFor;
  }

  async finish(id: TaskId, status: FinishedTaskStatus): Promise<boolean> {
    this.finishCalls++;
    if (this.finishCalls <= this.failFinishes) throw new Error("finish blip");
    this.finished.push([id, status]);
    return true;
  }

  async reclaimExpired(): Promise<ReclaimedTasks> {
    this.sweepCalls++;
    const next = this.sweeps.shift() ?? { requeued: [], failed: [] };
    if (next instanceof Error) throw next;
    return next;
  }
}

describe("SchedulerWorker leases (B-50)", () => {
  it("renews the lease while the handler runs and stops renewing after", async () => {
    const scheduler = new ScriptedScheduler();
    await scheduler.enqueue(newTask("long"));
    let release = () => {};
    const done = new Promise<void>((r) => {
      release = r;
    });
    let signal: AbortSignal | null = null;
    const worker = new SchedulerWorker(
      scheduler,
      async (_task, context) => {
        signal = context.signal;
        await done;
      },
      { idleMs: 5, renewEveryMs: 10 },
    );
    worker.start();
    await waitFor(() => scheduler.renewals >= 3);
    release();
    await worker.stop();
    const after = scheduler.renewals;
    await new Promise((r) => setTimeout(r, 40));
    expect(scheduler.renewals).toBe(after);
    expect((signal as AbortSignal | null)?.aborted).toBe(false);
  });

  it("renews at a third of the lease by default", async () => {
    const scheduler = new ScriptedScheduler(); // leaseMs 30, so every 10ms
    await scheduler.enqueue(newTask("t"));
    const worker = new SchedulerWorker(
      scheduler,
      async () => {
        await new Promise((r) => setTimeout(r, 75));
      },
      { idleMs: 5 },
    );
    worker.start();
    await waitFor(() => scheduler.queue.length === 0 && scheduler.renewals > 0);
    await worker.stop();
    expect(scheduler.renewals).toBeGreaterThanOrEqual(4);
    expect(scheduler.renewals).toBeLessThanOrEqual(8);
  });

  it("aborts the turn when the lease is lost and does not mark the task", async () => {
    const scheduler = new ScriptedScheduler();
    scheduler.holdFor = 1;
    await scheduler.enqueue(newTask("lost"));
    const lost: string[] = [];
    let reason: unknown;
    const worker = new SchedulerWorker(
      scheduler,
      (_task, { signal }) =>
        new Promise<void>((_resolve, reject) => {
          signal.addEventListener("abort", () => {
            reason = signal.reason;
            reject(new Error("turn stopped"));
          });
        }),
      {
        idleMs: 5,
        renewEveryMs: 10,
        onError: () => {},
        onLeaseLost: (task) => lost.push(task.id),
      },
    );
    worker.start();
    await waitFor(() => lost.length === 1);
    await worker.stop();
    expect(lost).toEqual(["lost"]);
    expect(String(reason)).toContain("lease on task lost lost");
    // Someone else owns the task now; the worker leaves its status alone.
    expect(scheduler.finished).toEqual([]);
  });

  it("reports a renewal that throws and keeps the turn while a later one lands", async () => {
    const scheduler = new ScriptedScheduler();
    scheduler.leaseMs = 60; // safety deadline 54ms; renewals every 10ms
    scheduler.renewError = new Error("db blip");
    scheduler.failRenewals = 2;
    await scheduler.enqueue(newTask("flaky-db"));
    const errors: string[] = [];
    let aborted = false;
    const worker = new SchedulerWorker(
      scheduler,
      async (_task, { signal }) => {
        await new Promise((r) => setTimeout(r, 150));
        aborted = signal.aborted;
      },
      { idleMs: 5, renewEveryMs: 10, onError: (err) => errors.push((err as Error).message) },
    );
    worker.start();
    await waitFor(() => scheduler.finished.length === 1);
    await worker.stop();
    expect(aborted).toBe(false);
    expect(errors).toEqual(["db blip", "db blip"]);
    expect(scheduler.finished).toEqual([["flaky-db", "succeeded"]]);
  });

  it("stops the turn before the lease lapses when no renewal lands", async () => {
    const scheduler = new ScriptedScheduler();
    scheduler.leaseMs = 100; // stop at 90ms
    scheduler.renewError = new Error("db down");
    await scheduler.enqueue(newTask("cut-off"));
    const lost: Array<[string, string]> = [];
    let claimedAt = 0;
    let abortedAfter = -1;
    let reason: unknown;
    const worker = new SchedulerWorker(
      scheduler,
      (_task, { signal }) =>
        new Promise<void>((_resolve, reject) => {
          claimedAt = performance.now();
          signal.addEventListener("abort", () => {
            abortedAfter = performance.now() - claimedAt;
            reason = signal.reason;
            reject(new Error("turn stopped"));
          });
        }),
      {
        idleMs: 5,
        renewEveryMs: 20,
        onError: () => {},
        onLeaseLost: (task, why) => lost.push([task.id, why]),
      },
    );
    worker.start();
    await waitFor(() => lost.length === 1);
    await worker.stop();
    expect(lost).toEqual([["cut-off", "expired"]]);
    expect(String(reason)).toContain("no renewal confirmed for 90ms");
    expect(abortedAfter).toBeGreaterThanOrEqual(80);
    expect(abortedAfter).toBeLessThan(100);
    // It may no longer hold the task, so it records nothing.
    expect(scheduler.finished).toEqual([]);
  });

  it("records a turn that still finishes after an expired stop, once", async () => {
    const scheduler = new ScriptedScheduler();
    scheduler.leaseMs = 60; // stop at 54ms
    scheduler.renewError = new Error("db down");
    await scheduler.enqueue(newTask("late"));
    const lost: Array<[string, string]> = [];
    const worker = new SchedulerWorker(
      scheduler,
      async (_task, { signal }) => {
        // Ignores the stop and completes its work.
        await new Promise((r) => setTimeout(r, 100));
        expect(signal.aborted).toBe(true);
      },
      {
        idleMs: 5,
        renewEveryMs: 10,
        onError: () => {},
        onLeaseLost: (task, why) => lost.push([task.id, why]),
      },
    );
    worker.start();
    await waitFor(() => scheduler.finished.length === 1);
    await worker.stop();
    expect(lost).toEqual([["late", "expired"]]);
    // One try: the store takes it only from the current holder.
    expect(scheduler.finishCalls).toBe(1);
    expect(scheduler.finished).toEqual([["late", "succeeded"]]);
  });

  it("does not record a turn that finishes after the claim was taken", async () => {
    const scheduler = new ScriptedScheduler();
    scheduler.holdFor = 0;
    await scheduler.enqueue(newTask("taken"));
    const lost: Array<[string, string]> = [];
    const worker = new SchedulerWorker(scheduler, () => new Promise((r) => setTimeout(r, 60)), {
      idleMs: 5,
      renewEveryMs: 10,
      onLeaseLost: (task, why) => lost.push([task.id, why]),
    });
    worker.start();
    await waitFor(() => lost.length === 1);
    await new Promise((r) => setTimeout(r, 80));
    await worker.stop();
    expect(lost).toEqual([["taken", "taken"]]);
    expect(scheduler.finishCalls).toBe(0);
  });

  it("a renewal still in flight when the turn ends does not restart the stop timer", async () => {
    const scheduler = new ScriptedScheduler();
    scheduler.leaseMs = 100; // stop timer at 90ms
    scheduler.renewDelayMs = 40; // answers after the handler is done
    await scheduler.enqueue(newTask("quick"));
    const lost: string[] = [];
    const worker = new SchedulerWorker(scheduler, () => new Promise((r) => setTimeout(r, 15)), {
      idleMs: 5,
      renewEveryMs: 5,
      onLeaseLost: (task) => lost.push(task.id),
    });
    worker.start();
    await waitFor(() => scheduler.finished.length === 1);
    await worker.stop();
    // Well past the renewal's answer plus 90ms.
    await new Promise((r) => setTimeout(r, 200));
    expect(scheduler.renewals).toBeGreaterThanOrEqual(1);
    expect(lost).toEqual([]);
    expect(scheduler.finished).toEqual([["quick", "succeeded"]]);
  });

  it("finishes a task the handler left running, retrying a finish that throws", async () => {
    const scheduler = new ScriptedScheduler();
    scheduler.failFinishes = 2;
    await scheduler.enqueue(newTask("forgot"));
    const errors: string[] = [];
    const worker = new SchedulerWorker(scheduler, async () => {}, {
      idleMs: 5,
      finishRetryMs: 1,
      onError: (err) => errors.push((err as Error).message),
    });
    worker.start();
    await waitFor(() => scheduler.finished.length === 1);
    await worker.stop();
    expect(scheduler.finishCalls).toBe(3);
    expect(errors).toEqual(["finish blip", "finish blip"]);
    expect(scheduler.finished).toEqual([["forgot", "succeeded"]]);
  });

  it("keeps a status the handler set itself", async () => {
    const store = new MemoryStore();
    const scheduler = new StoreScheduler(store, { workerId: "w" });
    await scheduler.enqueue(newTask("own"));
    const worker = new SchedulerWorker(
      scheduler,
      async (task) => {
        await scheduler.finish(task.id, "cancelled");
      },
      { idleMs: 5 },
    );
    worker.start();
    await waitFor(async () => (await store.getTask(taskId("own")))?.status === "cancelled");
    await worker.stop();
    expect((await store.getTask(taskId("own")))?.status).toBe("cancelled");
  });

  it("InMemoryScheduler renews a claimed task until it finishes", async () => {
    const scheduler = new InMemoryScheduler({ leaseMs: 1_000 });
    expect(scheduler.leaseMs).toBe(1_000);
    await scheduler.enqueue(newTask("m"));
    expect(await scheduler.renew(taskId("m"))).toBe(false);
    await scheduler.claimNext();
    expect(await scheduler.renew(taskId("m"))).toBe(true);
    await scheduler.finish(taskId("m"), "succeeded");
    expect(await scheduler.renew(taskId("m"))).toBe(false);
    expect(await scheduler.reclaimExpired()).toEqual({ requeued: [], failed: [] });
  });
});

describe("StoreScheduler leases (B-50)", () => {
  it("claims, renews and finishes under its own worker id", async () => {
    const store = new MemoryStore();
    const a = new StoreScheduler(store, { workerId: "a", leaseMs: 1_000, maxAttempts: 2 });
    const b = new StoreScheduler(store, { workerId: "b" });
    const defaults = new StoreScheduler(store);
    expect(defaults.workerId).toMatch(/^.+:\d+:[0-9a-f]{8}$/);
    expect(new StoreScheduler(store).workerId).not.toBe(defaults.workerId);
    expect(defaults.leaseMs).toBe(5 * 60_000);
    expect(defaults.maxAttempts).toBe(3);
    await a.enqueue(newTask("s"));
    await a.claimNext();
    expect(await b.renew(taskId("s"))).toBe(false);
    expect(await a.renew(taskId("s"))).toBe(true);
    expect(await b.finish(taskId("s"), "failed")).toBe(false);
    expect(await a.finish(taskId("s"), "succeeded")).toBe(true);
    expect((await store.getTask(taskId("s")))?.status).toBe("succeeded");
  });

  it("passes the attempt limit to the store's sweep", async () => {
    const store = new MemoryStore();
    const seen: number[] = [];
    store.reclaimExpiredTasks = async ({ maxAttempts }) => {
      seen.push(maxAttempts);
      return { requeued: [], failed: [] };
    };
    await new StoreScheduler(store, { maxAttempts: 7 }).reclaimExpired();
    expect(seen).toEqual([7]);
  });

  it("rejects a lease or attempt limit below 1", () => {
    const store = new MemoryStore();
    expect(() => new StoreScheduler(store, { leaseMs: 0 })).toThrow(RangeError);
    expect(() => new StoreScheduler(store, { maxAttempts: 0 })).toThrow(RangeError);
  });
});

describe("LeaseSweeper (B-50)", () => {
  it("sweeps at start and on its timer, and reports only sweeps that did something", async () => {
    const scheduler = new ScriptedScheduler();
    scheduler.sweeps = [
      { requeued: [], failed: [] },
      { requeued: [taskId("r1")], failed: [taskId("f1")] },
    ];
    const reported: ReclaimedTasks[] = [];
    const sweeper = new LeaseSweeper(scheduler, {
      everyMs: 10,
      onReclaim: (r) => reported.push(r),
    });
    sweeper.start();
    expect(scheduler.sweepCalls).toBe(1);
    await waitFor(() => scheduler.sweepCalls >= 3);
    await sweeper.stop();
    const calls = scheduler.sweepCalls;
    await new Promise((r) => setTimeout(r, 30));
    expect(scheduler.sweepCalls).toBe(calls);
    expect(reported).toEqual([{ requeued: ["r1"], failed: ["f1"] }]);
  });

  it("reports a failing sweep and keeps sweeping", async () => {
    const scheduler = new ScriptedScheduler();
    scheduler.sweeps = [new Error("db down")];
    const errors: string[] = [];
    const sweeper = new LeaseSweeper(scheduler, {
      everyMs: 10,
      onError: (err) => errors.push((err as Error).message),
    });
    sweeper.start();
    await waitFor(() => scheduler.sweepCalls >= 2);
    await sweeper.stop();
    expect(errors).toEqual(["db down"]);
  });

  it("does not start a second sweep while one is in flight", async () => {
    const scheduler = new ScriptedScheduler();
    const sweeper = new LeaseSweeper(scheduler);
    await Promise.all([sweeper.sweep(), sweeper.sweep(), sweeper.sweep()]);
    expect(scheduler.sweepCalls).toBe(1);
  });
});

describe("lease settings from the env (B-50)", () => {
  it("defaults to a 5 minute lease, 3 attempts and a 30s sweep", () => {
    expect(leaseSettingsFromEnv({})).toEqual({
      leaseMs: 300_000,
      maxAttempts: 3,
      sweepEveryMs: 30_000,
    });
  });

  it("reads overrides and passes them to the scheduler", async () => {
    const env = {
      YARDD_TASK_LEASE_MS: "60000",
      YARDD_TASK_MAX_ATTEMPTS: "5",
      YARDD_LEASE_SWEEP_MS: "1000",
    };
    expect(leaseSettingsFromEnv(env)).toEqual({
      leaseMs: 60_000,
      maxAttempts: 5,
      sweepEveryMs: 1_000,
    });
    const picked = schedulerFromEnv({ ...env, DATABASE_URL: "postgres://nobody@127.0.0.1:1/none" });
    try {
      const scheduler = picked.scheduler as StoreScheduler;
      expect(scheduler.leaseMs).toBe(60_000);
      expect(scheduler.maxAttempts).toBe(5);
      expect(picked.lease.sweepEveryMs).toBe(1_000);
    } finally {
      await picked.close();
    }
  });

  it("throws on a value that is not plain digits", () => {
    for (const bad of ["0", "-5", "1.5", "five", "1e3", "0x10", "+5", "5 5", "Infinity"]) {
      expect(() => leaseSettingsFromEnv({ YARDD_TASK_MAX_ATTEMPTS: bad })).toThrow(
        /YARDD_TASK_MAX_ATTEMPTS must be a whole number from 1 to 1000/,
      );
    }
    expect(leaseSettingsFromEnv({ YARDD_TASK_MAX_ATTEMPTS: " 7 " }).maxAttempts).toBe(7);
  });

  it("bounds the lease to 1s through 24h and the sweep to 1s through the lease", () => {
    for (const bad of ["999", "86400001", "2147483648", "99999999999999999"]) {
      expect(() => leaseSettingsFromEnv({ YARDD_TASK_LEASE_MS: bad })).toThrow(
        /YARDD_TASK_LEASE_MS must be a whole number from 1000 to 86400000/,
      );
    }
    expect(leaseSettingsFromEnv({ YARDD_TASK_LEASE_MS: "86400000" }).leaseMs).toBe(86_400_000);
    expect(() =>
      leaseSettingsFromEnv({ YARDD_TASK_LEASE_MS: "60000", YARDD_LEASE_SWEEP_MS: "60001" }),
    ).toThrow(/YARDD_LEASE_SWEEP_MS must be a whole number from 1000 to 60000/);
    expect(() => leaseSettingsFromEnv({ YARDD_LEASE_SWEEP_MS: "999" })).toThrow(
      /YARDD_LEASE_SWEEP_MS/,
    );
    expect(() => leaseSettingsFromEnv({ YARDD_TASK_MAX_ATTEMPTS: "1001" })).toThrow(
      /YARDD_TASK_MAX_ATTEMPTS/,
    );
    // A lease shorter than the default sweep pulls the default sweep down to it.
    expect(leaseSettingsFromEnv({ YARDD_TASK_LEASE_MS: "10000" })).toEqual({
      leaseMs: 10_000,
      maxAttempts: 3,
      sweepEveryMs: 10_000,
    });
  });

  it("StoreScheduler refuses a lease past the timer limit", () => {
    expect(() => new StoreScheduler(new MemoryStore(), { leaseMs: 2_147_483_648 })).toThrow(
      /leaseMs 2147483648 must be a whole number from 1 to 2147483647/,
    );
  });
});
