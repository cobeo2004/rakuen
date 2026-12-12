import { PgStore } from "@rakuen/store-pg";
import { InMemoryScheduler, type Scheduler, StoreScheduler } from "./scheduler.js";

export interface ProcessScheduler {
  scheduler: Scheduler;
  kind: "postgres" | "memory";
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
      close: () => store.close(),
    };
  }
  return { scheduler: new InMemoryScheduler(), kind: "memory", close: async () => {} };
}
