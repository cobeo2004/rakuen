import { randomUUID } from "node:crypto";
import { hostname } from "node:os";
import {
  DEFAULT_TASK_LEASE_MS,
  DEFAULT_TASK_MAX_ATTEMPTS,
  type FinishedTaskStatus,
  type NewTask,
  type ReclaimedTasks,
  type Store,
  type Task,
  type TaskId,
} from "@rakuen/core";

/**
 * Queue of tasks waiting for a harness turn (B-10).
 * `enqueue` stores the task as `queued`. `claimNext` hands the oldest queued
 * task to exactly one caller and marks it `running`, under a lease (B-50).
 */
export interface Scheduler {
  /** Lease length in ms. A worker renews at a third of it while a turn runs. */
  readonly leaseMs: number;
  enqueue(task: NewTask): Promise<Task>;
  claimNext(): Promise<Task | null>;
  /**
   * Extend the lease on a task this scheduler claimed. False means the claim
   * is gone (finished, cancelled, or reclaimed after a lapse): stop the turn.
   */
  renew(id: TaskId): Promise<boolean>;
  /**
   * Record how a claimed task ended. Only a task still `running` under this
   * scheduler's claim changes; returns false otherwise (cancelled, finished by
   * someone else mid-turn, or reclaimed after the lease lapsed).
   */
  finish(id: TaskId, status: FinishedTaskStatus): Promise<boolean>;
  /** Requeue `running` tasks whose lease lapsed, or fail them past the attempt limit. */
  reclaimExpired(): Promise<ReclaimedTasks>;
}

export interface LeaseOptions {
  /** Lease holder id. Default: host, pid and a random suffix. */
  workerId?: string;
  /** Lease length in ms. Default `DEFAULT_TASK_LEASE_MS` (5 minutes). */
  leaseMs?: number;
  /** Lapsed leases before a task fails. Default `DEFAULT_TASK_MAX_ATTEMPTS` (3). */
  maxAttempts?: number;
}

/** Longest delay `setTimeout` honours; above it Node fires after 1ms. */
export const MAX_TIMER_MS = 2_147_483_647;

/** `host:pid:xxxxxxxx`, unique per scheduler instance. */
export function defaultWorkerId(): string {
  return `${hostname()}:${process.pid}:${randomUUID().slice(0, 8)}`;
}

/**
 * Durable scheduler over the `Store` port. With `PgStore` the queue is the
 * `task` table, so a restart drops nothing and concurrent claimers (two yardd
 * processes, or two loops in one) never take the same row. Each claim holds
 * a lease under `workerId` (B-50); one scheduler instance per worker loop.
 */
export class StoreScheduler implements Scheduler {
  readonly workerId: string;
  readonly leaseMs: number;
  readonly maxAttempts: number;

  constructor(
    private readonly store: Store,
    options: LeaseOptions = {},
  ) {
    this.workerId = options.workerId ?? defaultWorkerId();
    this.leaseMs = options.leaseMs ?? DEFAULT_TASK_LEASE_MS;
    this.maxAttempts = options.maxAttempts ?? DEFAULT_TASK_MAX_ATTEMPTS;
    if (!Number.isSafeInteger(this.leaseMs) || this.leaseMs <= 0 || this.leaseMs > MAX_TIMER_MS) {
      throw new RangeError(
        `leaseMs ${String(this.leaseMs)} must be a whole number from 1 to ${MAX_TIMER_MS}`,
      );
    }
    if (!Number.isSafeInteger(this.maxAttempts) || this.maxAttempts < 1) {
      throw new RangeError(`maxAttempts ${String(this.maxAttempts)} must be a whole number >= 1`);
    }
  }

  enqueue(task: NewTask): Promise<Task> {
    return this.store.insertTask(task);
  }

  claimNext(): Promise<Task | null> {
    return this.store.claimNextTask({ claimedBy: this.workerId, leaseMs: this.leaseMs });
  }

  renew(id: TaskId): Promise<boolean> {
    return this.store.renewTaskLease(id, this.workerId, this.leaseMs);
  }

  finish(id: TaskId, status: FinishedTaskStatus): Promise<boolean> {
    return this.store.finishRunningTask(id, status, this.workerId);
  }

  reclaimExpired(): Promise<ReclaimedTasks> {
    return this.store.reclaimExpiredTasks({ maxAttempts: this.maxAttempts });
  }
}

/**
 * Process-local FIFO for unit tests. A restart drops it on purpose; the
 * process uses `StoreScheduler` on Postgres when `DATABASE_URL` is set.
 */
export class InMemoryScheduler implements Scheduler {
  readonly leaseMs: number;
  private readonly queue: Task[] = [];
  private readonly claimed = new Set<TaskId>();
  /** How claimed tasks ended, for test assertions. */
  readonly finished = new Map<TaskId, FinishedTaskStatus>();

  constructor(options: { leaseMs?: number } = {}) {
    this.leaseMs = options.leaseMs ?? DEFAULT_TASK_LEASE_MS;
  }

  async enqueue(task: NewTask): Promise<Task> {
    if (task.id.length === 0) {
      throw new Error("taskId is required");
    }
    const queued: Task = { ...task, status: "queued" };
    this.queue.push(queued);
    return queued;
  }

  async claimNext(): Promise<Task | null> {
    const next = this.queue.shift();
    if (!next) return null;
    this.claimed.add(next.id);
    return { ...next, status: "running" };
  }

  async renew(id: TaskId): Promise<boolean> {
    return this.claimed.has(id) && !this.finished.has(id);
  }

  async finish(id: TaskId, status: FinishedTaskStatus): Promise<boolean> {
    if (this.finished.has(id)) return false;
    this.finished.set(id, status);
    return true;
  }

  /** Nothing outlives the process here, so no lease can lapse. */
  async reclaimExpired(): Promise<ReclaimedTasks> {
    return { requeued: [], failed: [] };
  }

  pending(): number {
    return this.queue.length;
  }
}

/** What the handler gets beside the task. */
export interface ClaimContext {
  /**
   * Aborts when the worker can no longer be sure it holds the claim (B-50):
   * a renewal found the task no longer `running` under this worker
   * (cancelled, finished elsewhere, or reclaimed), or no renewal has been
   * confirmed for 90% of the lease, so a sweep may hand the task to another
   * worker. Stop the turn; the worker will not record its result.
   */
  signal: AbortSignal;
}

export type ClaimHandler = (task: Task, context: ClaimContext) => Promise<void>;

/** Why a worker gave up a claim: someone else owns the task now, or renewals stopped landing. */
export type LeaseLossReason = "taken" | "expired";

/**
 * Thrown by a handler that ended the task's turn but could not record its own
 * final status (a Ctrl-C's `cancelled`, say). The worker records nothing for
 * it, so the task stays `running` until its lease lapses and a sweep picks it
 * up, rather than being recorded as something it was not.
 */
export class LeftForSweepError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "LeftForSweepError";
  }
}

/** Share of the lease after which a worker with no confirmed renewal stops the turn. */
export const LEASE_SAFETY_FRACTION = 0.9;

export interface SchedulerWorkerOptions {
  /** Wait between polls when the queue is empty. Default 1000ms. */
  idleMs?: number;
  /** Lease renewal period while a turn runs. Default a third of `scheduler.leaseMs`. */
  renewEveryMs?: number;
  /** Tries for the final `finish` call before giving up. Default 3. */
  finishAttempts?: number;
  /** Wait before the second `finish` try, doubled for each later one. Default 200ms. */
  finishRetryMs?: number;
  /** Called when a claim, a renewal, a handler or a finish throws. The worker keeps going. */
  onError?: (err: unknown, task: Task | null) => void;
  /** Called once when the worker gives up a claim. Default: a console line. */
  onLeaseLost?: (task: Task, reason: LeaseLossReason) => void;
  /**
   * Stops the worker when it fires, like `stop()`: no claim is made after
   * that, and the task in hand (or one whose claim was already in flight)
   * finishes as usual. Pass the user's stop (Ctrl-C) here when the handler
   * shares it, so the worker does not claim queued tasks only for the
   * handler to cancel them.
   */
  signal?: AbortSignal;
}

/**
 * Poll loop: claim a task, hand it to `handler`, record the outcome, repeat.
 * When the queue is empty it sleeps `idleMs`. One task at a time; run more
 * workers for more.
 *
 * Outcome: after the handler resolves the worker calls
 * `scheduler.finish(id, "succeeded")`, and after it throws
 * `finish(id, "failed")`, retrying a `finish` that throws. `finish` only
 * changes a task still `running` under this worker, so a handler that already
 * set its own final status keeps it.
 *
 * Leases (B-50): while the handler runs, the worker renews every
 * `renewEveryMs`. It aborts the handler's `signal`, and records nothing, when
 * a renewal finds the claim gone or when no renewal has been confirmed for
 * `LEASE_SAFETY_FRACTION` of the lease (counted from when the last successful
 * claim or renewal was sent), since by then a sweep may give the task to
 * another worker. After that second kind of stop, a handler that still
 * resolves gets one `finish(id, "succeeded")` try, which the store accepts
 * only if this worker still holds the claim.
 *
 * A handler that throws `LeftForSweepError` gets no `finish` at all: the task
 * stays `running` for the sweep.
 *
 * Delivery is at-least-once: if the process dies, or every `finish` try
 * fails, after the turn did its work, the lease lapses and the task runs again
 * (up to the attempt limit). Runners (B-13) must make a repeated turn safe.
 */
export class SchedulerWorker {
  readonly #scheduler: Scheduler;
  readonly #handler: ClaimHandler;
  readonly #idleMs: number;
  readonly #renewEveryMs: number;
  readonly #finishAttempts: number;
  readonly #finishRetryMs: number;
  readonly #onError: (err: unknown, task: Task | null) => void;
  readonly #onLeaseLost: (task: Task, reason: LeaseLossReason) => void;
  readonly #signal: AbortSignal | undefined;
  #running = false;
  #loop: Promise<void> | null = null;
  #wake: (() => void) | null = null;
  #timer: ReturnType<typeof setTimeout> | null = null;

  constructor(scheduler: Scheduler, handler: ClaimHandler, options: SchedulerWorkerOptions = {}) {
    this.#scheduler = scheduler;
    this.#handler = handler;
    this.#idleMs = options.idleMs ?? 1000;
    this.#renewEveryMs = options.renewEveryMs ?? Math.max(1, Math.floor(scheduler.leaseMs / 3));
    this.#finishAttempts = Math.max(1, options.finishAttempts ?? 3);
    this.#finishRetryMs = options.finishRetryMs ?? 200;
    this.#onError = options.onError ?? ((err) => console.error("scheduler worker:", err));
    this.#onLeaseLost =
      options.onLeaseLost ??
      ((task, reason) =>
        console.error(
          `scheduler worker: ${reason === "taken" ? "lost the lease on" : "could not renew the lease on"} ${task.id}; stopping its turn`,
        ));
    this.#signal = options.signal;
  }

  start(): void {
    if (this.#running || this.#signal?.aborted) return;
    this.#running = true;
    this.#signal?.addEventListener("abort", this.#halt, { once: true });
    this.#loop = this.#run();
  }

  /** Stop polling. Resolves once the task in hand, if any, has finished. */
  async stop(): Promise<void> {
    this.#halt();
    await this.#loop;
    this.#loop = null;
  }

  readonly #halt = (): void => {
    this.#running = false;
    this.#signal?.removeEventListener("abort", this.#halt);
    if (this.#timer) clearTimeout(this.#timer);
    this.#wake?.();
  };

  async #run(): Promise<void> {
    while (this.#running) {
      let task: Task | null = null;
      // The lease runs from when the claim was sent, not when it returned.
      const claimSentAt = performance.now();
      try {
        task = await this.#scheduler.claimNext();
      } catch (err) {
        this.#onError(err, null);
      }
      if (task) await this.#handle(task, claimSentAt);
      if (!task && this.#running) await this.#sleep();
    }
  }

  async #handle(task: Task, claimSentAt: number): Promise<void> {
    const lease = new AbortController();
    const safeMs = this.#scheduler.leaseMs * LEASE_SAFETY_FRACTION;
    let confirmedAt = claimSentAt;
    let deadline: ReturnType<typeof setTimeout> | null = null;
    let lost: LeaseLossReason | null = null;
    // Set once the turn is over, so a renewal still in flight cannot re-arm
    // the deadline after cleanup (it would report a lost lease on a finished
    // task and keep the process alive).
    let done = false;

    const lose = (reason: LeaseLossReason) => {
      if (done || lease.signal.aborted) return;
      lost = reason;
      lease.abort(
        new Error(
          reason === "taken"
            ? `lease on task ${task.id} lost`
            : `lease on task ${task.id} expired: no renewal confirmed for ${Math.round(safeMs)}ms`,
        ),
      );
      this.#onLeaseLost(task, reason);
    };
    const arm = () => {
      if (done) return;
      if (deadline) clearTimeout(deadline);
      const left = confirmedAt + safeMs - performance.now();
      deadline = setTimeout(() => lose("expired"), Math.max(0, left));
    };
    arm();

    let renewing = false;
    const heartbeat = setInterval(() => {
      if (renewing || lease.signal.aborted) return;
      renewing = true;
      const sentAt = performance.now();
      this.#scheduler
        .renew(task.id)
        .then((held) => {
          if (done || lease.signal.aborted) return;
          if (!held) {
            lose("taken");
            return;
          }
          confirmedAt = Math.max(confirmedAt, sentAt);
          arm();
        })
        .catch((err: unknown) => this.#onError(err, task))
        .finally(() => {
          renewing = false;
        });
    }, this.#renewEveryMs);

    try {
      let outcome: FinishedTaskStatus = "succeeded";
      try {
        await this.#handler(task, { signal: lease.signal });
      } catch (err) {
        this.#onError(err, task);
        // The handler ended the turn but could not record it: leave it for the sweep.
        if (err instanceof LeftForSweepError) return;
        outcome = "failed";
      }
      if (!lease.signal.aborted) {
        // Keep renewing while the outcome is written, so retries stay under the lease.
        await this.#finish(task, outcome, lease.signal);
      } else if (lost === "expired" && outcome === "succeeded") {
        // Renewals stopped landing, but the claim may still be ours: the
        // database only accepts this from the current holder, so one try
        // records a turn that finished anyway. A turn that threw after the
        // stop is left for the sweep to requeue.
        await this.#finish(task, outcome, lease.signal);
      }
    } finally {
      done = true;
      clearInterval(heartbeat);
      if (deadline) clearTimeout(deadline);
    }
  }

  /**
   * `finish` with retries. False from `finish` (already ended) is not
   * retried. With `signal` already aborted it tries once.
   */
  async #finish(task: Task, outcome: FinishedTaskStatus, signal: AbortSignal): Promise<void> {
    for (let attempt = 1; attempt <= this.#finishAttempts; attempt++) {
      try {
        await this.#scheduler.finish(task.id, outcome);
        return;
      } catch (err) {
        this.#onError(err, task);
        if (attempt === this.#finishAttempts || signal.aborted) return;
        await new Promise((r) => setTimeout(r, this.#finishRetryMs * 2 ** (attempt - 1)));
        if (signal.aborted) return;
      }
    }
  }

  #sleep(): Promise<void> {
    return new Promise<void>((resolve) => {
      this.#wake = resolve;
      this.#timer = setTimeout(resolve, this.#idleMs);
    }).then(() => {
      this.#wake = null;
      this.#timer = null;
    });
  }
}

/** Default period of the expired-lease sweep: 30 seconds. */
export const DEFAULT_LEASE_SWEEP_MS = 30_000;

export interface LeaseSweeperOptions {
  /** Time between sweeps. Default 30s. The first sweep runs at `start()`. */
  everyMs?: number;
  /** Called after a sweep that requeued or failed at least one task. */
  onReclaim?: (result: ReclaimedTasks) => void;
  /** Called when a sweep throws. The sweeper keeps going. */
  onError?: (err: unknown) => void;
}

/**
 * Runs `scheduler.reclaimExpired()` on a timer (B-50), so a task whose worker
 * died goes back to the queue once its lease lapses, or fails past the
 * attempt limit. Any number of processes can sweep at once: the sweep skips
 * rows another sweeper or a renewing worker has locked. The timer is
 * `unref`ed, so it never keeps the process alive on its own.
 */
export class LeaseSweeper {
  readonly #scheduler: Scheduler;
  readonly #everyMs: number;
  readonly #onReclaim: (result: ReclaimedTasks) => void;
  readonly #onError: (err: unknown) => void;
  #timer: ReturnType<typeof setInterval> | null = null;
  #inFlight: Promise<void> | null = null;

  constructor(scheduler: Scheduler, options: LeaseSweeperOptions = {}) {
    this.#scheduler = scheduler;
    this.#everyMs = options.everyMs ?? DEFAULT_LEASE_SWEEP_MS;
    this.#onReclaim = options.onReclaim ?? (() => {});
    this.#onError = options.onError ?? ((err) => console.error("lease sweeper:", err));
  }

  start(): void {
    if (this.#timer) return;
    void this.sweep();
    this.#timer = setInterval(() => void this.sweep(), this.#everyMs);
    this.#timer.unref?.();
  }

  /** One sweep now. Overlapping calls share the sweep in flight. */
  sweep(): Promise<void> {
    this.#inFlight ??= this.#scheduler
      .reclaimExpired()
      .then((result) => {
        if (result.requeued.length > 0 || result.failed.length > 0) this.#onReclaim(result);
      })
      .catch((err: unknown) => this.#onError(err))
      .finally(() => {
        this.#inFlight = null;
      });
    return this.#inFlight;
  }

  /** Stop the timer and wait for a sweep in flight. */
  async stop(): Promise<void> {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
    await this.#inFlight;
  }
}
