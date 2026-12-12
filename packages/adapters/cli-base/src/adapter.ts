import { randomUUID } from "node:crypto";
import {
  type EventType,
  type HarnessAdapter,
  type HarnessCapabilities,
  type HarnessId,
  type NormalizedEvent,
  type RunResult,
  redactSecrets,
  type StartTurnRequest,
  type TaskId,
  type Usage,
  type Workspace,
} from "@rakuen/core";
import { type AuthMode, buildChildEnv } from "./env.js";
import { type JsonObject, readJsonLines } from "./lines.js";
import { type ChildExit, type ChildHandle, nodeSpawner, type Spawner } from "./spawner.js";

/** Why a turn failed. Carried as `payload.reason` on `turn.failed`. */
export type TurnFailureReason =
  /** `interrupt(runId)` killed the child. */
  | "interrupted"
  /** Exit 0 and nothing the adapter could map. */
  | "empty"
  /** The CLI reported an error result (for Claude, a `result` error subtype). */
  | "error"
  /** The child exited non-zero or on a signal without an error result. */
  | "exit"
  /** Exit 0 with mapped events but no final result line. */
  | "no-result"
  /** The stream had non-JSON lines and the adapter's policy is `fail`. */
  | "invalid-output"
  /** The child could not be started. */
  | "spawn"
  /** `buildArgv` or `buildEnv` rejected the request. */
  | "config";

export interface TurnContext {
  readonly runId: string;
  readonly taskId: TaskId;
  readonly ws: Workspace;
  /** True when the request carried a session id. */
  readonly resumed: boolean;
  /** Session id: requested, pre-assigned by `buildArgv`, or reported by the CLI. */
  sessionId: string | undefined;
  /** Model: requested, or reported by the CLI. */
  model: string | undefined;
}

export interface EventPiece {
  type: EventType;
  payload: Readonly<Record<string, unknown>>;
}

/** What one stream line contributes. The base adds `runId`, `seq`, `ts`, and `taskId`. */
export interface LineMapping {
  /** Fields merged into the `turn.started` payload (only before it is emitted). */
  started?: Readonly<Record<string, unknown>>;
  events?: readonly EventPiece[];
  /** The CLI's final verdict for the turn. */
  result?:
    | { ok: true; payload?: Readonly<Record<string, unknown>> }
    | { ok: false; detail: string; payload?: Readonly<Record<string, unknown>> };
}

export interface StreamJsonCliOptions {
  /** Where the CLI runs. Default: a local child process. */
  spawner?: Spawner;
  /** Default `subscription`: API-key variables never reach the child. */
  auth?: AuthMode;
  /** Host env the allowlist is read from. Default `process.env`; only allowlisted names are read. */
  hostEnv?: Readonly<Record<string, string | undefined>>;
  /** What to do with a non-JSON stdout line. Default `ignore`. */
  invalidLines?: "ignore" | "fail";
  /** How long a SIGTERM'd child gets before SIGKILL. Default 5000 ms. */
  killGraceMs?: number;
}

interface ActiveRun {
  child: ChildHandle;
  interrupted: boolean;
}

const MAX_STDERR_TAIL = 2_000;
const MAX_REMEMBERED_RUNS = 500;
const DEFAULT_KILL_GRACE_MS = 5_000;

/**
 * Base for harnesses whose headless CLI prints one JSON object per line.
 * Subclasses say how to call the CLI and how to read a line; the base owns
 * the process, `seq`, the run registry, interrupt, and the turn verdict.
 */
export abstract class StreamJsonCliAdapter implements HarnessAdapter {
  abstract readonly id: HarnessId;
  abstract readonly capabilities: HarnessCapabilities;
  /** Binary name, for example `claude`. */
  protected abstract readonly command: string;
  /** Host variable naming the CLI's config dir (for example `CLAUDE_CONFIG_DIR`). */
  protected readonly configDirVar: string | undefined = undefined;
  /** Set for CLIs with no final result event: a clean exit with events then completes. */
  protected readonly completesWithoutResult: boolean = false;

  protected readonly spawner: Spawner;
  protected readonly auth: AuthMode;
  private readonly hostEnv: Readonly<Record<string, string | undefined>>;
  private readonly invalidLines: "ignore" | "fail";
  private readonly killGraceMs: number;
  private readonly seqByTask = new Map<TaskId, number>();
  private readonly active = new Map<string, ActiveRun>();
  private readonly results = new Map<string, { run: RunResult; usage: Usage }>();

  constructor(options: StreamJsonCliOptions = {}) {
    this.spawner = options.spawner ?? nodeSpawner;
    this.auth = options.auth ?? "subscription";
    this.hostEnv = options.hostEnv ?? process.env;
    this.invalidLines = options.invalidLines ?? "ignore";
    this.killGraceMs = options.killGraceMs ?? DEFAULT_KILL_GRACE_MS;
  }

  /** Arguments after the binary name. May set `ctx.sessionId` (for a pre-assigned id). */
  protected abstract buildArgv(req: StartTurnRequest, ctx: TurnContext): string[];

  /** Map one parsed line. Return `null` for anything to skip (heartbeats, unknown types). */
  protected abstract mapLine(json: JsonObject, ctx: TurnContext): LineMapping | null;

  /** Per-harness usage mapper. Return `null` when the line carries no usage. The last hit wins. */
  protected abstract mapUsage(json: JsonObject): Usage | null;

  /** Text for the child's stdin, such as the prompt. Default: none (stdin stays empty). */
  protected buildStdin(_req: StartTurnRequest): string | undefined {
    return undefined;
  }

  /** The child env. The default follows the env rule; override only to add to `allow`. */
  protected buildEnv(req: StartTurnRequest): Record<string, string> {
    return this.childEnv(req);
  }

  /** `req.env` plus the allowlist (base names, the config-dir var, and `extraAllow`). */
  protected childEnv(
    req: StartTurnRequest,
    extraAllow: readonly string[] = [],
  ): Record<string, string> {
    const allow = this.configDirVar === undefined ? extraAllow : [this.configDirVar, ...extraAllow];
    return buildChildEnv(req.env, { allow, host: this.hostEnv, auth: this.auth });
  }

  /** Run ids whose child is still running, so a controller can interrupt before the first line. */
  runningRunIds(): string[] {
    return [...this.active.keys()];
  }

  /** The recorded outcome of a finished run. */
  runResult(runId: string): RunResult | undefined {
    return this.results.get(runId)?.run;
  }

  async *startTurn(ws: Workspace, req: StartTurnRequest): AsyncIterable<NormalizedEvent> {
    const ctx: TurnContext = {
      runId: `${this.id}:${randomUUID()}`,
      taskId: ws.taskId,
      ws,
      resumed: req.sessionId !== undefined,
      sessionId: req.sessionId,
      model: req.model,
    };
    const event = (type: EventType, payload: Readonly<Record<string, unknown>>): NormalizedEvent =>
      this.event(ctx.taskId, type, { runId: ctx.runId, ...payload });
    const startedPayload = (extra: Readonly<Record<string, unknown>> = {}) => ({
      sessionId: ctx.sessionId,
      resumed: ctx.resumed,
      ...(ctx.model === undefined ? {} : { model: ctx.model }),
      ...extra,
    });

    let usage: Usage | null = null;
    const finish = (status: RunResult["status"]): void => this.remember(ctx, status, usage);

    let argv: string[];
    let env: Record<string, string>;
    try {
      argv = this.buildArgv(req, ctx);
      env = this.buildEnv(req);
    } catch (error) {
      // Record before yielding: a consumer may stop reading at the terminal event.
      finish("failed");
      yield event("turn.started", startedPayload());
      yield event("turn.failed", { reason: "config", detail: errorMessage(error) });
      return;
    }

    let child: ChildHandle;
    try {
      const stdin = this.buildStdin(req);
      child = this.spawner.spawn(this.command, argv, {
        cwd: ws.cwd,
        env,
        ...(stdin === undefined ? {} : { stdin }),
      });
    } catch (error) {
      finish("failed");
      yield event("turn.started", startedPayload());
      yield event("turn.failed", { reason: "spawn", detail: errorMessage(error) });
      return;
    }

    const run: ActiveRun = { child, interrupted: false };
    this.active.set(ctx.runId, run);
    const stderrTail = collectTail(child.stderr);

    let started = false;
    let mapped = 0;
    let invalid = 0;
    let verdict: LineMapping["result"];
    let exit: ChildExit | undefined;

    try {
      for await (const line of readJsonLines(child.stdout)) {
        if (run.interrupted) break;
        if (line.kind === "invalid") {
          invalid += 1;
          continue;
        }
        let mapping: LineMapping | null;
        try {
          usage = this.mapUsage(line.value) ?? usage;
          mapping = this.mapLine(line.value, ctx);
        } catch {
          invalid += 1;
          continue;
        }
        if (mapping === null) continue;
        mapped += 1;
        if (!started) {
          started = true;
          yield event("turn.started", startedPayload(mapping.started));
        } else if (mapping.started !== undefined) {
          yield event("status", { ...mapping.started });
        }
        for (const piece of mapping.events ?? []) yield event(piece.type, piece.payload);
        if (mapping.result !== undefined) verdict = mapping.result;
      }

      exit = await child.exited;
      const stderr = await stderrTail;
      if (!started) {
        started = true;
        yield event("turn.started", startedPayload());
      }

      const failed = (reason: TurnFailureReason, extra: Record<string, unknown> = {}) => {
        const exitInfo = exit === undefined ? {} : { exitCode: exit.code, signal: exit.signal };
        return event("turn.failed", {
          reason,
          sessionId: ctx.sessionId,
          ...exitInfo,
          ...(stderr.length > 0 ? { stderr } : {}),
          ...extra,
        });
      };

      let status: RunResult["status"] = "failed";
      let terminal: NormalizedEvent;
      if (run.interrupted) {
        status = "interrupted";
        terminal = failed("interrupted");
      } else if (exit.error !== undefined) {
        terminal = failed("spawn", { detail: exit.error.message });
      } else if (verdict !== undefined && !verdict.ok) {
        terminal = failed("error", { detail: verdict.detail, ...verdict.payload });
      } else if (exit.code !== 0) {
        terminal = failed("exit");
      } else if (invalid > 0 && this.invalidLines === "fail") {
        terminal = failed("invalid-output", { invalidLines: invalid });
      } else if (verdict?.ok === true || (this.completesWithoutResult && mapped > 0)) {
        status = "completed";
        terminal = event("turn.completed", { sessionId: ctx.sessionId, ...verdict?.payload });
      } else {
        terminal = failed(mapped === 0 ? "empty" : "no-result");
      }
      // Record before yielding: a consumer that stops at the terminal event
      // returns the generator at this `yield`, and `usage(run)` must still work.
      finish(status);
      yield terminal;
    } finally {
      this.active.delete(ctx.runId);
      // The consumer stopped early (or the loop threw): do not leave the CLI running.
      if (exit === undefined) {
        this.terminate(child);
        if (!this.results.has(ctx.runId)) finish(run.interrupted ? "interrupted" : "failed");
      }
    }
  }

  /**
   * Kill the run's child with SIGTERM, then SIGKILL after the grace period if
   * it has not exited. The turn's stream then ends with `turn.failed` reason
   * `interrupted`. Unknown or finished run ids are a no-op.
   */
  async interrupt(runId: string): Promise<void> {
    const run = this.active.get(runId);
    if (run === undefined || run.interrupted) return;
    run.interrupted = true;
    this.terminate(run.child);
  }

  /** SIGTERM now; SIGKILL if `exited` has not resolved within `killGraceMs`. */
  private terminate(child: ChildHandle): void {
    child.kill("SIGTERM");
    let exited = false;
    const timer = setTimeout(() => {
      if (!exited) child.kill("SIGKILL");
    }, this.killGraceMs);
    timer.unref?.();
    void child.exited.then(
      () => {
        exited = true;
        clearTimeout(timer);
      },
      () => clearTimeout(timer),
    );
  }

  /** Usage recorded when the run finished (completed, failed, or interrupted). Zero if unknown. */
  usage(run: RunResult): Usage {
    return this.results.get(run.runId)?.usage ?? { inputTokens: 0, outputTokens: 0, costUsd: 0 };
  }

  private remember(ctx: TurnContext, status: RunResult["status"], usage: Usage | null): void {
    const run: RunResult = {
      runId: ctx.runId,
      status,
      ...(ctx.sessionId === undefined ? {} : { sessionId: ctx.sessionId }),
    };
    const base = usage ?? { inputTokens: 0, outputTokens: 0, costUsd: 0 };
    const model = base.model ?? ctx.model;
    this.results.set(ctx.runId, { run, usage: model === undefined ? base : { ...base, model } });
    if (this.results.size > MAX_REMEMBERED_RUNS) {
      const oldest = this.results.keys().next().value;
      if (oldest !== undefined) this.results.delete(oldest);
    }
  }

  private event(
    taskId: TaskId,
    type: EventType,
    payload: Readonly<Record<string, unknown>>,
  ): NormalizedEvent {
    const seq = (this.seqByTask.get(taskId) ?? 0) + 1;
    this.seqByTask.set(taskId, seq);
    return { seq, type, ts: new Date().toISOString(), taskId, payload };
  }
}

function errorMessage(error: unknown): string {
  return redactSecrets(error instanceof Error ? error.message : String(error));
}

/** Drain stderr, keep a redacted tail. Never rejects. */
async function collectTail(stream: AsyncIterable<string | Uint8Array>): Promise<string> {
  const decoder = new TextDecoder();
  let tail = "";
  try {
    for await (const chunk of stream) {
      tail += typeof chunk === "string" ? chunk : decoder.decode(chunk, { stream: true });
      if (tail.length > MAX_STDERR_TAIL * 2) tail = tail.slice(-MAX_STDERR_TAIL);
    }
  } catch {
    // A broken stderr pipe must not fail the turn on its own.
  }
  return redactSecrets(tail.slice(-MAX_STDERR_TAIL).trim());
}
