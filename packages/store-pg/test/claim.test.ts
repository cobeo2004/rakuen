import { afterAll, describe, expect, it } from "vitest";
import { claimNextTaskQuery, DEFAULT_CONNECTION_TIMEOUT_MS, PgStore } from "../src/index.js";

describe("claimNextTask SQL (B-10)", () => {
  // The pool is lazy; compiling never opens a connection.
  const store = new PgStore("postgres://nobody@127.0.0.1:1/none");
  afterAll(() => store.close());

  it("claims the oldest queued row with SKIP LOCKED in one statement, under a lease (B-50)", () => {
    const { sql, parameters } = claimNextTaskQuery(store.db, {
      claimedBy: "host:1:abcd",
      leaseMs: 60_000,
    }).compile();
    expect(sql).toMatch(
      /^update "task" set "status" = \$1, "claimed_by" = \$2, "lease_until" = now\(\) \+ \$3 \* interval '1 millisecond', "attempts" = "attempts" \+ \$4, "updated_at" = now\(\)/,
    );
    expect(sql).toContain(
      'where "id" = (select "id" from "task" where "status" = $5 order by "created_at", "id" limit $6 for update skip locked)',
    );
    expect(sql).toMatch(/returning "id", .*"status"/);
    expect(parameters).toEqual(["running", "host:1:abcd", 60_000, 1, "queued", 1]);
  });

  it("rejects a lease that is not a positive whole number of ms", async () => {
    await expect(store.claimNextTask({ leaseMs: 0 })).rejects.toThrow(RangeError);
    await expect(store.renewTaskLease("t" as never, "w", 1.5)).rejects.toThrow(RangeError);
    await expect(store.reclaimExpiredTasks({ maxAttempts: 0 })).rejects.toThrow(RangeError);
  });

  it("gives each store its own default lease holder", () => {
    const other = new PgStore("postgres://nobody@127.0.0.1:1/none");
    expect(store.claimant).toMatch(/^pg-store:/);
    expect(other.claimant).not.toBe(store.claimant);
    return other.close();
  });
});

describe("store-owned pool connect timeout", () => {
  it("defaults to 5 seconds", () => {
    expect(DEFAULT_CONNECTION_TIMEOUT_MS).toBe(5_000);
  });

  it("gives up on an unanswering host instead of hanging", async () => {
    // 10.255.255.1 is a non-routable address: the SYN gets no answer.
    const store = new PgStore("postgres://nobody@10.255.255.1:5432/none", {
      connectionTimeoutMillis: 200,
      onPoolError: () => {},
    });
    const started = Date.now();
    try {
      await expect(store.checkSchema()).rejects.toThrow();
      expect(Date.now() - started).toBeLessThan(3_000);
    } finally {
      await store.close();
    }
  });
});
