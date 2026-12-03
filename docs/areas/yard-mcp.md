# yard-mcp

`packages/yard-mcp` is the context-plane catalogue. There is no MCP transport yet (backlog B-14). `callTool` returns `{ ok: false, error: "not_implemented" }` for a known name and throws for an unknown one.

Tool groups that exist as names:

- Orchestration: `spawn_subtasks`, `message_parent`, `ask_user`, `report_status`, `report_evidence`.
- Memory: `memory.suggest_note`, `memory.read_notes`, `memory.log_decision`, `memory.search`.
- Code graph: `cg.search_symbol`, `cg.refs`, `cg.callers`, `cg.impact`, `cg.repo_map`, `cg.owners`.

`packages/memory` exports `MemoryPort` and `UnimplementedMemory`. `packages/codegraph` exports `CodeGraphPort` and `UnimplementedCodeGraph`. Neither stores anything. The note lifecycle (status, classifier, pending review) is specified in [Memory](../architecture/memory.md) and is not enforced yet. Postgres full-text search, pgvector, and a wrapped code-graph MCP are backlog B-17 and B-18.

`memory.read_notes` for an agent goes through `visibleToYardMcp`, which drops anything that is not `active`. Pending and rejected notes stay out of that read. Owners and admins approve or reject from `/api/memory/review`. The note statuses are `active`, `pending_review`, and `rejected`.
