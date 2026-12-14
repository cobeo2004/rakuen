import { describe, expect, it } from "vitest";
import {
  assertCanSpawn,
  type Budget,
  BudgetError,
  debitBudget,
  handDownBudget,
  MVP_MAX_DEPTH,
  taskId,
  toMicroUsd,
} from "../src/index.ts";

const parent: Budget = {
  inputTokens: 1000,
  outputTokens: 500,
  costUsd: 2,
  maxDepth: MVP_MAX_DEPTH,
  maxFanout: 4,
};

describe("handDownBudget", () => {
  it("returns the child grant when it fits in the parent remainder", () => {
    const child: Budget = {
      inputTokens: 100,
      outputTokens: 50,
      costUsd: 0.25,
      maxDepth: MVP_MAX_DEPTH,
      maxFanout: 2,
    };
    expect(handDownBudget(parent, child)).toEqual(child);
    expect(parent.inputTokens).toBe(1000);
  });

  it("rejects a child that asks for more than the parent has left", () => {
    const child: Budget = { ...parent, inputTokens: parent.inputTokens + 1 };
    expect(() => handDownBudget(parent, child)).toThrow(BudgetError);
  });

  it("rejects a negative grant", () => {
    const child: Budget = { ...parent, costUsd: -1 };
    expect(() => handDownBudget(parent, child)).toThrow(/negative/);
  });
});

describe("debitBudget", () => {
  it("subtracts the granted tokens and cost and keeps the parent's caps", () => {
    const child: Budget = {
      inputTokens: 100,
      outputTokens: 40,
      costUsd: 0.5,
      maxDepth: 1,
      maxFanout: 1,
    };
    expect(debitBudget(parent, child)).toEqual({
      inputTokens: 900,
      outputTokens: 460,
      costUsd: 1.5,
      maxDepth: MVP_MAX_DEPTH,
      maxFanout: 4,
    });
  });
});

describe("assertCanSpawn", () => {
  it("allows a child at the MVP depth cap", () => {
    expect(() => assertCanSpawn(1, MVP_MAX_DEPTH)).not.toThrow();
  });

  it("rejects a spawn that would pass the cap", () => {
    expect(() => assertCanSpawn(MVP_MAX_DEPTH, MVP_MAX_DEPTH)).toThrow(BudgetError);
  });
});

describe("ids", () => {
  it("rejects an empty id", () => {
    expect(() => taskId("  ")).toThrow(/TaskId/);
  });
});

describe("cost in micro-dollars", () => {
  it("debits cost without float drift", () => {
    let left = { ...parent, costUsd: 0.3 };
    left = debitBudget(left, { ...parent, costUsd: 0.1 });
    left = debitBudget(left, { ...parent, costUsd: 0.2 });
    expect(left.costUsd).toBe(0);
    expect(toMicroUsd(0.1 + 0.2)).toBe(300_000);
  });
});
