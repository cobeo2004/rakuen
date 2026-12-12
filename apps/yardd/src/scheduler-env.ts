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
  /** `YARDD_TASK_LEASE_MS`, default 300000 (5 minutes), 1000 to 86400000 (24 hours). */
  leaseMs: number;
  /** `YARDD_TASK_MAX_ATTEMPTS`, default 3, 1 to 1000. */
  maxAttempts: number;
  /** `YARDD_LEASE_SWEEP_MS`, default 30000 (or the lease if shorter), 1000 to the lease. */
  sweepEveryMs: number;
}

/** Shortest lease the env accepts: 1 second. */
export const MIN_LEASE_MS = 1_000;
/** Longest lease the env accepts: 24 hours, well under the 2^31-1 ms timer limit. */
export const MAX_LEASE_MS = 86_400_000;
/** Most attempts the env accepts. */
export const MAX_TASK_ATTEMPTS = 1_000;
/** Shortest sweep period the env accepts: 1 second. */
export const MIN_LEASE_SWEEP_MS = 1_000;

/** Plain decimal digits only: no sign, exponent, hex, fraction or spaces inside. */
function boundedInt(
  env: NodeJS.ProcessEnv,
  name: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const raw = env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  const text = raw.trim();
  const value = /^\d{1,16}$/.test(text) ? Number(text) : Number.NaN;
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new RangeError(
      `${name} must be a whole number from ${min} to ${max}, got ${JSON.stringify(raw)}`,
    );
  }
  return value;
}

/**
 * Read the B-50 lease settings. Throws on a value that is not plain decimal
 * digits or is out of range: lease 1s to 24h, attempts 1 to 1000, sweep 1s up
 * to the lease (a sweep slower than the lease would leave lapsed tasks
 * stranded for longer than a lease).
 */
export function leaseSettingsFromEnv(env: NodeJS.ProcessEnv): LeaseSettings {
  const leaseMs = boundedInt(
    env,
    "YARDD_TASK_LEASE_MS",
    DEFAULT_TASK_LEASE_MS,
    MIN_LEASE_MS,
    MAX_LEASE_MS,
  );
  return {
    leaseMs,
    maxAttempts: boundedInt(
      env,
      "YARDD_TASK_MAX_ATTEMPTS",
      DEFAULT_TASK_MAX_ATTEMPTS,
      1,
      MAX_TASK_ATTEMPTS,
    ),
    sweepEveryMs: boundedInt(
      env,
      "YARDD_LEASE_SWEEP_MS",
      Math.min(DEFAULT_LEASE_SWEEP_MS, leaseMs),
      MIN_LEASE_SWEEP_MS,
      leaseMs,
    ),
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
