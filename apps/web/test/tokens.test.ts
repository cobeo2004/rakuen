import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const stylesDir = path.resolve(import.meta.dirname, "../src/styles");
const tokensCss = readFileSync(path.join(stylesDir, "tokens.css"), "utf8");
const themeCss = readFileSync(path.join(stylesDir, "theme.css"), "utf8");

/** Present so the Tailwind scan emits radius utilities, including ones that must be absent. */
export const radiusProbe =
  "rounded rounded-xs rounded-sm rounded-md rounded-lg rounded-full rounded-xl rounded-2xl rounded-3xl rounded-4xl";

function tokenNames(css: string): string[] {
  return [...new Set([...css.matchAll(/(--[a-z0-9-]+)\s*:/g)].map((match) => match[1] ?? ""))];
}

describe("design tokens", () => {
  it("maps every token onto a Tailwind theme key", () => {
    const names = tokenNames(tokensCss);
    expect(names.length).toBeGreaterThan(40);
    for (const name of names) {
      expect(themeCss, name).toContain(`var(${name})`);
    }
    expect(themeCss).toContain("--radius-*: initial");
    expect(themeCss).toContain("--radius: initial");
  });

  it("ships only the token radii", () => {
    const assets = path.resolve(import.meta.dirname, "../dist/assets");
    const file = readdirSync(assets).find((name) => name.endsWith(".css"));
    if (!file) throw new Error("missing built css; run pnpm build first");
    const css = readFileSync(path.join(assets, file), "utf8");

    for (const key of ["xs", "sm", "md", "lg", "full"]) {
      expect(css).toContain(`.rounded-${key}{`);
      expect(css).toContain(`var(--radius-${key})`);
    }
    expect(css).not.toMatch(/\.rounded-xl\{/);
    expect(css).not.toMatch(/\.rounded-2xl\{/);
    expect(css).not.toMatch(/\.rounded-3xl\{/);
    expect(css).not.toMatch(/\.rounded-4xl\{/);
    expect(css).not.toMatch(/(?<![\w-])\.rounded\{/);
    expect(css).not.toContain("0.25rem");
    expect(css).toContain("var(--bg-canvas)");
  });
});
