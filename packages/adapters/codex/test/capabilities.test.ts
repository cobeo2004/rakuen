import { HARNESS_CAPABILITIES, NotImplementedError, taskId, workspaceId } from "@rakuen/core";
import { describe, expect, it } from "vitest";
import { CodexAdapter } from "../src/index.ts";

describe("CodexAdapter", () => {
  const adapter = new CodexAdapter();

  it("reports the capabilities from the plan", () => {
    expect(adapter.id).toBe("codex");
    expect(adapter.capabilities).toEqual(HARNESS_CAPABILITIES.codex);
    expect(typeof adapter.steer).toBe("function");
  });

  it("refuses to start a turn until the CLI adapter is built", () => {
    expect(() =>
      adapter.startTurn(
        {
          id: workspaceId("ws"),
          level: "container",
          cwd: "/workspace",
          taskId: taskId("task"),
        },
        { prompt: "hi", mcp: [], env: {} },
      ),
    ).toThrow(NotImplementedError);
  });
});
