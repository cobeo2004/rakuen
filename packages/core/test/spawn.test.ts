import { describe, expect, it } from "vitest";
import {
  type Budget,
  BudgetError,
  type ChildTaskRequest,
  orgId,
  planChildSpawn,
  projectId,
  subtaskSpawnedPayload,
  type Task,
  taskId,
} from "../src/index.ts";

const budget: Budget = {
  inputTokens: 1000,
  outputTokens: 500,
  costUsd: 2,
  maxDepth: 2,
  maxFanout: 3,
};

function parentAt(depth: number, overrides: Partial<Task> = {}): Task {
  return {
    id: taskId(`p${depth}`),
    orgId: orgId("org"),
    projectId: projectId("proj"),
    parentId: depth === 0 ? null : taskId("above"),
    rootId: taskId("root"),
    depth,
    role: depth === 0 ? "captain" : "worker",
    title: "parent",
    prompt: "do it",
    harness: "claude-code",
    status: "running",
    budget,
    needsGui: false,
    ...overrides,
  };
}

function child(id: string, grant: Partial<Budget> = {}): ChildTaskRequest {
  return {
    id: taskId(id),
    title: `child ${id}`,
    prompt: `prompt ${id}`,
    harness: "codex",
    budget: {
      inputTokens: 100,
      outputTokens: 50,
      costUsd: 0.5,
      maxDepth: 2,
      maxFanout: 0,
      ...grant,
    },
    needsGui: false,
  };
}

describe("planChildSpawn (B-15)", () => {
  it("lets a depth 1 worker spawn a depth 2 child under the same root", () => {
    const plan = planChildSpawn(parentAt(1), 0, [child("c1")]);
    expect(plan.children).toEqual([
      {
        id: "c1",
        orgId: "org",
        projectId: "proj",
        parentId: "p1",
        rootId: "root",
        depth: 2,
        role: "worker",
        title: "child c1",
        prompt: "prompt c1",
        harness: "codex",
        budget: { inputTokens: 100, outputTokens: 50, costUsd: 0.5, maxDepth: 2, maxFanout: 0 },
        needsGui: false,
      },
    ]);
  });

  it("refuses a spawn from depth 2", () => {
    expect(() => planChildSpawn(parentAt(2), 0, [child("c1")])).toThrow(
      new BudgetError("depth 3 exceeds maxDepth 2"),
    );
  });

  it("holds the MVP depth cap even when the parent budget allows deeper", () => {
    const parent = parentAt(2, { budget: { ...budget, maxDepth: 3 } });
    expect(() => planChildSpawn(parent, 0, [child("c1", { maxDepth: 3 })])).toThrow(BudgetError);
  });

  it("takes each grant out of what the grants before it left", () => {
    const plan = planChildSpawn(parentAt(0), 0, [
      child("c1", { inputTokens: 600 }),
      child("c2", { inputTokens: 400 }),
    ]);
    expect(plan.parentBudget).toEqual({ ...budget, inputTokens: 0, outputTokens: 400, costUsd: 1 });
  });

  it("refuses the whole call when the grants add up to more than the parent has", () => {
    expect(() =>
      planChildSpawn(parentAt(0), 0, [
        child("c1", { inputTokens: 600 }),
        child("c2", { inputTokens: 401 }),
      ]),
    ).toThrow(new BudgetError("child inputTokens exceed the parent remainder"));
  });

  it("refuses a child that asks for more cost than the parent has", () => {
    expect(() => planChildSpawn(parentAt(0), 0, [child("c1", { costUsd: 2.01 })])).toThrow(
      new BudgetError("child costUsd exceeds the parent remainder"),
    );
  });

  it("counts existing children against maxFanout", () => {
    expect(() => planChildSpawn(parentAt(0), 2, [child("c1"), child("c2")])).toThrow(
      new BudgetError("fan-out 4 exceeds maxFanout 3"),
    );
    expect(planChildSpawn(parentAt(0), 2, [child("c1")]).children).toHaveLength(1);
  });

  it("refuses an empty spawn and a parent that is not running", () => {
    expect(() => planChildSpawn(parentAt(0), 0, [])).toThrow(BudgetError);
    expect(() => planChildSpawn(parentAt(0, { status: "waiting" }), 0, [child("c1")])).toThrow(
      new BudgetError("parent task is waiting, not running"),
    );
  });

  it("refuses a child that asks for more fan-out than the parent has", () => {
    expect(() => planChildSpawn(parentAt(0), 0, [child("c1", { maxFanout: 4 })])).toThrow(
      new BudgetError("child maxFanout exceeds the parent maxFanout"),
    );
    expect(planChildSpawn(parentAt(0), 0, [child("c1", { maxFanout: 3 })]).children).toHaveLength(
      1,
    );
  });

  it.each([
    ["inputTokens", { inputTokens: 0 }],
    ["outputTokens", { outputTokens: 0 }],
    ["costUsd", { costUsd: 0 }],
    ["costUsd under a micro-dollar", { costUsd: 0.0000001 }],
  ])("refuses a child with no %s", (_, grant) => {
    expect(() => planChildSpawn(parentAt(0), 0, [child("c1", grant)])).toThrow(
      new BudgetError("child budget needs tokens and cost above zero"),
    );
  });

  it("splits cost exactly: $0.30 covers $0.10 and $0.20", () => {
    const parent = parentAt(0, { budget: { ...budget, costUsd: 0.3 } });
    const plan = planChildSpawn(parent, 0, [
      child("c1", { costUsd: 0.1 }),
      child("c2", { costUsd: 0.2 }),
    ]);
    expect(plan.parentBudget.costUsd).toBe(0);
    expect(() =>
      planChildSpawn(parent, 0, [
        child("c1", { costUsd: 0.1 }),
        child("c2", { costUsd: 0.200001 }),
      ]),
    ).toThrow(new BudgetError("child costUsd exceeds the parent remainder"));
  });

  it("compares cost in micro-dollars: one child asking 0.1 + 0.2 fits a $0.30 parent", () => {
    expect(0.1 + 0.2).toBeGreaterThan(0.3);
    const parent = parentAt(0, { budget: { ...budget, costUsd: 0.3 } });
    const plan = planChildSpawn(parent, 0, [child("c1", { costUsd: 0.1 + 0.2 })]);
    expect(plan.children[0]?.budget.costUsd).toBe(0.3);
    expect(plan.parentBudget.costUsd).toBe(0);
  });

  it("stores the granted cost rounded to micro-dollars", () => {
    const parent = parentAt(0, { budget: { ...budget, costUsd: 0.000001 } });
    const plan = planChildSpawn(parent, 0, [child("c1", { costUsd: 0.0000014 })]);
    expect(plan.children[0]?.budget.costUsd).toBe(0.000001);
    expect(plan.parentBudget.costUsd).toBe(0);
  });

  it("does not change the parent it was given", () => {
    const parent = parentAt(0);
    planChildSpawn(parent, 0, [child("c1")]);
    expect(parent.budget).toEqual(budget);
  });

  it("describes the child in the subtask.spawned payload", () => {
    const [planned] = planChildSpawn(parentAt(0), 0, [child("c1")]).children;
    expect(planned && subtaskSpawnedPayload(planned)).toEqual({
      childId: "c1",
      title: "child c1",
      harness: "codex",
      depth: 1,
      budget: { inputTokens: 100, outputTokens: 50, costUsd: 0.5, maxDepth: 2, maxFanout: 0 },
    });
  });
});
