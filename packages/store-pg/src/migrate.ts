import type { Kysely } from "kysely";
import { type MigrationProvider, type MigrationResult, Migrator } from "kysely/migration";
import { MIGRATIONS } from "./migrations/index.js";

export const MIGRATION_TABLE = "rakuen_migration";
export const MIGRATION_LOCK_TABLE = "rakuen_migration_lock";

export const migrationProvider: MigrationProvider = {
  getMigrations: async () => ({ ...MIGRATIONS }),
};

export interface MigrateOptions {
  /**
   * Schema that holds the migration bookkeeping tables. Defaults to `public`.
   * The tables themselves land in the first schema on the connection's
   * `search_path`, so tests point both at the same per-run schema.
   */
  schema?: string;
}

export interface MigrateOutcome {
  /** Migrations applied by this call. Empty when the database was already current. */
  applied: string[];
}

export class MigrationError extends Error {
  readonly results: readonly MigrationResult[];

  constructor(cause: unknown, results: readonly MigrationResult[]) {
    super(`migration failed: ${cause instanceof Error ? cause.message : String(cause)}`, {
      cause,
    });
    this.name = "MigrationError";
    this.results = results;
  }
}

export function createMigrator<DB>(db: Kysely<DB>, options: MigrateOptions = {}): Migrator {
  return new Migrator({
    // Migrations are untyped by design: they describe the schema the types come from.
    db: db as unknown as Kysely<Record<string, never>>,
    provider: migrationProvider,
    migrationTableName: MIGRATION_TABLE,
    migrationLockTableName: MIGRATION_LOCK_TABLE,
    migrationTableSchema: options.schema ?? "public",
  });
}

/** Apply every pending migration. Running it again is a no-op. */
export async function migrate<DB>(
  db: Kysely<DB>,
  options: MigrateOptions = {},
): Promise<MigrateOutcome> {
  const { error, results = [] } = await createMigrator(db, options).migrateToLatest();
  if (error !== undefined) throw new MigrationError(error, results);
  return {
    applied: results.filter((r) => r.status === "Success").map((r) => r.migrationName),
  };
}
