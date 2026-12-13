export type YardToolGroup = "orchestration" | "memory" | "codegraph";

export interface YardTool {
  name: string;
  group: YardToolGroup;
  description: string;
}

/**
 * Tool catalogue for the context plane. Names stay stable when the backend
 * behind memory or the code graph changes. Handlers land with the W2 issues;
 * until then `callTool` reports that the tool is not implemented.
 */
export const YARD_TOOLS: readonly YardTool[] = [
  {
    name: "spawn_subtasks",
    group: "orchestration",
    description:
      "Spawn child tasks. MVP depth is at most 2, and the child budget comes out of the parent.",
  },
  {
    name: "message_parent",
    group: "orchestration",
    description:
      "Send a message up to the parent task. The worker never calls the control plane directly.",
  },
  {
    name: "ask_user",
    group: "orchestration",
    description:
      "Ask the human a question. The task moves to waiting until the control plane records an answer.",
  },
  {
    name: "report_status",
    group: "orchestration",
    description:
      "Report status. The control plane decides what is posted to GitHub, Linear, or Slack.",
  },
  {
    name: "report_evidence",
    group: "orchestration",
    description: "Attach evidence ids to the claims a worker says it satisfied.",
  },
  {
    name: "memory.suggest_note",
    group: "memory",
    description: "Suggest a project note. Workers cannot accept their own notes.",
  },
  {
    name: "memory.read_notes",
    group: "memory",
    description: "Read the curated notes every agent starts with.",
  },
  {
    name: "memory.log_decision",
    group: "memory",
    description: "Append a decision or fact with provenance (who, when, which commit).",
  },
  {
    name: "memory.search",
    group: "memory",
    description: "Search notes, decisions, and recaps with Postgres FTS and pgvector.",
  },
  {
    name: "cg.search_symbol",
    group: "codegraph",
    description: "Find a symbol in the repo index.",
  },
  {
    name: "cg.refs",
    group: "codegraph",
    description: "List references to a symbol.",
  },
  {
    name: "cg.callers",
    group: "codegraph",
    description: "List callers of a symbol.",
  },
  {
    name: "cg.impact",
    group: "codegraph",
    description: "Impact of a set of files.",
  },
  {
    name: "cg.repo_map",
    group: "codegraph",
    description: "Ranked symbol map that fits a token budget.",
  },
  {
    name: "cg.owners",
    group: "codegraph",
    description: "Owners for a symbol or path.",
  },
];

export interface ToolCallResult {
  ok: false;
  error: "not_implemented";
  tool: string;
}

export function toolByName(name: string): YardTool | undefined {
  return YARD_TOOLS.find((tool) => tool.name === name);
}

/** Agents only see notes the memory service has already marked active. */
export function visibleToYardMcp<T extends { status: string }>(notes: readonly T[]): T[] {
  return notes.filter((note) => note.status === "active");
}

export function callTool(name: string): ToolCallResult {
  const tool = toolByName(name);
  if (!tool) {
    throw new Error(`unknown yard-mcp tool: ${name}`);
  }
  return { ok: false, error: "not_implemented", tool: tool.name };
}
