import type { Bus, BusFilter, BusSubscription, TaskEvent } from "@rakuen/core";
import type pg from "pg";
import {
  type BusMessage,
  decodeMessage,
  type EventRowLike,
  encodeMessage,
  eventFromRow,
  matchesFilter,
} from "./wire.js";

export * from "./wire.js";

export const DEFAULT_CHANNEL = "rakuen_events";

export interface PgBusOptions {
  /** NOTIFY channel. Lowercase letters, digits, and underscores. */
  channel?: string;
  /** Called when a handler throws or a `ref` row cannot be loaded. Defaults to console.error. */
  onError?: (err: unknown) => void;
}

interface Subscriber {
  filter: BusFilter;
  handler: (event: TaskEvent) => void;
}

/**
 * Postgres LISTEN/NOTIFY bus (B-09). No broker: Postgres is the bus.
 *
 * `publish` sends the event on the channel. An event too big for NOTIFY goes
 * as a pointer and subscribers read it from the `event` table, so append it
 * with the store before publishing. Delivery is at-least-once; consumers
 * dedupe with `dedupeBySeq`. Events published before `ready()` resolves can
 * be missed; readers catch up with `Store.listEvents(taskId, afterSeq)`.
 */
export class PgBus implements Bus {
  readonly id = "pg";
  readonly channel: string;
  readonly #pool: pg.Pool;
  readonly #onError: (err: unknown) => void;
  readonly #subscribers = new Set<Subscriber>();
  #listener: Promise<pg.PoolClient> | null = null;
  #closed = false;

  constructor(pool: pg.Pool, options: PgBusOptions = {}) {
    const channel = options.channel ?? DEFAULT_CHANNEL;
    if (!/^[a-z_][a-z0-9_]{0,62}$/.test(channel)) {
      throw new Error(`invalid bus channel: ${channel}`);
    }
    this.channel = channel;
    this.#pool = pool;
    this.#onError = options.onError ?? ((err) => console.error("bus-pg:", err));
  }

  async publish(event: TaskEvent): Promise<void> {
    await this.#pool.query("SELECT pg_notify($1, $2)", [this.channel, encodeMessage(event)]);
  }

  subscribe(filter: BusFilter, handler: (event: TaskEvent) => void): BusSubscription {
    if (this.#closed) throw new Error("bus-pg is closed");
    const subscriber: Subscriber = { filter: { ...filter }, handler };
    this.#subscribers.add(subscriber);
    this.#ensureListener().catch((err: unknown) => this.#onError(err));
    return { unsubscribe: () => void this.#subscribers.delete(subscriber) };
  }

  /** Resolves once the LISTEN connection is up. */
  async ready(): Promise<void> {
    await this.#ensureListener();
  }

  /** Stop listening and release the dedicated connection. The pool stays open. */
  async close(): Promise<void> {
    if (this.#closed) return;
    this.#closed = true;
    this.#subscribers.clear();
    const listener = this.#listener;
    this.#listener = null;
    if (!listener) return;
    const client = await listener.catch(() => null);
    if (!client) return;
    try {
      await client.query(`UNLISTEN ${this.channel}`);
    } finally {
      client.release();
    }
  }

  #ensureListener(): Promise<pg.PoolClient> {
    if (!this.#listener) {
      this.#listener = (async () => {
        const client = await this.#pool.connect();
        client.on("notification", (msg) => {
          if (msg.channel !== this.channel) return;
          void this.#dispatch(decodeMessage(msg.payload));
        });
        client.on("error", (err) => this.#onError(err));
        await client.query(`LISTEN ${this.channel}`);
        return client;
      })();
      this.#listener.catch(() => {
        this.#listener = null;
      });
    }
    return this.#listener;
  }

  async #dispatch(message: BusMessage | null): Promise<void> {
    if (!message) return;
    const ids =
      message.kind === "event"
        ? { taskId: message.event.taskId, rootId: message.event.rootId }
        : { taskId: message.taskId, rootId: message.rootId };
    const targets = [...this.#subscribers].filter((s) => matchesFilter(s.filter, ids));
    if (targets.length === 0) return;
    let event: TaskEvent;
    if (message.kind === "event") {
      event = message.event;
    } else {
      try {
        const { rows } = await this.#pool.query<EventRowLike>(
          "SELECT id, task_id, root_id, project_id, seq, type, ts, payload FROM event WHERE id = $1",
          [message.id],
        );
        const row = rows[0];
        if (!row) throw new Error(`bus-pg: event ${message.id} is not in the event table`);
        event = eventFromRow(row);
      } catch (err) {
        this.#onError(err);
        return;
      }
    }
    for (const target of targets) {
      // A subscriber may have left while the row was loading.
      if (!this.#subscribers.has(target)) continue;
      try {
        target.handler(event);
      } catch (err) {
        this.#onError(err);
      }
    }
  }
}
