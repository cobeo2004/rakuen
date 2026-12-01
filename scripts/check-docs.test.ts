import { describe, expect, it } from "vitest";
import { evaluateDocsGate, hasDocsNaLine, loadDocsMap, matchGlob } from "./check-docs.mjs";

const config = loadDocsMap();

describe("matchGlob", () => {
  it("matches behaviour paths, including a migrations directory at the repo root", () => {
    expect(matchGlob("apps/**", "apps/yardd/src/app.ts")).toBe(true);
    expect(matchGlob("packages/**/src/**", "packages/adapters/claude/src/index.ts")).toBe(true);
    expect(matchGlob("packages/**/src/**", "packages/core/test/budget.test.ts")).toBe(false);
    expect(matchGlob("**/migrations/**", "migrations/0001.sql")).toBe(true);
    expect(matchGlob("**/migrations/**", "packages/store-pg/migrations/0001.sql")).toBe(true);
    expect(matchGlob("docker-compose.yml", "docker-compose.yml")).toBe(true);
  });
});

describe("hasDocsNaLine", () => {
  it("accepts an override line and ignores the template sentence", () => {
    expect(hasDocsNaLine("Docs: N/A comment-only typo")).toBe(true);
    expect(hasDocsNaLine("- [x] Docs: N/A no runtime change")).toBe(true);
    expect(
      hasDocsNaLine(
        "- [ ] Docs: updated the matching wiki page(s) and docs/index.md, or N/A with reason",
      ),
    ).toBe(false);
  });
});

describe("evaluateDocsGate", () => {
  it("passes when nothing behaviour-bearing changed", () => {
    const result = evaluateDocsGate({
      files: ["README.md", "scripts/check-docs.mjs"],
      config,
    });
    expect(result.ok).toBe(true);
  });

  it("passes when a behaviour change also touches docs or AGENTS.md", () => {
    expect(
      evaluateDocsGate({
        files: ["apps/yardd/src/app.ts", "docs/areas/yardd.md"],
        config,
      }).ok,
    ).toBe(true);
    expect(
      evaluateDocsGate({
        files: ["packages/core/src/budget.ts", "AGENTS.md"],
        config,
      }).ok,
    ).toBe(true);
  });

  it("names the mapped wiki page when docs were not updated", () => {
    const result = evaluateDocsGate({
      files: ["apps/web/src/App.tsx", "packages/auth/src/index.ts"],
      body: "- [ ] Docs: updated the matching wiki page(s) and docs/index.md, or N/A with reason",
      config,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.expected.map((item) => item.page).sort()).toEqual([
        "docs/areas/auth.md",
        "docs/areas/web.md",
      ]);
    }
  });

  it("honours the label and a Docs: N/A body line", () => {
    const files = ["docker-compose.yml"];
    expect(evaluateDocsGate({ files, labels: ["docs:not-needed"], config }).ok).toBe(true);
    expect(evaluateDocsGate({ files, body: "Docs: N/A compose comment only", config }).ok).toBe(
      true,
    );
  });

  it("falls back to the index for an unmapped behaviour path", () => {
    const result = evaluateDocsGate({
      files: ["apps/future/src/main.ts"],
      config,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.expected[0]?.page).toBe("docs/index.md");
  });
});
