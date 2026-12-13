import { taskId } from "@rakuen/core";
import { afterAll, describe, expect, it } from "vitest";
import { lockSpawnParentQuery, PgStore } from "../src/index.js";

describe("spawn parent lock SQL (B-15)", () => {
  // The pool is lazy; compiling never opens a connection.
  const store = new PgStore("postgres://nobody@127.0.0.1:1/none");
  afterAll(() => store.close());

  it("locks the parent FOR NO KEY UPDATE, not FOR UPDATE, so inserts elsewhere in the tree are not blocked", () => {
    const { sql, parameters } = lockSpawnParentQuery(store.db, taskId("p1")).compile();
    expect(sql).toMatch(/where "id" = \$1 for no key update$/);
    expect(parameters).toEqual(["p1"]);
  });
});
