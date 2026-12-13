# yard-mcp

`packages/yard-mcp` is the context-plane catalogue and its MCP transport (B-14). Built on `@modelcontextprotocol/sdk`.

## Transport

- `serveYardMcpStdio({ registry, checkToken, token })` serves over stdio, the way a harness inside a workspace spawns it. The token for every call on that connection comes from the option, or `YARD_TASK_TOKEN` when the option is unset.
- `createYardMcpFetchHandler({ registry, checkToken })` returns a `(Request) => Promise<Response>` for streamable HTTP. It is stateless: every POST gets its own server, and GET or DELETE get `405`. The token is read from `Authorization: Bearer` on each request. It runs behind Hono on Node, or on Cloudflare later. yardd does not mount it yet; that waits for the real token check (B-31), so no unauthenticated endpoint is exposed.
- `tools/list` returns every name in `YARD_TOOLS`, with `_meta["rakuen/group"]` set to the tool group. The input schema is an open object until each handler brings its own.

## Calls

- An unknown tool name is a JSON-RPC error (`InvalidParams`, `unknown yard-mcp tool: <name>`).
- A catalogue tool with no handler returns a tool result with `isError: true` and `structuredContent` `{ ok: false, error: "not_implemented", tool }`. It is not a transport failure.
- A handler is added with `new YardToolRegistry().register(name, handler)` and passed in as `registry`. The transport does not change. `register` throws for a name outside the catalogue or a second handler for the same name.
- A handler that throws becomes `{ ok: false, error: "handler_failed", tool, message }`.
- `checkToken` runs before every call with `{ token, tool, transport }`. A `{ ok: false, reason }` answer returns `{ ok: false, error: "unauthorized", tool, reason }` and the handler does not run. The default, `allowAllTokens`, lets every call through until B-31 replaces it with the per-task token from [ADR 0006](../adr/0006-better-auth.md).

`callTool` (no transport) still returns `{ ok: false, error: "not_implemented" }` for a known name and throws for an unknown one.

## Catalogue

Tool groups that exist as names:

- Orchestration: `spawn_subtasks`, `message_parent`, `ask_user`, `report_status`, `report_evidence`.
- Memory: `memory.suggest_note`, `memory.read_notes`, `memory.log_decision`, `memory.search`.
- Code graph: `cg.search_symbol`, `cg.refs`, `cg.callers`, `cg.impact`, `cg.repo_map`, `cg.owners`.

`packages/memory` exports `MemoryPort` and `UnimplementedMemory`. `packages/codegraph` exports `CodeGraphPort` and `UnimplementedCodeGraph`. Neither stores anything. The note lifecycle (status, classifier, pending review) is specified in [Memory](../architecture/memory.md) and is not enforced yet. Postgres full-text search, pgvector, and a wrapped code-graph MCP are backlog B-17 and B-18.

`memory.read_notes` for an agent goes through `visibleToYardMcp`, which drops anything that is not `active`. Pending and rejected notes stay out of that read. Owners and admins approve or reject from `/api/memory/review`. The note statuses are `active`, `pending_review`, and `rejected`.
