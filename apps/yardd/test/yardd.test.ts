import { projectId, taskId } from "@rakuen/core";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.ts";
import { CaptainLoop } from "../src/captain.ts";
import { InMemoryScheduler } from "../src/scheduler.ts";

describe("yardd", () => {
  it("answers /health", async () => {
    const response = await createApp().request("/health");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, service: "yardd" });
  });

  it("queues a turn and then drains it", () => {
    const scheduler = new InMemoryScheduler();
    scheduler.enqueue({ taskId: taskId("task-1"), harness: "claude-code" });
    scheduler.enqueue({ taskId: taskId("task-2"), harness: "codex" });
    expect(scheduler.pending()).toBe(2);
    expect(scheduler.drain().map((turn) => turn.harness)).toEqual(["claude-code", "codex"]);
    expect(scheduler.pending()).toBe(0);
  });

  it("does not wake the Captain yet", async () => {
    const loop = new CaptainLoop();
    await expect(loop.tick(projectId("proj-1"))).resolves.toEqual({
      projectId: "proj-1",
      woke: false,
    });
  });
});
