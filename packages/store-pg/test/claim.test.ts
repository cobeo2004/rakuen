import { afterAll, describe, expect, it } from "vitest";
import { claimNextTaskQuery, PgStore } from "../src/index.js";

describe("claimNextTask SQL (B-10)", () => {
  // The pool is lazy; compiling never opens a connection.
  const store = new PgStore("postgres://nobody@127.0.0.1:1/none");
  afterAll(() => store.close());

  it("claims the oldest queued row with SKIP LOCKED in one statement", () => {
    const { sql, parameters } = claimNextTaskQuery(store.db).compile();
    expect(sql).toMatch(/^update "task" set "status" = \$1, "updated_at" = now\(\)/);
    expect(sql).toContain(
      'where "id" = (select "id" from "task" where "status" = $2 order by "created_at", "id" limit $3 for update skip locked)',
    );
    expect(sql).toMatch(/returning "id", .*"status"/);
    expect(parameters).toEqual(["running", "queued", 1]);
  });
});
