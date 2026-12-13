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

## Orchestration tools (B-15, B-16)

`registerOrchestrationTools(registry, { store, bus, resolveCaller })` registers `spawn_subtasks`, `message_parent`, `ask_user` and `report_status`. `resolveCaller(context)` returns the id of the task that made the call; B-31 will read it from the per-task token. Until then nothing in yardd mounts these tools, and every worker turn still runs with no MCP servers. The handlers get the store, the bus and that id, and nothing else: no Slack, Linear or GitHub credential is passed in or read from the environment, and the handler context is only `{ tool, token, transport }`.

Every tool needs the calling task to be `running`; a cancelled, finished or waiting task is refused and nothing is written.

- `spawn_subtasks({ tasks: [{ title, prompt, harness?, needsGui?, budget: { inputTokens, outputTokens, costUsd, maxDepth?, maxFanout? } }] })`, 1 to 8 children a call, with prompts adding up to at most 200,000 characters. `harness` defaults to the parent's and must be one of `HARNESS_IDS` or the parent's own. `maxDepth` defaults to the parent's; `maxFanout` defaults to 0, so a child spawns nothing unless its parent hands it a fan-out. The store runs `planChildSpawn` from core under a lock on the parent: the parent must be `running`, the child depth must stay within the parent's `maxDepth` and `MVP_MAX_DEPTH` (2), existing plus new children must stay within `maxFanout`, each grant must be above zero on tokens and cost, hand down no more `maxDepth` or `maxFanout` than the parent has, and fit in what the grants before it left. Cost is compared in whole micro-dollars, so $0.10 and $0.20 fit a $0.30 remainder. Fan-out never grows on the way down, so a root can have at most `maxFanout + maxFanout²` tasks under it. Any break refuses the whole call with the reason and writes nothing. Otherwise the children are inserted as `queued` workers, the grants come out of the parent's stored `budget`, and one `subtask.spawned` event per child is appended on the parent. It answers `{ ok, children, remaining }`.
- `message_parent({ body })` appends a `subtask.message` event `{ fromTaskId, body }` on the parent and publishes it, so a bus subscription on the parent sees it. A task with no parent, or whose parent has succeeded, failed or been cancelled, is refused. A waiting parent still takes messages.
- Every tool reads the caller first for a quick refusal, then the store checks again under its lock: the caller still `running`, and for `message_parent` the parent not finished. A cancel that commits while a call is in flight is seen, and nothing is written after it.
- `ask_user({ question, choices? })` moves the task from `running` to `waiting` and appends a `question` event, in one step. The lease ends, so the worker loop's next renewal returns false and it stops the turn, and the sweep leaves the task alone. Recording the answer and resuming the task is the control plane's job, tracked as B-55. A task that is not running is refused.
- `report_status({ message, state? })` appends a `status` event `{ source: "worker", message, state }`. `state` is `working`, `blocked` or `done`. It is only a report: `done` does not finish the task, which ends when its turn ends and the scheduler records the outcome.

Every event goes to the store first, at the task's next `seq` (`Store.appendNextEvent`), then to the bus. A publish that fails is logged to `onPublishError` and the tool still answers ok, because the write stands and a retry would spawn twice. Failures the worker can act on come back as `YardToolPublicError` with a readable message and a code: `invalid_arguments` for a call to fix (bad or oversized arguments, an unknown harness) and `refused` for a rule that said no (budget, depth, fan-out, a task that is not running). Any other handler error is still `handler_failed` with no detail. Text sizes are capped (title 200, prompt 100,000, message 10,000, question 4,000, up to 10 choices of 200, status 2,000).

`callTool` (no transport) still returns `{ ok: false, error: "not_implemented" }` for a known name and throws for an unknown one.

## Catalogue

Tool groups that exist as names:

- Orchestration: `spawn_subtasks`, `message_parent`, `ask_user`, `report_status`, `report_evidence`.
- Memory: `memory.suggest_note`, `memory.read_notes`, `memory.log_decision`, `memory.search`.
- Code graph: `cg.search_symbol`, `cg.refs`, `cg.callers`, `cg.impact`, `cg.repo_map`, `cg.owners`.

`packages/memory` exports `MemoryPort` and `UnimplementedMemory`. `packages/codegraph` exports `CodeGraphPort` and `UnimplementedCodeGraph`. Neither stores anything. The note lifecycle (status, classifier, pending review) is specified in [Memory](../architecture/memory.md) and is not enforced yet. Postgres full-text search, pgvector, and a wrapped code-graph MCP are backlog B-17 and B-18.

`memory.read_notes` for an agent goes through `visibleToYardMcp`, which drops anything that is not `active`. Pending and rejected notes stay out of that read. Owners and admins approve or reject from `/api/memory/review`. The note statuses are `active`, `pending_review`, and `rejected`.
