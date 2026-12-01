import { describe, expect, it } from "vitest";
import { callTool, YARD_TOOLS } from "../src/index.ts";

const REQUIRED = [
  "spawn_subtasks",
  "message_parent",
  "ask_user",
  "report_status",
  "memory.suggest_note",
  "memory.read_notes",
  "memory.log_decision",
  "memory.search",
  "cg.search_symbol",
  "cg.refs",
  "cg.callers",
  "cg.impact",
  "cg.repo_map",
  "cg.owners",
];

describe("yard-mcp catalogue", () => {
  it("has unique names and the Phase 1 tool set", () => {
    const names = YARD_TOOLS.map((tool) => tool.name);
    expect(new Set(names).size).toBe(names.length);
    for (const name of REQUIRED) {
      expect(names).toContain(name);
    }
  });

  it("reports a known tool as not implemented and rejects an unknown one", () => {
    expect(callTool("spawn_subtasks")).toEqual({
      ok: false,
      error: "not_implemented",
      tool: "spawn_subtasks",
    });
    expect(() => callTool("nope")).toThrow(/unknown yard-mcp tool/);
  });
});
