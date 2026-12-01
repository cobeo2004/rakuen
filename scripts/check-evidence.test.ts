import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { evaluateEvidence, hasEvidenceNaLine } from "./check-evidence.mjs";
import { evaluateMergePolicy, loadMergePolicy, sensitiveFiles } from "./check-merge-policy.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

describe("evidence gate", () => {
  it("rejects a missing section and the empty template table", () => {
    expect(evaluateEvidence({ body: "## Summary\n\nhello" }).ok).toBe(false);
    const template = readFileSync(path.join(root, ".github/pull_request_template.md"), "utf8");
    expect(evaluateEvidence({ body: template }).ok).toBe(false);
  });

  it("accepts a log, a screenshot, the label, and an N/A line with a reason", () => {
    const log = `<!-- evidence -->\n### Before / after\n\`\`\`\n${"ok\n".repeat(20)}\`\`\`\n<!-- /evidence -->`;
    expect(evaluateEvidence({ body: log }).ok).toBe(true);
    const shot = `<!-- evidence -->\n<img src="https://example.com/a.png" alt="after">\n<!-- /evidence -->`;
    expect(evaluateEvidence({ body: shot }).ok).toBe(true);
    expect(evaluateEvidence({ body: "", labels: ["evidence:not-needed"] }).ok).toBe(true);
    expect(hasEvidenceNaLine("Evidence: N/A — docs only, no behaviour")).toBe(true);
    expect(evaluateEvidence({ body: "Evidence: N/A — docs only, no behaviour" }).ok).toBe(true);
    expect(hasEvidenceNaLine("Evidence: N/A")).toBe(false);
  });
});

describe("merge policy", () => {
  const policy = loadMergePolicy();

  it("flags CI, compose, Dockerfiles, auth, and migrations, and ignores .env.example", () => {
    const files = [
      ".github/workflows/ci.yml",
      "docker-compose.yml",
      "apps/yardd/Dockerfile",
      "packages/auth/src/index.ts",
      "packages/store-pg/migrations/0001.sql",
      ".env.example",
      "docs/index.md",
    ];
    expect(sensitiveFiles(files, policy).sort()).toEqual(
      [
        ".github/workflows/ci.yml",
        "apps/yardd/Dockerfile",
        "docker-compose.yml",
        "packages/auth/src/index.ts",
        "packages/store-pg/migrations/0001.sql",
      ].sort(),
    );
    const result = evaluateMergePolicy({ files: ["docs/index.md", "AGENTS.md"], policy });
    expect(result.needsOwner).toBe(false);
  });

  it("lists the same paths in CODEOWNERS", () => {
    const owners = readFileSync(path.join(root, ".github/CODEOWNERS"), "utf8");
    for (const needle of [
      ".github/**",
      "docker-compose*",
      "**/Dockerfile",
      "packages/auth/**",
      "**/migrations/**",
      "@cobeo2004",
    ]) {
      expect(owners).toContain(needle);
    }
  });
});
