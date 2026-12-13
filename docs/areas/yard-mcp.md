# yard-mcp

`packages/yard-mcp` is the context-plane catalogue and its MCP transport (B-14). Built on `@modelcontextprotocol/sdk`.

## Transport

- `serveYardMcpStdio({ registry, checkToken, token })` serves over stdio, the way a harness inside a workspace spawns it. The token for every call on that connection comes from the option, or `YARD_TASK_TOKEN` when the option is unset.
- `createYardMcpFetchHandler({ registry, checkToken })` returns a `(Request) => Promise<Response>` for streamable HTTP. It is stateless: every POST gets its own server, and GET or DELETE get `405`. The token is read from `Authorization: Bearer` on each request. It runs behind Hono on Node, or on Cloudflare later. With no `checkToken` it refuses every tool call (`denyUnconfiguredTokens`, reason `token check not configured`). yardd does not mount it yet; that waits for the real token check (B-31).
- `tools/list` returns every name in `YARD_TOOLS`, with `_meta["rakuen/group"]` set to the tool group. The input schema is an open object until each handler brings its own.

## Calls

- An unknown tool name is a JSON-RPC error (`InvalidParams`, `unknown yard-mcp tool: <name>`). Names over 64 characters are cut to 64 and `…` in that message.
- Badly typed `tools/call` params (a numeric `name`, `arguments` that is not an object) are `InvalidParams` (-32602).
- On stdio, a line that is not JSON gets a -32700 parse error and JSON that is not a JSON-RPC message gets -32600, both with `id: null`. The SDK's own client logs such a reply as an error and carries on.
- A catalogue tool with no handler returns a tool result with `isError: true` and `structuredContent` `{ ok: false, error: "not_implemented", tool }`. It is not a transport failure.
- A handler is added with `new YardToolRegistry().register(name, handler)` and passed in as `registry`. The transport does not change. `register` throws for a name outside the catalogue or a second handler for the same name.
- A handler that throws becomes `{ ok: false, error: "handler_failed", tool, message: "handler failed" }`. The real error goes to `onError` (default `console.error`), not to the agent. Throw `YardToolPublicError` when the message is safe for the agent to read; its message is passed on.
- `checkToken` runs before every call with `{ token, tool, transport }`. A `{ ok: false, reason }` answer returns `{ ok: false, error: "unauthorized", tool, reason }` and the handler does not run. Only an answer of exactly `{ ok: true }` lets a call through. A check that throws is logged to `onError` and the call is refused with reason `token check failed`; so is any other answer (`{ ok: 1 }`, `undefined`). Defaults: `serveYardMcpStdio` passes `allowAllTokens`, because only the spawning process can reach it; everything else, HTTP included, uses `denyUnconfiguredTokens`. The bare server factory is not exported, so a caller cannot get allow-all by labelling an HTTP server as stdio. B-31 replaces both with the per-task token from [ADR 0006](../adr/0006-better-auth.md).

Known gaps, for B-31 and the harness adapters: `tools/list` does not run the token check; the HTTP handler sets no request body limit, so whatever mounts it must, and it should listen on an internal address only; two `Authorization` headers arrive joined into one value, so the token check has to reject a value with a comma. Tool names with a dot (`memory.*`, `cg.*`) may be refused by some model tool APIs, so check how each harness maps MCP tool names before relying on them.

`callTool` (no transport) still returns `{ ok: false, error: "not_implemented" }` for a known name and throws for an unknown one.

## Catalogue

Tool groups that exist as names:

- Orchestration: `spawn_subtasks`, `message_parent`, `ask_user`, `report_status`, `report_evidence`.
- Memory: `memory.suggest_note`, `memory.read_notes`, `memory.log_decision`, `memory.search`.
- Code graph: `cg.search_symbol`, `cg.refs`, `cg.callers`, `cg.impact`, `cg.repo_map`, `cg.owners`.

`packages/memory` exports `MemoryPort` and `UnimplementedMemory`. `packages/codegraph` exports `CodeGraphPort` and `UnimplementedCodeGraph`. Neither stores anything. The note lifecycle (status, classifier, pending review) is specified in [Memory](../architecture/memory.md) and is not enforced yet. Postgres full-text search, pgvector, and a wrapped code-graph MCP are backlog B-17 and B-18.

`memory.read_notes` for an agent goes through `visibleToYardMcp`, which drops anything that is not `active`. Pending and rejected notes stay out of that read. Owners and admins approve or reject from `/api/memory/review`. The note statuses are `active`, `pending_review`, and `rejected`.
