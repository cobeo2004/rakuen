import { describe, expect, it } from "vitest";
import { redactSecrets } from "../src/redact.ts";

describe("redactSecrets", () => {
  it("masks vendor tokens and leaves the surrounding command", () => {
    const input = [
      "echo ghp_abcdefghijklmnopqrstuvwxyz",
      "export ANTHROPIC_API_KEY=sk-ant-api03-secretvalue",
      "curl -H 'Authorization: Bearer eyJhbGciOi.eyJzdWIiOi.signature1'",
      "CURSOR_API_KEY=cursor_live_secret",
    ].join("\n");
    const output = redactSecrets(input);
    expect(output).not.toContain("abcdefghijklmnopqrstuvwxyz");
    expect(output).not.toContain("secretvalue");
    expect(output).not.toContain("cursor_live_secret");
    expect(output).toContain("ghp_•••••••••");
    expect(output).toContain("ANTHROPIC_API_KEY=[REDACTED]");
    expect(output).toContain("Bearer [REDACTED]");
    expect(output).toContain("CURSOR_API_KEY=[REDACTED]");
    expect(output).toContain("echo ");
  });
});
