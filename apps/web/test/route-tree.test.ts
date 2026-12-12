import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The committed `src/routeTree.gen.ts` must match the files in `src/routes`
 * (ADR 0009). The generated file is `@ts-nocheck`, so `tsc` does not notice a
 * deleted or renamed route file, and `vite build` rewrites the tree without
 * failing. These checks fail instead, before a stale tree can merge.
 *
 * CI runs `pnpm build` before `pnpm test`, so by then the build has rewritten
 * the tree on disk. The last check, which runs in CI only, fails when the
 * build's tree differs from the committed one. (Run the repo's tests from the
 * root: `vitest` inside apps/web loads apps/web/vite.config.ts, whose router
 * plugin rewrites the tree too.)
 */

const src = join(import.meta.dirname, "..", "src");
const routesDir = join(src, "routes");
const tree = readFileSync(join(src, "routeTree.gen.ts"), "utf8");

function routeFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return routeFiles(path);
    return /\.tsx?$/.test(entry.name) ? [relative(routesDir, path).replace(/\.tsx?$/, "")] : [];
  });
}

/** `import { Route as XImport } from "./routes/x"` → { XImport: "x" }. */
function treeImports(): Map<string, string> {
  const imports = new Map<string, string>();
  for (const match of tree.matchAll(/import \{ Route as (\w+) \} from "\.\/routes\/([^"]+)";/g)) {
    imports.set(match[1] as string, match[2] as string);
  }
  return imports;
}

/** `FileRoutesByPath` in the tree: the createFileRoute id → its import name. */
function treeIds(): Map<string, string> {
  const ids = new Map<string, string>();
  const block = tree.slice(tree.indexOf("interface FileRoutesByPath"));
  for (const match of block.matchAll(/"([^"]+)": \{[^}]*?preLoaderRoute: typeof (\w+);/g)) {
    ids.set(match[1] as string, match[2] as string);
  }
  return ids;
}

/** A route file's path, whichever extension it has. */
function sourceOf(file: string): string {
  const tsx = join(routesDir, `${file}.tsx`);
  return existsSync(tsx) ? tsx : join(routesDir, `${file}.ts`);
}

describe("generated route tree", () => {
  const files = routeFiles(routesDir).sort();
  const imports = treeImports();

  it("imports every route file, and only those", () => {
    expect([...imports.values()].sort()).toEqual(files);
  });

  it("imports files that exist", () => {
    for (const file of imports.values()) {
      expect(existsSync(sourceOf(file)), file).toBe(true);
    }
  });

  it("registers each file under the path its createFileRoute names", () => {
    const ids = treeIds();
    const fileRoutes = files.filter((file) => file !== "__root");
    expect(ids.size).toBe(fileRoutes.length);
    for (const file of fileRoutes) {
      const source = readFileSync(sourceOf(file), "utf8");
      const id = source.match(/createFileRoute\("([^"]+)"\)/)?.[1];
      expect(id, `${file} has no createFileRoute`).toBeDefined();
      const importName = ids.get(id as string);
      expect(importName, `${id} is not in the route tree`).toBeDefined();
      expect(imports.get(importName as string), id).toBe(file);
    }
  });

  it.runIf(process.env.CI)("is the tree that was committed (CI builds before it tests)", () => {
    const path = relative(process.cwd(), join(src, "routeTree.gen.ts"));
    const diff = spawnSync("git", ["diff", "--exit-code", "--stat", "HEAD", "--", path], {
      encoding: "utf8",
    });
    expect(diff.error).toBeUndefined();
    expect(
      diff.status,
      `${path} is stale: run pnpm --filter @rakuen/web build and commit it.\n${diff.stdout}`,
    ).toBe(0);
  });
});
