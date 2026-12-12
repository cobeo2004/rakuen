import path from "node:path";
import { fileURLToPath } from "node:url";
import { type FixtureStep, fixtureSequence } from "@rakuen/adapter-cli-base";
import type { ConformanceCase } from "@rakuen/adapter-conformance";
import { describeConformance } from "@rakuen/adapter-conformance/vitest";
import { ClaudeCodeAdapter } from "../src/index.ts";

const fixture = (name: string): string =>
  path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures", name);
const file = (name: string, options: FixtureStep["options"] = {}): FixtureStep => ({
  source: { file: fixture(name) },
  options,
});

/** Hand-written stream-json per case; no live CLI and no key (ADR 0003). */
const streams: Record<ConformanceCase, readonly FixtureStep[]> = {
  capabilities: [],
  start: [file("success.jsonl")],
  resume: [file("success.jsonl"), file("resume-first-session.jsonl")],
  mcp: [file("success.jsonl")],
  "spawn-subtasks": [file("spawn-subtasks.jsonl")],
  usage: [file("success.jsonl")],
  "empty-output": [file("empty.jsonl")],
  "nonzero-exit": [file("nonzero-exit.jsonl", { exitCode: 1 })],
  // Init and partial output, then the CLI keeps running until it is killed.
  interrupt: [file("interrupt.jsonl", { holdOpen: true, delayMs: 2 })],
};

describeConformance({
  name: "claude-code (fixture streams)",
  create: (caseId) => {
    const spawner = fixtureSequence(streams[caseId]);
    const adapter = new ClaudeCodeAdapter({ spawner, hostEnv: {}, killGraceMs: 50 });
    return { adapter, spawnArgs: () => spawner.calls.map((call) => call.args) };
  },
});
