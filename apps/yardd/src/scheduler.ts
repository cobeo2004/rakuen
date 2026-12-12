import type { FinishedTaskStatus, NewTask, Store, Task, TaskId } from "@rakuen/core";

/**
 * Queue of tasks waiting for a harness turn (B-10).
 * `enqueue` stores the task as `queued`. `claimNext` hands the oldest queued
 * task to exactly one caller and marks it `running`.
 */
export interface Scheduler {
  enqueue(task: NewTask): Promise<Task>;
  claimNext(): Promise<Task | null>;
  /**
   * Record how a claimed task ended. Only a task still `running` changes;
   * returns false otherwise (cancelled or finished by someone else mid-turn).
   */
  finish(id: TaskId, status: FinishedTaskStatus): Promise<boolean>;
}

/**
 * Durable scheduler over the `Store` port. With `PgStore` the queue is the
 * `task` table, so a restart drops nothing and concurrent claimers (two yardd
 * processes, or two loops in one) never take the same row.
 */
export class StoreScheduler implements Scheduler {
  constructor(private readonly store: Store) {}

  enqueue(task: NewTask): Promise<Task> {
    return this.store.insertTask(task);
  }

  claimNext(): Promise<Task | null> {
    return this.store.claimNextTask();
  }

  finish(id: TaskId, status: FinishedTaskStatus): Promise<boolean> {
    return this.store.finishRunningTask(id, status);
  }
}

/**
 * Process-local FIFO for unit tests. A restart drops it on purpose; the
 * process uses `StoreScheduler` on Postgres when `DATABASE_URL` is set.
 */
export class InMemoryScheduler implements Scheduler {
  private readonly queue: Task[] = [];
  /** How claimed tasks ended, for test assertions. */
  readonly finished = new Map<TaskId, FinishedTaskStatus>();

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
    return next ? { ...next, status: "running" } : null;
  }

  async finish(id: TaskId, status: FinishedTaskStatus): Promise<boolean> {
    if (this.finished.has(id)) return false;
    this.finished.set(id, status);
    return true;
  }

  pending(): number {
    return this.queue.length;
  }
}

export type ClaimHandler = (task: Task) => Promise<void>;

export interface SchedulerWorkerOptions {
  /** Wait between polls when the queue is empty. Default 1000ms. */
  idleMs?: number;
  /** Called when a claim or a handler throws. The worker keeps going. */
  onError?: (err: unknown, task: Task | null) => void;
}

/**
 * Poll loop: claim a task, hand it to `handler`, repeat. When the queue is
 * empty it sleeps `idleMs`. One task at a time; run more workers for more.
 * The handler owns the turn and the final status. If the handler throws,
 * the worker marks the task `failed` so it is not left `running`.
 */
export class SchedulerWorker {
  readonly #scheduler: Scheduler;
  readonly #handler: ClaimHandler;
  readonly #idleMs: number;
  readonly #onError: (err: unknown, task: Task | null) => void;
  #running = false;
  #loop: Promise<void> | null = null;
  #wake: (() => void) | null = null;
  #timer: ReturnType<typeof setTimeout> | null = null;

  constructor(scheduler: Scheduler, handler: ClaimHandler, options: SchedulerWorkerOptions = {}) {
    this.#scheduler = scheduler;
    this.#handler = handler;
    this.#idleMs = options.idleMs ?? 1000;
    this.#onError = options.onError ?? ((err) => console.error("scheduler worker:", err));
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
    try {
      await this.#handler(task);
    } catch (err) {
      this.#onError(err, task);
      try {
        await this.#scheduler.finish(task.id, "failed");
      } catch (finishErr) {
        this.#onError(finishErr, task);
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
