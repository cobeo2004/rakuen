# Harness adapters

One `HarnessAdapter` in core. Seven packages under `packages/adapters/`: five harness adapters, the shared stream-json base, and the fake.

| Package            | Id            | Today                                                                                                                                                           |
| ------------------ | ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `adapter-claude`   | `claude-code` | Runs on the stream-json base. Manager, resume, MCP. `steer` still throws (later issue). See [Claude Code adapter](#claude-code-adapter).                        |
| `adapter-cli-base` | (none)        | Shared base for JSON-lines CLIs: `Spawner` seam, line reader, env rule, run registry, interrupt. See [Stream-json CLI base](#stream-json-cli-base).             |
| `adapter-codex`    | `codex`       | Throws. Manager. CLI will be `codex exec`. `exec` has no `-a` / `--ask-for-approval`; that flag is TUI-only. Steering is the app-server path, not guessed here. |
| `adapter-cursor`   | `cursor`      | Throws. No `steer`. Not a manager. Auth checks `GROK_BUILD_API_KEY` before `CURSOR_API_KEY`. The key stays in the workspace, not the image.                     |
| `adapter-gemini`   | `gemini`      | Throws. Not a manager. CLI will be `gemini -p --output-format stream-json`.                                                                                     |
| `adapter-opencode` | `opencode`    | Throws. Not a manager. API-key login only.                                                                                                                      |
| `adapter-fake`     | `fake`        | Runs in process. Start, resume, empty output, interrupt, and zero-cost usage on failure.                                                                        |

Capability flags come from `HARNESS_CAPABILITIES`. Tests lock each real adapter to that matrix. Codex, Cursor, Gemini, and OpenCode still throw `NotImplementedError` from `startTurn`; Claude Code no longer does. Resume on Gemini and OpenCode is the conformance requirement, not a claim that the CLI flag has been verified. That verification is backlog B-03.

The command-level source is the [CLI matrix](../harnesses/cli-matrix.md). Where credentials stay, and how `rakuen doctor` and `rakuen login` probe them, is the approved [auth design](../harnesses/auth.md). Adapters follow these rules from the matrix:

- Run the workspace container as a non-root user. Claude refuses `--dangerously-skip-permissions` when the process is root.
- Scrub API-key environment variables per harness before a subscription turn. If `ANTHROPIC_API_KEY` or `CODEX_API_KEY` is set, Claude and Codex silently use the key and ignore the subscription login.
- There is no shared final event. Claude and Cursor emit `result` (Cursor may emit nothing on failure). Gemini's `result` has no session id. Codex ends on `turn.completed` or `turn.failed`. OpenCode has no result event. The adapter decides success from the exit code, stderr, and the stream together.
- Resume with an explicit session id, and keep the worktree path the same between turns. Do not resume with "latest" or `--continue`.

Cursor's binary is `agent` (also `cursor-agent`). As of 30 Nov 2026 that CLI is also called Grok Build; `agent -p` still runs. Checked auth order is `--auth-token`, then `CURSOR_AUTH_TOKEN`, then `--api-key`, then `GROK_BUILD_API_KEY`, then `CURSOR_API_KEY`, then a stored `agent login`. Gemini in a container is a paid API key or Vertex, not a consumer subscription.

Claude `-p` and CI use `CLAUDE_CODE_OAUTH_TOKEN` from `claude setup-token`. `CLAUDE_CODE_OAUTH_REFRESH_TOKEN` is documented only for `claude auth login`. `--bare` does not read the OAuth token. `codex exec` hard-codes approval to never, so do not pass `-a`. OpenCode V2 has no `OPENCODE_PERMISSION`; put permissions in config. The V1 doc that names that variable is stale.

## Stream-json CLI base

`@rakuen/adapter-cli-base` (`packages/adapters/cli-base`, backlog B-21). Abstract `StreamJsonCliAdapter implements HarnessAdapter`. A subclass sets `id`, `capabilities`, `command`, and optionally `configDirVar`, and provides:

- `buildArgv(req, ctx)`: arguments after the binary. It may set `ctx.sessionId` (Claude pre-assigns one).
- `mapLine(json, ctx)`: one parsed line to a `LineMapping` (`started` fields, `events`, and a final `result` verdict), or `null` to skip it. Unknown `type` values return `null`.
- `mapUsage(json)`: the per-harness usage mapper. The last non-null value wins.
- `buildEnv(req)`: defaults to the env rule below. Override only to add allowlisted names.

The base owns the rest:

- `seq` is monotonic per task across turns of one adapter instance. `ts` is ISO-8601. Every payload carries `runId`.
- `turn.started` is always first. It is emitted with the first mapped line, so the CLI's init data (session id, model, MCP names) lands in its payload. If nothing maps, it is emitted before the failure.
- `turn.completed` needs a clean result and exit 0. Otherwise `turn.failed` with a typed `reason`: `interrupted`, `empty` (exit 0, nothing mapped), `error` (CLI error result), `exit` (non-zero exit or signal), `no-result` (events but no final result), `invalid-output` (only with `invalidLines: "fail"`), `spawn`, or `config`. Failures carry `exitCode`, `signal`, and a redacted stderr tail.
- Non-JSON stdout lines are ignored by default and never crash the turn. A `mapLine` that throws is treated the same way.
- `interrupt(runId)` sends SIGTERM to the child, then SIGKILL if it has not exited after `killGraceMs` (default 5000). The stream ends with `turn.failed` reason `interrupted`. Unknown or finished run ids are a no-op. `runningRunIds()` lets a controller interrupt before the CLI prints anything. A consumer that stops reading early also kills the child, with the same escalation. SIGKILL reaches the CLI only, not grandchildren (for example stdio MCP servers) that may still hold its stdout; process-group kill belongs with B-11.
- `usage(run)` returns the usage recorded when the run finished (completed, failed, or interrupted), zero when unknown. `runResult(runId)` returns the recorded `RunResult`. The run is recorded before the terminal event is yielded, so a consumer that breaks out of the loop on `turn.completed` or `turn.failed` still gets the usage.

### Spawner seam

`Spawner.spawn(cmd, args, { cwd, env })` returns a `ChildHandle` (`stdout` / `stderr` async iterables, `exited`, `kill`). `cwd` is `ws.cwd`.

- `nodeSpawner` runs a local child process with exactly the env it was given. It is the default.
- `fixtureSpawner` replays a JSONL file, an array of lines, or raw chunks, with an exit code, a per-chunk delay, `chunkSize` re-cutting (to split lines across chunks), stderr lines, and `holdOpen`. `kill` ends the replay with signal SIGTERM and code 143. Later adapters use it for offline tests.
- Docker-exec streaming (B-11) is not built. It plugs in here as another `Spawner`.

### Env rule

Hard rule 6 and the [auth design](../harnesses/auth.md). The child env is `req.env` plus host values for an explicit allowlist: `PATH`, `HOME`, `LANG`, and the CLI's config-dir variable (`CLAUDE_CONFIG_DIR` for Claude). `process.env` is never spread. The host env is injectable (`hostEnv`) for tests. `req.env` wins over the host.

Adapters default to `auth: "subscription"`. In that mode `stripApiKeys` removes `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, `OPENAI_API_KEY`, `CODEX_API_KEY`, `GEMINI_API_KEY`, `GOOGLE_API_KEY`, `CURSOR_API_KEY`, `GROK_BUILD_API_KEY`, and any other `*_API_KEY`, from either side. With `auth: "api-key"`, a key in `req.env` reaches the child; a host key never does, because it is not on the allowlist. Env values are never logged. The `--mcp-config` argument can carry an MCP server's `env`, so do not log argv either.

Known limitation: argv is visible to other local users through `ps` and `/proc/<pid>/cmdline`. Claude's `--mcp-config` is passed inline, so an MCP server `env` (for example a yard-mcp token) in `req.mcp` is exposed that way on a shared host. Until B-11 moves execution into the container, run workers on a single-user host or keep tokens out of MCP `env`. The fix is a 0600 config file passed by path, which the matrix says `--mcp-config` accepts.

## Claude Code adapter

`ClaudeCodeAdapter` (backlog B-12) takes `ClaudeCodeAdapterOptions`: `spawner` (default `nodeSpawner`), `auth`, `hostEnv`, `permissionMode`, `allowedTools`, `newSessionId`. Argv, per the [CLI matrix §2](../harnesses/cli-matrix.md):

```sh
claude -p --output-format stream-json --verbose \
  --session-id <uuid>            # first turn; generated when req.sessionId is unset
  --resume <sessionId>           # later turns, instead of --session-id
  --permission-mode acceptEdits --permission-prompts none \
  --mcp-config '{"mcpServers":{...}}' --strict-mcp-config \
  [--allowedTools Read,Edit,Bash] [--model <m>] [--effort <e>] \
  -- "<prompt>"
```

- `-p` is a boolean flag and the prompt is positional. It goes last, after `--`, so task text that starts with `-` is never parsed as an option and variadic flags such as `--mcp-config` cannot swallow it.

- Permission flags live in `CLAUDE_PERMISSION_FLAGS`. `acceptEdits` plus `--permission-prompts none` never hangs. `bypassPermissions` is opt-in: it is refused as root and too wide for a host worktree.
- `--mcp-config` and `--strict-mcp-config` are always passed, with an empty server map when `req.mcp` is empty, so `-p` never loads an untrusted repo's `.mcp.json`. They are re-passed on resume.
- `--allowedTools` is one comma-separated value (changelog 2.1.333).

Line mapping:

| Line                                         | Event                                                                                            |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `system` / `init`                            | `turn.started` payload: `sessionId`, `model`, `mcp` (server names), `mcpServers` (name, status). |
| `assistant` text block                       | `turn.delta` `{ text }`                                                                          |
| `assistant` tool_use block                   | `tool.call` `{ id, name, input }`                                                                |
| `user` tool_result block                     | `tool.result` `{ toolUseId, isError, content }`                                                  |
| `result` subtype `success`, not `is_error`   | `turn.completed` `{ sessionId, subtype, result, numTurns }`                                      |
| `result` error subtype, or `is_error`        | `turn.failed` reason `error`, with `subtype`, `errors`, `detail`                                 |
| `keep_alive`, `stream_event`, other `system` | skipped                                                                                          |
| unknown `type`                               | skipped                                                                                          |

`usage()` reads the `result` line: `usage.input_tokens` / `output_tokens` (or the `modelUsage` sum when `usage` is missing), `total_cost_usd`, and the model with the most output tokens in `modelUsage` (else the init model).

Fixtures are hand-written under `packages/adapters/claude/test/fixtures/` with placeholder session ids. Not done here: the live turn inside `yard-ws` (it needs a key or a subscription token; B-12's live criterion stays open), mid-turn `steer`, Docker streaming (B-11), and the conformance suite (B-05).

CI does not call the real CLIs. See ADR 0003. One base test spawns a tiny `node -e` child to prove kill and exit handling; no test spawns a harness binary.
