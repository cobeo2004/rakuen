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

  it("masks GitHub App installation tokens and git basic-auth headers", () => {
    const output = redactSecrets(
      "fatal: ghs_16C7e42F292c6912E7710c838347Ae178B4a and gho_abc123def; " +
        "AUTHORIZATION: basic eC1hY2Nlc3MtdG9rZW46Z2hzX3NlY3JldA==; basic configuration",
    );
    expect(output).toBe(
      "fatal: ghs_••••••••• and gho_•••••••••; AUTHORIZATION: basic [REDACTED]; basic configuration",
    );
  });

  it("masks PEM private keys, whole or cut off", () => {
    const key =
      "-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA\nSECRETBODY\n-----END RSA PRIVATE KEY-----";
    expect(redactSecrets(`key: ${key} done`)).toBe("key: [REDACTED PRIVATE KEY] done");
    expect(redactSecrets("-----BEGIN PRIVATE KEY-----\nSECRETBODY")).toBe("[REDACTED PRIVATE KEY]");
    expect(redactSecrets("-----BEGIN PUBLIC KEY-----\nabc")).toContain("PUBLIC KEY");
  });
});
