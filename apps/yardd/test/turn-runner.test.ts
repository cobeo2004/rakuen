import { FakeHarness } from "@rakuen/adapter-fake";
import {
  type Budget,
  type NewTask,
  type NormalizedEvent,
  orgId,
  projectId,
  taskId,
  UnimplementedWorkspaceProvider,
  type Workspace,
  type WorkspaceSpec,
  workspaceId,
} from "@rakuen/core";
import { describe, expect, it } from "vitest";
import { InMemoryScheduler, LeftForSweepError, SchedulerWorker } from "../src/scheduler.ts";
import { createTurnRunner, TurnFailedError, type TurnOutcome } from "../src/turn-runner.ts";

const budget: Budget = { inputTokens: 1, outputTokens: 1, costUsd: 0, maxDepth: 2, maxFanout: 1 };

function newTask(id: string, needsGui = false): NewTask {
  return {
    id: taskId(id),
    orgId: orgId("org"),
    projectId: projectId("proj"),
    parentId: null,
    rootId: taskId(id),
    depth: 0,
    role: "worker",
    title: id,
    prompt: `prompt ${id}`,
    harness: "fake",
    budget,
    needsGui,
  };
}

class Recorder extends UnimplementedWorkspaceProvider {
  readonly id = "recorder";
  readonly specs: WorkspaceSpec[] = [];
  readonly destroyed: string[] = [];
  constructor(
    private readonly failCreate = false,
    private readonly failDestroy = false,
  ) {
    super();
  }
  override async create(spec: WorkspaceSpec): Promise<Workspace> {
    this.specs.push(spec);
    if (this.failCreate) throw new Error("image not found");
    return {
      id: workspaceId(`ws-${spec.taskId}`),
      level: "container",
      cwd: "/w",
      taskId: spec.taskId,
    };
  }
  override async destroy(id: ReturnType<typeof workspaceId>): Promise<void> {
    this.destroyed.push(id);
    if (this.failDestroy) throw new Error("daemon gone");
  }
}

/** Run one task through a `SchedulerWorker`, which records the outcome (B-50). */
async function runOne(provider: Recorder, task = newTask("t1"), adapter = new FakeHarness()) {
  const scheduler = new InMemoryScheduler();
  const seen: NormalizedEvent[] = [];
  const outcomes: TurnOutcome[] = [];
  const warnings: string[] = [];
  const errors: unknown[] = [];
  const runner = createTurnRunner({
    scheduler,
    provider,
    adapterFor: () => adapter,
    onEvent: (event) => seen.push(event),
    onOutcome: (_task, outcome) => outcomes.push(outcome),
    onWarning: (line) => warnings.push(line),
    image: "img:1",
  });
  const worker = new SchedulerWorker(scheduler, runner, {
    idleMs: 5,
    onError: (error) => errors.push(error),
  });
  await scheduler.enqueue(task);
  worker.start();
  const deadline = Date.now() + 2_000;
  while (!scheduler.finished.has(task.id)) {
    if (Date.now() > deadline) throw new Error("timed out");
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
  await worker.stop();
  return { scheduler, seen, outcomes, warnings, errors };
}

/** Claim one task and call the runner directly, with no worker around it. */
async function claimOne(scheduler: InMemoryScheduler, task: NewTask) {
  await scheduler.enqueue(task);
  const claimed = await scheduler.claimNext();
  if (!claimed) throw new Error("nothing claimed");
  return claimed;
}

/** Throws on `finish(id, "cancelled")` the first `failures` times. */
class FlakyCancelScheduler extends InMemoryScheduler {
  cancelTries = 0;
  constructor(private readonly failures: number) {
    super();
  }
  override async finish(
    id: ReturnType<typeof taskId>,
    status: Parameters<InMemoryScheduler["finish"]>[1],
  ) {
    if (status === "cancelled" && this.cancelTries++ < this.failures) throw new Error("store down");
    return super.finish(id, status);
  }
}

/** One task through a worker, with a Ctrl-C once its turn has started. */
async function ctrlCThroughWorker(scheduler: InMemoryScheduler, stop: AbortController) {
  const outcomes: TurnOutcome[] = [];
  const warnings: string[] = [];
  const errors: unknown[] = [];
  const runner = createTurnRunner({
    scheduler,
    provider: new Recorder(),
    adapterFor: () => new FakeHarness(),
    onEvent: (event) => {
      if (event.type === "turn.started") stop.abort();
    },
    onOutcome: (_task, outcome) => outcomes.push(outcome),
    onWarning: (line) => warnings.push(line),
    signal: stop.signal,
    cancelRetryMs: 1,
  });
  const worker = new SchedulerWorker(scheduler, runner, {
    idleMs: 5,
    signal: stop.signal,
    onError: (error) => errors.push(error),
  });
  await scheduler.enqueue(newTask("ctrl-c"));
  worker.start();
  const deadline = Date.now() + 2_000;
  while (outcomes.length === 0) {
    if (Date.now() > deadline) throw new Error("timed out");
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
  await worker.stop();
  return { outcomes, warnings, errors };
}

describe("createTurnRunner", () => {
  it("runs one turn in a fresh workspace and records success", async () => {
    const provider = new Recorder();
    const { scheduler, seen, outcomes } = await runOne(provider);
    expect(provider.specs).toEqual([
      { taskId: "t1", projectId: "proj", level: "container", image: "img:1" },
    ]);
    expect(seen.map((event) => event.type)).toEqual([
      "turn.started",
      "turn.delta",
      "turn.completed",
    ]);
    expect(outcomes).toEqual([{ status: "succeeded", runId: "fake:ws-t1:1" }]);
    expect(scheduler.finished.get(taskId("t1"))).toBe("succeeded");
    expect(provider.destroyed).toEqual(["ws-t1"]);
  });

  it("records a failed turn with its reason", async () => {
    const provider = new Recorder();
    const { scheduler, outcomes, errors } = await runOne(
      provider,
      newTask("t2"),
      new FakeHarness({ fail: "error" }),
    );
    expect(outcomes[0]).toMatchObject({ status: "failed", reason: "error" });
    expect(scheduler.finished.get(taskId("t2"))).toBe("failed");
    expect(provider.destroyed).toEqual(["ws-t2"]);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toBeInstanceOf(TurnFailedError);
  });

  it("leaves the record to the worker: returns on success, throws on failure", async () => {
    const scheduler = new InMemoryScheduler();
    const outcomes: TurnOutcome[] = [];
    const make = (adapter: FakeHarness) =>
      createTurnRunner({
        scheduler,
        provider: new Recorder(),
        adapterFor: () => adapter,
        onEvent: () => {},
        onOutcome: (_task, outcome) => outcomes.push(outcome),
      });
    await make(new FakeHarness())(await claimOne(scheduler, newTask("ok")));
    await expect(
      make(new FakeHarness({ fail: "error" }))(await claimOne(scheduler, newTask("bad"))),
    ).rejects.toMatchObject({
      name: "TurnFailedError",
      outcome: { status: "failed", reason: "error" },
    });
    // onOutcome ran for both before the runner returned or threw.
    expect(outcomes.map((o) => o.status)).toEqual(["succeeded", "failed"]);
    expect(scheduler.finished.size).toBe(0);
  });

  it("records an interrupt the user did not ask for as failed", async () => {
    // A harness that reports interrupted on its own, with no Ctrl-C.
    const harness = new FakeHarness();
    harness.startTurn = async function* () {
      yield {
        seq: 1,
        type: "turn.failed",
        ts: new Date().toISOString(),
        taskId: taskId("t3"),
        payload: { runId: "fake:t3", reason: "interrupted" },
      } satisfies NormalizedEvent;
    };
    const { scheduler, outcomes } = await runOne(new Recorder(), newTask("t3"), harness);
    expect(outcomes[0]).toMatchObject({ status: "failed", reason: "interrupted" });
    expect(scheduler.finished.get(taskId("t3"))).toBe("failed");
  });

  it("fails the task when the workspace cannot be created", async () => {
    const provider = new Recorder(true);
    const { scheduler, seen, outcomes } = await runOne(provider);
    expect(seen).toEqual([]);
    expect(outcomes).toEqual([{ status: "failed", reason: "workspace: image not found" }]);
    expect(scheduler.finished.get(taskId("t1"))).toBe("failed");
    expect(provider.destroyed).toEqual([]);
  });

  it("reports a workspace it could not remove without changing the outcome", async () => {
    const provider = new Recorder(false, true);
    const { outcomes, warnings } = await runOne(provider);
    expect(outcomes[0]?.status).toBe("succeeded");
    expect(warnings).toEqual(["could not remove workspace ws-t1: daemon gone"]);
  });

  it("asks for a desktop workspace when the task needs a GUI", async () => {
    const provider = new Recorder();
    await runOne(provider, newTask("gui", true));
    expect(provider.specs[0]?.level).toBe("desktop");
  });
});

describe("createTurnRunner claim context", () => {
  it("stops the turn on a lost lease but never records it as cancelled", async () => {
    const provider = new Recorder();
    const scheduler = new InMemoryScheduler();
    const lease = new AbortController();
    const outcomes: TurnOutcome[] = [];
    const runner = createTurnRunner({
      scheduler,
      provider,
      adapterFor: () => new FakeHarness(),
      onEvent: (event) => {
        if (event.type === "turn.started") lease.abort();
      },
      onOutcome: (_task, outcome) => outcomes.push(outcome),
    });
    await scheduler.enqueue(newTask("lease"));
    const claimed = await scheduler.claimNext();
    if (!claimed) throw new Error("nothing claimed");
    await expect(runner(claimed, { signal: lease.signal })).rejects.toBeInstanceOf(TurnFailedError);
    expect(outcomes[0]).toMatchObject({ status: "failed", reason: "lease lost" });
    expect(provider.destroyed).toEqual(["ws-lease"]);
    // Another worker may own the task now: nothing is recorded here.
    expect(scheduler.finished.size).toBe(0);
  });

  it("a Ctrl-C through the worker stays cancelled", async () => {
    const stop = new AbortController();
    const provider = new Recorder();
    const scheduler = new InMemoryScheduler();
    const outcomes: TurnOutcome[] = [];
    const runner = createTurnRunner({
      scheduler,
      provider,
      adapterFor: () => new FakeHarness(),
      onEvent: (event) => {
        if (event.type === "turn.started") stop.abort();
      },
      onOutcome: (_task, outcome) => outcomes.push(outcome),
      signal: stop.signal,
    });
    const worker = new SchedulerWorker(scheduler, runner, { idleMs: 5 });
    await scheduler.enqueue(newTask("ctrl-c"));
    worker.start();
    const deadline = Date.now() + 2_000;
    while (outcomes.length === 0) {
      if (Date.now() > deadline) throw new Error("timed out");
      await new Promise((resolve) => setTimeout(resolve, 2));
    }
    await worker.stop();
    expect(outcomes[0]).toMatchObject({ status: "cancelled", reason: "interrupted" });
    // The worker's own finish afterwards is a no-op.
    expect(scheduler.finished.get(taskId("ctrl-c"))).toBe("cancelled");
  });

  it("retries recording a Ctrl-C that throws once", async () => {
    const stop = new AbortController();
    const scheduler = new FlakyCancelScheduler(1);
    const { outcomes, errors } = await ctrlCThroughWorker(scheduler, stop);
    expect(scheduler.cancelTries).toBe(2);
    expect(outcomes[0]).toMatchObject({ status: "cancelled", reason: "interrupted" });
    expect(scheduler.finished.get(taskId("ctrl-c"))).toBe("cancelled");
    expect(errors).toEqual([]);
  });

  it("leaves a Ctrl-C it cannot record for the sweep, not as failed", async () => {
    const stop = new AbortController();
    const scheduler = new FlakyCancelScheduler(Number.POSITIVE_INFINITY);
    const { outcomes, errors, warnings } = await ctrlCThroughWorker(scheduler, stop);
    expect(scheduler.cancelTries).toBe(3);
    expect(outcomes[0]).toMatchObject({ status: "cancelled" });
    expect(outcomes[0]?.reason).toContain("status not recorded: store down");
    expect(warnings).toEqual(["could not record task ctrl-c as cancelled: store down"]);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toBeInstanceOf(LeftForSweepError);
    // The worker wrote nothing: the task is still running, for the sweep.
    expect(scheduler.finished.has(taskId("ctrl-c"))).toBe(false);
    expect(await scheduler.renew(taskId("ctrl-c"))).toBe(true);
  });

  it("claims nothing more once the Ctrl-C fires", async () => {
    const stop = new AbortController();
    const scheduler = new InMemoryScheduler();
    const outcomes: TurnOutcome[] = [];
    const runner = createTurnRunner({
      scheduler,
      provider: new Recorder(),
      adapterFor: () => new FakeHarness(),
      onEvent: (event) => {
        if (event.type === "turn.started") stop.abort();
      },
      onOutcome: (_task, outcome) => outcomes.push(outcome),
      signal: stop.signal,
    });
    const worker = new SchedulerWorker(scheduler, runner, { idleMs: 5, signal: stop.signal });
    for (const id of ["q1", "q2", "q3"]) await scheduler.enqueue(newTask(id));
    worker.start();
    const deadline = Date.now() + 2_000;
    while (outcomes.length === 0) {
      if (Date.now() > deadline) throw new Error("timed out");
      await new Promise((resolve) => setTimeout(resolve, 2));
    }
    // Give a worker that kept polling time to claim the rest.
    await new Promise((resolve) => setTimeout(resolve, 50));
    await worker.stop();
    expect(outcomes).toHaveLength(1);
    expect([...scheduler.finished]).toEqual([[taskId("q1"), "cancelled"]]);
    // q2 and q3 are still queued, untouched.
    expect((await scheduler.claimNext())?.id).toBe("q2");
    expect((await scheduler.claimNext())?.id).toBe("q3");
  });

  it("reports a Ctrl-C during workspace create as interrupted, not failed", async () => {
    const stop = new AbortController();
    class SlowFail extends Recorder {
      override async create(spec: WorkspaceSpec): Promise<Workspace> {
        this.specs.push(spec);
        stop.abort();
        throw new Error("docker run failed (exit 130)");
      }
    }
    const provider = new SlowFail();
    const scheduler = new InMemoryScheduler();
    const outcomes: TurnOutcome[] = [];
    const runner = createTurnRunner({
      scheduler,
      provider,
      adapterFor: () => new FakeHarness(),
      onEvent: () => {},
      onOutcome: (_task, outcome) => outcomes.push(outcome),
      signal: stop.signal,
    });
    await scheduler.enqueue(newTask("create"));
    const claimed = await scheduler.claimNext();
    if (!claimed) throw new Error("nothing claimed");
    await runner(claimed);
    expect(outcomes).toEqual([{ status: "cancelled", reason: "interrupted" }]);
    expect(scheduler.finished.get(taskId("create"))).toBe("cancelled");
  });

  it("removes a workspace whose create finished after the Ctrl-C", async () => {
    const stop = new AbortController();
    class LateCreate extends Recorder {
      override async create(spec: WorkspaceSpec): Promise<Workspace> {
        const workspace = await super.create(spec);
        stop.abort();
        return workspace;
      }
    }
    const provider = new LateCreate();
    const scheduler = new InMemoryScheduler();
    const outcomes: TurnOutcome[] = [];
    const runner = createTurnRunner({
      scheduler,
      provider,
      adapterFor: () => new FakeHarness(),
      onEvent: () => {},
      onOutcome: (_task, outcome) => outcomes.push(outcome),
      signal: stop.signal,
    });
    await scheduler.enqueue(newTask("late"));
    const claimed = await scheduler.claimNext();
    if (!claimed) throw new Error("nothing claimed");
    await runner(claimed);
    expect(outcomes[0]).toMatchObject({ status: "cancelled", reason: "interrupted" });
    expect(provider.destroyed).toEqual(["ws-late"]);
  });

  it("stops a turn that has printed nothing yet by removing its workspace", async () => {
    // A harness that hangs before its first event, until its workspace goes.
    let gone: () => void = () => {};
    const removed = new Promise<void>((resolve) => {
      gone = resolve;
    });
    class Watched extends Recorder {
      override async destroy(id: ReturnType<typeof workspaceId>): Promise<void> {
        await super.destroy(id);
        gone();
      }
    }
    const silent = new FakeHarness();
    silent.startTurn = async function* () {
      await removed;
      yield {
        seq: 1,
        type: "turn.failed",
        ts: new Date().toISOString(),
        taskId: taskId("quiet"),
        payload: { runId: "fake:gone", reason: "exit" },
      } satisfies NormalizedEvent;
    };
    const provider = new Watched();
    const scheduler = new InMemoryScheduler();
    const stop = new AbortController();
    const outcomes: TurnOutcome[] = [];
    const runner = createTurnRunner({
      scheduler,
      provider,
      adapterFor: () => silent,
      onEvent: () => {},
      onOutcome: (_task, outcome) => outcomes.push(outcome),
      signal: stop.signal,
    });
    await scheduler.enqueue(newTask("quiet"));
    const claimed = await scheduler.claimNext();
    if (!claimed) throw new Error("nothing claimed");
    const running = runner(claimed);
    await new Promise((resolve) => setTimeout(resolve, 10));
    stop.abort();
    await running;
    expect(outcomes).toEqual([{ status: "cancelled", reason: "interrupted" }]);
    // Removed once, by the interrupt; the cleanup after the turn reuses it.
    expect(provider.destroyed).toEqual(["ws-quiet"]);
  });
});
