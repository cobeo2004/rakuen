# Rakuen harness CLI matrix: running five agent CLIs headless in Docker

*Prepared for Rakuen (https://github.com/cobeo2004/rakuen), Tue 1 Dec 2026, around 12:30 AEDT. All sources were accessed on **2026-12-01**. Context: orchestrator-plan.md §0.1 D3 (all five harnesses in the MVP) and §10 (harness adapters).*

*Revised in place on Tue 1 Dec 2026 around 12:40–13:00 AEDT for [issue #45](https://github.com/cobeo2004/rakuen/issues/45). Round 2 closed the §8 claims (every item is now verified, corrected or still unverifiable, with a link), added the Grok Build `streaming-json` schema (§4), and added **§9, subscription auth ToS** and **§10, quotas and rate limits**. Body text affected by corrections is marked **Corrected (r2)**.*

**How this was made**
- One Grok CLI research pass per harness (`grok 1.0.96`, `-m grok-4.6 --reasoning-effort xhigh`, live web search), run in parallel. All five finished with exit 0.
- Grok read official docs, official GitHub source at release tags, and the npm registry. For Cursor it also read the official binary, because most Cursor docs now redirect (see §4).
- I then spot-checked the main claims myself. I used WebFetch or curl on the official pages, the npm registry for every version, the 308 redirects, and `--help` from the official Cursor binary.
- The raw per-harness reports, with many more citations, are in `/workspace/research/harness-runs/{claude,codex,cursor,gemini,opencode}.md`.
- Round 2 (issue #45): six more Grok passes, same model and settings, all exit 0. Verification: `harness-runs/r2/v1.md` (Cursor + Grok Build), `v2.md` (Claude + Codex), `v3.md` (Gemini + OpenCode). ToS and quotas: `t1.md` (Anthropic, OpenAI), `t2.md` (Cursor/Grok/xAI, Google), `t3.md` (OpenCode and its subscription providers). I then spot-checked the key clauses, quota numbers and source permalinks with WebFetch or curl.
- Labels used below:
  - **Spot-checked**: I re-confirmed it myself this session.
  - **Source-only**: it appears in official source or the binary but not on a docs page.
  - **UNVERIFIED**: neither Grok nor I could confirm it on an official page.
  - **Corrected (r2)**: round 1 said something different, and round 2 fixed it against an official source.

---

## 0. Two headline changes the plan doesn't reflect yet

1. **Cursor became "Grok Build" on 30 Nov 2026** ([forum announcement](https://forum.cursor.com/t/cursor-is-now-grok-build/179623); spot-checked).
   - Most `cursor.com/docs/cli/*` pages now return **HTTP 308 to docs.grok.com**. These include `headless`, `reference/parameters` and `reference/output-format` (spot-checked with `curl -I`).
   - The Cursor Agent CLI (`agent` / `cursor-agent`) still ships: `cursor.com/install` pins `2026.11.30-6facbbb` (spot-checked).
   - The announcement says "Command-line and API automations that call `agent` will keep working as written."
   - The successor terminal product is the **Grok Build TUI (`grok`)**. It runs "Cursor's agent harness underneath" and has a *different* flag set. Rakuen should plan for the Cursor adapter to move to `grok` at some point.
2. **Gemini CLI no longer serves consumer subscriptions** ([Google Developers Blog, 19 May 2026](https://developers.googleblog.com/an-important-update-transitioning-gemini-cli-to-antigravity-cli); spot-checked).
   - Since **18 Jun 2026**, Google AI Pro/Ultra and free Code Assist for individuals are not served. Those users moved to **Antigravity CLI**.
   - Gemini CLI still works with **paid Gemini API keys, Vertex AI / Gemini Enterprise Agent Platform keys, and Code Assist Standard/Enterprise licences**.
   - So for Rakuen, Gemini in a container effectively means **paid API key or Vertex service account**.

---

## 1. Summary comparison

| | **Claude Code** | **Codex CLI** | **Cursor Agent CLI** | **Gemini CLI** | **OpenCode** |
|---|---|---|---|---|---|
| Latest version (npm/installer, spot-checked) | `2.1.333` (30 Nov 2026) | `0.172.0` (24 Nov 2026); alpha `0.174.0-alpha.10` | `2026.11.30-6facbbb` (installer pin) | `0.71.1` (24 Nov 2026) | V2 `@opencode/cli` `2.4.3` (29 Nov 2026); V1 `opencode-ai` `1.19.6` |
| Binary | `claude` | `codex` | `agent` (also `cursor-agent`) | `gemini` | `opencode` |
| Headless entry | `claude -p "…"` | `codex exec "…"` (alias `codex e`) | `agent -p "…"` (also inferred when stdin or stdout isn't a TTY) | `gemini -p "…"` (also inferred when not a TTY) | `opencode run "…"` (add `--standalone` in CI) |
| Bypass approvals | `--dangerously-skip-permissions` = `--permission-mode bypassPermissions` (refused as root) | `--dangerously-bypass-approvals-and-sandbox` / `--yolo`; or `--sandbox workspace-write\|danger-full-access` (`--full-auto` removed) | `-f` / `--force` / `--yolo`, plus `--trust` and `--approve-mcps` | `--approval-mode=yolo` (`-y/--yolo` deprecated), plus `--skip-trust` | `--auto` (hidden aliases `--yolo`, `--dangerously-skip-permissions`); deny rules still apply |
| Stream flag | `--output-format stream-json --verbose` (`--include-partial-messages` for token deltas) | `--json` | `--output-format stream-json` (`--stream-partial-output`) | `--output-format stream-json` / `-o stream-json` | `--format json` |
| Event shape | `type` + `subtype`: `system/init`, `assistant`, `user`, `stream_event`, `result` | `type`: `thread.started`, `turn.started`, `item.started/updated/completed`, `turn.completed`, `turn.failed`, `error` | `type` + `subtype`: `system/init`, `user`, `assistant`, `tool_call` started/completed, `result` | `type`: `init`, `message`, `tool_use`, `tool_result`, `error`, `result` | `type`: `text`, `reasoning`, `tool_use`, `step_start`, `step_finish`, `retry`, `background_wait`, `error` |
| Final event | `result` (`subtype` success or error_*; `result`, `session_id`, `total_cost_usd`, `usage`, `modelUsage`) | **None.** Use `turn.completed` (usage) or `turn.failed`; final text is the last `agent_message` item | `result` (success only; `result`, `session_id`, `duration_ms`). On failure: no result, non-zero exit, error on stderr | `result` (`status`, `stats`, optional `error`). **No session_id on result** | **None.** Cost and tokens per `step_finish`; failure is `error` plus exit 1 |
| Cost in stream | Yes (`total_cost_usd`, client-side estimate) | No (tokens only) | No (tokens only, and undocumented) | No (tokens only) | Yes (`step_finish.part.cost`) |
| Session ID from | `session_id` on `system/init` and `result` (or set it with `--session-id <uuid>`) | `thread.started.thread_id` | `session_id` on every event (or `agent create-chat`) | `init.session_id` (or set it with `--session-id <uuid>`) | `sessionID` on every line (`ses_…`) |
| Resume | `--resume <id>` / `--continue`; `--fork-session` | `codex exec resume <id>` / `resume --last`; `codex exec fork <id>` | `--resume=<id>` / `--continue` (= `--resume=-1`) | `--resume <id\|latest\|index>` (no `--continue`) | `--session <id>` / `--continue`; `--fork` |
| MCP config | `.mcp.json` (project), `~/.claude.json` (local/user); `--mcp-config` + `--strict-mcp-config` | `[mcp_servers.<name>]` TOML in `~/.codex/config.toml` or `.codex/config.toml` (trusted projects only) | `mcpServers` JSON in `.cursor/mcp.json` or `~/.cursor/mcp.json` | `mcpServers` in `.gemini/settings.json` or `~/.gemini/settings.json` | `mcp.servers` (V2) in `opencode.json(c)`, `.opencode/`, or `~/.config/opencode/` |
| MCP CLI | `claude mcp add/add-json/list/get/remove` (`-s local\|project\|user`) | `codex mcp add/list/get/remove/login/logout` (user scope only) | `agent mcp list/list-tools/login/enable/disable` (no add/remove; edit the JSON) | `gemini mcp add/list/remove/enable/disable` (`-s project\|user`, default project) | `opencode mcp list/add/auth/logout` (`--global` for user scope; no remove) |
| API-key auth | `ANTHROPIC_API_KEY` (always used in `-p` when set) | `CODEX_API_KEY` (exec only, highest precedence) | `CURSOR_API_KEY` (`GROK_BUILD_API_KEY` is checked first) | `GEMINI_API_KEY`, or Vertex (`GOOGLE_GENAI_USE_VERTEXAI`, SA JSON) | Provider env var on the server process, e.g. `ANTHROPIC_API_KEY` |
| Subscription in a container | **Yes**: `claude setup-token` gives a one-year `CLAUDE_CODE_OAUTH_TOKEN` (not with `--bare`) | **Yes, but brittle**: copy `~/.codex/auth.json` (file store) and persist the refreshed file; or `codex login --device-auth`; or `CODEX_ACCESS_TOKEN` (Business/Enterprise) | **Only by mounting a login done elsewhere** (owner-only file fallback); API key recommended | **Only if credentials are already cached**; fresh OAuth fails headless; consumer tiers are gone anyway | **Yes, via `opencode auth export` → `auth import`**; `auth login` needs a TTY |
| Config dir variable | `CLAUDE_CONFIG_DIR` | `CODEX_HOME` (must already exist), `CODEX_SQLITE_HOME` | `CURSOR_CONFIG_DIR` (else `$XDG_CONFIG_HOME/cursor`, else `~/.cursor`) | `GEMINI_CLI_HOME` (`.gemini` is created under it) | XDG dirs, `OPENCODE_CONFIG_DIR`, `OPENCODE_DB` |
| Disable auto-update | `DISABLE_AUTOUPDATER=1` | No variable (pin the version; `codex update` is manual) | Hidden flag `--disable-auto-update` | `general.enableAutoUpdate: false` in settings | `OPENCODE_DISABLE_AUTOUPDATE=true` (source-only) or `"update": "disable"` |
| Disable telemetry | `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1` (or `DISABLE_TELEMETRY`) | Config `[analytics] enabled=false` and `otel.metrics_exporter="none"` (no variable) | **None exists**: the binary has no switch (r2) | Off by default (`GEMINI_TELEMETRY_ENABLED=false`) | Opt-in OTLP; leave `OTEL_EXPORTER_OTLP_ENDPOINT` unset |
| Workspace trust in headless | `-p` skips trust dialogs (and auto-loads the project `.mcp.json`) | `--trust` needed for project config and MCP; `--skip-git-repo-check` outside git | `--trust` (otherwise print mode exits on an untrusted workspace) | `--skip-trust` / `GEMINI_CLI_TRUST_WORKSPACE=true` (untrusted forces `default` mode, so tools are denied) | Not applicable |

---

## 2. Claude Code (`claude`) — v2.1.333

*Used by adapter:* `packages/adapters/claude` builds its argv and line mapping from this section (see [harness adapters](../areas/harness-adapters.md#claude-code-adapter)). The research text below is unchanged.

Main sources: [headless](https://code.claude.com/docs/en/headless) (spot-checked), [cli-reference](https://code.claude.com/docs/en/cli-reference), [permission-modes](https://code.claude.com/docs/en/permission-modes), [agent-sdk/typescript](https://code.claude.com/docs/en/agent-sdk/typescript), [sessions](https://code.claude.com/docs/en/sessions), [mcp](https://code.claude.com/docs/en/mcp), [authentication](https://code.claude.com/docs/en/authentication) (spot-checked), [env-vars](https://code.claude.com/docs/en/env-vars) (spot-checked), [devcontainer](https://code.claude.com/docs/en/devcontainer), [changelog](https://code.claude.com/docs/en/changelog), [npm](https://registry.npmjs.org/@anthropic-ai/claude-code) (2.1.333 spot-checked). `docs.anthropic.com/en/docs/claude-code/*` now redirects to code.claude.com.

**1. Headless and permission flags**
- Print mode:
  - `-p` / `--print`, with `--output-format text|json|stream-json` and `--input-format text|stream-json`.
  - Run limits: `--max-turns`, `--max-budget-usd`, `--json-schema`.
  - Persistence: `--no-session-persistence`.
- `--bare` (spot-checked):
  - Skips hooks, skills, plugins, MCP servers, auto memory and CLAUDE.md, and starts faster.
  - It **never reads OAuth/keychain credentials**: it needs `ANTHROPIC_API_KEY` or `apiKeyHelper`.
  - The docs say it will become the default for `-p` in a future release.
- Permission flags:
  - `--permission-mode default|acceptEdits|plan|auto|dontAsk|bypassPermissions` (`manual` is an alias for `default`).
  - `--dangerously-skip-permissions` is the same as `bypassPermissions`. It **is refused when run as root/sudo** outside a recognised sandbox, so run as a non-root user.
  - `--allowedTools` / `--disallowedTools`.
  - `--permission-prompts none` (v2.1.259+) denies prompts instead of hanging.
  - `--permission-prompt-tool mcp__srv__tool`.
- Since v2.1.302, `-p` with no mode starts in `default`, and anything that needs approval is **denied**.
- Changelog for 2.1.333: give `--allowedTools` a **single** comma-separated value (`"Read,Edit,Bash"`). Some multi-value forms now stop the launch ([CHANGELOG L179](https://github.com/anthropics/claude-code/blob/v2.1.333/CHANGELOG.md#L179); confirmed r2). The cli-reference page still shows multiple values, so follow the changelog.

**2. Streaming JSON**
- `--output-format stream-json --verbose`, plus `--include-partial-messages` for raw API `stream_event` deltas (`content_block_delta` / `text_delta`).
- Line types:
  - `system` with subtypes: `init` (`session_id`, `model`, `tools`, `mcp_servers[]`, `permissionMode`, `apiKeySource`, `claude_code_version`), `api_retry`, `permission_denied`, `compact_boundary`, `status`, `task_notification` and more.
  - `assistant` (Anthropic message, `parent_tool_use_id`).
  - `user` (tool results).
  - `stream_event`.
- Final event `result`:
  - `subtype` is `success`, `error_max_turns`, `error_during_execution`, `error_max_budget_usd` or `error_max_structured_output_retries`.
  - Fields: `is_error`, `result` (text, on success), `session_id`, `num_turns`, `duration_ms`, `duration_api_ms`, `total_cost_usd` (client-side estimate), `usage`, `modelUsage{model:{inputTokens,outputTokens,cacheReadInputTokens,…,costUSD}}`, `permission_denials[]`, and `errors[]` on the error arm.
- Exit codes: 0 or non-zero; SIGTERM gives 143. Old `cost_usd` snippets are stale; the field is now `total_cost_usd`.
- Changelog 2.1.333 says stream-json adds `keep_alive` lines ([CHANGELOG L178](https://github.com/anthropics/claude-code/blob/v2.1.333/CHANGELOG.md#L178)). **Verified (r2):** the line is `{"type":"keep_alive"}` with an optional `startup_mark` (`SDKKeepAliveMessage` in `@anthropic-ai/claude-agent-sdk@0.3.333` `sdk.d.ts`). Treat it as a heartbeat and skip it. The parser should still ignore any unknown `type` value.

**3. Sessions**
- Flags:
  - `--resume <id|name|/abs/path.jsonl>` / `-r`.
  - `--continue` / `-c` (most recent in the cwd; includes `-p` sessions).
  - `--fork-session`.
  - `--session-id <uuid>`, which **pre-assigns** the ID (good for orchestrators).
- The session ID comes from `session_id` on `system/init` or `result`.
- Transcripts are stored at `~/.claude/projects/<cwd-with-non-alnum→->/<session-id>.jsonl`, under `CLAUDE_CONFIG_DIR` if set. The format is internal, so don't parse it.
- **On resume you must pass `--mcp-config`, `--allowedTools`, `--settings` and the like again.**
- Two concurrent `--resume` runs of the same ID can drop messages, so use `--fork-session`.

**4. MCP**
- Scopes:
  - `local` (default) goes in `~/.claude.json` → `projects["<abs>"].mcpServers`.
  - `project` goes in `.mcp.json` at the repo root.
  - `user` goes in `~/.claude.json` → `mcpServers`.
- Format: `{"mcpServers":{"name":{"type":"stdio","command":"npx","args":[…],"env":{}}}}` or `{"type":"http","url":"…","headers":{}}`. Supported types are `stdio|http|sse|ws`.
- CLI commands:
  - `claude mcp add [-s local|project|user] [-t stdio|http|sse] [-e K=V] [-H "H: v"] <name> <url | -- cmd args>`
  - `claude mcp add-json <name> '<json>'`
  - `claude mcp list|get|remove`
  - `claude mcp login <name> [--no-browser]`
- Headless options: `--mcp-config <file|json>…` plus `--strict-mcp-config`, which ignores every other source. `MCP_TIMEOUT` defaults to 30 s.
- **`-p` loads the project `.mcp.json` without asking.** Use `--strict-mcp-config` or `--bare` on untrusted repos.

**5. Auth** (precedence, spot-checked)
1. Bedrock, Vertex or Foundry provider variables.
2. `ANTHROPIC_AUTH_TOKEN` (bearer).
3. `ANTHROPIC_API_KEY` (always used in `-p`).
4. `apiKeyHelper`.
5. `CLAUDE_CODE_OAUTH_TOKEN`.
6. Profile/WIF.
7. Subscription `/login`.

For a **subscription in containers**:
- `claude setup-token` (Pro/Max/Ultra/Team/Enterprise) runs a browser flow once and prints a **one-year token** without saving it. Set it as `CLAUDE_CODE_OAUTH_TOKEN`.
- The token can't fetch claude.ai connectors, but local MCP works. It is **ignored with `--bare`**.
- An `ANTHROPIC_API_KEY` in the environment silently overrides the subscription.
- Credentials are stored in `~/.claude/.credentials.json` (0600) on Linux. **Corrected (r2):** `CLAUDE_CODE_OAUTH_REFRESH_TOKEN` and `CLAUDE_CODE_OAUTH_SCOPES` are documented only for browserless `claude auth login` ([env-vars](https://code.claude.com/docs/en/env-vars)). For `-p` and CI, use `CLAUDE_CODE_OAUTH_TOKEN` from `claude setup-token` ([authentication](https://code.claude.com/docs/en/authentication)). **`--bare` does not read `CLAUDE_CODE_OAUTH_TOKEN`**; it needs `ANTHROPIC_API_KEY` or `apiKeyHelper`.

**6. Docker environment variables**
- Auth: `ANTHROPIC_API_KEY` or `CLAUDE_CODE_OAUTH_TOKEN`.
- Gateway: `ANTHROPIC_BASE_URL` (+ `ANTHROPIC_AUTH_TOKEN`).
- Config: `CLAUDE_CONFIG_DIR=/home/agent/.claude`. This moves `.claude.json` into the volume too.
- Updates and traffic: `DISABLE_AUTOUPDATER=1` and `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1` (any non-empty value, even `0`, turns it on; it also stops telemetry, error reporting and feature-flag fetches). `DISABLE_TELEMETRY` and `DISABLE_ERROR_REPORTING` also exist.
- Background work: after the turn, `-p` may wait up to 10 min for background tasks (`CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS`). `CLAUDE_CODE_SYNC_PLUGIN_INSTALL=1` makes `-p` wait for plugins.
- Non-TTY behaviour: stdin is capped at 10 MB. When stderr is redirected, MCP failures only appear in `system/init.mcp_server_errors`.

```bash
docker run --rm --user 1000:1000 \
  -e ANTHROPIC_API_KEY \
  -e CLAUDE_CONFIG_DIR=/home/agent/.claude \
  -e DISABLE_AUTOUPDATER=1 -e CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1 \
  -v claude-state:/home/agent/.claude -v "$PWD":/work -w /work \
  rakuen/claude:2.1.333 \
  claude --bare -p "$PROMPT" --output-format stream-json --verbose \
    --permission-mode bypassPermissions --permission-prompts none \
    --session-id "$UUID" --mcp-config /etc/rakuen/mcp.json --strict-mcp-config
# subscription instead: -e CLAUDE_CODE_OAUTH_TOKEN and drop --bare
# follow-up: claude -p "$NEXT" --resume "$UUID" --output-format stream-json --verbose --mcp-config … (re-pass flags)
```

---

## 3. OpenAI Codex CLI (`codex`) — v0.172.0

Main sources: the official docs moved to **learn.chatgpt.com**, and `developers.openai.com/codex/*` returns 308 there. Pages: [non-interactive-mode](https://learn.chatgpt.com/docs/non-interactive-mode) (spot-checked via developers.openai.com/codex/noninteractive), [CLI reference](https://learn.chatgpt.com/docs/developer-commands?surface=cli), [environment-variables](https://learn.chatgpt.com/docs/config-file/environment-variables) (spot-checked), [auth](https://learn.chatgpt.com/docs/auth) (spot-checked), [ci-cd-auth](https://learn.chatgpt.com/docs/auth/ci-cd-auth), [MCP](https://learn.chatgpt.com/docs/extend/mcp), [config-advanced](https://learn.chatgpt.com/docs/config-file/config-advanced). Source: [openai/codex @ rust-v0.172.0](https://github.com/openai/codex/tree/rust-v0.172.0) (`codex-rs/exec/src/cli.rs`, `exec_events.rs`). [npm](https://registry.npmjs.org/@openai/codex/latest) 0.172.0 spot-checked.

**1. Headless and permission flags**
- Basics:
  - `codex exec "<prompt>"` (or `codex exec -` to read stdin). Progress goes to stderr and the final message to stdout.
  - Useful flags: `-o/--output-last-message <file>`, `--output-schema <file>`, `--ephemeral` (no rollout saved), `-C/--cd`, `--add-dir`, `--skip-git-repo-check` (needed outside a git repo), `--color never`, `-m`, `-c key=value`, `--ignore-user-config`, `--ignore-rules`.
- Permissions:
  - `--sandbox read-only|workspace-write|danger-full-access`.
  - `--dangerously-bypass-approvals-and-sandbox` (alias `--yolo`): no approvals and no sandbox, for isolated containers only.
  - `--approve-for-me` (alias `--not-so-yolo`): auto-review plus workspace-write.
  - **`--full-auto` is no longer supported** (spot-checked).
  - **Corrected (r2):** `codex exec` has **no** `-a/--ask-for-approval` flag. Exec hard-codes `AskForApproval::Never` ([exec/src/lib.rs#L643-L647](https://github.com/openai/codex/blob/rust-v0.172.0/codex-rs/exec/src/lib.rs#L643-L647)); the flag exists only on the TUI ([tui/src/cli.rs#L69-L71](https://github.com/openai/codex/blob/rust-v0.172.0/codex-rs/tui/src/cli.rs#L69-L71)). A docs table that shows `-a` in a CI recipe is wrong.
- **Project `.codex/config.toml` and project MCP servers only load for trusted projects.** Pass `--trust` to persist trust. An MCP server with `required = true` that fails to start aborts the exec.
- **Corrected (r2), sandbox default:** the order is the `--sandbox` flag, then config `sandbox_mode`, then **`workspace-write` if the project has any trust decision** (trusted *or* untrusted), and otherwise **`read-only`** ([config_toml.rs#L913-L922](https://github.com/openai/codex/blob/rust-v0.172.0/codex-rs/config/src/config_toml.rs#L913-L922), [config_types.rs#L104-L107](https://github.com/openai/codex/blob/rust-v0.172.0/codex-rs/protocol/src/config_types.rs#L104-L107)). **Always pass `--sandbox` explicitly.**

**2. Streaming JSON**
- `--json` (alias `--experimental-json`) turns stdout into JSONL (spot-checked).
- Envelope types: `thread.started{thread_id}`, `turn.started`, `item.started|item.updated|item.completed{item}`, `turn.completed{usage}`, `turn.failed{error.message}`, `error{message}`.
- `item.type` values: `agent_message{text}`, `reasoning{text}`, `command_execution{command,aggregated_output,exit_code,status}`, `file_change{changes[{path,kind}],status}`, `mcp_tool_call{server,tool,arguments,result,error,status}`, `web_search`, `todo_list`, `error`, and `collab_tool_call` (source-only).
- `usage` = `{input_tokens,cached_input_tokens,cache_write_input_tokens,output_tokens,reasoning_output_tokens}`.
- **There is no final `result` event and no cost field.** The final answer is the last `agent_message` (or the `-o` file).

**3. Sessions**
- Commands:
  - `codex exec resume <SESSION_ID|name> [prompt]`
  - `codex exec resume --last [--all]` (`--last` is scoped to the cwd)
  - `codex exec fork <id> [prompt]`
- Resume restores the cwd, roots and sandbox, as of 0.172.0. To override, put `-C`, `--sandbox` or `--add-dir` **before** `resume`.
- The ID is `thread.started.thread_id`.
- Rollouts are stored at `$CODEX_HOME/sessions/YYYY/MM/DD/rollout-<ts>-<thread_id>.jsonl`.

**4. MCP**
- TOML tables `[mcp_servers.<name>]`:
  - stdio: `command`, `args`, `env`, `env_vars`.
  - HTTP: `url`, `bearer_token_env_var`, `http_headers`.
  - Options: `required`, `startup_timeout_sec`, `tool_timeout_sec`, `enabled_tools`, `disabled_tools`.
- Files:
  - User: `~/.codex/config.toml` (or `$CODEX_HOME`).
  - Project: `.codex/config.toml` (trusted only).
  - System: `/etc/codex/config.toml`.
- CLI:
  - `codex mcp add <name> [--env K=V] -- <cmd…>`
  - `codex mcp add <name> --url <url> [--bearer-token-env-var VAR]`
  - `codex mcp list|get [--json]`, `codex mcp remove`
  - `codex mcp login <name> [--no-browser]`, `codex mcp logout`
  - `mcp add` only writes **user** scope; there's no `--project`.
- Per run: `-c 'mcp_servers.x.command="…"'`.

**5. Auth**
- Methods:
  - ChatGPT login: `codex login`, or `codex login --device-auth` for headless (beta; it must be enabled on the workspace).
  - API key: `printenv OPENAI_API_KEY | codex login --with-api-key`.
  - Access token: `CODEX_ACCESS_TOKEN` (Business/Enterprise).
  - Workload identity: `OPENAI_FEDERATION_RULE_ID`, `OPENAI_IDENTITY_TOKEN_FILE`.
- Exec precedence (source): `CODEX_API_KEY` → ephemeral → `CODEX_ACCESS_TOKEN` → `auth.json`/keyring.
- The docs say to set `CODEX_API_KEY` **inline on the codex command**, not job-wide.
- **Subscription in Docker**:
  - Set `cli_auth_credentials_store = "file"`, log in on a machine with a browser, then `docker cp ~/.codex/auth.json` into `$HOME/.codex/` (the docs show this exact recipe).
  - The token refreshes in place, so **persist the refreshed file**. A `last_refresh` older than about 8 days counts as stale.
  - API keys remain the recommended way to automate.

**6. Docker environment variables**
- Auth: `CODEX_API_KEY` or `CODEX_ACCESS_TOKEN`.
- `CODEX_HOME`: the directory **must already exist**.
- `CODEX_SQLITE_HOME`: keep it local when `CODEX_HOME` is on NFS.
- Certificates: `CODEX_CA_CERTIFICATE` / `SSL_CERT_FILE`.
- Logging: `RUST_LOG` (exec defaults to `error`).
- Base URL: **Corrected (r2):** the base URL comes only from config `openai_base_url` (or `-c openai_base_url=…`) ([config_toml.rs#L449-L450](https://github.com/openai/codex/blob/rust-v0.172.0/codex-rs/config/src/config_toml.rs#L449-L450)); a project config can't set it. An `OPENAI_BASE_URL` env var is read only by the network-proxy credential broker ([openai.rs#L14-L28](https://github.com/openai/codex/blob/rust-v0.172.0/codex-rs/network-proxy/src/credential_broker/providers/openai.rs#L14-L28)), **not** by the model client.
- Telemetry and updates (**verified r2, config-only, no env var**): `check_for_update_on_startup=false` ([#L548-L551](https://github.com/openai/codex/blob/rust-v0.172.0/codex-rs/config/src/config_toml.rs#L548-L551)), `[analytics] enabled=false` ([#L556-L559](https://github.com/openai/codex/blob/rust-v0.172.0/codex-rs/config/src/config_toml.rs#L556-L559)), and `otel.metrics_exporter="none"`. Bake them into `config.toml` and pin the image.
- `codex login --with-api-key` refuses to run when stdin is a TTY.

```bash
docker run --rm -e CODEX_HOME=/home/agent/.codex -e KEY -e PROMPT \
  -v codex-state:/home/agent/.codex -v "$PWD":/work -w /work rakuen/codex:0.172.0 \
  sh -c 'mkdir -p "$CODEX_HOME" && CODEX_API_KEY="$KEY" codex exec --json --color never \
    --sandbox danger-full-access --skip-git-repo-check -o /tmp/last.txt "$PROMPT" </dev/null'
# follow-up: codex exec --sandbox danger-full-access resume "$THREAD_ID" --json "$NEXT"
# subscription: mount a seeded auth.json (cli_auth_credentials_store="file") instead of CODEX_API_KEY
```

---

## 4. Cursor Agent CLI (`agent` / `cursor-agent`) — 2026.11.30-6facbbb

**Doc status: read this first.**
- On 2026-12-01, `cursor.com/docs/cli/headless`, `…/reference/parameters` and `…/reference/output-format` return **308 to docs.grok.com** (spot-checked).
- Grok's pass got older Cursor docs content through an HTML page fetch, and also read the official binary.
- I **spot-checked the flags below against `--help` of the official `2026.11.30-6facbbb` Linux binary** (downloaded from `downloads.cursor.com/lab/2026.11.30-6facbbb/linux/x64/agent-cli-package.tar.gz`).
- Treat event-schema details as **binary/legacy-doc-derived** and re-verify them in the conformance suite.

Sources: [forum announcement](https://forum.cursor.com/t/cursor-is-now-grok-build/179623), [install script](https://cursor.com/install), [cursor.com/docs/cli/*](https://cursor.com/docs/cli/headless) (legacy and redirecting), [ACP registry entry](https://github.com/agentclientprotocol/registry/blob/main/cursor/agent.json), [Homebrew cask](https://github.com/Homebrew/homebrew-cask/blob/main/Casks/c/cursor-cli.rb) (2026.11.22). The CLI is proprietary, with no public source repo.

**1. Headless and permission flags** (from the binary's `--help`, spot-checked)
- `-p, --print`: "Has access to all tools, including write and shell".
- `--output-format text|json|stream-json` and `--stream-partial-output`.
- `--mode plan|ask`.
- `-f, --force` and `--yolo` (Run Everything).
- `--auto-review` (a server classifier; can't be combined with `--force`).
- `--sandbox enabled|disabled`.
- `--approve-mcps`.
- `--trust`.
- `--workspace`, `--add-dir`, `-w/--worktree`.
- `--model`, `--api-key`, `-e/--endpoint`, `-H/--header`.

Behaviour:
- Print mode is also inferred when stdin or stdout isn't a TTY.
- Without `--force`, print mode runs workspace edits and allow-listed shell commands, and **rejects** anything that would need approval.
- An untrusted workspace makes print mode exit unless you pass `--trust` or `--force`.
- Team admins can disable headless mode or Run Everything. `--force` then errors.

**2. Streaming JSON** (NDJSON)
- `system/init{cwd,session_id,model,permissionMode,apiKeySource}`
- `user{message,session_id}`
- `assistant{message,session_id}` (with partial output: `timestamp_ms`; skip buffered duplicates carrying `model_call_id`)
- `tool_call` with `subtype` `started`/`completed`: `{call_id, tool_call:{readToolCall|writeToolCall|function…}, result}`
- `result{subtype:"success",is_error:false,result,session_id,duration_ms,duration_api_ms,request_id?}`
- The binary also emits `thinking` (`delta`/`completed`), `usage` (`model_call`), `retry` (`starting`/`resuming`), `connection` (`reconnecting`/`reconnected`) and `interaction_query` (`request`/`response`) types, plus `system` subtypes `background_shell_timeout` and `task_notification`. **Verified r2** in the official tarball's bundled `./src/headless.ts` (`downloads.cursor.com/lab/2026.11.30-6facbbb/linux/x64/agent-cli-package.tar.gz`); there is no public source repo. The docs say thinking is suppressed, which is wrong for this build.
- Token `usage{inputTokens,outputTokens,cacheReadTokens,cacheWriteTokens}` may appear on `result` (source-only). **There's no cost field.**
- **On failure: non-zero exit, error text on stderr, and possibly no `result` line.**

**3. Sessions**
- `--resume=<uuid>`, `--continue` (= `--resume=-1`, latest for this cwd), `--resume=-N`.
- A bare `--resume` opens a TTY picker, so don't use it headless.
- `agent create-chat` prints a new chat ID.
- A hidden `--new-session-id <uuid>` pre-assigns the ID (source-only, verified r2). It must be a **UUIDv4** and **can't be combined with `--resume`/`--continue`**.
- The ID is `session_id` on any event.
- Storage: `<configDir>/chats/<md5(cwd)>/<uuid>/store.db` (source-only). This is cwd-scoped, so **resume from the same container path**.

**4. MCP**
- Format: `{"mcpServers":{"name":{"command","args","env","envFile"} | {"url","headers"}}}`, with `${env:NAME}` interpolation.
- Files: `<project>/.cursor/mcp.json` and `~/.cursor/mcp.json`. Project wins, then global, then nested parent directories.
- CLI: `agent mcp list|list-tools|login|enable|disable`. **There is no `add` or `remove`; write the JSON file.**
- Use `--approve-mcps` (or `--force`) headless.
- Permissions file: `~/.cursor/cli-config.json` / `.cursor/cli.json`, with tokens `Shell()`, `Read()`, `Write()`, `WebFetch()`, `Mcp(server:tool)`.

**5. Auth**
- Precedence (source-only, **verified r2**): `--auth-token` → `CURSOR_AUTH_TOKEN` → `--api-key` → `GROK_BUILD_API_KEY` → `CURSOR_API_KEY` → stored `agent login`. A personal dashboard key "signs in as you … with the same access as a CLI login" and draws on the **subscription** pool (see §9).
- API keys come from [cursor.com/dashboard/api](https://cursor.com/dashboard/api) and are the documented CI path.
- `agent login` opens a browser. `NO_OPEN_BROWSER=1` prints the URL instead.
- **There's no setup-token or export command.** The subscription path is to log in elsewhere and mount the config/credentials directory.
- On Linux the CLI uses the keyring, falling back to an owner-only file (`~/.config/cursor/auth.json`). Set `AGENT_CLI_CREDENTIAL_STORE=file` (source-only).

**6. Docker environment variables**
- Auth: `CURSOR_API_KEY` (or `GROK_BUILD_API_KEY`).
- Endpoint: `CURSOR_API_ENDPOINT`, default `https://api2.cursor.sh` (spot-checked in `--help`).
- Config: `CURSOR_CONFIG_DIR` or `XDG_CONFIG_HOME`, `HOME`.
- Login and credentials: `NO_OPEN_BROWSER=1`, `AGENT_CLI_CREDENTIAL_STORE=file`.
- Network: `HTTP(S)_PROXY` plus `NODE_USE_ENV_PROXY=1`, and `NODE_EXTRA_CA_CERTS`. Firewall allowlist: `*.cursor.sh`, `*.cursorapi.com`.
- Updates and telemetry: the CLI **auto-updates by default**. Pass the hidden `--disable-auto-update` (source-only, verified r2) and pin the install. **Corrected (r2): there is no telemetry switch at all.** The binary has no `DISABLE_TELEMETRY`, `DO_NOT_TRACK` or similar. Data handling falls under the [privacy policy](https://cursor.com/privacy) (last updated 2026-11-06). If that matters, enforce it with egress rules.

```bash
docker run --rm -e CURSOR_API_KEY -e CURSOR_CONFIG_DIR=/home/agent/.cursor \
  -e NO_OPEN_BROWSER=1 -e AGENT_CLI_CREDENTIAL_STORE=file \
  -v cursor-state:/home/agent/.cursor -v "$PWD":/work -w /work rakuen/cursor-agent:2026.11.30 \
  agent -p --force --trust --approve-mcps --output-format stream-json \
    --disable-auto-update "$PROMPT"
# follow-up: agent -p --force --trust --output-format stream-json --resume="$SESSION_ID" "$NEXT"
```

**The successor product, Grok Build TUI (`grok`)**, for Rakuen's roadmap. Flags were verified from local `grok 1.0.96 --help` and [docs.grok.com/build/cli/headless-scripting](https://docs.grok.com/build/cli/headless-scripting):
- `grok -p "<prompt>"`
- `--output-format plain|json|streaming-json|streaming-messages-json`
- `--always-approve` or `--permission-mode bypassPermissions`
- `-s/--session-id`, `-r/--resume`, `-c/--continue`, `--fork-session`
- `--no-auto-update`
- `grok mcp`
- ACP: `grok agent stdio`
- Auth: `XAI_API_KEY` or `grok login`
- Sessions: `~/.grok/sessions`

**Grok Build `streaming-json` schema (added r2).** Sources: [headless-scripting](https://docs.grok.com/build/cli/headless-scripting#output-formats) (last updated 2026-11-23), the `grok 1.0.96` binary, and one live run on this box with a subscription login (`XAI_API_KEY` unset). It is **not** Cursor's `stream-json`.
- NDJSON, one ACP session update per line, discriminated by `type`:
  - `text{data}` and `thought{data}`: streamed assistant text and reasoning.
  - `tool_call{toolCallId,toolName,kind,status,rawInput,content,locations}`, then `tool_call_update{toolCallId,status,rawOutput,…}`.
  - `usage{messageId,stopReason,usage,signature}`: per model call.
  - `plan{entries}` and `available_commands{tools,commands}`.
  - Extras seen in the binary: `max_turns_reached`, `auto_compact_*`.
  - **Final line on success:** `end{stopReason,sessionId,requestId,cwd,usage{input_tokens,cache_read_input_tokens,cache_creation_input_tokens,output_tokens,reasoning_tokens,total_tokens},num_turns,total_cost_usd,total_cost_usd_ticks,modelUsage}`. `total_cost_usd_ticks` uses 1 USD = 10^10 ticks.
  - **Final line on failure:** `error{message,cwd?,text?,thought?}` **instead of** `end`.
- The live run emitted `available_commands` ×3, `text "OK"`, `usage`, then `end` (with `sessionId` and `total_cost_usd: 0.027706`).
- `--output-format json` gives one object: `{text,stopReason,sessionId,requestId,cwd,usage,num_turns,total_cost_usd,total_cost_usd_ticks,modelUsage}`.
- `streaming-messages-json` (in the binary, **not** in the public docs) emits Claude-style `system/init`, `assistant`, `user` and `result` lines with `session_id`. `--include-partial-messages` adds `stream_event`. It is the easiest format to share a parser with the Claude adapter, but because it's undocumented, pin the version.
- Other headless facts:
  - Auth precedence ([enterprise](https://docs.grok.com/build/enterprise)): `model.api_key` > `model.env_key` > session token > `XAI_API_KEY`. Docs map **CI and scripts → `XAI_API_KEY`** and SSH, containers and headless hosts → `grok login --device-auth`.
  - MCP: `grok mcp add|list|remove|doctor`, or `[mcp_servers.<name>]` in `~/.grok/config.toml` or the project's `.grok/config.toml`.
  - Sessions live under `~/.grok/sessions`, keyed by working directory.
  - Auto-update: `--no-auto-update` (alias `--disable-auto-update`), `GROK_DISABLE_AUTOUPDATER=1`, or `[cli] auto_update=false`.
  - Env vars: `GROK_HOME`, `GROK_SANDBOX`.
  - Telemetry (from docs embedded in the binary): `DISABLE_TELEMETRY`, `GROK_TELEMETRY_ENABLED`, `DISABLE_ERROR_REPORTING`.
  - [What's new](https://docs.grok.com/build/whats-new) mentions a unified Grok/Cursor CLI 2.x. Re-check this schema when it lands.

---

## 5. Gemini CLI (`gemini`) — v0.71.1

Main sources: [headless](https://geminicli.com/docs/cli/headless/) (spot-checked; last updated 10 Mar 2026), [cli-reference](https://geminicli.com/docs/cli/cli-reference/), [configuration](https://geminicli.com/docs/reference/configuration/) (spot-checked; 15 Oct 2026), [session-management](https://geminicli.com/docs/cli/session-management/), [mcp-server](https://geminicli.com/docs/tools/mcp-server/), [authentication](https://geminicli.com/docs/get-started/authentication/), [policy-engine](https://geminicli.com/docs/reference/policy-engine/). Source: [google-gemini/gemini-cli @ v0.71.1](https://github.com/google-gemini/gemini-cli/tree/v0.71.1) (`packages/core/src/output/types.ts`, `packages/cli/src/config/config.ts`). [npm](https://registry.npmjs.org/@google/gemini-cli/latest) 0.71.1 spot-checked; the site changelog is stale (it still says v0.64.0). Product status is in §0.

**1. Headless and permission flags**
- Triggers: `-p/--prompt "<text>"` forces headless, and so does a non-TTY. In source (not docs, verified r2), `CI=true` and `GITHUB_ACTIONS=true` do too ([headless.ts#L22-L36](https://github.com/google-gemini/gemini-cli/blob/v0.71.1/packages/core/src/utils/headless.ts#L22-L36)). Any `CI` value, or `DEBIAN_FRONTEND=noninteractive`, also suppresses the browser ([browser.ts#L22-L28](https://github.com/google-gemini/gemini-cli/blob/v0.71.1/packages/core/src/utils/browser.ts#L22-L28)).
- There's **no `--print` and no `--continue`**.
- Other flags: `-o/--output-format text|json|stream-json`, `-m/--model`, `-s/--sandbox`, `--allowed-mcp-server-names`, `--policy`.
- Approval:
  - `--approval-mode default|auto_edit|yolo|plan` (spot-checked).
  - `-y/--yolo` is deprecated and **can't be combined** with `--approval-mode`.
  - YOLO **can't be set as the default in settings**; it's command-line only.
- In headless, an `ask_user` policy decision becomes **deny**.
- **Untrusted workspaces force `default` mode**, so pass `--skip-trust` or `GEMINI_CLI_TRUST_WORKSPACE=true` (spot-checked).
- Exit codes:
  - Documented: 0, 1, 42 (input), 53 (turn limit). **Corrected (r2):** 41 (auth), 44 (sandbox) and 52 (config) are also documented, in [troubleshooting](https://geminicli.com/docs/resources/troubleshooting.md).
  - Source-only: 54 (tool), 55 (untrusted workspace), 130 (cancelled) ([errors.ts#L81-L126](https://github.com/google-gemini/gemini-cli/blob/v0.71.1/packages/core/src/utils/errors.ts#L81-L126), [exitCodes.ts](https://github.com/google-gemini/gemini-cli/blob/v0.71.1/packages/core/src/utils/exitCodes.ts#L7-L12)).
  - There is **no `gemini trust` subcommand** (corrected r2). Use `--skip-trust`, `GEMINI_CLI_TRUST_WORKSPACE=true`, or `/permissions trust` interactively.

**2. Streaming JSON** (event types spot-checked; field shapes from `types.ts`)
- Every line has `type` and `timestamp`.
- `init{session_id,model}`
- `message{role,content,delta?}`
- `tool_use{tool_name,tool_id,parameters}`
- `tool_result{tool_id,status,output?,error?}`
- `error{severity,message}` (non-fatal)
- Final `result{status:"success"|"error",error?,stats{total_tokens,input_tokens,output_tokens,cached,input,duration_ms,tool_calls,models{…}}}`
- **`result` carries no session_id and there's no cost field anywhere.**
- `--output-format json` gives one object `{session_id,response,stats,error?,warnings?}`. The docs omit `session_id` and `warnings`.

**3. Sessions**
- Flags:
  - `-r/--resume [latest|<index>|<uuid>]`, e.g. `gemini -r "$ID" -p "next"`.
  - `--session-id <uuid>` pre-assigns the ID for a new session.
  - `--session-file <path>`.
  - `--list-sessions`, `--delete-session`.
  - `--resume`, `--session-id` and `--session-file` are mutually exclusive.
- The ID is `init.session_id`.
- Storage:
  - Docs: `~/.gemini/tmp/<project_hash>/chats/`.
  - Source (**corrected r2**, this is what v0.71.1 does): `~/.gemini/tmp/<short slug from ~/.gemini/projects.json>/chats/session-<timestamp>-<id>.jsonl` ([projectRegistry.ts](https://github.com/google-gemini/gemini-cli/blob/v0.71.1/packages/core/src/config/projectRegistry.ts#L304-L309), [storage.ts](https://github.com/google-gemini/gemini-cli/blob/v0.71.1/packages/core/src/config/storage.ts#L289-L300)).
  - Sessions are project-scoped; retention is 30 days.

**4. MCP**
- Format: `mcpServers` in `settings.json`:
  - stdio: `command`, `args`, `env`, `cwd`.
  - SSE: `url`.
  - Streamable HTTP: `httpUrl`.
  - Options: `headers`, `timeout`, `trust`, `includeTools`, `excludeTools`.
- Files:
  - User: `~/.gemini/settings.json`.
  - Project: `.gemini/settings.json`.
  - System: `/etc/gemini-cli/settings.json` (override) and `system-defaults.json`.
- CLI:
  - `gemini mcp add [-s project|user] [-t stdio|sse|http] [-e K=V] [-H …] [--trust] <name> <cmdOrUrl> [args…]`. **The default scope is `project`.**
  - `gemini mcp list|remove|enable|disable`.
- Don't use underscores in server names.
- Conflict: `mcp add --transport http` writes `url`+`type:"http"`, while the docs say `httpUrl`.

**5. Auth**
- Headless-documented methods: **`GEMINI_API_KEY`**, or **Vertex AI**:
  - `GOOGLE_GENAI_USE_VERTEXAI=true` with `GOOGLE_CLOUD_PROJECT`, `GOOGLE_CLOUD_LOCATION` and `GOOGLE_APPLICATION_CREDENTIALS`, or `GOOGLE_API_KEY` express mode.
  - For ADC, unset `GEMINI_API_KEY` / `GOOGLE_API_KEY`.
- OAuth ("Sign in with Google") works headless **only if credentials are already cached**.
- `NO_BROWSER` manual auth throws in non-interactive mode, and there's no token-export command.
- Precedence from environment (source): `GOOGLE_GENAI_USE_GCA` → `GOOGLE_GENAI_USE_VERTEXAI` → `GOOGLE_GEMINI_BASE_URL` (gateway) → `GEMINI_API_KEY` → compute ADC.
- Credentials are stored in the keychain `gemini-cli-oauth`, falling back to `~/.gemini/gemini-credentials.json`. `GEMINI_FORCE_FILE_STORAGE=true` is source-only.

**6. Docker environment variables**
- Auth: `GEMINI_API_KEY`, or the Vertex set above.
- Base URLs: `GOOGLE_GEMINI_BASE_URL` / `GOOGLE_VERTEX_BASE_URL`.
- Model: `GEMINI_MODEL`.
- Config: `GEMINI_CLI_HOME` (`.gemini` is created under it).
- Trust: `GEMINI_CLI_TRUST_WORKSPACE=true`.
- Telemetry: `GEMINI_TELEMETRY_ENABLED=false` (already the default).
- Output: `NO_COLOR=1`.
- Auto-update: no variable exists. Bake `{"general":{"enableAutoUpdate":false,"enableAutoUpdateNotification":false}}` into `settings.json`.
- `.env` files are loaded from the cwd upward, then `~/.gemini/.env`, so beware of repos that ship their own `.env`.
- Requires Node 20+. The official Dockerfile runs as `USER node`.

```bash
docker run --rm -e GEMINI_API_KEY -e GEMINI_CLI_HOME=/data -e GEMINI_CLI_TRUST_WORKSPACE=true \
  -e GEMINI_TELEMETRY_ENABLED=false -e NO_COLOR=1 \
  -v gemini-state:/data -v "$PWD":/work -w /work rakuen/gemini:0.71.1 \
  gemini -p "$PROMPT" --output-format stream-json --approval-mode=yolo --skip-trust --session-id "$UUID"
# follow-up: gemini -r "$UUID" -p "$NEXT" --output-format stream-json --approval-mode=yolo --skip-trust
```

---

## 6. OpenCode (`opencode`) — V2 2.4.3, with V1 1.19.6 still "latest" on GitHub

**Two release tracks.**
- npm `@opencode/cli` = **2.4.3** (V2; current English docs).
- npm `opencode-ai` = **1.19.6** (V1). GitHub's "Latest" release badge still points at V1.

Both versions were spot-checked on npm. V2 changed flags, MCP config shape and credential storage. **Pin V2** and follow the English `.md` docs. The HTML `/docs/mcp-servers` page and locale pages still show V1.

Main sources: [cli/commands.md](https://opencode.ai/docs/cli/commands.md) (spot-checked), [cli/](https://opencode.ai/docs/cli/) (spot-checked), [cli/providers.md](https://opencode.ai/docs/cli/providers.md), [cli/web](https://opencode.ai/docs/cli/web/), [mcp-servers.md](https://opencode.ai/docs/mcp-servers.md), [permissions](https://opencode.ai/docs/permissions/), [config](https://opencode.ai/docs/config/), [troubleshooting](https://opencode.ai/docs/troubleshooting). V1: [opencode.ai/v1/docs/cli](https://opencode.ai/v1/docs/cli/). Source: [anomalyco/opencode @ v2.4.3](https://github.com/anomalyco/opencode/tree/v2.4.3) (`packages/cli/src/run/noninteractive.ts`, `commands.ts`).

**1. Headless and permission flags**
- There's **no `--print`**.
- `opencode run "<prompt>"` with:
  - `--format json`.
  - `--standalone`: a private server that inherits the container's environment. It's the documented CI pattern.
  - `--server <url>` to target an existing server.
  - `--auto`: auto-approves anything not explicitly denied (spot-checked). Hidden aliases are `--yolo` and `--dangerously-skip-permissions`. Without it, `ask` permissions are **rejected** in `run`.
  - `--archived` (keeps CI sessions out of the inbox).
  - `-m provider/model`, `--agent`, `-f/--file`, `--thinking`.
- `opencode serve --hostname 0.0.0.0 --port 4096` runs a long-lived HTTP server, protected by Basic auth with `OPENCODE_PASSWORD`.
- V1 used `--attach <url>` instead of `--server`.

**2. Streaming JSON** (from source; the docs only show the flag)
- Every line is `{type, timestamp, sessionID, …}`.
- Types:
  - `text{part}` (deltas)
  - `reasoning{part}` (only with `--thinking`)
  - `tool_use{part.state.status: completed|error}`
  - `step_start`
  - `step_finish{part.reason, part.cost (USD), part.tokens{input,output,reasoning,cache{read,write}}}`
  - `retry{attempt,nextRetryAt,error}`
  - `background_wait{jobs}`
  - `error{error{type,message}}`
- **There's no final result event.** Sum `step_finish.cost`. A failure gives `error` plus exit 1.
- V1 lacks `retry` and `background_wait`.

**3. Sessions**
- `--continue/-c`, `--session/-s ses_…` (**creates the ID if it doesn't exist**, which lets the orchestrator assign IDs), and `--fork`.
- The ID is `sessionID` on every line, or comes from `opencode session list --format json`.
- Storage: SQLite at `~/.local/share/opencode/opencode.db`. Check it with `opencode debug paths db`; override with `OPENCODE_DB` or `XDG_DATA_HOME`.
- **Mount `/root/.local/share/opencode`, or sessions and credentials die with the container.**

**4. MCP** (V2 shape: `mcp.servers`, not `mcp.<name>`)
- Format: `{"mcp":{"servers":{"x":{"type":"local","command":["npx","-y","pkg"],"environment":{}}}}}` or `{"type":"remote","url":"…","headers":{"K":"{env:VAR}"},"oauth":false}`. Disable with `disabled:true`.
- Files:
  - Project: `opencode.json(c)` or `.opencode/opencode.json(c)`.
  - User: `~/.config/opencode/opencode.json`.
  - System: `/etc/opencode/opencode.json`.
- CLI (spot-checked):
  - `opencode mcp add <name> [--global] (--url <u> [--header K=V] | [--env K=V] -- <cmd…>)`. **The default is project scope.**
  - `opencode mcp list|auth|logout`.
  - **There's no `mcp remove`; edit the file.**

**5. Auth**
- Methods: API key, OAuth, command, or environment.
- **A saved account beats an environment variable for the same provider.**
- Headless options:
  - Put provider keys on the **server process** (`run --standalone` inherits them). Or use `opencode service set env K V` for the shared background service, which doesn't inherit the shell.
  - Move a subscription or OAuth login with **`opencode auth export <provider> > creds.json` → `opencode auth import creds.json`** (spot-checked).
- `auth login`, API-key prompts and auth-code paste **need a TTY**.
- Credentials are stored in SQLite in V2; `auth.json` is imported once and never written back.
- ChatGPT Plus/Pro OAuth is TUI/browser-oriented. **Verified r2:** there is no unattended path without a TTY. Only `auth export` / `auth import` move it ([login.ts#L199-L204](https://github.com/anomalyco/opencode/blob/v2.4.3/packages/cli/src/commands/handlers/auth/login.ts#L199-L204), [import.ts](https://github.com/anomalyco/opencode/blob/v2.4.3/packages/cli/src/commands/handlers/auth/import.ts#L11-L17)). Using it in CI also raises ToS problems (§9).

**6. Docker environment variables**
- Auth: provider keys such as `ANTHROPIC_API_KEY`. Names come from each provider's `env` list; there's no single documented catalogue for V2.
- Base URL: config `providers.<id>.settings.baseURL`.
- Config and data dirs: `XDG_CONFIG_HOME`, `XDG_DATA_HOME`, `XDG_STATE_HOME`, `OPENCODE_DB`, plus `OPENCODE_CONFIG_DIR`, `OPENCODE_CONFIG` and `OPENCODE_CONFIG_CONTENT` (source-only in V2, verified r2: [server-process.ts#L122-L133](https://github.com/anomalyco/opencode/blob/v2.4.3/packages/cli/src/server-process.ts#L122-L133)). **`OPENCODE_PERMISSION` does not exist in V2**; it is a stale V1 doc entry. Put permissions in config.
- Server password: `OPENCODE_PASSWORD` (`OPENCODE_SERVER_PASSWORD` is the legacy name).
- Auto-update: `OPENCODE_DISABLE_AUTOUPDATE=true` (implemented in V2 source, [updater.ts#L608-L614](https://github.com/anomalyco/opencode/blob/v2.4.3/packages/cli/src/services/updater.ts#L608-L614); documented only for V1), or global config `"update":"disable"` (the only V2-documented switch).
- Telemetry: OTLP is off unless `OTEL_EXPORTER_OTLP_ENDPOINT` is set.
- stdin: `run` reads a piped stdin as extra context, so **close stdin** (`</dev/null`).
- Official image: `ghcr.io/anomalyco/opencode:<version>`, with entrypoint `opencode`.

```bash
docker run --rm \
  -e ANTHROPIC_API_KEY -e OPENCODE_DISABLE_AUTOUPDATE=true \
  -v opencode-data:/root/.local/share/opencode -v opencode-config:/root/.config/opencode \
  -v "$PWD":/workspace -w /workspace ghcr.io/anomalyco/opencode:2.4.3 \
  run --standalone --auto --archived --format json --model anthropic/claude-sonnet-5-5 \
      --session "ses_$TASKID" "$PROMPT" </dev/null
# follow-up: … run --standalone --auto --format json --session "ses_$TASKID" "$NEXT"
```
The `ses_<custom>` form relies on "create it if missing" ([commands.ts#L432-L435](https://github.com/anomalyco/opencode/blob/v2.4.3/packages/cli/src/commands/commands.ts#L432-L435)). **Verified r2:** a caller-chosen ID must start with `ses` ([session-target.ts#L62-L72](https://github.com/anomalyco/opencode/blob/v2.4.3/packages/cli/src/session-target.ts#L62-L72)). Generated IDs are `ses_` plus 26 characters, so use the same shape (e.g. `ses_` + a 26-character ULID) to stay safe.

---

## 7. Gotchas for orchestration

1. **There's no common final event.**
   - Claude and Cursor end with `type:"result"`. Gemini ends with `result` but no session_id on it.
   - **Codex and OpenCode have no result event.** Codex ends at `turn.completed`/`turn.failed`; OpenCode at process exit, with cost per `step_finish`.
   - **Cursor may emit nothing on failure**, just stderr and a non-zero exit.
   - The `HarnessAdapter` should treat **exit code + stderr** as the source of truth and synthesise its own `TurnResult{sessionId, text, usage, costUsd?, error?}`.
2. **The streaming flag differs for every harness:** `stream-json` (Claude, Cursor, Gemini), `--json` (Codex), `--format json` (OpenCode), `streaming-json` (Grok Build). Claude also needs `--verbose`. The plan's "shared stream-json base class for 4 of 5" holds for line framing only; **the event vocabularies are all different**.
3. **Session IDs: capture or pre-assign.**
   - Pre-assigning is possible with Claude `--session-id`, Gemini `--session-id`, OpenCode `--session` (creates the ID), and Cursor's hidden `--new-session-id`.
   - Codex can't pre-assign; read `thread.started.thread_id`.
   - Field names differ: `session_id`, `thread_id`, `sessionID` (camelCase in OpenCode).
4. **Resume is scoped to the cwd for "latest".** Claude `-c`, Codex `--last`, Cursor `--continue`, Gemini `latest` and OpenCode `-c` all key on the cwd or project. **Always resume by explicit ID, and keep the worktree mount path stable between turns.** Cursor stores chats under `md5(cwd)`.
5. **Resume doesn't restore flags the same way.**
   - Claude does **not** restore `--mcp-config`, `--allowedTools` or `--settings`; re-pass them.
   - Codex **does** restore the sandbox, cwd and roots, and overrides must come before `resume`.
   - Re-pass approval flags for every harness on every turn.
6. **Concurrent resume of the same session is unsafe.** Claude documents message loss; use `--fork-session`, `codex exec fork` or `--fork`. Serialise turns per session in the TaskDO.
7. **Approval bypass has footguns.**
   - Claude refuses `--dangerously-skip-permissions` as root, so **run containers non-root**.
   - Gemini silently downgrades untrusted workspaces to `default`, which denies tools in headless. Use `--skip-trust`.
   - Cursor exits on an untrusted workspace without `--trust`.
   - Codex skips project config and MCP unless the project is trusted (`--trust`).
   - OpenCode's `--auto` still honours `deny`.
   - Team or admin policy can disable headless mode or Run Everything (Cursor), or enforce an auth type (Gemini).
8. **Project-level MCP and config from the repo can execute code.** Claude `-p` auto-loads `.mcp.json` without a prompt. Gemini and OpenCode read project configs. Gemini loads repo `.env` files. For untrusted repos use Claude `--bare --strict-mcp-config`, and inject Rakuen's context-plane MCP **from outside the repo** (`--mcp-config`, a user-scope config in the container's config dir, or `-c mcp_servers…` for Codex).
9. **Subscription auth in containers** (relevant to the plan's §14 Q4 and login rotation):
   - Claude: `setup-token` gives a one-year token. This is the best option.
   - Codex: copy `auth.json` and **write back the refreshed file**, since tokens refresh in place and go stale after about 8 days.
   - OpenCode: `auth export`/`import`.
   - Cursor: mount a login done elsewhere; the docs push API keys.
   - Gemini: consumer subscriptions are no longer served; use a paid key or Vertex.
   - **An API-key variable that's present silently overrides subscription auth** in Claude (`ANTHROPIC_API_KEY`) and Codex (`CODEX_API_KEY`). Scrub the environment per adapter.
10. **Auto-update and telemetry switches all differ.**
    - Claude: `DISABLE_AUTOUPDATER` + `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC`.
    - Cursor: hidden `--disable-auto-update`; **no telemetry switch**.
    - Grok Build: `--no-auto-update` / `GROK_DISABLE_AUTOUPDATER=1`; `DISABLE_TELEMETRY`.
    - Gemini: settings file only.
    - Codex: config only (`check_for_update_on_startup=false`, `[analytics] enabled=false`); no env var.
    - OpenCode: `OPENCODE_DISABLE_AUTOUPDATE`.
    - Pin versions in images either way. All five release weekly or faster.
11. **Config dirs and state to persist per worker:**
    - Claude: `CLAUDE_CONFIG_DIR` (with `.claude.json` inside).
    - Codex: `CODEX_HOME` (must already exist) and `CODEX_SQLITE_HOME` (keep off NFS).
    - Cursor: `CURSOR_CONFIG_DIR`.
    - Gemini: `GEMINI_CLI_HOME`.
    - OpenCode: XDG data and config dirs (SQLite).
    - Give each worker its own state volume to avoid SQLite lock contention.
12. **Non-TTY quirks.**
    - Cursor and Gemini switch to headless automatically when stdin or stdout isn't a TTY.
    - OpenCode and Codex read piped stdin as extra context, so pass `</dev/null`.
    - Claude caps stdin at 10 MB and may wait up to 10 min for background tasks after the turn.
    - Interactive pickers (bare `--resume`, `agent ls`, `auth login`) hang or fail without a TTY.
13. **Cost reporting:**
    - Only Claude (`total_cost_usd`, an estimate) and OpenCode (`step_finish.cost`) report dollars.
    - Codex, Cursor and Gemini report tokens only. Rakuen needs its own price table for those budgets.
14. **Docs are drifting.** Cursor docs redirect to Grok Build. The Gemini site changelog is stale (v0.64.0 vs v0.71.1). OpenCode's HTML and locale docs are still V1. Codex docs moved hosts. **Build the conformance suite against pinned binaries, not against docs.**

---

## 8. Status of the round-1 unverified claims (closed in r2, issue #45)

Status values: **Verified** (confirmed as stated), **Corrected** (round 1 was wrong or incomplete, and the body is now fixed), **Unverifiable** (no official source exists). Permalinks point at release tags. Cursor has no public repo, so "tarball" means the official `agent-cli-package.tar.gz` for `2026.11.30-6facbbb`.

| # | Harness | Claim | Status | Official source |
|---|---|---|---|---|
| C1 | Cursor | Extra stream-json types `thinking`, `usage`, `retry`, `connection`, `interaction_query`, and `system` subtypes | **Verified** (source-only) | tarball `./src/headless.ts` |
| C2 | Cursor | Hidden `--new-session-id <uuid>` and `--disable-auto-update` | **Verified** (source-only). The ID must be a UUIDv4 and can't be combined with `--resume`/`--continue` | tarball (`.hideHelp()` options) |
| C3 | Cursor | `AGENT_CLI_CREDENTIAL_STORE=file\|memory` | **Verified** (source-only) | tarball |
| C4 | Cursor | Auth precedence | **Corrected**: `--auth-token` → `CURSOR_AUTH_TOKEN` → `--api-key` → `GROK_BUILD_API_KEY` → `CURSOR_API_KEY` → stored login | tarball |
| C5 | Cursor | Telemetry switch | **Corrected**: none exists | tarball; [privacy](https://cursor.com/privacy) (updated 2026-11-06) |
| C6 | Cursor | Publish time of 2026.11.30 | **Unverifiable** as a changelog entry. The CDN object shows `Last-Modified: Mon, 30 Nov 2026 23:11:01 GMT` (Tue 1 Dec 10:11 AEDT) | `downloads.cursor.com/lab/2026.11.30-6facbbb/…` |
| G1 | Grok Build | `streaming-json` schema | **Verified** (docs + binary + live run), see §4 | [headless-scripting](https://docs.grok.com/build/cli/headless-scripting#output-formats) (2026-11-23) |
| A1 | Claude | `keep_alive` line schema | **Verified**: `{"type":"keep_alive"}` with an optional `startup_mark` | [CHANGELOG L178](https://github.com/anthropics/claude-code/blob/v2.1.333/CHANGELOG.md#L178); `sdk.d.ts` in `@anthropic-ai/claude-agent-sdk@0.3.333` |
| A2 | Claude | `CLAUDE_CODE_OAUTH_REFRESH_TOKEN` with `-p` | **Corrected**: it is documented only for `claude auth login`. `-p` and CI use `CLAUDE_CODE_OAUTH_TOKEN` | [env-vars](https://code.claude.com/docs/en/env-vars), [authentication](https://code.claude.com/docs/en/authentication) |
| A3 | Claude | `--allowedTools` syntax | **Corrected**: one comma-separated value. The cli-reference page is stale | [CHANGELOG L179](https://github.com/anthropics/claude-code/blob/v2.1.333/CHANGELOG.md#L179) |
| X1 | Codex | Base-URL env var | **Corrected**: config `openai_base_url` only. `OPENAI_BASE_URL` is read only by the network-proxy broker | [config_toml.rs#L449-L450](https://github.com/openai/codex/blob/rust-v0.172.0/codex-rs/config/src/config_toml.rs#L449-L450), [openai.rs#L14-L28](https://github.com/openai/codex/blob/rust-v0.172.0/codex-rs/network-proxy/src/credential_broker/providers/openai.rs#L14-L28) |
| X2 | Codex | Auto-update and telemetry env vars | **Verified**: none; config-only | [#L548-L551](https://github.com/openai/codex/blob/rust-v0.172.0/codex-rs/config/src/config_toml.rs#L548-L551), [#L556-L559](https://github.com/openai/codex/blob/rust-v0.172.0/codex-rs/config/src/config_toml.rs#L556-L559) |
| X3 | Codex | `exec --ask-for-approval` | **Corrected**: not accepted; exec hard-codes Never | [exec/src/lib.rs#L643-L647](https://github.com/openai/codex/blob/rust-v0.172.0/codex-rs/exec/src/lib.rs#L643-L647), [tui/src/cli.rs#L69-L71](https://github.com/openai/codex/blob/rust-v0.172.0/codex-rs/tui/src/cli.rs#L69-L71) |
| X4 | Codex | Default sandbox | **Corrected**: flag → config → `workspace-write` if the project has a trust decision → else `read-only` | [config_toml.rs#L913-L922](https://github.com/openai/codex/blob/rust-v0.172.0/codex-rs/config/src/config_toml.rs#L913-L922) |
| M1 | Gemini | `CI=true`/`GITHUB_ACTIONS=true` headless, `NO_BROWSER`, `GOOGLE_GENAI_USE_GCA`, `GEMINI_FORCE_FILE_STORAGE` | **Verified, but source-only** (not in docs) | [headless.ts#L22-L36](https://github.com/google-gemini/gemini-cli/blob/v0.71.1/packages/core/src/utils/headless.ts#L22-L36), [browser.ts#L22-L28](https://github.com/google-gemini/gemini-cli/blob/v0.71.1/packages/core/src/utils/browser.ts#L22-L28) |
| M2 | Gemini | `gemini trust` | **Corrected**: no such subcommand. Use `--skip-trust`, `GEMINI_CLI_TRUST_WORKSPACE`, or `/permissions trust` | [permissionsCommand.ts](https://github.com/google-gemini/gemini-cli/blob/v0.71.1/packages/cli/src/ui/commands/permissionsCommand.ts#L24-L27) |
| M3 | Gemini | Exit codes 41/44/52/54/55 | **Corrected**: 41/44/52 are documented; 54/55/130 are source-only | [troubleshooting](https://github.com/google-gemini/gemini-cli/blob/v0.71.1/docs/resources/troubleshooting.md#L152-L163), [errors.ts](https://github.com/google-gemini/gemini-cli/blob/v0.71.1/packages/core/src/utils/errors.ts#L81-L126) |
| M4 | Gemini | Session path | **Corrected**: `~/.gemini/tmp/<slug>/chats/session-<ts>-<id>.jsonl` | [storage.ts](https://github.com/google-gemini/gemini-cli/blob/v0.71.1/packages/core/src/config/storage.ts#L289-L300) |
| M5 | Gemini | Auto-update env var | **Verified**: none; `general.enableAutoUpdate` only | [handleAutoUpdate.ts](https://github.com/google-gemini/gemini-cli/blob/v0.71.1/packages/cli/src/utils/handleAutoUpdate.ts#L112-L118) |
| O1 | OpenCode | V2 env vars | **Verified/corrected**: `OPENCODE_DISABLE_AUTOUPDATE`, `OPENCODE_CONFIG_DIR`, `OPENCODE_CONFIG` and `OPENCODE_CONFIG_CONTENT` exist (source-only). `OPENCODE_PERMISSION` does **not** (stale V1 doc) | [updater.ts#L608-L614](https://github.com/anomalyco/opencode/blob/v2.4.3/packages/cli/src/services/updater.ts#L608-L614), [server-process.ts#L122-L133](https://github.com/anomalyco/opencode/blob/v2.4.3/packages/cli/src/server-process.ts#L122-L133) |
| O2 | OpenCode | Caller-chosen `--session` IDs | **Verified**: created if missing, must start with `ses`; generated IDs are `ses_` + 26 characters | [commands.ts#L432-L435](https://github.com/anomalyco/opencode/blob/v2.4.3/packages/cli/src/commands/commands.ts#L432-L435), [session-target.ts#L62-L72](https://github.com/anomalyco/opencode/blob/v2.4.3/packages/cli/src/session-target.ts#L62-L72) |
| O3 | OpenCode | Unattended ChatGPT OAuth | **Verified**: no TTY-less login. Only `auth export`/`import` works (and see §9) | [login.ts#L199-L204](https://github.com/anomalyco/opencode/blob/v2.4.3/packages/cli/src/commands/handlers/auth/login.ts#L199-L204) |

Still open: Cursor publish time (C6). Also, a full V2 OpenCode env-var catalogue doesn't exist in the docs. The source list above is what exists at v2.4.3.

---

## 9. Subscription (non-API-key) auth for automated headless runs: ToS

> **This is not legal advice.** It is an engineer's reading of vendor text fetched on **2026-12-01** (AEDT). Quotes are verbatim. "Says" is the text; "Reading" is interpretation. Where a clause and a product doc disagree, the disagreement is flagged rather than resolved. If the answer matters commercially, ask counsel or the vendor.

Question: may a **personal/team subscription login** (not an API key) drive the vendor's CLI **unattended on the user's own machine**, e.g. a nightly self-hosted CI job or Rakuen workers in Docker?

### 9.1 Verdict table

| Vendor / path | Verdict | Says (key text) | Main ambiguity |
|---|---|---|---|
| **Anthropic**: unmodified `claude -p` + own `CLAUDE_CODE_OAUTH_TOKEN` | **Documented and allowed, with caveats** | Docs: setup-token is for "CI pipelines and scripts where browser login isn't available". Consumer ToS bans bots "Except when … via an Anthropic API Key or where we otherwise explicitly permit it". | The ToS automation ban vs the docs; limits "assume ordinary, individual usage". `--bare` ignores the token. |
| **Anthropic** token inside a third-party harness (OpenCode, etc.) | **Not permitted** | "does not permit third-party developers … to route requests through Free, Pro, Max, or Ultra plan credentials"; AUP: no "services that route requests through consumer subscriptions" | Only Claude Code itself may hold the login. OpenCode's Claude Agent shells out to the unmodified binary, which sits closer to the allowed case. That fits Rakuen if Rakuen does **not** store or intermediate the token, but no official text covers it. |
| **OpenAI**: `codex exec` + ChatGPT `auth.json` (Plus/Pro/Business) | **Documented as "advanced"; API key recommended** | "The right way to authenticate automation is with an API key." Advanced path: trusted private runners, "one auth.json per runner or per serialized workflow stream", no public repos | The ToU "programmatically extract data or Output" clause vs official CLI automation. No parallel fan-out on one `auth.json`. |
| **OpenAI** ChatGPT plan via **OpenCode** (Sign in with ChatGPT) | **High-risk / unclear** | SIWC Terms: token storage "local and under the user's control, not in a remote or managed environment"; "Obtain express consent before background use" | The SIWC VM-transfer guide vs "not remote/managed". OpenCode is not on the partner list. |
| **Cursor Agent CLI** `agent -p` + personal `CURSOR_API_KEY` (subscription-backed) | **Docs endorse it; the AUP literally forbids it** | Docs: a personal key is for "Your own scripts, the legacy Cursor CLI … and the SDK", and the legacy CLI docs say to use an API key for CI. AUP: "Accessing the Service through automated or non-human means, whether through a bot, script, or otherwise" (no "unauthorized") | **The strongest docs/AUP conflict in the set.** The AUP says it controls on acceptable use. |
| **Grok Build TUI** `grok -p` + SuperGrok/X Subscription login | **Not the documented CI path** | Docs table: "CI and scripts → API key `XAI_API_KEY`"; device-code is for "SSH sessions, containers, headless hosts". AUP bans "unauthorized automated or non-human means" | A self-hosted runner is both "CI" and "a container". `XAI_API_KEY` is separate PAYG billing. |
| **Gemini CLI** + Google AI Pro/Ultra | **Closed path** (consumer service ended 2026-06-18) | Blog: Gemini CLI "will stop serving requests for Google AI Pro and Ultra". ToS: using Gemini CLI OAuth via third-party tools "is a violation" | Code Assist Standard/Enterprise cached OAuth still works headless, but docs recommend an API key or Vertex for headless. |
| **Antigravity CLI** `agy -p` + consumer plan | **Allowed for direct scripts and CI; not inside third-party wrappers** | FAQ: "`agy -p` is intended for direct scripting and CI workflows. Wrapping `agy` inside third-party coding agents or applications, or automating account rotation, is not supported under consumer plans." | **Rakuen *is* a wrapper**, so this reads as not supported on consumer plans; use `GEMINI_API_KEY`/ADC. |
| **OpenCode** with Go / Console key (`oc_sk_`) | **Documented for CI** | Docs: service accounts "Best for: CI, shared machines, and integrations". ToS bans "processes that run or are activated while you are not logged into the Services" | It's unclear whether a self-hosted CLI calling Go inference counts as "the Services" for that clause. |
| **GitHub Copilot** via OpenCode device OAuth | **Unclear: not forbidden, not endorsed** | GitHub ToS: "a single login may not be shared by multiple people"; "You may not share API tokens to exceed GitHub's rate limitations." The CI docs cover `@github/copilot` CLI tokens only | Billing docs say third-party coding agents consume AI credits. That's a billing statement, not a licence. |

### 9.2 Clauses (verbatim, with link and date)

**Anthropic**
- [Consumer Terms](https://www.anthropic.com/legal/consumer-terms) (effective **8 Oct 2025**; they govern Free, Pro, Max and Ultra): "You may not access or use … 7) Except when you are accessing our Services via an Anthropic API Key or where we otherwise explicitly permit it, to access the Services through automated or non-human means, whether through a bot, script, or otherwise." Also: "You may not share your Account login information … You also may not make your Account available to anyone else."
- [Claude Code legal and compliance](https://code.claude.com/docs/en/legal-and-compliance) (no date on the page; fetched 2026-12-01). Commercial Terms apply to Team, Enterprise and API users; Consumer Terms to Free, Pro, Max and Ultra.
  - "Advertised usage limits for Pro, Max, and Ultra plans assume ordinary, individual usage of Claude Code and the Agent SDK."
  - "OAuth authentication is intended exclusively for purchasers of Claude Free, Pro, Max, Ultra, Team, and Enterprise subscription plans and is designed to support ordinary use of Claude Code and other native Anthropic applications."
  - "Anthropic does not permit third-party developers to offer Claude.ai login into their own applications, or to route requests through Free, Pro, Max, or Ultra plan credentials on behalf of their users. Moreover, developers may not collect, store, or intermediate Claude.ai credentials or session tokens."
  - "Nor does it prevent an end user from signing in to the unmodified Claude Code binary with their own Claude subscription."
- [Usage Policy](https://www.anthropic.com/legal/aup) (effective **12 Nov 2026**): "Resell, proxy, or otherwise provide access to Claude through unauthorized means, including services that route requests through consumer subscriptions or misrepresent the product or client being used."
- [Authentication docs](https://code.claude.com/docs/en/authentication) (fetched 2026-12-01):
  - "For CI pipelines, scripts, or other environments where interactive browser login isn't available, generate a one-year OAuth token with `claude setup-token`."
  - "Bare mode does not read `CLAUDE_CODE_OAUTH_TOKEN`."
- [GitHub Actions docs](https://code.claude.com/docs/en/github-actions): for a secret shared across repositories, "authenticate with an API key … since an OAuth token is tied to the subscription of the person who ran `claude setup-token`."
- [Agent SDK and plan help article](https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan) (dated **30 Oct 2026**): "when you're signed in with your Claude plan, the Claude Agent SDK and `claude -p` still draw from your subscription limits."

**OpenAI**
- [Terms of Use](https://openai.com/policies/terms-of-use/) (effective **1 Jan 2026**; they govern Plus and Pro). Prohibited: "Automatically or programmatically extract data or Output"; "circumvent any rate limits or restrictions"; "You may not share your account credentials or make your account available to anyone else."
- [Services Agreement](https://openai.com/policies/services-agreement/) (effective 1 Jan 2026; governs Business, Enterprise and API): "Customer will not share Account access credentials or individual login credentials between multiple users"; "(i) violate or circumvent Usage Limits."
- [Codex CI/CD auth](https://learn.chatgpt.com/docs/auth/ci-cd-auth) (fetched 2026-12-01):
  - "The right way to authenticate automation is with an API key. Use this guide only if you specifically need to run the workflow as your Codex account."
  - "This is an advanced workflow for enterprise and other trusted private automation."
  - "Do not use this workflow for public or open-source repositories."
  - "Use one auth.json per runner or per serialized workflow stream. Do not share the same file across concurrent jobs or multiple machines."
- [Access tokens](https://learn.chatgpt.com/docs/enterprise/access-tokens): `CODEX_ACCESS_TOKEN` is "currently supported for ChatGPT Business and Enterprise workspaces". There is none for Plus or Pro.
- [Sign in with ChatGPT Terms](https://openai.com/policies/sign-in-with-chatgpt-terms/) (effective **4 Nov 2026**; applies to OpenCode's ChatGPT login):
  - "Any persistent storage of Authentication Tokens must be local and under the user's control, not in a remote or managed environment."
  - "Requests must originate from the user's local runtime or a remote runtime only that user controls."
  - "Obtain express consent before background use."
  - Users must not be enabled to rotate accounts or bypass usage limits.

**Cursor / Grok Build / xAI**
- [Cursor AUP](https://cursor.com/acceptable-use-policy) (last updated **11 Aug 2026**):
  - It applies "regardless of subscription tier or how the Service is accessed".
  - Prohibited: "Accessing the Service through automated or non-human means, whether through a bot, script, or otherwise."
  - Prohibited: "Manipulating, circumventing, or interfering with Anysphere's subscription, billing, or usage-metering systems, including through direct or automated means."
  - "In the event of a conflict between this AUP and your Agreement, this AUP controls with respect to acceptable use."
- [Cursor ToS](https://cursor.com/terms-of-service) (last updated 3 Sep 2026) and [MSA](https://cursor.com/terms/msa) (12 Oct 2026): "ensuring any Authorized User's login is not shared by multiple people."
- Cursor CLI docs:
  - Legacy auth page, `cursor.com/docs/cli/reference/authentication`: "For automation, scripts, or CI environments, use API key authentication." It is quoted from the legacy content Grok retrieved. **The URL now 308-redirects** to [docs.grok.com/build/enterprise#authentication](https://docs.grok.com/build/enterprise#authentication).
  - Live [API keys](https://docs.grok.com/build/agents-window/security/api-keys) page (last updated **30 Nov 2026**, spot-checked): a personal key is for "Your own scripts, the legacy Cursor CLI (`cursor-agent`), and the SDK", and "This key does not authenticate the Grok Build Terminal UI (`grok`)".
  - [Service accounts](https://docs.grok.com/build/agents-window/account/enterprise/service-accounts) (Enterprise; the cursor.com URL 308-redirects here) are the recommended CI and cron credential.
- [SpaceXSI AUP](https://spacexsi.com/legal/acceptable-use-policy) (effective **14 Aug 2026**): "Accessing the Services through unauthorized automated or non-human means, whether through a bot, script, or otherwise." [Consumer ToS](https://spacexsi.com/legal/terms-of-service) (27 Oct 2026): "You may not share your account credentials or make your account available to anyone else."
- [Grok Build overview](https://docs.grok.com/build/overview) (last updated **23 Nov 2026**): sign-in table row "CI and scripts | API key | `export XAI_API_KEY=…`". [Enterprise](https://docs.grok.com/build/enterprise): device code is for "SSH sessions, containers, headless hosts"; the API key is for "Scripts, CI/CD, headless automation". [Accounts FAQ](https://docs.grok.com/console/faq/accounts): "the billing is separate for Grok and Grok API."

**Google**
- [Gemini CLI ToS & privacy](https://geminicli.com/docs/resources/tos-privacy/) (last updated **10 Apr 2026**): "Directly accessing the services powering Gemini CLI … using third-party software, tools, or services (for example, using OpenClaw with Gemini CLI OAuth) is a violation of applicable terms and policies. Such actions may be grounds for suspension or termination of your account."
- [Transition blog](https://developers.googleblog.com/an-important-update-transitioning-gemini-cli-to-antigravity-cli/) (**19 May 2026**): "On June 18, 2026, Gemini CLI and Gemini Code Assist IDE extensions will stop serving requests for Google AI Pro and Ultra …"
- [Gemini CLI auth](https://geminicli.com/docs/get-started/authentication/) (18 Sep 2026): "Headless mode | Use Gemini API Key or Vertex AI."
- [Antigravity FAQ](https://antigravity.google/docs/faq) (fetched 2026-12-01; no date):
  - "Antigravity CLI headless mode (agy -p) is intended for direct scripting and CI workflows. Wrapping agy inside third-party coding agents or applications, or automating account rotation, is not supported under consumer plans."
  - The FAQ also has the question: "Why can't I use third-party software (such as Claude Code, OpenClaw, or OpenCode) with my Antigravity login?"
- [Gemini API terms](https://ai.google.dev/gemini-api/terms) (effective 23 Mar 2026): "for professional or business purposes, not for consumer use."

**OpenCode and providers**
- [OpenCode Terms of Use](https://opencode.ai/legal/terms-of-service) (effective **25 Nov 2026**):
  - The hosted Services must be for "your own internal use".
  - Prohibited: "any processes that run or are activated while you are not logged into the Services".
  - Prohibited: "uses multiple accounts to circumvent usage limits".
  - The OSS CLI itself is governed by its open-source licence.
- [OpenCode Console API](https://opencode.ai/docs/console/api): service accounts "Best for: CI, shared machines, and integrations". [CLI docs](https://opencode.ai/docs/cli): "In CI, pass a provider API key as a secret and use standalone mode."
- [OpenCode Go](https://opencode.ai/docs/console/go): the client should "Identify itself with its own user agent" and "Send a stable session ID in `x-opencode-session`".
- [GitHub ToS](https://docs.github.com/en/site-policy/github-terms/github-terms-of-service) (effective 27 Apr 2026): "a single login may not be shared by multiple people"; "You may not share API tokens to exceed GitHub's rate limitations." Machine accounts are allowed for automated tasks.

### 9.3 Reading for Rakuen (interpretation)
- **Safest across all vendors: API keys** (or Enterprise service accounts / `CODEX_ACCESS_TOKEN`). Every vendor documents an API key as the CI credential.
- **Subscription login is defensible only when** the vendor's own unmodified CLI runs on the user's own machine, with the user's own login. It needs one serialized stream per credential, and a private repo.
  - **Claude:** this is explicitly documented.
  - **Codex:** documented as "advanced".
  - **Antigravity:** documented for "direct scripting and CI", but not inside a wrapper.
- **Rakuen fan-out** (many concurrent containers on one personal login) is the highest-risk pattern everywhere. Each vendor's text cuts against it:
  - Codex: "Do not share … across concurrent jobs".
  - Claude: "ordinary, individual usage".
  - SIWC: no "splitting usage, rotating accounts".
  - Cursor: the AUP's metering clause.
  - Antigravity: "Wrapping agy inside third-party … applications".
- **Never** give a Claude or ChatGPT subscription token to a non-vendor client: OpenCode providers, a Rakuen-side proxy, or a token store Rakuen manages. Pass the credential through to the vendor binary's environment only.

---

## 10. Quotas and rate limits relevant to a nightly run

All figures are from official pages fetched 2026-12-01. Subscription limits are **usage-weighted and not fixed message counts** unless stated. Check in-product usage pages (Settings → Usage) for live numbers.

### 10.1 Subscription plans

| Vendor | Plan (price/mo) | 5-hour window | Weekly / monthly | Notes |
|---|---|---|---|---|
| Anthropic ([pricing](https://claude.com/pricing), [limits](https://support.claude.com/en/articles/11647753-how-do-usage-and-length-limits-work)) | Pro $20 · Max $100 · Ultra $200 · Team Standard $25/seat · Team Premium $125/seat | Pro 1×, Max 5×, **Ultra: no 5-hour limit** (verified accounts) | Pro 1×, Max 5×, Ultra 10× Pro. Weekly reset at a fixed per-account time | The window starts at the first message. One pool is shared across claude.ai, Desktop and Claude Code. Signed-in `-p` uses the plan, **not** the bundled API credits (Max $100, Ultra $200 per month). Extra usage is billed at API rates. |
| OpenAI ([help 20001625](https://help.openai.com/en/articles/20001625-understanding-chatgpt-and-codex-usage-limits), [pricing](https://learn.chatgpt.com/docs/pricing)) | Go $8 · Plus $20 · Pro $100/$200/$500 · Business | Plus and Standard Business: yes. **Pro: none currently.** Business Premium: none | Weekly on all plans | **From December 2026, ChatGPT and Codex share one allowance.** Plus estimates per 5 hours (local): GPT-6.2 Astra 6–50, GPT-6.1 Sol 15–160, GPT-6 Luna 350–3,000 messages. Fast mode costs 2–2.5×. Support won't reset limits. |
| Cursor / Grok Build ([pricing](https://docs.grok.com/build/agents-window/help/account-and-billing/pricing), [usage](https://docs.grok.com/build/agents-window/help/models-and-usage/usage-limits), updated 23 Nov 2026) | Plus $8 · Premium $30 · Super $100 · Ultra $200 · Teams $30/$100/$200 per seat | **None published** | **One weekly pool** for first-party models (Grok 4.5–4.7, Composer 2.5), shared with Grok apps. Legacy plans reset monthly | Pool sizes are given only as multiples: Plus = base, Premium 4×, Super 15×, Ultra 50×. Third-party models use prepaid credit at list price (Premium and up). The Cloud Agents API allows `POST /v1/agents` 100/min and 1,000/hour. |
| Google Gemini CLI ([quotas](https://geminicli.com/docs/resources/quota-and-pricing/), 18 Jun 2026; [Cloud](https://cloud.google.com/gemini/docs/quotas)) | Code Assist Standard / Enterprise | n/a | **Requests per user per day:** Standard 1,500; Enterprise 2,000. Free API key: 250. (AI Pro 1,500 and Ultra 2,000 are listed but no longer served) | Cloud also lists a per-user limit of 2 RPS. One prompt can be many requests. |
| Google Antigravity ([plans](https://antigravity.google/docs/plans/)) | AI Pro · AI Ultra · Free/Plus | Pro and Ultra "refreshed every five hours" | A weekly limit on all plans | **No numbers published.** Overage is paid in AI credits (opt-in). |
| OpenCode Go ([docs](https://opencode.ai/docs/console/go), [console](https://opencode.ai/console/go)) | Go $10 · Go Plus $40 · Go Teams $20/member | **20% of the monthly allowance** per 5-hour window, starting at first use | Weekly cap = 50% of monthly, resets **Monday 00:00 UTC** (Mon 11:00 AEDT). Monthly resets with billing | Monthly dollar caps per model (e.g. most $15 on Go / $60 on Go Plus). Meter: `GET /inference/go/v1/usage`. |
| GitHub Copilot ([billing](https://docs.github.com/en/copilot/concepts/billing-and-usage/individuals/billing)) | Pro $10 · Pro+ $39 · Max $100 | none | Monthly AI credits: 1,500 / 7,000 / 20,000 (1 credit = $0.01). Reset **1st of the month 00:00 UTC** | Third-party coding agents and the CLI consume credits. |

### 10.2 API-key rate tiers (pay-as-you-go)

| Vendor | Tiers (qualifier → monthly cap) | Per-model limits (examples) | Reset / notes |
|---|---|---|---|
| Anthropic ([rate limits](https://platform.claude.com/docs/en/api/rate-limits)) | Start $500 · Build $1,000 · Scale $200,000 · Custom uncapped | Opus/Sonnet/Haiku 5.5: 4,000 RPM, 2M ITPM, 400k OTPM. Older 4.x/5: 1,000 RPM | Token bucket, and ramp limits (429 `ramp_limit_exceeded`). Cache reads don't count toward ITPM. At the spend cap, usage pauses until 00:00 UTC on the 1st. |
| OpenAI ([rate limits](https://developers.openai.com/api/docs/guides/rate-limits)) | Free $100 · Build ($5 paid) $500 · Launch ($100) $5,000 · Grow ($500) $200,000 | Build: 5,000 RPM / 1M TPM (Astra/Sol/Terra). Launch: 10k / 4M. Grow: 15k / 40M | Limits apply per organization and project. Codex with an API key uses API pricing, not the plan. |
| xAI ([rate limits](https://docs.x.ai/developers/rate-limits), 24 Nov 2026) | Cumulative spend since 1 Jan 2026: T0 $0 · T1 $50 · T2 $250 · T3 $1,000 · T4 $5,000. **Tiers never downgrade** | grok-4.5/4.6/4.7: 150 / 172 / 208 / 312 / 500 RPS and 50M / 53M / 60M / 74M / 100M TPM (T0 → T4) | RPS = RPM/48 (minimum 2). TPM includes cached and reasoning tokens. |
| Google Gemini API ([rate limits](https://ai.google.dev/gemini-api/docs/rate-limits)) | Free · Tier 1 (billing linked) cap $250 · Tier 2 ($100 paid + 3 days) $2,000 · Tier 3 ($1,000 + 30 days) $20k–$100k+ | Per-model RPM/TPM/RPD for coding models are **only shown in the AI Studio dashboard** | Limits are **per project**. RPD resets at **midnight Pacific** (19:00 AEDT in December). Rolling 10-minute spend limits: T1 $10, T2/T3 $200. |
| OpenCode Console ([billing](https://opencode.ai/docs/console/billing)) | Prepaid credits, plus a 4.6% + $0.31 fee | No RPM/TPM tables published | HTTP 402 at zero balance. |

**Nightly-run implications**
- A single long agent run can use up a whole 5-hour window: Claude Pro/Max, ChatGPT Plus, OpenCode Go (20% of the month). On those plans, keep subscription-backed jobs **serialized** and schedule them **away from interactive use**, because the pool is shared.
- Weekly resets are per-account (Claude) or fixed (OpenCode: Monday 00:00 UTC). For Rakuen's budget guard, read the live meter where one exists (OpenCode usage endpoint) rather than hard-coding numbers.
- Only API keys give published, predictable RPM/TPM. Subscription plans publish multiples or estimates.
