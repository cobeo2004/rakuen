import { type Kysely, sql } from "kysely";
import type { Migration } from "kysely/migration";

/**
 * Task leases (B-50).
 *
 * A claim records who holds the task (`claimed_by`) and until when
 * (`lease_until`), and counts the claim in `attempts`. The holder renews the
 * lease while the turn runs. When a lease lapses (the process died), a sweep
 * sends the task back to `queued`, or to `failed` once `attempts` reaches the
 * limit.
 *
 * Additive only: the columns are nullable or defaulted, so existing rows and
 * readers keep working. Every statement is idempotent.
 */
const UP: readonly string[] = [
  "ALTER TABLE task ADD COLUMN IF NOT EXISTS claimed_by text",
  "ALTER TABLE task ADD COLUMN IF NOT EXISTS lease_until timestamptz",
  `ALTER TABLE task ADD COLUMN IF NOT EXISTS attempts integer NOT NULL DEFAULT 0
    CONSTRAINT task_attempts_nonnegative CHECK (attempts >= 0)`,
  // Expired-lease sweep: running rows ordered by lease_until.
  "CREATE INDEX IF NOT EXISTS task_status_lease_until_idx ON task (status, lease_until)",
  // A row left `running` by a B-10 claim has no lease. Give it one that has
  // already lapsed, so the first sweep requeues it instead of leaving it stuck.
  "UPDATE task SET lease_until = now() WHERE status = 'running' AND lease_until IS NULL",
];

const DOWN: readonly string[] = [
  "DROP INDEX IF EXISTS task_status_lease_until_idx",
  "ALTER TABLE task DROP COLUMN IF EXISTS attempts",
  "ALTER TABLE task DROP COLUMN IF EXISTS lease_until",
  "ALTER TABLE task DROP COLUMN IF EXISTS claimed_by",
];

async function run(db: Kysely<unknown>, statements: readonly string[]): Promise<void> {
  for (const statement of statements) {
    await sql.raw(statement).execute(db);
  }
}

export const migration0002TaskLease: Migration = {
  up: (db) => run(db, UP),
  down: (db) => run(db, DOWN),
};
