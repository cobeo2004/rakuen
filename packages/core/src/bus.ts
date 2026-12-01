import { NotImplementedError } from "./errors.js";
import type { TaskEvent } from "./events.js";
import type { TaskId } from "./ids.js";

export interface BusFilter {
  taskId?: TaskId;
  rootId?: TaskId;
}

export interface BusSubscription {
  unsubscribe(): void;
}

/**
 * At-least-once event stream. Self-hosted: Postgres LISTEN/NOTIFY plus the
 * `events` table. Cloudflare: Durable Object sockets and Queues. Both sides
 * dedupe with `dedupeBySeq`.
 */
export interface Bus {
  readonly id: string;
  publish(event: TaskEvent): Promise<void>;
  subscribe(filter: BusFilter, handler: (event: TaskEvent) => void): BusSubscription;
}

export abstract class UnimplementedBus implements Bus {
  abstract readonly id: string;

  async publish(_event: TaskEvent): Promise<void> {
    throw new NotImplementedError(`${this.id}.publish`);
  }

  subscribe(_filter: BusFilter, _handler: (event: TaskEvent) => void): BusSubscription {
    throw new NotImplementedError(`${this.id}.subscribe`);
  }
}
