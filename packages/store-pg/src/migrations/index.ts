import type { Migration } from "kysely/migration";
import { migration0001Init } from "./0001_init.js";
import { migration0002TaskLease } from "./0002_task_lease.js";

/**
 * Every migration, keyed by name. Names sort in the order they must run.
 * Add a new file as `NNNN_name.ts` and append it here. Never rename or edit a
 * migration that has shipped.
 */
export const MIGRATIONS: Readonly<Record<string, Migration>> = {
  "0001_init": migration0001Init,
  "0002_task_lease": migration0002TaskLease,
};
