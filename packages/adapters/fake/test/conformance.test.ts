import type { ConformanceCase } from "@rakuen/adapter-conformance";
import { describeConformance } from "@rakuen/adapter-conformance/vitest";
import { FakeHarness, type FakeScript } from "../src/index.ts";

const scripts: Partial<Record<ConformanceCase, FakeScript>> = {
  "spawn-subtasks": {
    toolCalls: [
      {
        name: "mcp__yard__spawn_subtasks",
        input: { subtasks: [{ title: "conformance-child" }] },
        result: { spawned: ["task-child-1"] },
      },
    ],
    delta: "done",
  },
  "empty-output": { fail: "empty" },
  "nonzero-exit": { fail: "exit" },
};

describeConformance({
  name: "fake",
  create: (caseId) => new FakeHarness(scripts[caseId]),
});
