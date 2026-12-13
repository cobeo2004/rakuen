import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const root = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  test: {
    environment: "node",
    include: ["apps/**/*.test.ts", "packages/**/*.test.ts", "scripts/**/*.test.ts"],
  },
  resolve: {
    alias: {
      "@rakuen/core": path.join(root, "packages/core/src/index.ts"),
      "@rakuen/adapter-fake": path.join(root, "packages/adapters/fake/src/index.ts"),
      "@rakuen/adapter-claude": path.join(root, "packages/adapters/claude/src/index.ts"),
      "@rakuen/adapter-cli-base": path.join(root, "packages/adapters/cli-base/src/index.ts"),
      "@rakuen/workspace-docker": path.join(root, "packages/workspaces/docker/src/index.ts"),
      "@rakuen/memory": path.join(root, "packages/memory/src/index.ts"),
      "@rakuen/store-pg": path.join(root, "packages/store-pg/src/index.ts"),
      "@rakuen/yard-mcp": path.join(root, "packages/yard-mcp/src/index.ts"),
      "@rakuen/integrations": path.join(root, "packages/integrations/src/index.ts"),
    },
  },
});
