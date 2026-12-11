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
  /**
   * Called when a handler throws, a `ref` row cannot be loaded, or the LISTEN
   * connection drops. Defaults to console.error.
   */
  onError?: (err: unknown) => void;
  /** First reconnect delay after the LISTEN connection drops. Default 100ms. */
  reconnectDelayMs?: number;
  /** Cap for the doubling reconnect delay. Default 5000ms. */
  maxReconnectDelayMs?: number;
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
  readonly #baseDelay: number;
  readonly #maxDelay: number;
  #listener: Promise<pg.PoolClient> | null = null;
  #retryDelay: number;
  #retryTimer: ReturnType<typeof setTimeout> | null = null;
  /** Idempotent release for each LISTEN client; it also detaches our handlers. */
  readonly #release = new WeakMap<pg.PoolClient, (err?: Error | boolean) => void>();
  #closed = false;

  constructor(pool: pg.Pool, options: PgBusOptions = {}) {
    const channel = options.channel ?? DEFAULT_CHANNEL;
    if (!/^[a-z_][a-z0-9_]{0,62}$/.test(channel)) {
      throw new Error(`invalid bus channel: ${channel}`);
    }
    this.channel = channel;
    this.#pool = pool;
    this.#onError = options.onError ?? ((err) => console.error("bus-pg:", err));
    this.#baseDelay = options.reconnectDelayMs ?? 100;
    this.#maxDelay = options.maxReconnectDelayMs ?? 5000;
    this.#retryDelay = this.#baseDelay;
  }

  async publish(event: TaskEvent): Promise<void> {
    await this.#pool.query("SELECT pg_notify($1, $2)", [this.channel, encodeMessage(event)]);
  }

  subscribe(filter: BusFilter, handler: (event: TaskEvent) => void): BusSubscription {
    if (this.#closed) throw new Error("bus-pg is closed");
    const subscriber: Subscriber = { filter: { ...filter }, handler };
    this.#subscribers.add(subscriber);
    // Connect failures are reported to onError and retried inside #ensureListener.
    this.#ensureListener().catch(() => undefined);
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
    if (this.#retryTimer) clearTimeout(this.#retryTimer);
    this.#retryTimer = null;
    const listener = this.#listener;
    this.#listener = null;
    if (!listener) return;
    const client = await listener.catch(() => null);
    if (!client) return;
    let broken = false;
    try {
      await client.query(`UNLISTEN ${this.channel}`);
    } catch {
      // The connection is gone or unusable: destroy it rather than pool it.
      broken = true;
    }
    this.#release.get(client)?.(broken);
  }

  #ensureListener(): Promise<pg.PoolClient> {
    if (this.#closed) return Promise.reject(new Error("bus-pg is closed"));
    if (!this.#listener) {
      const listener = this.#connect();
      this.#listener = listener;
      listener.then(
        () => {
          this.#retryDelay = this.#baseDelay;
        },
        (err: unknown) => {
          if (this.#listener !== listener) return;
          this.#listener = null;
          this.#onError(err);
          this.#scheduleReconnect();
        },
      );
    }
    return this.#listener;
  }

  async #connect(): Promise<pg.PoolClient> {
    const client = await this.#pool.connect();
    let released = false;
    const onNotification = (msg: pg.Notification) => {
      if (msg.channel !== this.channel) return;
      void this.#dispatch(decodeMessage(msg.payload));
    };
    // An error or end on the LISTEN connection means no more notifications.
    // Throw the client away and listen again on a fresh one.
    const onError = (err: Error) => drop(err);
    const onEnd = () => drop(new Error("bus-pg: LISTEN connection ended"));
    const release = (err?: Error | boolean) => {
      if (released) return;
      released = true;
      client.off("notification", onNotification);
      client.off("error", onError);
      client.off("end", onEnd);
      client.release(err);
    };
    const drop = (err: Error) => {
      if (released) return;
      release(err);
      if (this.#closed) return;
      this.#listener = null;
      this.#onError(err);
      this.#scheduleReconnect();
    };
    this.#release.set(client, release);
    client.on("notification", onNotification);
    client.on("error", onError);
    client.on("end", onEnd);
    try {
      await client.query(`LISTEN ${this.channel}`);
    } catch (err) {
      release(err instanceof Error ? err : true);
      throw err;
    }
    return client;
  }

  #scheduleReconnect(): void {
    if (this.#closed || this.#retryTimer || this.#subscribers.size === 0) return;
    const delay = this.#retryDelay;
    this.#retryDelay = Math.min(this.#retryDelay * 2, this.#maxDelay);
    this.#retryTimer = setTimeout(() => {
      this.#retryTimer = null;
      if (this.#closed || this.#subscribers.size === 0) return;
      // Failures are reported and rescheduled inside #ensureListener.
      this.#ensureListener().catch(() => undefined);
    }, delay);
    this.#retryTimer.unref?.();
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
