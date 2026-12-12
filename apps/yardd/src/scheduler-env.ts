import { PgStore } from "@rakuen/store-pg";
import { InMemoryScheduler, type Scheduler, StoreScheduler } from "./scheduler.js";

export interface ProcessScheduler {
  scheduler: Scheduler;
  kind: "postgres" | "memory";
  /** Boot check. Resolves to an error line to log, or null when ready. */
  check(): Promise<string | null>;
  close(): Promise<void>;
}

/**
 * Pick the process scheduler (B-10). With `DATABASE_URL` set it is the
 * durable `StoreScheduler` on `PgStore`; run `pnpm db:migrate` first. Without
 * it, yardd falls back to the in-memory queue so the dev server and tests
 * boot with no database, and says so in the log.
 */
export function schedulerFromEnv(env: NodeJS.ProcessEnv): ProcessScheduler {
  const url = env.DATABASE_URL;
  if (url && url.length > 0) {
    const store = new PgStore(url);
    return {
      scheduler: new StoreScheduler(store),
      kind: "postgres",
      check: async () => {
        try {
          await store.checkSchema();
          return null;
        } catch (err) {
          const code = (err as { code?: unknown }).code;
          const detail = typeof code === "string" ? ` (${code})` : "";
          return `yardd scheduler: Postgres task table is not reachable${detail}: ${(err as Error).message}. Run pnpm db:migrate with DATABASE_URL set.`;
        }
      },
      close: () => store.close(),
    };
  }
  return {
    scheduler: new InMemoryScheduler(),
    kind: "memory",
    check: async () => null,
    close: async () => {},
  };
}
