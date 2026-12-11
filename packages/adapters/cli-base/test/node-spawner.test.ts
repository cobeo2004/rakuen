import type { NormalizedEvent } from "@rakuen/core";
import { describe, expect, it } from "vitest";
import { nodeSpawner, readLines } from "../src/index.ts";
import { collect, GenericCliAdapter, request, workspace } from "./support.ts";

// A tiny `node -e` child, never a harness CLI. It proves the kill/exit plumbing.
const NODE = process.execPath;
const PRINT_THEN_WAIT = [
  "-e",
  'process.stdout.write(JSON.stringify({type:"start",session:"session-node-1"})+"\\n");' +
    'process.stdout.write(JSON.stringify({type:"text",text:"tick"})+"\\n");' +
    "setInterval(() => {}, 1000);",
];

describe("nodeSpawner", () => {
  it("passes exactly the given env and reports a clean exit", async () => {
    const child = nodeSpawner.spawn(
      NODE,
      ["-e", "process.stdout.write(JSON.stringify(Object.keys(process.env).sort()))"],
      { cwd: process.cwd(), env: { ONLY_THIS: "1" } },
    );
    const lines: string[] = [];
    for await (const line of readLines(child.stdout)) lines.push(line);
    expect(await child.exited).toEqual({ code: 0, signal: null });
    const keys = JSON.parse(lines.join("")) as string[];
    expect(keys).toContain("ONLY_THIS");
    expect(keys).not.toContain("PATH");
  });

  it("reports a spawn error instead of throwing", async () => {
    const child = nodeSpawner.spawn("/nonexistent/rakuen-no-such-binary", [], {
      cwd: process.cwd(),
      env: {},
    });
    for await (const _ of child.stdout) {
      // drain
    }
    const exit = await child.exited;
    expect(exit.code).toBeNull();
    expect(exit.error).toBeInstanceOf(Error);
  });

  it("interrupts a real child with SIGTERM through the adapter", async () => {
    const adapter = new GenericCliAdapter({
      spawner: nodeSpawner,
      command: NODE,
      argv: PRINT_THEN_WAIT,
      hostEnv: {},
    });
    const events: NormalizedEvent[] = [];
    for await (const event of adapter.startTurn(
      { ...workspace(), cwd: process.cwd() },
      request(),
    )) {
      events.push(event);
      if (event.type === "turn.delta") await adapter.interrupt(String(event.payload.runId));
    }
    expect(events.map((event) => event.type)).toEqual([
      "turn.started",
      "turn.delta",
      "turn.failed",
    ]);
    expect(events.at(-1)?.payload).toMatchObject({
      reason: "interrupted",
      signal: "SIGTERM",
      sessionId: "session-node-1",
    });
  });

  it("escalates to SIGKILL when the child ignores SIGTERM", async () => {
    const adapter = new GenericCliAdapter({
      spawner: nodeSpawner,
      command: NODE,
      argv: [
        "-e",
        'process.on("SIGTERM", () => {});' +
          'process.stdout.write(JSON.stringify({type:"start",session:"session-node-2"})+"\\n");' +
          'process.stdout.write(JSON.stringify({type:"text",text:"tick"})+"\\n");' +
          "setInterval(() => {}, 1000);",
      ],
      hostEnv: {},
      killGraceMs: 200,
    });
    const events: NormalizedEvent[] = [];
    for await (const event of adapter.startTurn(
      { ...workspace(), cwd: process.cwd() },
      request(),
    )) {
      events.push(event);
      if (event.type === "turn.delta") await adapter.interrupt(String(event.payload.runId));
    }
    expect(events.map((event) => event.type)).toEqual([
      "turn.started",
      "turn.delta",
      "turn.failed",
    ]);
    expect(events.at(-1)?.payload).toMatchObject({ reason: "interrupted", signal: "SIGKILL" });
  });

  it("fails a real non-zero exit with reason exit", async () => {
    const adapter = new GenericCliAdapter({
      spawner: nodeSpawner,
      command: NODE,
      argv: ["-e", "process.exit(3)"],
      hostEnv: {},
    });
    const events = await collect(
      adapter.startTurn({ ...workspace(), cwd: process.cwd() }, request()),
    );
    expect(events.at(-1)?.payload).toMatchObject({ reason: "exit", exitCode: 3 });
  });
});
