import type { HarnessId, TaskId } from "@rakuen/core";

export interface ScheduledTurn {
  taskId: TaskId;
  harness: HarnessId;
}

/**
 * In-process queue used until the Postgres scheduler exists.
 * A restart drops it on purpose: durability is the W1 scheduler's job.
 */
export class InMemoryScheduler {
  private readonly queue: ScheduledTurn[] = [];

  enqueue(turn: ScheduledTurn): void {
    if (turn.taskId.length === 0) {
      throw new Error("taskId is required");
    }
    this.queue.push(turn);
  }

  pending(): number {
    return this.queue.length;
  }

  drain(): ScheduledTurn[] {
    return this.queue.splice(0, this.queue.length);
  }
}
