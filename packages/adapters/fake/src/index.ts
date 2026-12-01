import type {
  HarnessAdapter,
  HarnessCapabilities,
  NormalizedEvent,
  RunResult,
  StartTurnRequest,
  Usage,
  Workspace,
} from "@rakuen/core";

export interface FakeScript {
  /** Text emitted as `turn.delta`. Defaults to the prompt. */
  delta?: string;
  /** Fail the turn after it has started. */
  fail?: "empty" | "error";
}

const capabilities: HarnessCapabilities = {
  steer: true,
  resume: true,
  mcp: true,
  manager: true,
};

/**
 * In-process harness used by tests and `yard run` until a real CLI is configured.
 * It speaks the same event types the conformance suite will require.
 */
export class FakeHarness implements HarnessAdapter {
  readonly id = "fake";
  readonly capabilities = capabilities;

  private readonly interrupted = new Set<string>();
  private readonly sessions = new Map<string, string>();
  private seq = 0;
  private runs = 0;

  constructor(private readonly script: FakeScript = {}) {}

  async *startTurn(ws: Workspace, req: StartTurnRequest): AsyncIterable<NormalizedEvent> {
    this.runs += 1;
    const runId = `fake:${ws.id}:${this.runs}`;
    const sessionId = req.sessionId ?? this.sessions.get(ws.id) ?? `fake-session:${ws.id}`;
    this.sessions.set(ws.id, sessionId);

    yield this.event(ws, "turn.started", {
      runId,
      sessionId,
      resumed: req.sessionId !== undefined,
      mcp: req.mcp.map((server) => server.name),
    });

    // Yield once so a caller can interrupt this runId before the outcome.
    await Promise.resolve();
    if (this.interrupted.has(runId)) {
      yield this.event(ws, "turn.failed", { runId, reason: "interrupted" });
      return;
    }
    if (this.script.fail === "empty" || this.script.fail === "error") {
      yield this.event(ws, "turn.failed", { runId, reason: this.script.fail });
      return;
    }

    yield this.event(ws, "turn.delta", { runId, text: this.script.delta ?? req.prompt });
    yield this.event(ws, "turn.completed", { runId, sessionId });
  }

  async steer(runId: string, message: string): Promise<void> {
    if (runId.length === 0 || message.length === 0) {
      throw new Error("fake steer requires a run id and a message");
    }
  }

  async interrupt(runId: string): Promise<void> {
    if (runId.length === 0) {
      throw new Error("fake interrupt requires a run id");
    }
    this.interrupted.add(runId);
  }

  usage(run: RunResult): Usage {
    if (run.status !== "completed") {
      return { inputTokens: 0, outputTokens: 0, costUsd: 0, model: "fake" };
    }
    return { inputTokens: 1, outputTokens: 1, costUsd: 0, model: "fake" };
  }

  private event(
    ws: Workspace,
    type: NormalizedEvent["type"],
    payload: Record<string, unknown>,
  ): NormalizedEvent {
    this.seq += 1;
    return {
      seq: this.seq,
      type,
      ts: new Date().toISOString(),
      taskId: ws.taskId,
      payload,
    };
  }
}

export async function collectEvents(
  events: AsyncIterable<NormalizedEvent>,
): Promise<NormalizedEvent[]> {
  const out: NormalizedEvent[] = [];
  for await (const event of events) out.push(event);
  return out;
}
