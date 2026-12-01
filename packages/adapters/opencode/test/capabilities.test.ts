import { HARNESS_CAPABILITIES, NotImplementedError, taskId, workspaceId } from "@rakuen/core";
import { describe, expect, it } from "vitest";
import { OpenCodeAdapter } from "../src/index.ts";

describe("OpenCodeAdapter", () => {
  const adapter = new OpenCodeAdapter();

  it("reports the capabilities from the plan", () => {
    expect(adapter.id).toBe("opencode");
    expect(adapter.capabilities).toEqual(HARNESS_CAPABILITIES.opencode);
    expect(adapter.steer).toBeUndefined();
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
