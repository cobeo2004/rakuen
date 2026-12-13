import type {
  FinishedTaskStatus,
  HarnessAdapter,
  NormalizedEvent,
  Task,
  Workspace,
  WorkspaceProvider,
} from "@rakuen/core";
import { type ClaimHandler, LeftForSweepError, type Scheduler } from "./scheduler.js";
import {
  type CheckedOut,
  InterruptedError,
  pullRequestPayload,
  type TaskRepo,
} from "./task-repo.js";

/** How one claimed task ended, as `yard run` reports it. */
export interface TurnOutcome {
  status: FinishedTaskStatus;
  /** The `turn.started` run id, when the adapter got that far. */
  runId?: string;
  /** Why the turn failed: the `turn.failed` reason, or a thrown error's message. */
  reason?: string;
}

export interface TurnRunnerOptions {
  scheduler: Scheduler;
  provider: WorkspaceProvider;
  /** The adapter for a task's harness, bound to the workspace it runs in. Throws for an unknown harness. */
  adapterFor(task: Task, ws: Workspace): HarnessAdapter;
  /** Every event, in order, as the adapter yields it. */
  onEvent(event: NormalizedEvent): void;
  /**
   * Called once per task, after the workspace is gone. The worker records
   * the status after this returns (B-50), except a Ctrl-C, which the runner
   * records as `cancelled` itself before calling this.
   */
  onOutcome?(task: Task, outcome: TurnOutcome): void;
  /** Image for the workspace. Default: the provider's own default. */
  image?: string;
  /**
   * The user's own stop (Ctrl-C): the runner interrupts the turn in hand and
   * records it as `cancelled`. Not the lease signal, which comes in the claim
   * context.
   */
  signal?: AbortSignal;
  /** Problems that do not change the outcome, such as a workspace that would not go away. */
  onWarning?(message: string): void;
  /**
   * The project's repository (B-20). When set, the runner clones it into the
   * workspace before the turn and, after a turn that succeeded, commits,
   * pushes the task branch, opens a pull request, and emits `pr.opened`
   * (or `pr.updated` when an earlier attempt already opened it). A checkout
   * or pull request that fails makes the task `failed`.
   */
  repo?: Pick<TaskRepo, "checkout" | "openPullRequest" | "repo">;
  /** Tries for recording a Ctrl-C as `cancelled`. Default 3. */
  cancelAttempts?: number;
  /** Wait before the second such try, doubled for each later one. Default 200ms. */
  cancelRetryMs?: number;
}

/** Thrown by the runner for a turn that did not succeed, so the worker records `failed`. */
export class TurnFailedError extends Error {
  readonly outcome: TurnOutcome;

  constructor(task: Task, outcome: TurnOutcome) {
    super(`task ${task.id} ${outcome.status}${outcome.reason ? `: ${outcome.reason}` : ""}`);
    this.name = "TurnFailedError";
    this.outcome = outcome;
  }
}

/**
 * The scheduler handler behind `yard run` (B-13): for one claimed task,
 * create a workspace, run one harness turn in it, stream the events, and
 * destroy the workspace. The workspace is destroyed whatever happens, so a
 * failed or interrupted turn leaves no container. yardd can hand the same
 * handler to a `SchedulerWorker` later.
 *
 * The `SchedulerWorker` records the outcome (B-50): the runner returns for a
 * turn that succeeded and throws `TurnFailedError` for one that did not, after
 * `onOutcome` in both cases. Only a Ctrl-C (`options.signal`) is recorded here,
 * as `cancelled`. The claim context's lease `signal` also interrupts the turn,
 * but a lost lease is never recorded as `cancelled`: another worker may own
 * the task now, so the runner throws and the worker leaves the status alone.
 * If every try to record a Ctrl-C fails, the runner throws `LeftForSweepError`
 * and the worker records nothing: the task stays `running` for the sweep.
 */
export function createTurnRunner(options: TurnRunnerOptions): ClaimHandler {
  return async (task: Task, context?: { signal?: AbortSignal }) => {
    const user = options.signal;
    const lease = context?.signal;
    const signals = [user, lease].filter((signal): signal is AbortSignal => signal !== undefined);
    const signal = signals.length > 1 ? AbortSignal.any(signals) : signals[0];
    const outcome = await runTask({ ...options, ...(signal ? { signal } : {}) }, task);
    const runId = outcome.runId ? { runId: outcome.runId } : {};

    if (outcome.status === "succeeded") {
      options.onOutcome?.(task, outcome);
      return;
    }
    if (outcome.status === "cancelled" && user?.aborted) {
      let recorded: boolean;
      try {
        recorded = await recordCancelled(options, task);
      } catch (error) {
        // The turn is over but its status is not written. Do not let the
        // worker record it as `failed`: leave it `running` for the sweep.
        const reason = `interrupted; status not recorded: ${message(error)}`;
        options.onWarning?.(`could not record task ${task.id} as cancelled: ${message(error)}`);
        options.onOutcome?.(task, { ...outcome, reason, ...runId });
        throw new LeftForSweepError(`task ${task.id} ${reason}`, { cause: error });
      }
      // A task cancelled or finished elsewhere mid-turn keeps that status.
      options.onOutcome?.(
        task,
        recorded ? outcome : { ...outcome, reason: outcome.reason ?? "finished elsewhere" },
      );
      return;
    }
    // A lost lease, a failed turn, or an interrupt the user did not ask for.
    const failed: TurnOutcome = lease?.aborted
      ? { status: "failed", reason: "lease lost", ...runId }
      : { ...outcome, status: "failed" };
    options.onOutcome?.(task, failed);
    throw new TurnFailedError(task, failed);
  };
}

/** `finish(id, "cancelled")` with retries; throws the last error if every try fails. */
async function recordCancelled(options: TurnRunnerOptions, task: Task): Promise<boolean> {
  const attempts = Math.max(1, options.cancelAttempts ?? 3);
  const retryMs = options.cancelRetryMs ?? 200;
  for (let attempt = 1; ; attempt++) {
    try {
      return await options.scheduler.finish(task.id, "cancelled");
    } catch (error) {
      if (attempt >= attempts) throw error;
      await new Promise((resolve) => setTimeout(resolve, retryMs * 2 ** (attempt - 1)));
    }
  }
}

async function runTask(options: TurnRunnerOptions, task: Task): Promise<TurnOutcome> {
  let ws: Workspace;
  try {
    ws = await options.provider.create({
      taskId: task.id,
      projectId: task.projectId,
      level: task.needsGui ? "desktop" : "container",
      ...(options.image === undefined ? {} : { image: options.image }),
    });
  } catch (error) {
    // A Ctrl-C while the container was being made: the provider has already
    // removed whatever it started, so this is an interrupted run, not a failure.
    if (options.signal?.aborted) return { status: "cancelled", reason: "interrupted" };
    return { status: "failed", reason: `workspace: ${message(error)}` };
  }
  let outcome: TurnOutcome = { status: "failed", reason: "no-terminal-event" };
  let adapter: HarnessAdapter | undefined;
  let runId: string | undefined;
  let removal: Promise<void> | undefined;
  const remove = (): Promise<void> => {
    removal ??= options.provider.destroy(ws.id);
    return removal;
  };
  const onAbort = () => {
    // Once the harness has a run id it can stop its own turn. Before that
    // (no first event yet) the only handle is the workspace: removing it
    // ends whatever was started in it, and the turn reports interrupted.
    if (adapter && runId) void adapter.interrupt(runId).catch(() => undefined);
    else void remove().catch(() => undefined);
  };
  let checkedOut: CheckedOut | undefined;
  let lastSeq = 0;
  try {
    options.signal?.addEventListener("abort", onAbort, { once: true });
    if (options.repo) {
      // Before the harness starts, so the clone's read token is gone by the
      // time any harness process runs.
      try {
        checkedOut = await options.repo.checkout(ws);
      } catch (error) {
        if (options.signal?.aborted) return { status: "cancelled", reason: "interrupted" };
        return { status: "failed", reason: `checkout: ${message(error)}` };
      }
    }
    adapter = options.adapterFor(task, ws);
    if (options.signal?.aborted) {
      return { status: "cancelled", reason: "interrupted" };
    }
    for await (const event of adapter.startTurn(ws, { prompt: task.prompt, mcp: [], env: {} })) {
      options.onEvent(event);
      lastSeq = Math.max(lastSeq, event.seq);
      if (event.type === "turn.started") {
        runId = str(event.payload.runId);
        if (options.signal?.aborted) onAbort();
      } else if (event.type === "turn.completed") {
        outcome = { status: "succeeded", ...(runId ? { runId } : {}) };
      } else if (event.type === "turn.failed") {
        const reason = str(event.payload.reason) ?? "failed";
        outcome = {
          status: reason === "interrupted" ? "cancelled" : "failed",
          reason,
          ...(runId ? { runId } : {}),
        };
      }
    }
    if (options.repo && checkedOut && outcome.status === "succeeded") {
      if (options.signal?.aborted) {
        // The turn finished, but the user stopped the run before anything
        // left the workspace: no push, no pull request.
        outcome = {
          status: "cancelled",
          reason: "interrupted before the pull request",
          ...(runId ? { runId } : {}),
        };
      } else {
        outcome = await openPullRequest(options, task, ws, checkedOut, lastSeq, outcome);
      }
    }
  } catch (error) {
    outcome = { status: "failed", reason: message(error), ...(runId ? { runId } : {}) };
  } finally {
    options.signal?.removeEventListener("abort", onAbort);
    try {
      await remove();
    } catch (error) {
      options.onWarning?.(`could not remove workspace ${ws.id}: ${message(error)}`);
    }
  }
  // A turn that ended badly after a Ctrl-C ended because of it (its
  // workspace was removed under it, say), so it reports interrupted.
  if (options.signal?.aborted && outcome.status === "failed") {
    return { status: "cancelled", reason: "interrupted", ...(runId ? { runId } : {}) };
  }
  return outcome;
}

/**
 * B-20's last step for a turn that succeeded. Runs after the harness has
 * ended and before the workspace is removed. Emits `pr.opened` (or
 * `pr.updated`) as the next event in the turn's stream. A pull request that
 * cannot be opened fails the task.
 */
async function openPullRequest(
  options: TurnRunnerOptions,
  task: Task,
  ws: Workspace,
  checkedOut: CheckedOut,
  lastSeq: number,
  outcome: TurnOutcome,
): Promise<TurnOutcome> {
  const repo = options.repo;
  if (!repo) return outcome;
  try {
    const result = await repo.openPullRequest(ws, task, checkedOut, options.signal);
    if (result.kind === "no-changes") {
      options.onWarning?.(
        `task ${task.id} changed nothing in ${checkedOut.baseRef}; no pull request opened`,
      );
      return outcome;
    }
    options.onEvent({
      seq: lastSeq + 1,
      type: result.kind === "opened" ? "pr.opened" : "pr.updated",
      ts: new Date().toISOString(),
      taskId: task.id,
      payload: pullRequestPayload(repo.repo, result),
    });
    return outcome;
  } catch (error) {
    if (error instanceof InterruptedError) {
      return { ...outcome, status: "cancelled", reason: error.message };
    }
    return { ...outcome, status: "failed", reason: `pull request: ${message(error)}` };
  }
}

const message = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const str = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);
