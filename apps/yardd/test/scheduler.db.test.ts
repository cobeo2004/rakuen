import { randomUUID } from "node:crypto";
import { orgId, projectId, taskId } from "@rakuen/core";
import { PgStore } from "@rakuen/store-pg";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { schedulerFromEnv } from "../src/scheduler-env.ts";

const url = process.env.TEST_DATABASE_URL;

/**
 * B-10 "restarting yardd does not drop a queued row", end to end through the
 * process factory. Runs only with TEST_DATABASE_URL, in a throwaway schema.
 */
describe.skipIf(!url)("yardd scheduler on Postgres", () => {
  const schema = `yardd_sched_${randomUUID().replaceAll("-", "")}`;
  const databaseUrl = `${url}${url?.includes("?") ? "&" : "?"}options=-c%20search_path%3D${schema}`;
  let admin: pg.Pool;

  beforeAll(async () => {
    admin = new pg.Pool({ connectionString: url, max: 1 });
    await admin.query(`CREATE SCHEMA "${schema}"`);
    const store = new PgStore(databaseUrl);
    await store.migrate({ schema });
    await store.db.insertInto("org").values({ id: "org-y", name: "Y", slug: schema }).execute();
    await store.db
      .insertInto("project")
      .values({ id: "proj-y", org_id: "org-y", name: "y", repo_url: "https://example.test/y" })
      .execute();
    await store.close();
  });

  it("boot check flags a schema that was never migrated", async () => {
    const empty = `yardd_empty_${randomUUID().replaceAll("-", "")}`;
    await admin.query(`CREATE SCHEMA "${empty}"`);
    const picked = schedulerFromEnv({
      DATABASE_URL: `${url}${url?.includes("?") ? "&" : "?"}options=-c%20search_path%3D${empty}`,
    });
    try {
      const problem = await picked.check();
      expect(problem).toContain("(42P01)");
      expect(problem).toContain("Run pnpm db:migrate");
    } finally {
      await picked.close();
      await admin.query(`DROP SCHEMA "${empty}" CASCADE`);
    }
  });

  afterAll(async () => {
    await admin?.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await admin?.end();
  });

  it("a task queued before a restart is claimed after it", async () => {
    const first = schedulerFromEnv({ DATABASE_URL: databaseUrl });
    expect(first.kind).toBe("postgres");
    expect(await first.check()).toBeNull();
    for (const id of ["before-1", "before-2"]) {
      await first.scheduler.enqueue({
        id: taskId(id),
        orgId: orgId("org-y"),
        projectId: projectId("proj-y"),
        parentId: null,
        rootId: taskId(id),
        depth: 0,
        role: "captain",
        title: id,
        prompt: id,
        harness: "fake",
        budget: { inputTokens: 1, outputTokens: 1, costUsd: 0, maxDepth: 2, maxFanout: 1 },
        needsGui: false,
      });
    }
    await first.close(); // the process goes away

    const second = schedulerFromEnv({ DATABASE_URL: databaseUrl });
    try {
      expect(await second.scheduler.claimNext()).toMatchObject({
        id: "before-1",
        status: "running",
      });
      expect((await second.scheduler.claimNext())?.id).toBe("before-2");
      expect(await second.scheduler.claimNext()).toBeNull();
    } finally {
      await second.close();
    }
  });
});
