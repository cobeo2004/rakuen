import { describe, expect, it } from "vitest";
import { dedupeBySeq, HARNESS_CAPABILITIES, HARNESS_IDS } from "../src/index.ts";

describe("dedupeBySeq", () => {
  it("keeps the first event for a repeated seq and preserves order", () => {
    const events = [
      { seq: 1, label: "a" },
      { seq: 2, label: "b" },
      { seq: 1, label: "replay" },
      { seq: 3, label: "c" },
    ];
    expect(dedupeBySeq(events)).toEqual([
      { seq: 1, label: "a" },
      { seq: 2, label: "b" },
      { seq: 3, label: "c" },
    ]);
  });
});

describe("HARNESS_CAPABILITIES", () => {
  it("covers all five harnesses and keeps Cursor and the non-managers honest", () => {
    expect(Object.keys(HARNESS_CAPABILITIES).sort()).toEqual([...HARNESS_IDS].sort());
    expect(HARNESS_CAPABILITIES["claude-code"].manager).toBe(true);
    expect(HARNESS_CAPABILITIES.codex.manager).toBe(true);
    expect(HARNESS_CAPABILITIES.cursor).toEqual({
      steer: false,
      resume: true,
      mcp: true,
      manager: false,
    });
    expect(HARNESS_CAPABILITIES.gemini.manager).toBe(false);
    expect(HARNESS_CAPABILITIES.opencode.manager).toBe(false);
  });
});
