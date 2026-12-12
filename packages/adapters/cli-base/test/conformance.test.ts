import type { ConformanceCase } from "@rakuen/adapter-conformance";
import { describeConformance } from "@rakuen/adapter-conformance/vitest";
import { type FixtureStep, fixtureSequence } from "../src/index.ts";
import { GenericCliAdapter } from "./support.ts";

// B-21: the cases that apply to a subprocess pass through the stream-json base.
// GenericCliAdapter has no MCP and is not a manager, so the suite skips those cases.
const SESSION = "generic-session-1";
const start = JSON.stringify({ type: "start", session: SESSION, model: "generic-model" });
const text = (value: string) => JSON.stringify({ type: "text", text: value });
const done = JSON.stringify({ type: "done", ok: true, usage: { in: 9, out: 3, cost: 0.001 } });
const lines = (rows: readonly string[], options: FixtureStep["options"] = {}): FixtureStep => ({
  source: { lines: rows },
  options,
});

const streams: Record<ConformanceCase, readonly FixtureStep[]> = {
  capabilities: [],
  start: [lines([start, text("ready"), done])],
  resume: [lines([start, text("ready"), done]), lines([start, text("again"), done])],
  mcp: [],
  "spawn-subtasks": [],
  usage: [lines([start, text("ready"), done])],
  "empty-output": [lines([])],
  "nonzero-exit": [lines([start, text("partial")], { exitCode: 2 })],
  interrupt: [lines([start, text("partial")], { holdOpen: true, delayMs: 2 })],
};

describeConformance({
  name: "stream-json base (generic CLI)",
  create: (caseId) => {
    const spawner = fixtureSequence(streams[caseId]);
    const adapter = new GenericCliAdapter({ spawner, hostEnv: {}, killGraceMs: 50 });
    return { adapter, spawnArgs: () => spawner.calls.map((call) => call.args) };
  },
});
