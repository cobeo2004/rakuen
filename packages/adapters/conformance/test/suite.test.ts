import type {
  HarnessAdapter,
  HarnessCapabilities,
  NormalizedEvent,
  StartTurnRequest,
  Usage,
  Workspace,
} from "@rakuen/core";
import { describe, expect, it } from "vitest";
import {
  type CaseOutcome,
  CONFORMANCE_CASES,
  type ConformanceCase,
  type ConformanceRegistration,
  DEFAULT_CONFORMANCE_WORKSPACE,
  runConformanceCase,
  turnProblems,
} from "../src/index.ts";

type Piece = [NormalizedEvent["type"], Record<string, unknown>];

interface Behaviour {
  /** Events after turn.started, per turn. Default: a delta and a completion. */
  turn?: (req: StartTurnRequest, run: number) => Piece[];
  /** Skip turn.started. */
  noStart?: boolean;
  /** Restart seq at 1 on every turn. */
  resetSeq?: boolean;
  /** Ignore interrupt(). */
  ignoreInterrupt?: boolean;
  usage?: Usage;
}

const SESSION = "s-1";
const good: Piece[] = [
  ["turn.delta", { text: "ready" }],
  ["turn.completed", { sessionId: SESSION }],
];

/** A tiny in-test adapter whose events each test controls. */
class Scripted implements HarnessAdapter {
  private seq = 0;
  private runs = 0;
  private readonly interrupted = new Set<string>();

  constructor(
    readonly id: string,
    readonly capabilities: HarnessCapabilities,
    private readonly behaviour: Behaviour = {},
  ) {}

  async steer(): Promise<void> {}

  async *startTurn(ws: Workspace, req: StartTurnRequest): AsyncIterable<NormalizedEvent> {
    this.runs += 1;
    if (this.behaviour.resetSeq === true) this.seq = 0;
    const runId = `scripted:${this.runs}`;
    const event = (type: NormalizedEvent["type"], payload: Record<string, unknown>) => {
      this.seq += 1;
      return {
        seq: this.seq,
        type,
        ts: new Date().toISOString(),
        taskId: ws.taskId,
        payload: { runId, ...payload },
      };
    };
    if (this.behaviour.noStart !== true) {
      yield event("turn.started", {
        sessionId: req.sessionId ?? SESSION,
        resumed: req.sessionId !== undefined,
        mcp: req.mcp.map((server) => server.name),
      });
    }
    if (this.interrupted.has(runId) && this.behaviour.ignoreInterrupt !== true) {
      yield event("turn.failed", { reason: "interrupted" });
      return;
    }
    for (const [type, payload] of this.behaviour.turn?.(req, this.runs) ?? good) {
      yield event(type, payload);
    }
  }

  async interrupt(runId: string): Promise<void> {
    this.interrupted.add(runId);
  }

  usage(): Usage {
    return this.behaviour.usage ?? { inputTokens: 1, outputTokens: 1, costUsd: 0 };
  }
}

const ALL: HarnessCapabilities = { steer: true, resume: true, mcp: true, manager: true };
const spawnTurn: Piece[] = [
  ["tool.call", { id: "t1", name: "mcp__yard__spawn_subtasks", input: { subtasks: [] } }],
  ["tool.result", { toolUseId: "t1", isError: false, content: "ok" }],
  ...good,
];

/** Correct scripted behaviour for every case. */
const correct = (caseId: ConformanceCase): Behaviour => {
  switch (caseId) {
    case "spawn-subtasks":
      return { turn: () => spawnTurn };
    case "empty-output":
      return { turn: () => [["turn.failed", { reason: "empty" }]], usage: zero };
    case "nonzero-exit":
      return { turn: () => [["turn.failed", { reason: "exit", exitCode: 1 }]] };
    default:
      return {};
  }
};
const zero: Usage = { inputTokens: 0, outputTokens: 0, costUsd: 0 };

const registration = (
  make: (caseId: ConformanceCase) => Behaviour,
  extra: Partial<ConformanceRegistration> & { id?: string; caps?: HarnessCapabilities } = {},
): ConformanceRegistration => ({
  name: "scripted",
  create: (caseId) => new Scripted(extra.id ?? "scripted", extra.caps ?? ALL, make(caseId)),
  ...extra,
});

const problemsOf = (outcome: CaseOutcome): string[] =>
  outcome.status === "failed" ? outcome.problems : [];

describe("runConformanceCase", () => {
  it("passes a correct adapter on every case", async () => {
    const reg = registration(correct);
    for (const caseId of CONFORMANCE_CASES) {
      expect(await runConformanceCase(reg, caseId), caseId).toEqual({ status: "passed" });
    }
  });

  it("fails a turn that does not start with turn.started", async () => {
    const outcome = await runConformanceCase(
      registration(() => ({ noStart: true })),
      "start",
    );
    expect(problemsOf(outcome)).toContain("first event is turn.delta, expected turn.started");
  });

  it("fails empty output that completes instead of failing", async () => {
    const outcome = await runConformanceCase(
      registration(() => ({})),
      "empty-output",
    );
    expect(problemsOf(outcome)).toContain("turn ended with turn.completed, expected turn.failed");
  });

  it("fails a non-zero exit without an exit code", async () => {
    const reg = registration(() => ({ turn: () => [["turn.failed", { reason: "exit" }]] }));
    const outcome = await runConformanceCase(reg, "nonzero-exit");
    expect(problemsOf(outcome)).toContain(
      "turn.failed payload.exitCode is undefined, expected a non-zero code",
    );
  });

  it("locks a known harness to HARNESS_CAPABILITIES", async () => {
    const reg = registration(correct, { id: "cursor", caps: ALL });
    const outcome = await runConformanceCase(reg, "capabilities");
    expect(problemsOf(outcome)).toContain(
      'capabilities.steer is true, HARNESS_CAPABILITIES["cursor"] says false',
    );
  });

  it("skips cases the capability flags rule out, and says why", async () => {
    const caps = { steer: false, resume: false, mcp: true, manager: false };
    const reg = registration(correct, { caps });
    expect(await runConformanceCase(reg, "resume")).toEqual({
      status: "skipped",
      reason: "adapter does not resume",
    });
    expect(await runConformanceCase(reg, "spawn-subtasks")).toEqual({
      status: "skipped",
      reason: "only manager adapters with MCP spawn subtasks",
    });
  });

  it("skips a whole registration, such as a live entry without a key", async () => {
    const reg = registration(correct, { skip: "ANTHROPIC_API_KEY is unset" });
    for (const caseId of CONFORMANCE_CASES) {
      expect(await runConformanceCase(reg, caseId)).toEqual({
        status: "skipped",
        reason: "ANTHROPIC_API_KEY is unset",
      });
    }
  });

  it("fails a resumed turn that restarts seq or loses the session", async () => {
    const reg = registration(() => ({
      resetSeq: true,
      turn: (_req, run) => [
        ["turn.delta", { text: "x" }],
        ["turn.completed", { sessionId: run === 1 ? SESSION : "other" }],
      ],
    }));
    const problems = problemsOf(await runConformanceCase(reg, "resume"));
    expect(problems).toContain("seq restarted on the resumed turn (1 after 3)");
    expect(problems).toContain("resumed turn.completed sessionId is other, expected s-1");
  });

  it("fails a spawn_subtasks call that no tool.result answers", async () => {
    const reg = registration(() => ({
      turn: () => [
        ["tool.call", { id: "t1", name: "mcp__yard__spawn_subtasks", input: {} }],
        ["tool.result", { toolUseId: "t2", isError: false }],
        ...good,
      ],
    }));
    expect(problemsOf(await runConformanceCase(reg, "spawn-subtasks"))).toContain(
      "no tool.result answers the spawn_subtasks call (payload.toolUseId)",
    );
  });

  it("fails an MCP turn that drops a requested server", async () => {
    const reg = registration(() => ({}), {
      create: () => {
        const adapter = new Scripted("scripted", ALL);
        const startTurn = adapter.startTurn.bind(adapter);
        adapter.startTurn = (ws, req) => startTurn(ws, { ...req, mcp: req.mcp.slice(0, 1) });
        return adapter;
      },
    });
    expect(problemsOf(await runConformanceCase(reg, "mcp"))).toContain(
      'MCP server "docs" is not in turn.started payload.mcp',
    );
  });

  it("fails a resume whose second spawn never tells the CLI the session id", async () => {
    const spawns: string[][] = [];
    const reg = registration(() => ({}), {
      create: () => {
        const adapter = new Scripted("scripted", ALL);
        const startTurn = adapter.startTurn.bind(adapter);
        adapter.startTurn = (ws, req) => {
          spawns.push(["-p", "--", req.prompt]);
          return startTurn(ws, req);
        };
        return { adapter, spawnArgs: () => spawns };
      },
    });
    expect(problemsOf(await runConformanceCase(reg, "resume"))).toContain(
      "the resumed spawn's argv does not carry the session id s-1",
    );
    spawns.length = 0;
    const passing = registration(() => ({}), {
      create: () => {
        const adapter = new Scripted("scripted", ALL);
        const startTurn = adapter.startTurn.bind(adapter);
        adapter.startTurn = (ws, req) => {
          spawns.push(req.sessionId === undefined ? ["-p"] : ["-p", "--resume", req.sessionId]);
          return startTurn(ws, req);
        };
        return { adapter, spawnArgs: () => spawns };
      },
    });
    expect(await runConformanceCase(passing, "resume")).toEqual({ status: "passed" });
  });

  it("fails an MCP turn whose CLI reports a requested server as not connected", async () => {
    const reg = registration(() => ({}), {
      create: () => {
        const adapter = new Scripted("scripted", ALL);
        const startTurn = adapter.startTurn.bind(adapter);
        adapter.startTurn = async function* (ws, req) {
          for await (const event of startTurn(ws, req)) {
            yield event.type === "turn.started"
              ? {
                  ...event,
                  payload: {
                    ...event.payload,
                    mcpServers: [
                      { name: "yard", status: "connected" },
                      { name: "docs", status: "failed" },
                    ],
                  },
                }
              : event;
          }
        };
        return adapter;
      },
    });
    expect(problemsOf(await runConformanceCase(reg, "mcp"))).toEqual([
      'MCP server "docs" status is failed, expected connected',
    ]);
  });

  it("only matches the yard server's spawn_subtasks tool", async () => {
    const named = (name: string) =>
      registration(() => ({
        turn: () => [
          ["tool.call", { id: "t1", name, input: {} }],
          ["tool.result", { toolUseId: "t1", isError: false }],
          ...good,
        ],
      }));
    expect(await runConformanceCase(named("yard.spawn_subtasks"), "spawn-subtasks")).toEqual({
      status: "passed",
    });
    for (const name of ["mcp__notyard__spawn_subtasks", "mcp__yard__spawn_subtasks_v2"]) {
      expect(problemsOf(await runConformanceCase(named(name), "spawn-subtasks")), name).toContain(
        "no tool.call to the yard server's spawn_subtasks tool",
      );
    }
  });

  it("fails and interrupts a case that runs past its deadline", async () => {
    let interrupted: string | undefined;
    const reg = registration(() => ({}), {
      timeoutMs: 50,
      create: () => {
        const adapter = new Scripted("scripted", ALL);
        adapter.startTurn = async function* (ws) {
          yield {
            seq: 1,
            type: "turn.started",
            ts: new Date().toISOString(),
            taskId: ws.taskId,
            payload: { runId: "hung-run" },
          };
          await new Promise(() => {});
        };
        adapter.interrupt = async (runId) => {
          interrupted = runId;
        };
        return adapter;
      },
    });
    expect(problemsOf(await runConformanceCase(reg, "start"))).toEqual([
      "did not finish within 50 ms; interrupted hung-run",
    ]);
    expect(interrupted).toBe("hung-run");
  });

  it("ignores unsupported reasons for cases no capability gates", async () => {
    const reg = registration(() => ({ noStart: true }), {
      unsupported: { start: "not allowed" } as ConformanceRegistration["unsupported"],
    });
    expect((await runConformanceCase(reg, "start")).status).toBe("failed");
  });

  it("fails an adapter that ignores interrupt", async () => {
    const reg = registration(() => ({ ignoreInterrupt: true }));
    expect(problemsOf(await runConformanceCase(reg, "interrupt"))).toContain(
      "turn ended with turn.completed, expected turn.failed",
    );
  });

  it("fails a completed turn that reports zero tokens, and empty output that charges", async () => {
    const free = registration(() => ({ usage: zero }));
    expect(problemsOf(await runConformanceCase(free, "usage"))).toContain(
      "a completed turn reported zero tokens",
    );
    const charged = registration((caseId) => ({ ...correct(caseId), usage: undefined }));
    expect(problemsOf(await runConformanceCase(charged, "empty-output"))).toContain(
      "an empty turn reported non-zero usage",
    );
  });

  it("reports an adapter that throws as a failure, not a crash", async () => {
    const reg = registration(() => ({}), {
      create: () => {
        const adapter = new Scripted("scripted", ALL);
        adapter.startTurn = () => {
          throw new Error("boom");
        };
        return adapter;
      },
    });
    expect(problemsOf(await runConformanceCase(reg, "start"))).toEqual(["threw: boom"]);
  });
});

describe("turnProblems", () => {
  const ws = DEFAULT_CONFORMANCE_WORKSPACE;
  const event = (
    seq: number,
    type: NormalizedEvent["type"],
    extra: Partial<NormalizedEvent> = {},
  ) => ({
    seq,
    type,
    ts: "2026-12-12T00:00:00.000Z",
    taskId: ws.taskId,
    payload: { runId: "r1" },
    ...extra,
  });

  it("accepts a well-formed turn", () => {
    expect(turnProblems([event(1, "turn.started"), event(2, "turn.completed")], ws)).toEqual([]);
  });

  it("names every structural problem", () => {
    const problems = turnProblems(
      [
        event(2, "turn.started"),
        event(2, "turn.delta", { ts: "yesterday" }),
        event(3, "turn.completed", { payload: { runId: "r2" } }),
        event(4, "status", {
          taskId: DEFAULT_CONFORMANCE_WORKSPACE.taskId.replace("task", "other") as never,
        }),
      ],
      ws,
    );
    expect(problems).toEqual([
      "last event is status, expected turn.completed or turn.failed",
      "turn.delta (seq 2): seq is not a strictly increasing integer",
      "turn.delta (seq 2): ts is not ISO-8601",
      "status (seq 4): taskId is not the workspace's task",
      "payload.runId changes within one turn",
    ]);
  });
});
