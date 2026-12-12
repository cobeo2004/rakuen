import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { type FixtureOptions, fixtureSpawner, type Spawner } from "@rakuen/adapter-cli-base";
import {
  type McpServerSpec,
  type NormalizedEvent,
  type StartTurnRequest,
  taskId,
  type Workspace,
  workspaceId,
} from "@rakuen/core";
import { describe, expect, it } from "vitest";
import {
  buildClaudeMcpConfig,
  CLAUDE_PERMISSION_FLAGS,
  ClaudeCodeAdapter,
  type ClaudeCodeAdapterOptions,
} from "../src/index.ts";

const FIRST_SESSION = "00000000-0000-4000-8000-000000000001";
const RESUMED_SESSION = "00000000-0000-4000-8000-000000000002";

const fixture = (name: string): string =>
  path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures", name);

const ws: Workspace = {
  id: workspaceId("ws-claude"),
  level: "worktree",
  cwd: "/workspace/repo",
  taskId: taskId("task-claude"),
};

const YARD: McpServerSpec = { name: "yard", transport: "http", url: "http://yardd:8787/mcp" };
const DOCS: McpServerSpec = {
  name: "docs",
  transport: "stdio",
  command: "docs-mcp",
  args: ["--stdio"],
  env: { DOCS_ROOT: "/workspace/docs" },
};

const req = (extra: Partial<StartTurnRequest> = {}): StartTurnRequest => ({
  prompt: "Summarise the readme",
  mcp: [YARD, DOCS],
  env: {},
  ...extra,
});

function setup(
  name: string,
  fixtureOptions: FixtureOptions = {},
  options: ClaudeCodeAdapterOptions = {},
) {
  const spawner = fixtureSpawner({ file: fixture(name) }, fixtureOptions);
  const adapter = new ClaudeCodeAdapter({
    spawner,
    hostEnv: {},
    newSessionId: () => FIRST_SESSION,
    ...options,
  });
  return { spawner, adapter };
}

async function collect(events: AsyncIterable<NormalizedEvent>): Promise<NormalizedEvent[]> {
  const out: NormalizedEvent[] = [];
  for await (const event of events) out.push(event);
  return out;
}

const types = (events: readonly NormalizedEvent[]) => events.map((event) => event.type);
const lastPayload = (events: readonly NormalizedEvent[]) => events.at(-1)?.payload ?? {};
const flag = (argv: readonly string[], name: string): string | undefined => {
  const i = argv.indexOf(name);
  return i === -1 ? undefined : argv[i + 1];
};

describe("argv", () => {
  it("first turn: -p, stream-json, --verbose, and a pre-assigned --session-id", async () => {
    const { spawner, adapter } = setup("success.jsonl");
    await collect(adapter.startTurn(ws, req()));
    const call = spawner.calls[0];
    expect(call?.cmd).toBe("claude");
    expect(call?.opts.cwd).toBe("/workspace/repo");
    const argv = call?.args ?? [];
    expect(argv.slice(0, 4)).toEqual(["-p", "--output-format", "stream-json", "--verbose"]);
    expect(argv.slice(-2)).toEqual(["--", "Summarise the readme"]);
    expect(flag(argv, "--session-id")).toBe(FIRST_SESSION);
    expect(argv).not.toContain("--resume");
    expect(flag(argv, "--permission-mode")).toBe("acceptEdits");
    expect(flag(argv, "--permission-prompts")).toBe("none");
    expect(argv).not.toContain("--model");
    expect(argv).not.toContain("--effort");
    expect(argv).not.toContain("--allowedTools");
    expect(argv).not.toContain("--dangerously-skip-permissions");
  });

  it("puts a prompt that starts with -- after the -- separator, never as a flag", async () => {
    const { spawner, adapter } = setup("success.jsonl");
    await collect(adapter.startTurn(ws, req({ prompt: "--help --model=x" })));
    const argv = spawner.calls[0]?.args ?? [];
    expect(argv.slice(-2)).toEqual(["--", "--help --model=x"]);
    expect(argv.indexOf("--help --model=x")).toBe(argv.length - 1);
    expect(argv.filter((arg) => arg === "--")).toHaveLength(1);
    expect(argv).not.toContain("--model");
  });

  it("with promptVia stdin, sends the prompt on stdin and leaves it off the argv", async () => {
    const spawner = fixtureSpawner({ file: fixture("success.jsonl") });
    const adapter = new ClaudeCodeAdapter({ spawner, hostEnv: {}, promptVia: "stdin" });
    const events = await collect(adapter.startTurn(ws, req({ prompt: "--help secret plan" })));
    const call = spawner.calls[0];
    expect(call?.opts.stdin).toBe("--help secret plan");
    expect(call?.args).not.toContain("--help secret plan");
    expect(call?.args).not.toContain("--");
    expect(call?.args[0]).toBe("-p");
    expect(events.at(-1)?.type).toBe("turn.completed");
  });

  it("sends nothing on stdin by default", async () => {
    const { spawner, adapter } = setup("success.jsonl");
    await collect(adapter.startTurn(ws, req()));
    expect(spawner.calls[0]?.opts.stdin).toBeUndefined();
  });

  it("generates a UUID session id when none is injected", async () => {
    const spawner = fixtureSpawner({ file: fixture("success.jsonl") });
    const adapter = new ClaudeCodeAdapter({ spawner, hostEnv: {} });
    await collect(adapter.startTurn(ws, req()));
    expect(flag(spawner.calls[0]?.args ?? [], "--session-id")).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
  });

  it("later turn: --resume <id> and no --session-id, with MCP re-passed", async () => {
    const { spawner, adapter } = setup("resume.jsonl");
    const events = await collect(adapter.startTurn(ws, req({ sessionId: RESUMED_SESSION })));
    const argv = spawner.calls[0]?.args ?? [];
    expect(flag(argv, "--resume")).toBe(RESUMED_SESSION);
    expect(argv).not.toContain("--session-id");
    expect(argv).toContain("--strict-mcp-config");
    expect(events[0]?.payload).toMatchObject({ sessionId: RESUMED_SESSION, resumed: true });
    expect(lastPayload(events)).toMatchObject({ sessionId: RESUMED_SESSION });
    expect(types(events)).toEqual(["turn.started", "turn.delta", "turn.completed"]);
  });

  it("builds --mcp-config from req.mcp with --strict-mcp-config", async () => {
    const { spawner, adapter } = setup("success.jsonl");
    await collect(adapter.startTurn(ws, req()));
    const argv = spawner.calls[0]?.args ?? [];
    expect(argv).toContain("--strict-mcp-config");
    expect(JSON.parse(flag(argv, "--mcp-config") ?? "{}")).toEqual({
      mcpServers: {
        yard: { type: "http", url: "http://yardd:8787/mcp" },
        docs: {
          type: "stdio",
          command: "docs-mcp",
          args: ["--stdio"],
          env: { DOCS_ROOT: "/workspace/docs" },
        },
      },
    });
  });

  it("stays strict with no MCP servers so a repo .mcp.json is not loaded", async () => {
    const { spawner, adapter } = setup("success.jsonl");
    await collect(adapter.startTurn(ws, req({ mcp: [] })));
    const argv = spawner.calls[0]?.args ?? [];
    expect(flag(argv, "--mcp-config")).toBe('{"mcpServers":{}}');
    expect(argv).toContain("--strict-mcp-config");
  });

  it("passes --model, --effort, and one comma-separated --allowedTools only when set", async () => {
    const { spawner, adapter } = setup(
      "success.jsonl",
      {},
      { allowedTools: ["Read", "Edit", "Bash"], permissionMode: "dontAsk" },
    );
    await collect(adapter.startTurn(ws, req({ model: "opus", effort: "high" })));
    const argv = spawner.calls[0]?.args ?? [];
    expect(flag(argv, "--model")).toBe("opus");
    expect(flag(argv, "--effort")).toBe("high");
    expect(flag(argv, "--allowedTools")).toBe("Read,Edit,Bash");
    expect(argv.filter((arg) => arg === "--allowedTools")).toHaveLength(1);
    expect(flag(argv, "--permission-mode")).toBe("dontAsk");
    expect(flag(argv, "--permission-prompts")).toBe("none");
  });

  it("keeps the permission flags in one constant", () => {
    expect(CLAUDE_PERMISSION_FLAGS).toEqual([
      "--permission-mode",
      "acceptEdits",
      "--permission-prompts",
      "none",
    ]);
  });

  it("fails the turn with reason config on a bad MCP spec, without spawning", async () => {
    const { spawner, adapter } = setup("success.jsonl");
    const events = await collect(
      adapter.startTurn(ws, req({ mcp: [{ name: "broken", transport: "http" }] })),
    );
    expect(types(events)).toEqual(["turn.started", "turn.failed"]);
    expect(lastPayload(events)).toMatchObject({ reason: "config" });
    expect(spawner.calls).toHaveLength(0);
    expect(() => buildClaudeMcpConfig([YARD, YARD])).toThrow(/twice/);
    expect(() => buildClaudeMcpConfig([{ name: "s", transport: "stdio" }])).toThrow(/command/);
  });
});

describe("stream mapping", () => {
  it("maps the success fixture in order with strictly increasing seq", async () => {
    const { adapter } = setup("success.jsonl");
    const events = await collect(adapter.startTurn(ws, req()));
    expect(types(events)).toEqual([
      "turn.started",
      "turn.delta",
      "tool.call",
      "tool.result",
      "turn.completed",
    ]);
    const seqs = events.map((event) => event.seq);
    for (let i = 1; i < seqs.length; i += 1) {
      expect(seqs[i]).toBeGreaterThan(seqs[i - 1] ?? Number.POSITIVE_INFINITY);
    }
    expect(events.every((event) => event.taskId === ws.taskId)).toBe(true);

    const [started, delta, call, result, completed] = events;
    expect(started?.payload).toMatchObject({
      sessionId: FIRST_SESSION,
      model: "claude-fixture-model",
      mcp: ["yard", "docs"],
      mcpServers: [
        { name: "yard", status: "connected" },
        { name: "docs", status: "connected" },
      ],
      resumed: false,
    });
    expect(delta?.payload).toMatchObject({ text: "Reading the readme." });
    expect(call?.payload).toMatchObject({
      id: "toolu_fixture_01",
      name: "Read",
      input: { file_path: "README.md" },
    });
    expect(result?.payload).toMatchObject({
      toolUseId: "toolu_fixture_01",
      isError: false,
      content: "# Fixture project",
    });
    expect(completed?.payload).toMatchObject({
      sessionId: FIRST_SESSION,
      subtype: "success",
      result: "The readme says Fixture project.",
      numTurns: 2,
    });
    const runId = started?.payload.runId;
    expect(typeof runId).toBe("string");
    expect(events.every((event) => event.payload.runId === runId)).toBe(true);
  });

  it("keeps seq monotonic across a first turn and its resume on the same task", async () => {
    const queue = [
      fixtureSpawner({ file: fixture("success.jsonl") }),
      fixtureSpawner({ file: fixture("resume.jsonl") }),
    ];
    const spawner: Spawner = {
      spawn(cmd, args, opts) {
        const next = queue.shift();
        if (next === undefined) throw new Error("no fixture left");
        return next.spawn(cmd, args, opts);
      },
    };
    const adapter = new ClaudeCodeAdapter({ spawner, hostEnv: {} });
    const one = await collect(adapter.startTurn(ws, req()));
    const two = await collect(adapter.startTurn(ws, req({ sessionId: RESUMED_SESSION })));
    const seqs = [...one, ...two].map((event) => event.seq);
    expect(seqs).toEqual(seqs.map((_, i) => i + 1));
  });

  it("ignores keep_alive, stream_event, other system subtypes, unknown types, and junk", async () => {
    const { adapter } = setup("noise.jsonl");
    const events = await collect(adapter.startTurn(ws, req()));
    expect(types(events)).toEqual(["turn.started", "turn.delta", "turn.completed"]);
    expect(events[0]?.payload).toMatchObject({ sessionId: FIRST_SESSION, mcp: ["yard"] });
    expect(events[1]?.payload.text).toBe("Hi there.");
  });

  it("parses a JSON line split across two chunks", async () => {
    const lines = readFileSync(fixture("success.jsonl"), "utf8");
    const middle = lines.indexOf('"tool_use"');
    const spawner = fixtureSpawner({ chunks: [lines.slice(0, middle), lines.slice(middle)] });
    const adapter = new ClaudeCodeAdapter({ spawner, hostEnv: {} });
    const events = await collect(adapter.startTurn(ws, req()));
    expect(types(events)).toEqual([
      "turn.started",
      "turn.delta",
      "tool.call",
      "tool.result",
      "turn.completed",
    ]);
  });

  it("parses the success fixture cut into tiny chunks", async () => {
    const { adapter } = setup("success.jsonl", { chunkSize: 13 });
    const events = await collect(adapter.startTurn(ws, req()));
    expect(types(events).at(-1)).toBe("turn.completed");
  });
});

describe("failures", () => {
  it("maps error_during_execution to turn.failed reason error", async () => {
    const { adapter } = setup("error-during-execution.jsonl", { exitCode: 1 });
    const events = await collect(adapter.startTurn(ws, req()));
    expect(types(events)).toEqual(["turn.started", "turn.delta", "turn.failed"]);
    expect(lastPayload(events)).toMatchObject({
      reason: "error",
      subtype: "error_during_execution",
      detail: "fixture: tool process crashed",
      errors: ["fixture: tool process crashed"],
      sessionId: FIRST_SESSION,
    });
  });

  it("fails empty output with exit 0 as reason empty", async () => {
    const { adapter } = setup("empty.jsonl");
    const events = await collect(adapter.startTurn(ws, req()));
    expect(types(events)).toEqual(["turn.started", "turn.failed"]);
    expect(lastPayload(events)).toMatchObject({ reason: "empty", exitCode: 0 });
  });

  it("fails a non-zero exit as reason exit", async () => {
    const { adapter } = setup("nonzero-exit.jsonl", { exitCode: 1 });
    const events = await collect(adapter.startTurn(ws, req()));
    expect(types(events)).toEqual(["turn.started", "turn.delta", "turn.failed"]);
    expect(lastPayload(events)).toMatchObject({ reason: "exit", exitCode: 1 });
  });

  it("interrupt kills the child and ends with reason interrupted", async () => {
    const { spawner, adapter } = setup("nonzero-exit.jsonl", { holdOpen: true, delayMs: 2 });
    const events: NormalizedEvent[] = [];
    for await (const event of adapter.startTurn(ws, req())) {
      events.push(event);
      if (event.type === "turn.delta") await adapter.interrupt(String(event.payload.runId));
    }
    expect(spawner.children[0]?.kills).toEqual(["SIGTERM"]);
    expect(types(events)).toEqual(["turn.started", "turn.delta", "turn.failed"]);
    expect(lastPayload(events)).toMatchObject({ reason: "interrupted", signal: "SIGTERM" });
    const runId = String(lastPayload(events).runId);
    expect(adapter.runResult(runId)).toEqual({
      runId,
      sessionId: FIRST_SESSION,
      status: "interrupted",
    });
    expect(adapter.usage({ runId, status: "interrupted" })).toEqual({
      inputTokens: 0,
      outputTokens: 0,
      costUsd: 0,
      model: "claude-fixture-model",
    });
  });
});

describe("usage", () => {
  it("records usage and the run when the consumer stops at turn.completed", async () => {
    const { adapter } = setup("success.jsonl");
    let runId = "";
    for await (const event of adapter.startTurn(ws, req())) {
      if (event.type === "turn.completed") {
        runId = String(event.payload.runId);
        break;
      }
    }
    expect(adapter.runResult(runId)).toMatchObject({ runId, status: "completed" });
    expect(adapter.usage({ runId, status: "completed" })).toMatchObject({
      inputTokens: 150,
      outputTokens: 42,
      costUsd: 0.0123,
    });
  });

  it("maps the result line: input/output tokens, total_cost_usd, and the model", async () => {
    const { adapter } = setup("success.jsonl");
    const events = await collect(adapter.startTurn(ws, req()));
    const runId = String(lastPayload(events).runId);
    expect(adapter.usage({ runId, sessionId: FIRST_SESSION, status: "completed" })).toEqual({
      inputTokens: 150,
      outputTokens: 42,
      costUsd: 0.0123,
      model: "claude-fixture-model",
    });
  });

  it("falls back to the modelUsage sum when usage is missing", async () => {
    const { adapter } = setup("resume.jsonl");
    const events = await collect(adapter.startTurn(ws, req({ sessionId: RESUMED_SESSION })));
    const runId = String(lastPayload(events).runId);
    expect(adapter.usage({ runId, status: "completed" })).toEqual({
      inputTokens: 20,
      outputTokens: 7,
      costUsd: 0.002,
      model: "claude-fixture-model",
    });
  });

  it("records usage for a failed run too", async () => {
    const { adapter } = setup("error-during-execution.jsonl", { exitCode: 1 });
    const events = await collect(adapter.startTurn(ws, req()));
    const runId = String(lastPayload(events).runId);
    expect(adapter.usage({ runId, status: "failed" })).toMatchObject({
      inputTokens: 5,
      outputTokens: 1,
      costUsd: 0.001,
    });
  });
});

describe("child env", () => {
  const host = {
    PATH: "/usr/local/bin:/usr/bin",
    HOME: "/home/agent",
    LANG: "C.UTF-8",
    CLAUDE_CONFIG_DIR: "/home/agent/.claude",
    ANTHROPIC_API_KEY: "host-placeholder",
    UNRELATED_HOST_VAR: "nope",
  };

  it("subscription mode: allowlist plus req.env, with every API-key variable stripped", async () => {
    const { spawner, adapter } = setup("success.jsonl", {}, { hostEnv: host });
    await collect(
      adapter.startTurn(
        ws,
        req({
          env: {
            CLAUDE_CODE_OAUTH_TOKEN: "placeholder-oauth",
            ANTHROPIC_API_KEY: "req-placeholder",
            ANTHROPIC_AUTH_TOKEN: "req-placeholder",
            OPENAI_API_KEY: "req-placeholder",
            RAKUEN_TASK_ID: "task-claude",
          },
        }),
      ),
    );
    const env = spawner.calls[0]?.opts.env ?? {};
    expect(env).toEqual({
      PATH: "/usr/local/bin:/usr/bin",
      HOME: "/home/agent",
      LANG: "C.UTF-8",
      CLAUDE_CONFIG_DIR: "/home/agent/.claude",
      CLAUDE_CODE_OAUTH_TOKEN: "placeholder-oauth",
      RAKUEN_TASK_ID: "task-claude",
    });
    expect(Object.keys(env).some((name) => name.endsWith("API_KEY"))).toBe(false);
  });

  it("api-key mode: a key from req.env reaches the child; a host key never does", async () => {
    const { spawner, adapter } = setup("success.jsonl", {}, { hostEnv: host, auth: "api-key" });
    await collect(adapter.startTurn(ws, req({ env: { ANTHROPIC_API_KEY: "req-placeholder" } })));
    const env = spawner.calls[0]?.opts.env ?? {};
    expect(env.ANTHROPIC_API_KEY).toBe("req-placeholder");
    expect(env.UNRELATED_HOST_VAR).toBeUndefined();
  });
});
