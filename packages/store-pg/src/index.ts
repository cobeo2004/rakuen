import { UnimplementedStore } from "@rakuen/core";

/** Postgres Store. Migrations use Drizzle or Kysely (chosen with the schema). Same dialect from Cloudflare via Hyperdrive or a tunnel. */
export class PgStore extends UnimplementedStore {
  readonly id = "pg";
}
