import { fixtureSpawner } from "@rakuen/adapter-cli-base";
import { HARNESS_CAPABILITIES, NotImplementedError, taskId, workspaceId } from "@rakuen/core";
import { describe, expect, it } from "vitest";
import { ClaudeCodeAdapter } from "../src/index.ts";

describe("ClaudeCodeAdapter", () => {
  const adapter = new ClaudeCodeAdapter({ spawner: fixtureSpawner({ lines: [] }), hostEnv: {} });

  it("reports the capabilities from the plan", () => {
    expect(adapter.id).toBe("claude-code");
    expect(adapter.capabilities).toEqual(HARNESS_CAPABILITIES["claude-code"]);
    expect(typeof adapter.steer).toBe("function");
  });

  it("keeps steer unimplemented; mid-turn steering is a later issue", async () => {
    await expect(adapter.steer("run", "hi")).rejects.toBeInstanceOf(NotImplementedError);
  });

  it("starts a turn now that the CLI adapter exists (no NotImplementedError)", () => {
    const events = adapter.startTurn(
      {
        id: workspaceId("ws"),
        level: "container",
        cwd: "/workspace",
        taskId: taskId("task"),
      },
      { prompt: "hi", mcp: [], env: {} },
    );
    expect(typeof events[Symbol.asyncIterator]).toBe("function");
  });
});
