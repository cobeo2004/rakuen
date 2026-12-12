# Harness adapters

One `HarnessAdapter` in core. Eight packages under `packages/adapters/`: five harness adapters, the shared stream-json base, the fake, and the conformance suite.

| Package               | Id            | Today                                                                                                                                                                 |
| --------------------- | ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `adapter-claude`      | `claude-code` | Runs on the stream-json base. Manager, resume, MCP. `steer` still throws (later issue). See [Claude Code adapter](#claude-code-adapter).                              |
| `adapter-cli-base`    | (none)        | Shared base for JSON-lines CLIs: `Spawner` seam, line reader, env rule, run registry, interrupt. See [Stream-json CLI base](#stream-json-cli-base).                   |
| `adapter-codex`       | `codex`       | Throws. Manager. CLI will be `codex exec`. `exec` has no `-a` / `--ask-for-approval`; that flag is TUI-only. Steering is the app-server path, not guessed here.       |
| `adapter-cursor`      | `cursor`      | Throws. No `steer`. Not a manager. Auth checks `GROK_BUILD_API_KEY` before `CURSOR_API_KEY`. The key stays in the workspace, not the image.                           |
| `adapter-gemini`      | `gemini`      | Throws. Not a manager. CLI will be `gemini -p --output-format stream-json`.                                                                                           |
| `adapter-opencode`    | `opencode`    | Throws. Not a manager. API-key login only.                                                                                                                            |
| `adapter-fake`        | `fake`        | Runs in process. Start, resume, scripted tool calls, empty output, a stand-in non-zero exit, interrupt, and zero-cost usage on failure. Passes the conformance suite. |
| `adapter-conformance` | (none)        | The shared suite every adapter registers with. See [Conformance suite](#conformance-suite).                                                                           |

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
- `turn.started` is always first. It is emitted with the first mapped line, so the CLI's init data (session id, model, MCP names) lands in its payload. If nothing maps, it is emitted before the failure. `payload.mcp` comes only from what the CLI reports, never from the request, so a missing MCP server shows up as missing.
- `turn.completed` needs a clean result and exit 0. Otherwise `turn.failed` with a typed `reason`: `interrupted`, `empty` (exit 0, nothing mapped), `error` (CLI error result), `exit` (non-zero exit or signal), `no-result` (events but no final result), `invalid-output` (only with `invalidLines: "fail"`), `spawn`, or `config`. Failures carry `exitCode`, `signal`, and a redacted stderr tail.
- Non-JSON stdout lines are ignored by default and never crash the turn. A `mapLine` that throws is treated the same way.
- `interrupt(runId)` sends SIGTERM to the child, then SIGKILL if it has not exited after `killGraceMs` (default 5000). The stream ends with `turn.failed` reason `interrupted`. Unknown or finished run ids are a no-op. `runningRunIds()` lets a controller interrupt before the CLI prints anything. A consumer that stops reading early also kills the child, with the same escalation. SIGKILL reaches the CLI only, not grandchildren (for example stdio MCP servers) that may still hold its stdout; process-group kill belongs with B-11.
- `usage(run)` returns the usage recorded when the run finished (completed, failed, or interrupted), zero when unknown. `runResult(runId)` returns the recorded `RunResult`. The run is recorded before the terminal event is yielded, so a consumer that breaks out of the loop on `turn.completed` or `turn.failed` still gets the usage.

### Spawner seam

`Spawner.spawn(cmd, args, { cwd, env, stdin })` returns a `ChildHandle` (`stdout` / `stderr` async iterables, `exited`, `kill`). `cwd` is `ws.cwd`. `stdin`, when set, is written to the child's stdin and closed; it comes from the adapter's `buildStdin(req)` (default none).

- `nodeSpawner` runs a local child process with exactly the env it was given. It is the default. Its stdin is an empty pipe unless `stdin` is set.
- `fixtureSpawner` replays a JSONL file, an array of lines, or raw chunks, with an exit code, a per-chunk delay, `chunkSize` re-cutting (to split lines across chunks), stderr lines, and `holdOpen`. `kill` ends the replay with signal SIGTERM and code 143. Later adapters use it for offline tests.
- `fixtureSequence(steps)` replays one fixture per spawn, in order, for multi-turn cases such as resume. A spawn past the last step fails the turn with reason `spawn`.
- Docker-exec streaming is `DockerWorkspaceProvider.spawnExec`. yardd's `dockerSpawner(provider, ws)` wraps it as a `Spawner` (`stdin` becomes `input`, sent through `docker exec -i`), and `yard run` builds `ClaudeCodeAdapter` with it, `hostEnv: {}`, and `promptVia: "stdin"`, so nothing from the host shell reaches the container and the prompt is not on the host argv.

**Line cap.** `readLines`, `readJsonLines`, and `scanLines` take `maxLineChars` (default `DEFAULT_MAX_LINE_CHARS`, 4 Mi UTF-16 units). A longer line is reported once (`scanLines` yields `{ oversized: true, head }`, `readJsonLines` an `invalid` line with the first 200 characters) and the rest of it is dropped up to its newline, so a CLI that prints megabytes without a newline cannot run the reader out of memory. The stream itself has no byte cap; stderr keeps only a 2,000-character tail.

### Env rule

Hard rule 6 and the [auth design](../harnesses/auth.md). The child env is `req.env` plus host values for an explicit allowlist: `PATH`, `HOME`, `LANG`, and the CLI's config-dir variable (`CLAUDE_CONFIG_DIR` for Claude). `process.env` is never spread. The host env is injectable (`hostEnv`) for tests. `req.env` wins over the host.

Adapters default to `auth: "subscription"`. In that mode `stripApiKeys` removes `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, `OPENAI_API_KEY`, `CODEX_API_KEY`, `GEMINI_API_KEY`, `GOOGLE_API_KEY`, `CURSOR_API_KEY`, `GROK_BUILD_API_KEY`, and any other `*_API_KEY`, from either side. With `auth: "api-key"`, a key in `req.env` reaches the child; a host key never does, because it is not on the allowlist. Env values are never logged. The `--mcp-config` argument can carry an MCP server's `env`, so do not log argv either.

Known limitation: argv is visible to other local users through `ps` and `/proc/<pid>/cmdline`. With `promptVia: "stdin"` the prompt stays off it, but Claude's `--mcp-config` is still passed inline (also on the host `docker exec` argv), so an MCP server `env` (for example a yard-mcp token) in `req.mcp` is exposed that way on a shared host. Until B-11 moves execution into the container, run workers on a single-user host or keep tokens out of MCP `env`. The fix is a 0600 config file passed by path, which the matrix says `--mcp-config` accepts.

## Claude Code adapter

`ClaudeCodeAdapter` (backlog B-12) takes `ClaudeCodeAdapterOptions`: `spawner` (default `nodeSpawner`), `auth`, `hostEnv`, `permissionMode`, `allowedTools`, `newSessionId`, `promptVia` (`argv` by default; `stdin` writes the prompt to the CLI's stdin and drops `-- <prompt>`, since `claude -p` reads the prompt from stdin when none is given). Argv, per the [CLI matrix §2](../harnesses/cli-matrix.md):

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

Fixtures are hand-written under `packages/adapters/claude/test/fixtures/` with placeholder session ids. The conformance suite runs against these fixtures (see below). Not done here: the live turn inside `yard-ws` (it needs a key or a subscription token; B-12's live criterion stays open), and mid-turn `steer`.

CI does not call the real CLIs. See ADR 0003. One base test spawns a tiny `node -e` child to prove kill and exit handling; no test spawns a harness binary.

## Conformance suite

`@rakuen/adapter-conformance` (`packages/adapters/conformance`, backlog B-05, ADR 0003). One set of cases every `HarnessAdapter` passes. Adding an adapter is a registration:

```ts
import { describeConformance } from "@rakuen/adapter-conformance/vitest";

describeConformance({
  name: "codex (fixture streams)",
  create: (caseId) => {
    const spawner = fixtureSequence(streams[caseId]);
    return {
      adapter: new CodexAdapter({ spawner }),
      spawnArgs: () => spawner.calls.map((c) => c.args),
    };
  },
});
```

`create(caseId)` returns a fresh adapter scripted for that case: the fake with a `FakeScript`, or, for a CLI adapter, `{ adapter, spawnArgs }` with `fixtureSequence` steps. `spawnArgs` lets the suite check what reached the CLI. The package root (`@rakuen/adapter-conformance`) is framework-free; only the `/vitest` subpath imports Vitest. Registrations today, all run by `pnpm test` and by `pnpm test:conformance`:

| Registration                     | File                                                  |
| -------------------------------- | ----------------------------------------------------- |
| `fake`                           | `packages/adapters/fake/test/conformance.test.ts`     |
| `claude-code (fixture streams)`  | `packages/adapters/claude/test/conformance.test.ts`   |
| `stream-json base (generic CLI)` | `packages/adapters/cli-base/test/conformance.test.ts` |

Every turn in every case must have one `turn.started` first and exactly one terminal event (`turn.completed` or `turn.failed`) last, strictly increasing integer `seq`, the workspace's `taskId`, an ISO-8601 `ts`, a known event type, and one `runId` on every payload. Then, per case:

| Case             | Passes when                                                                                                                                                                                                                     | Skipped when           |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| `capabilities`   | Four boolean flags, equal to `HARNESS_CAPABILITIES` for a known id. `steer: true` has a `steer` method.                                                                                                                         | never                  |
| `start`          | Completes, with a non-empty `turn.delta` text, `resumed: false`, and the same `sessionId` on start and completion.                                                                                                              | never                  |
| `resume`         | A second turn with the first turn's `sessionId` reports `resumed: true` and that session id; `seq` keeps rising and the `runId` changes. With `spawnArgs`, the second spawn's argv carries the session id.                      | `resume` is false      |
| `mcp`            | `turn.started` `payload.mcp` names every requested server (`yard` over HTTP, `docs` over stdio). Where the CLI reports `payload.mcpServers`, each requested server is `connected`.                                              | `mcp` is false         |
| `spawn-subtasks` | A `tool.call` for the yard server's `spawn_subtasks` (`mcp__yard__spawn_subtasks`, `yard.spawn_subtasks`, `yard:…`, or `yard/…`), with an id and object input, then a `tool.result` with that `toolUseId` and `isError: false`. | not a manager with MCP |
| `usage`          | `usage()` for the completed run is finite, non-negative, and not zero tokens.                                                                                                                                                   | never                  |
| `empty-output`   | Fails with reason `empty`, no `turn.delta`, zero usage.                                                                                                                                                                         | never                  |
| `nonzero-exit`   | Fails with reason `exit` and a non-zero `exitCode`.                                                                                                                                                                             | never                  |
| `interrupt`      | `interrupt()` on an unknown run id resolves. Interrupting after `turn.started` ends the turn with reason `interrupted`.                                                                                                         | never                  |

A registration can also set `unsupported` (reasons, only for the capability-gated cases `resume`, `mcp`, and `spawn-subtasks`), `skip` (a reason for the whole registration), `mcp`, `env`, `workspace`, and `timeoutMs`. A case still running at `timeoutMs` (default 10 000) fails, and the suite interrupts its current run. Argv, flag, and mapping tests stay in each adapter's own tests; the suite checks behaviour every harness shares. Skips show in the test output with their reason. `runConformanceCase(registration, caseId)` is framework-free and returns `passed`, `skipped` with a reason, or `failed` with every problem found; `describeConformance` wraps it in Vitest. The suite's own tests (`packages/adapters/conformance/test/suite.test.ts`) feed it broken adapters to prove each check fails.

Fixtures for Claude Code's cases include `interrupt.jsonl` (init and partial output, held open until killed), `spawn-subtasks.jsonl`, and `resume-first-session.jsonl`.

Not built yet: the live entry that runs the same cases against a real CLI inside `yard-ws` and skips a harness whose key is unset (B-05's third criterion). It waits on the `yard-ws` image (B-02) and real-harness conformance on a self-hosted runner (B-43); how that run gets credentials follows the [auth design](../harnesses/auth.md). CI never calls a live harness.
