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
import { InMemoryScheduler } from "../src/scheduler.ts";
import { createTurnRunner, type TurnOutcome } from "../src/turn-runner.ts";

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

async function runOne(provider: Recorder, task = newTask("t1"), adapter = new FakeHarness()) {
  const scheduler = new InMemoryScheduler();
  const seen: NormalizedEvent[] = [];
  const outcomes: TurnOutcome[] = [];
  const warnings: string[] = [];
  const runner = createTurnRunner({
    scheduler,
    provider,
    adapterFor: () => adapter,
    onEvent: (event) => seen.push(event),
    onOutcome: (_task, outcome) => outcomes.push(outcome),
    onWarning: (line) => warnings.push(line),
    image: "img:1",
  });
  await scheduler.enqueue(task);
  const claimed = await scheduler.claimNext();
  if (!claimed) throw new Error("nothing claimed");
  await runner(claimed);
  return { scheduler, seen, outcomes, warnings };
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
    const { scheduler, outcomes } = await runOne(
      provider,
      newTask("t2"),
      new FakeHarness({ fail: "error" }),
    );
    expect(outcomes[0]).toMatchObject({ status: "failed", reason: "error" });
    expect(scheduler.finished.get(taskId("t2"))).toBe("failed");
    expect(provider.destroyed).toEqual(["ws-t2"]);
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
  it("interrupts the turn when the claim's own signal aborts (B-50 lease loss)", async () => {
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
    await runner(claimed, { signal: lease.signal });
    expect(outcomes[0]).toMatchObject({ status: "cancelled", reason: "interrupted" });
    expect(provider.destroyed).toEqual(["ws-lease"]);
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
