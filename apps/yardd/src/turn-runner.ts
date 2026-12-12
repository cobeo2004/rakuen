import type {
  FinishedTaskStatus,
  HarnessAdapter,
  NormalizedEvent,
  Task,
  Workspace,
  WorkspaceProvider,
} from "@rakuen/core";
import type { ClaimHandler, Scheduler } from "./scheduler.js";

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
  /** Called once per task, after the workspace is gone and the status is recorded. */
  onOutcome?(task: Task, outcome: TurnOutcome): void;
  /** Image for the workspace. Default: the provider's own default. */
  image?: string;
  /** Set when the run should stop: the runner interrupts the turn in hand. */
  signal?: AbortSignal;
  /** Problems that do not change the outcome, such as a workspace that would not go away. */
  onWarning?(message: string): void;
}

/**
 * The scheduler handler behind `yard run` (B-13): for one claimed task,
 * create a workspace, run one harness turn in it, stream the events, destroy
 * the workspace, and record the final status. The workspace is destroyed
 * whatever happens, so a failed or interrupted turn leaves no container.
 * yardd can hand the same handler to a `SchedulerWorker` later.
 */
export function createTurnRunner(options: TurnRunnerOptions): ClaimHandler {
  // The optional second argument is the claim context B-50's worker passes
  // (its `signal` aborts when the lease is lost); it stops the turn too.
  return async (task: Task, context?: { signal?: AbortSignal }) => {
    const signals = [options.signal, context?.signal].filter(
      (signal): signal is AbortSignal => signal !== undefined,
    );
    const signal = signals.length > 1 ? AbortSignal.any(signals) : signals[0];
    const outcome = await runTask({ ...options, ...(signal ? { signal } : {}) }, task);
    const recorded = await options.scheduler.finish(task.id, outcome.status);
    // A task cancelled or finished elsewhere mid-turn keeps that status.
    if (recorded) options.onOutcome?.(task, outcome);
    else options.onOutcome?.(task, { ...outcome, reason: outcome.reason ?? "finished elsewhere" });
  };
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
  try {
    adapter = options.adapterFor(task, ws);
    options.signal?.addEventListener("abort", onAbort, { once: true });
    if (options.signal?.aborted) {
      return { status: "cancelled", reason: "interrupted" };
    }
    for await (const event of adapter.startTurn(ws, { prompt: task.prompt, mcp: [], env: {} })) {
      options.onEvent(event);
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

const message = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const str = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);
