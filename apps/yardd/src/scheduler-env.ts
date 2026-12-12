import { DEFAULT_TASK_LEASE_MS, DEFAULT_TASK_MAX_ATTEMPTS } from "@rakuen/core";
import { PgStore } from "@rakuen/store-pg";
import {
  DEFAULT_LEASE_SWEEP_MS,
  InMemoryScheduler,
  type Scheduler,
  StoreScheduler,
} from "./scheduler.js";

/** Lease settings (B-50), from the env or the defaults. */
export interface LeaseSettings {
  /** `YARDD_TASK_LEASE_MS`, default 300000 (5 minutes). */
  leaseMs: number;
  /** `YARDD_TASK_MAX_ATTEMPTS`, default 3. */
  maxAttempts: number;
  /** `YARDD_LEASE_SWEEP_MS`, default 30000. */
  sweepEveryMs: number;
}

function positiveInt(env: NodeJS.ProcessEnv, name: string, fallback: number): number {
  const raw = env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new RangeError(`${name} must be a whole number >= 1, got ${JSON.stringify(raw)}`);
  }
  return value;
}

/** Read the B-50 lease settings. Throws on a value that is not a whole number >= 1. */
export function leaseSettingsFromEnv(env: NodeJS.ProcessEnv): LeaseSettings {
  return {
    leaseMs: positiveInt(env, "YARDD_TASK_LEASE_MS", DEFAULT_TASK_LEASE_MS),
    maxAttempts: positiveInt(env, "YARDD_TASK_MAX_ATTEMPTS", DEFAULT_TASK_MAX_ATTEMPTS),
    sweepEveryMs: positiveInt(env, "YARDD_LEASE_SWEEP_MS", DEFAULT_LEASE_SWEEP_MS),
  };
}

export interface ProcessScheduler {
  scheduler: Scheduler;
  kind: "postgres" | "memory";
  lease: LeaseSettings;
  /** Boot check. Resolves to an error line to log, or null when ready. */
  check(): Promise<string | null>;
  close(): Promise<void>;
}

/**
 * Pick the process scheduler (B-10). With `DATABASE_URL` set it is the
 * durable `StoreScheduler` on `PgStore`; run `pnpm db:migrate` first. Without
 * it, yardd falls back to the in-memory queue so the dev server and tests
 * boot with no database, and says so in the log.
 *
 * Lease settings (B-50) come from `YARDD_TASK_LEASE_MS`,
 * `YARDD_TASK_MAX_ATTEMPTS` and `YARDD_LEASE_SWEEP_MS`; a bad value throws.
 */
export function schedulerFromEnv(env: NodeJS.ProcessEnv): ProcessScheduler {
  const lease = leaseSettingsFromEnv(env);
  const url = env.DATABASE_URL;
  if (url && url.length > 0) {
    const store = new PgStore(url);
    return {
      scheduler: new StoreScheduler(store, {
        leaseMs: lease.leaseMs,
        maxAttempts: lease.maxAttempts,
      }),
      kind: "postgres",
      lease,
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
    scheduler: new InMemoryScheduler({ leaseMs: lease.leaseMs }),
    kind: "memory",
    lease,
    check: async () => null,
    close: async () => {},
  };
}
