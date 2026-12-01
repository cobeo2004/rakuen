import { NotImplementedError } from "@rakuen/core";
import { describe, expect, it } from "vitest";
import { BetterAuthPolicy, PLANNED_AUTH_PLUGINS } from "../src/index.ts";

describe("BetterAuthPolicy", () => {
  it("lists the plugins the auth issue has to mount", () => {
    expect(PLANNED_AUTH_PLUGINS).toEqual([
      "email-password",
      "github-oauth",
      "two-factor",
      "passkey",
      "organization",
      "api-key",
    ]);
  });

  it("does not authenticate until better-auth is wired", async () => {
    const policy = new BetterAuthPolicy();
    await expect(policy.authenticate({})).rejects.toBeInstanceOf(NotImplementedError);
  });
});
