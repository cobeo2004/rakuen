#!/usr/bin/env node
import pg from "pg";
import { createDb } from "../index.js";
import { migrate } from "../migrate.js";

/** `pnpm db:migrate`. The only place in store-pg that reads DATABASE_URL. */
async function main(): Promise<number> {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    console.error("store-pg migrate: DATABASE_URL is not set");
    return 2;
  }
  const pool = new pg.Pool({ connectionString });
  const db = createDb(pool);
  try {
    const { applied } = await migrate(db);
    if (applied.length === 0) {
      console.log("store-pg migrate: already up to date");
    } else {
      for (const name of applied) console.log(`store-pg migrate: applied ${name}`);
    }
    return 0;
  } catch (err) {
    console.error(`store-pg migrate: ${err instanceof Error ? err.message : String(err)}`);
    return 1;
  } finally {
    await db.destroy();
  }
}

process.exitCode = await main();
