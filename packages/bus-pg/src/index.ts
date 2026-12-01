import { UnimplementedBus } from "@rakuen/core";

/** Postgres LISTEN/NOTIFY plus the events table. Subscribers dedupe with `dedupeBySeq`. */
export class PgBus extends UnimplementedBus {
  readonly id = "pg";
}
