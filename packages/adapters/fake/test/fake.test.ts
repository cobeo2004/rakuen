import { type StartTurnRequest, taskId, type Workspace, workspaceId } from "@rakuen/core";
import { describe, expect, it } from "vitest";
import { collectEvents, FakeHarness } from "../src/index.ts";

const ws: Workspace = {
  id: workspaceId("ws-1"),
  level: "container",
  cwd: "/workspace",
  taskId: taskId("task-1"),
};

const req: StartTurnRequest = {
  prompt: "say hello",
  mcp: [{ name: "yard", transport: "http", url: "http://yardd/mcp" }],
  env: {},
};

function payloadString(payload: Readonly<Record<string, unknown>>, key: string): string {
  const value = payload[key];
  if (typeof value !== "string") throw new Error(`expected string payload.${key}`);
  return value;
}

describe("FakeHarness", () => {
  it("emits a started, delta, completed turn and reports the MCP server", async () => {
    const harness = new FakeHarness();
    const events = await collectEvents(harness.startTurn(ws, req));
    expect(events.map((event) => event.type)).toEqual([
      "turn.started",
      "turn.delta",
      "turn.completed",
    ]);
    expect(events[0]?.payload.mcp).toEqual(["yard"]);
    expect(events[1]?.payload.text).toBe("say hello");
    expect(events.every((event) => event.taskId === ws.taskId)).toBe(true);
  });

  it("resumes when the caller passes the previous session id", async () => {
    const harness = new FakeHarness();
    const first = await collectEvents(harness.startTurn(ws, req));
    const completed = first[2];
    if (!completed) throw new Error("missing completion");
    const sessionId = payloadString(completed.payload, "sessionId");
    const second = await collectEvents(harness.startTurn(ws, { ...req, sessionId }));
    expect(second[0]?.payload.resumed).toBe(true);
    expect(second[0]?.payload.sessionId).toBe(sessionId);
  });

  it("fails cleanly on empty output and reports zero usage", async () => {
    const harness = new FakeHarness({ fail: "empty" });
    const events = await collectEvents(harness.startTurn(ws, req));
    expect(events.map((event) => event.type)).toEqual(["turn.started", "turn.failed"]);
    expect(events[1]?.payload.reason).toBe("empty");
    const started = events[0];
    if (!started) throw new Error("missing start");
    expect(
      harness.usage({
        runId: payloadString(started.payload, "runId"),
        status: "failed",
      }),
    ).toEqual({ inputTokens: 0, outputTokens: 0, costUsd: 0, model: "fake" });
  });

  it("interrupts between start and the rest of the turn", async () => {
    const harness = new FakeHarness();
    const iterator = harness.startTurn(ws, req)[Symbol.asyncIterator]();
    const first = await iterator.next();
    if (first.done || !first.value) throw new Error("expected the started event");
    await harness.interrupt(payloadString(first.value.payload, "runId"));
    const rest = await collectEvents({
      [Symbol.asyncIterator]: () => iterator,
    });
    expect(rest.map((event) => event.type)).toEqual(["turn.failed"]);
    expect(rest[0]?.payload.reason).toBe("interrupted");
  });

  it("rejects an empty steer", async () => {
    const harness = new FakeHarness();
    await expect(harness.steer("", "more")).rejects.toThrow(/run id/);
  });
});
