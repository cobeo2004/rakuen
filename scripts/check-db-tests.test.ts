import { describe, expect, it } from "vitest";
import { evaluateDbTests } from "./check-db-tests.mjs";

describe("db test guard", () => {
  it("fails when every DB test skipped", () => {
    const result = evaluateDbTests({
      numTotalTests: 13,
      numPassedTests: 0,
      numFailedTests: 0,
      numPendingTests: 13,
    });
    expect(result.ok).toBe(false);
    expect(result.message).toContain("TEST_DATABASE_URL");
  });

  it("fails on an empty report and on a partial skip", () => {
    expect(evaluateDbTests({}).ok).toBe(false);
    expect(evaluateDbTests({ numTotalTests: 13, numPassedTests: 12, numPendingTests: 1 }).ok).toBe(
      false,
    );
  });

  it("fails when a test failed", () => {
    expect(evaluateDbTests({ numTotalTests: 2, numPassedTests: 1, numFailedTests: 1 }).ok).toBe(
      false,
    );
  });

  it("passes when every DB test ran and passed", () => {
    const result = evaluateDbTests({
      numTotalTests: 13,
      numPassedTests: 13,
      numFailedTests: 0,
      numPendingTests: 0,
      numTodoTests: 0,
    });
    expect(result).toEqual({
      ok: true,
      message: "db tests: 13 passed, 0 failed, 0 skipped, 13 total",
    });
  });
});
