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
    if (!Number.isSafeInteger(this.leaseMs) || this.leaseMs <= 0) {
      throw new RangeError(`leaseMs ${String(this.leaseMs)} must be a positive whole number`);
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
   * Aborts when the worker loses the claim (B-50): a renewal found the task
   * no longer `running` under this worker (cancelled, finished elsewhere, or
   * reclaimed after the lease lapsed). Stop the turn; the result will not be
   * recorded.
   */
  signal: AbortSignal;
}

export type ClaimHandler = (task: Task, context: ClaimContext) => Promise<void>;

export interface SchedulerWorkerOptions {
  /** Wait between polls when the queue is empty. Default 1000ms. */
  idleMs?: number;
  /** Lease renewal period while a turn runs. Default a third of `scheduler.leaseMs`. */
  renewEveryMs?: number;
  /** Called when a claim, a renewal or a handler throws. The worker keeps going. */
  onError?: (err: unknown, task: Task | null) => void;
  /** Called once when a renewal finds the claim gone. Default: a console line. */
  onLeaseLost?: (task: Task) => void;
}

/**
 * Poll loop: claim a task, hand it to `handler`, repeat. When the queue is
 * empty it sleeps `idleMs`. One task at a time; run more workers for more.
 * The handler owns the turn and the final status. If the handler throws,
 * the worker marks the task `failed` so it is not left `running`.
 *
 * While the handler runs, the worker renews the lease every `renewEveryMs`
 * (B-50). If a renewal finds the claim gone, the handler's signal aborts and
 * the worker does not mark the task. A renewal that throws (Postgres down) is
 * reported and retried on the next tick; the lease covers the gap until it lapses.
 */
export class SchedulerWorker {
  readonly #scheduler: Scheduler;
  readonly #handler: ClaimHandler;
  readonly #idleMs: number;
  readonly #renewEveryMs: number;
  readonly #onError: (err: unknown, task: Task | null) => void;
  readonly #onLeaseLost: (task: Task) => void;
  #running = false;
  #loop: Promise<void> | null = null;
  #wake: (() => void) | null = null;
  #timer: ReturnType<typeof setTimeout> | null = null;

  constructor(scheduler: Scheduler, handler: ClaimHandler, options: SchedulerWorkerOptions = {}) {
    this.#scheduler = scheduler;
    this.#handler = handler;
    this.#idleMs = options.idleMs ?? 1000;
    this.#renewEveryMs = options.renewEveryMs ?? Math.max(1, Math.floor(scheduler.leaseMs / 3));
    this.#onError = options.onError ?? ((err) => console.error("scheduler worker:", err));
    this.#onLeaseLost =
      options.onLeaseLost ??
      ((task) =>
        console.error(`scheduler worker: lost the lease on ${task.id}; stopping its turn`));
  }

  start(): void {
    if (this.#running) return;
    this.#running = true;
    this.#loop = this.#run();
  }

  /** Stop polling. Resolves once the task in hand, if any, has finished. */
  async stop(): Promise<void> {
    this.#running = false;
    if (this.#timer) clearTimeout(this.#timer);
    this.#wake?.();
    await this.#loop;
    this.#loop = null;
  }

  async #run(): Promise<void> {
    while (this.#running) {
      let task: Task | null = null;
      try {
        task = await this.#scheduler.claimNext();
      } catch (err) {
        this.#onError(err, null);
      }
      if (task) await this.#handle(task);
      if (!task && this.#running) await this.#sleep();
    }
  }

  async #handle(task: Task): Promise<void> {
    const lease = new AbortController();
    let renewing = false;
    const heartbeat = setInterval(() => {
      if (renewing || lease.signal.aborted) return;
      renewing = true;
      this.#scheduler
        .renew(task.id)
        .then((held) => {
          if (held || lease.signal.aborted) return;
          lease.abort(new Error(`lease on task ${task.id} lost`));
          this.#onLeaseLost(task);
        })
        .catch((err: unknown) => this.#onError(err, task))
        .finally(() => {
          renewing = false;
        });
    }, this.#renewEveryMs);
    try {
      await this.#handler(task, { signal: lease.signal });
    } catch (err) {
      this.#onError(err, task);
      if (!lease.signal.aborted) {
        try {
          await this.#scheduler.finish(task.id, "failed");
        } catch (finishErr) {
          this.#onError(finishErr, task);
        }
      }
    } finally {
      clearInterval(heartbeat);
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
