import type { NormalizedEvent } from "@rakuen/core";
import { describe, expect, it } from "vitest";
import { fixtureSpawner } from "../src/index.ts";
import { collect, fixture, GenericCliAdapter, request, workspace } from "./support.ts";

const types = (events: readonly NormalizedEvent[]) => events.map((event) => event.type);
const last = (events: readonly NormalizedEvent[]): NormalizedEvent => {
  const event = events.at(-1);
  if (event === undefined) throw new Error("no events");
  return event;
};
const runIdOf = (event: NormalizedEvent): string => String(event.payload.runId);

const HELLO = [
  '{"type":"start","session":"session-generic-1"}',
  '{"type":"text","text":"hi"}',
  '{"type":"done","ok":true}',
];

describe("StreamJsonCliAdapter on a fixture spawner", () => {
  it("drives start, delta, and completed from a recorded JSONL file", async () => {
    const spawner = fixtureSpawner({ file: fixture("generic-success.jsonl") });
    const adapter = new GenericCliAdapter({ spawner, hostEnv: {} });
    const events = await collect(adapter.startTurn(workspace(), request()));

    expect(types(events)).toEqual(["turn.started", "turn.delta", "turn.delta", "turn.completed"]);
    expect(events[0]?.payload).toMatchObject({
      sessionId: "session-generic-1",
      resumed: false,
    });
    // MCP names come only from what the CLI reports, never from the request.
    expect(events[0]?.payload).not.toHaveProperty("mcp");
    expect(events.slice(1, 3).map((event) => event.payload.text)).toEqual(["hello ", "world"]);
    expect(last(events).payload).toMatchObject({ sessionId: "session-generic-1" });

    const seqs = events.map((event) => event.seq);
    expect(seqs).toEqual([1, 2, 3, 4]);
    for (const event of events) {
      expect(event.taskId).toBe("task-1");
      expect(new Date(event.ts).toISOString()).toBe(event.ts);
      expect(event.payload.runId).toBe(events[0]?.payload.runId);
    }
    expect(spawner.calls[0]?.cmd).toBe("generic-cli");
    expect(spawner.calls[0]?.opts.cwd).toBe("/workspace/repo");
  });

  it("maps usage through the per-harness mapper and records the run", async () => {
    const adapter = new GenericCliAdapter({
      spawner: fixtureSpawner({ file: fixture("generic-success.jsonl") }),
      hostEnv: {},
    });
    const events = await collect(adapter.startTurn(workspace(), request()));
    const runId = runIdOf(last(events));
    const run = adapter.runResult(runId);
    expect(run).toEqual({ runId, sessionId: "session-generic-1", status: "completed" });
    expect(adapter.usage({ runId, status: "completed" })).toEqual({
      inputTokens: 12,
      outputTokens: 34,
      costUsd: 0.05,
      model: "model-x",
    });
    expect(adapter.usage({ runId: "unknown", status: "completed" })).toEqual({
      inputTokens: 0,
      outputTokens: 0,
      costUsd: 0,
    });
  });

  it("parses lines split across chunks, at every boundary", async () => {
    for (const chunkSize of [1, 3, 7, 50]) {
      const adapter = new GenericCliAdapter({
        spawner: fixtureSpawner({ file: fixture("generic-success.jsonl") }, { chunkSize }),
        hostEnv: {},
      });
      const events = await collect(adapter.startTurn(workspace(), request()));
      expect(types(events)).toEqual(["turn.started", "turn.delta", "turn.delta", "turn.completed"]);
    }
  });

  it("fails a non-zero exit with reason exit, the code, and a redacted stderr tail", async () => {
    const adapter = new GenericCliAdapter({
      spawner: fixtureSpawner(
        { lines: HELLO.slice(0, 2) },
        { exitCode: 2, stderr: ["boom ANTHROPIC_API_KEY=sk-ant-not-a-real-key"] },
      ),
      hostEnv: {},
    });
    const events = await collect(adapter.startTurn(workspace(), request()));
    expect(types(events)).toEqual(["turn.started", "turn.delta", "turn.failed"]);
    const failed = last(events).payload;
    expect(failed).toMatchObject({ reason: "exit", exitCode: 2, signal: null });
    expect(String(failed.stderr)).toContain("ANTHROPIC_API_KEY=[REDACTED]");
    expect(String(failed.stderr)).not.toContain("not-a-real-key");
  });

  it("fails a non-zero exit even after a success result", async () => {
    const adapter = new GenericCliAdapter({
      spawner: fixtureSpawner({ lines: HELLO }, { exitCode: 1 }),
      hostEnv: {},
    });
    const events = await collect(adapter.startTurn(workspace(), request()));
    expect(last(events).payload.reason).toBe("exit");
  });

  it("fails empty output with exit 0 as reason empty", async () => {
    const adapter = new GenericCliAdapter({ spawner: fixtureSpawner({ lines: [] }), hostEnv: {} });
    const events = await collect(adapter.startTurn(workspace(), request()));
    expect(types(events)).toEqual(["turn.started", "turn.failed"]);
    expect(last(events).payload).toMatchObject({ reason: "empty", exitCode: 0 });
    const runId = runIdOf(last(events));
    expect(adapter.runResult(runId)?.status).toBe("failed");
  });

  it("treats only skipped and invalid lines as empty", async () => {
    const adapter = new GenericCliAdapter({
      spawner: fixtureSpawner({ lines: ['{"type":"heartbeat"}', "garbage", "[1,2]", "42"] }),
      hostEnv: {},
    });
    const events = await collect(adapter.startTurn(workspace(), request()));
    expect(last(events).payload.reason).toBe("empty");
  });

  it("fails a CLI error result as reason error with its detail", async () => {
    const adapter = new GenericCliAdapter({
      spawner: fixtureSpawner({ file: fixture("generic-error.jsonl") }, { exitCode: 1 }),
      hostEnv: {},
    });
    const events = await collect(adapter.startTurn(workspace(), request()));
    expect(types(events)).toEqual(["turn.started", "turn.failed"]);
    expect(last(events).payload).toMatchObject({
      reason: "error",
      detail: "tool budget exhausted",
      sessionId: "session-generic-2",
    });
    const runId = runIdOf(last(events));
    expect(adapter.usage({ runId, status: "failed" }).costUsd).toBe(0.01);
  });

  it("fails events without a final result as reason no-result", async () => {
    const adapter = new GenericCliAdapter({
      spawner: fixtureSpawner({ lines: HELLO.slice(0, 2) }),
      hostEnv: {},
    });
    const events = await collect(adapter.startTurn(workspace(), request()));
    expect(last(events).payload.reason).toBe("no-result");
  });

  it("fails on non-JSON lines when the policy is fail", async () => {
    const adapter = new GenericCliAdapter({
      spawner: fixtureSpawner({ lines: [HELLO[0] ?? "", "oops", HELLO[2] ?? ""] }),
      hostEnv: {},
      invalidLines: "fail",
    });
    const events = await collect(adapter.startTurn(workspace(), request()));
    expect(last(events).payload).toMatchObject({ reason: "invalid-output", invalidLines: 1 });
  });

  it("fails with reason config when argv cannot be built, and spawn when the spawner throws", async () => {
    const spawner = fixtureSpawner({ lines: HELLO });
    const adapter = new GenericCliAdapter({ spawner, hostEnv: {} });
    const config = await collect(adapter.startTurn(workspace(), request({ prompt: "explode" })));
    expect(types(config)).toEqual(["turn.started", "turn.failed"]);
    expect(last(config).payload).toMatchObject({ reason: "config", detail: "bad request" });
    expect(spawner.calls).toHaveLength(0);

    const throwing = new GenericCliAdapter({
      spawner: {
        spawn() {
          throw new Error("no such binary");
        },
      },
      hostEnv: {},
    });
    const spawn = await collect(throwing.startTurn(workspace(), request()));
    expect(last(spawn).payload).toMatchObject({ reason: "spawn", detail: "no such binary" });
  });

  it("keeps seq monotonic per task across turns, and separate between tasks", async () => {
    const adapter = new GenericCliAdapter({
      spawner: fixtureSpawner({ lines: HELLO }),
      hostEnv: {},
    });
    const first = await collect(adapter.startTurn(workspace("a"), request()));
    const other = await collect(adapter.startTurn(workspace("b"), request()));
    const second = await collect(
      adapter.startTurn(workspace("a"), request({ sessionId: "session-generic-1" })),
    );
    expect(first.map((event) => event.seq)).toEqual([1, 2, 3]);
    expect(other.map((event) => event.seq)).toEqual([1, 2, 3]);
    expect(second.map((event) => event.seq)).toEqual([4, 5, 6]);
    expect(second[0]?.payload.resumed).toBe(true);
  });
});

describe("interrupt", () => {
  it("kills the child with SIGTERM and ends the stream with reason interrupted", async () => {
    const spawner = fixtureSpawner({ lines: HELLO.slice(0, 2) }, { holdOpen: true, delayMs: 5 });
    const adapter = new GenericCliAdapter({ spawner, hostEnv: {} });
    const events: NormalizedEvent[] = [];
    for await (const event of adapter.startTurn(workspace(), request())) {
      events.push(event);
      if (event.type === "turn.delta") await adapter.interrupt(runIdOf(event));
    }
    expect(types(events)).toEqual(["turn.started", "turn.delta", "turn.failed"]);
    expect(last(events).payload).toMatchObject({
      reason: "interrupted",
      exitCode: 143,
      signal: "SIGTERM",
    });
    expect(spawner.children[0]?.kills).toEqual(["SIGTERM"]);
    const runId = runIdOf(last(events));
    expect(adapter.runResult(runId)?.status).toBe("interrupted");
    expect(adapter.usage({ runId, status: "interrupted" })).toEqual({
      inputTokens: 0,
      outputTokens: 0,
      costUsd: 0,
    });
    expect(adapter.runningRunIds()).toEqual([]);
    // A second interrupt, or one for an unknown run, is a no-op.
    await adapter.interrupt(runId);
    await adapter.interrupt("nope");
    expect(spawner.children[0]?.kills).toEqual(["SIGTERM"]);
  });

  it("can interrupt before the CLI prints anything, via runningRunIds", async () => {
    const spawner = fixtureSpawner({ lines: HELLO }, { delayMs: 10_000 });
    const adapter = new GenericCliAdapter({ spawner, hostEnv: {} });
    const iterator = adapter.startTurn(workspace(), request())[Symbol.asyncIterator]();
    const pending = iterator.next();
    await new Promise((resolve) => setTimeout(resolve, 5));
    const [runId] = adapter.runningRunIds();
    expect(runId).toBeDefined();
    await adapter.interrupt(runId ?? "");
    const first = await pending;
    const rest: NormalizedEvent[] = [];
    for (;;) {
      const next = await iterator.next();
      if (next.done === true) break;
      rest.push(next.value);
    }
    expect(first.value?.type).toBe("turn.started");
    expect(types(rest)).toEqual(["turn.failed"]);
    expect(rest[0]?.payload.reason).toBe("interrupted");
  });

  it("kills the child when the consumer stops reading early", async () => {
    const spawner = fixtureSpawner({ lines: HELLO }, { holdOpen: true });
    const adapter = new GenericCliAdapter({ spawner, hostEnv: {} });
    for await (const event of adapter.startTurn(workspace(), request())) {
      if (event.type === "turn.started") break;
    }
    expect(spawner.children[0]?.kills).toEqual(["SIGTERM"]);
    expect(adapter.runningRunIds()).toEqual([]);
  });
});

describe("child env", () => {
  it("passes req.env plus the allowlist and nothing else from the host", async () => {
    const spawner = fixtureSpawner({ lines: HELLO });
    const adapter = new GenericCliAdapter({
      spawner,
      hostEnv: {
        PATH: "/usr/bin",
        HOME: "/home/agent",
        LANG: "C.UTF-8",
        SOME_HOST_SECRET: "should-not-pass",
        ANTHROPIC_API_KEY: "host-key",
      },
    });
    await collect(
      adapter.startTurn(
        workspace(),
        request({ env: { RAKUEN_TASK: "t1", OPENAI_API_KEY: "req-key", HOME: "/home/override" } }),
      ),
    );
    expect(spawner.calls[0]?.opts.env).toEqual({
      PATH: "/usr/bin",
      HOME: "/home/override",
      LANG: "C.UTF-8",
      RAKUEN_TASK: "t1",
    });
  });

  it("keeps API keys from req.env in api-key mode, but never host keys", async () => {
    const spawner = fixtureSpawner({ lines: HELLO });
    const adapter = new GenericCliAdapter({
      spawner,
      auth: "api-key",
      hostEnv: { PATH: "/usr/bin", ANTHROPIC_API_KEY: "host-key" },
    });
    await collect(adapter.startTurn(workspace(), request({ env: { OPENAI_API_KEY: "req-key" } })));
    expect(spawner.calls[0]?.opts.env).toEqual({ PATH: "/usr/bin", OPENAI_API_KEY: "req-key" });
  });
});
