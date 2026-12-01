# Rakuen harness CLI matrix: running five agent CLIs headless in Docker

*Prepared for Rakuen (https://github.com/cobeo2004/rakuen), Tue 1 Dec 2026, around 12:30 AEDT. All sources were accessed on **2026-12-01**. Context: orchestrator-plan.md §0.1 D3 (all five harnesses in the MVP) and §10 (harness adapters).*

**How this was made**
- One Grok CLI research pass per harness (`grok 1.0.96`, `-m grok-4.6 --reasoning-effort xhigh`, live web search), run in parallel. All five finished with exit 0.
- Grok read official docs, official GitHub source at release tags, and the npm registry. For Cursor it also read the official binary, because most Cursor docs now redirect (see §4).
- I then spot-checked the main claims myself. I used WebFetch or curl on the official pages, the npm registry for every version, the 308 redirects, and `--help` from the official Cursor binary.
- The raw per-harness reports, with many more citations, are in `/workspace/research/harness-runs/{claude,codex,cursor,gemini,opencode}.md`.
- Labels used below:
  - **Spot-checked**: I re-confirmed it myself this session.
  - **Source-only**: it appears in official source or the binary but not on a docs page.
  - **UNVERIFIED**: neither Grok nor I could confirm it on an official page.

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
| Disable telemetry | `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1` (or `DISABLE_TELEMETRY`) | Config `[analytics] enabled=false` (no variable) | No documented switch | Off by default (`GEMINI_TELEMETRY_ENABLED=false`) | Opt-in OTLP; leave `OTEL_EXPORTER_OTLP_ENDPOINT` unset |
| Workspace trust in headless | `-p` skips trust dialogs (and auto-loads the project `.mcp.json`) | `--trust` needed for project config and MCP; `--skip-git-repo-check` outside git | `--trust` (otherwise print mode exits on an untrusted workspace) | `--skip-trust` / `GEMINI_CLI_TRUST_WORKSPACE=true` (untrusted forces `default` mode, so tools are denied) | Not applicable |

---

## 2. Claude Code (`claude`) — v2.1.333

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
- Changelog for 2.1.333: give `--allowedTools` a **single** comma-separated value (`"Read,Edit,Bash"`). Some multi-value forms now stop the launch. Older doc examples still show space-separated values.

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
- Changelog 2.1.333 says stream-json adds `keep_alive` lines. Their schema is **UNVERIFIED**, so the parser should ignore unknown `type` values.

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
- Credentials are stored in `~/.claude/.credentials.json` (0600) on Linux. `CLAUDE_CODE_OAUTH_REFRESH_TOKEN` and `CLAUDE_CODE_OAUTH_SCOPES` exist for browserless `claude auth login`. Whether they work with plain `-p` is **UNVERIFIED**.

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
  - Exec forces the approval policy to `never`. `--ask-for-approval` is an interactive-only flag, though one docs table still shows it in a CI recipe.
- **Project `.codex/config.toml` and project MCP servers only load for trusted projects.** Pass `--trust` to persist trust. An MCP server with `required = true` that fails to start aborts the exec.
- Sandbox default conflict: the docs say "read-only by default", but the flag table says "defaults to configuration". In source, a user `sandbox_mode` config wins. **Always pass `--sandbox` explicitly.**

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
- Base URL: **there is no documented base-URL variable**. Use config `openai_base_url` or `-c openai_base_url=…`; a project config can't set it.
- Telemetry and updates: analytics is off only through config `[analytics] enabled=false`. No auto-update variable is documented (UNVERIFIED), so pin the image.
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
- The binary also emits `thinking`, `usage`, `retry`, `connection` and `interaction_query` types (source-only), even though the docs say thinking is suppressed.
- Token `usage{inputTokens,outputTokens,cacheReadTokens,cacheWriteTokens}` may appear on `result` (source-only). **There's no cost field.**
- **On failure: non-zero exit, error text on stderr, and possibly no `result` line.**

**3. Sessions**
- `--resume=<uuid>`, `--continue` (= `--resume=-1`, latest for this cwd), `--resume=-N`.
- A bare `--resume` opens a TTY picker, so don't use it headless.
- `agent create-chat` prints a new chat ID.
- A hidden `--new-session-id <uuid>` pre-assigns the ID (source-only).
- The ID is `session_id` on any event.
- Storage: `<configDir>/chats/<md5(cwd)>/<uuid>/store.db` (source-only). This is cwd-scoped, so **resume from the same container path**.

**4. MCP**
- Format: `{"mcpServers":{"name":{"command","args","env","envFile"} | {"url","headers"}}}`, with `${env:NAME}` interpolation.
- Files: `<project>/.cursor/mcp.json` and `~/.cursor/mcp.json`. Project wins, then global, then nested parent directories.
- CLI: `agent mcp list|list-tools|login|enable|disable`. **There is no `add` or `remove`; write the JSON file.**
- Use `--approve-mcps` (or `--force`) headless.
- Permissions file: `~/.cursor/cli-config.json` / `.cursor/cli.json`, with tokens `Shell()`, `Read()`, `Write()`, `WebFetch()`, `Mcp(server:tool)`.

**5. Auth**
- Precedence (source-only): `--auth-token` / `CURSOR_AUTH_TOKEN` → `--api-key` / `GROK_BUILD_API_KEY` → `CURSOR_API_KEY` → stored `agent login`.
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
- Updates and telemetry: the CLI **auto-updates by default**. Pass the hidden `--disable-auto-update` (source-only) and pin the install. No telemetry variable is documented.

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

The `streaming-json` event schema was **not researched**, so don't assume it matches Cursor's `stream-json`.

---

## 5. Gemini CLI (`gemini`) — v0.71.1

Main sources: [headless](https://geminicli.com/docs/cli/headless/) (spot-checked; last updated 10 Mar 2026), [cli-reference](https://geminicli.com/docs/cli/cli-reference/), [configuration](https://geminicli.com/docs/reference/configuration/) (spot-checked; 15 Oct 2026), [session-management](https://geminicli.com/docs/cli/session-management/), [mcp-server](https://geminicli.com/docs/tools/mcp-server/), [authentication](https://geminicli.com/docs/get-started/authentication/), [policy-engine](https://geminicli.com/docs/reference/policy-engine/). Source: [google-gemini/gemini-cli @ v0.71.1](https://github.com/google-gemini/gemini-cli/tree/v0.71.1) (`packages/core/src/output/types.ts`, `packages/cli/src/config/config.ts`). [npm](https://registry.npmjs.org/@google/gemini-cli/latest) 0.71.1 spot-checked; the site changelog is stale (it still says v0.64.0). Product status is in §0.

**1. Headless and permission flags**
- Triggers: `-p/--prompt "<text>"` forces headless, and so does a non-TTY. In source, `CI=true` and `GITHUB_ACTIONS=true` do too.
- There's **no `--print` and no `--continue`**.
- Other flags: `-o/--output-format text|json|stream-json`, `-m/--model`, `-s/--sandbox`, `--allowed-mcp-server-names`, `--policy`.
- Approval:
  - `--approval-mode default|auto_edit|yolo|plan` (spot-checked).
  - `-y/--yolo` is deprecated and **can't be combined** with `--approval-mode`.
  - YOLO **can't be set as the default in settings**; it's command-line only.
- In headless, an `ask_user` policy decision becomes **deny**.
- **Untrusted workspaces force `default` mode**, so pass `--skip-trust` or `GEMINI_CLI_TRUST_WORKSPACE=true` (spot-checked).
- Exit codes:
  - Documented: 0, 1, 42 (input), 53 (turn limit).
  - In source: also 41 (auth), 44 (sandbox), 52 (config), 54 (tool), 55 (untrusted workspace), 130 (cancelled).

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
  - Source: a short project slug from `~/.gemini/projects.json`, with `.jsonl` files.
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
- ChatGPT Plus/Pro OAuth is TUI/browser-oriented. Running it unattended without `auth import` is **UNVERIFIED**.

**6. Docker environment variables**
- Auth: provider keys such as `ANTHROPIC_API_KEY`. Names come from each provider's `env` list; there's no single documented catalogue for V2.
- Base URL: config `providers.<id>.settings.baseURL`.
- Config and data dirs: `XDG_CONFIG_HOME`, `XDG_DATA_HOME`, `XDG_STATE_HOME`, `OPENCODE_CONFIG_DIR` (source-only), `OPENCODE_DB`.
- Server password: `OPENCODE_PASSWORD` (`OPENCODE_SERVER_PASSWORD` is the legacy name).
- Auto-update: `OPENCODE_DISABLE_AUTOUPDATE=true` (implemented in V2 source; documented only for V1), or global config `"update":"disable"`.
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
The `ses_<custom>` form relies on "create it if missing". Validating the format of a caller-chosen ID is **UNVERIFIED**; test it in the conformance suite.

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
    - Cursor: hidden `--disable-auto-update`.
    - Gemini: settings file only.
    - Codex: none; pin the image.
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

## 8. Unverified or conflicting claims (summary)

- **Cursor**:
  - The event schema came from legacy docs and the binary, because the docs now redirect.
  - The `thinking`, `usage` and `retry` event types, `--new-session-id`, `--disable-auto-update`, `AGENT_CLI_CREDENTIAL_STORE` and the auth precedence are all source-only.
  - No telemetry switch was found.
  - The exact publish time of 2026.11.30 is unknown.
- **Claude**: the `keep_alive` line schema; whether `CLAUDE_CODE_OAUTH_REFRESH_TOKEN` works with plain `-p`; the `--allowedTools` multi-value syntax (docs and changelog conflict).
- **Codex**: no documented base-URL variable (config only); no auto-update or telemetry variable; whether `exec` accepts `--ask-for-approval`; the default sandbox (docs vs source).
- **Gemini**: `GOOGLE_GENAI_USE_GCA`, `NO_BROWSER`, `GEMINI_FORCE_FILE_STORAGE` and the CI headless trigger are source-only. `gemini trust` is mentioned in the docs but no such subcommand exists. Exit codes 41/44/52/54/55 are source-only. The session path differs between docs and source.
- **OpenCode**: there's no full env var catalogue for V2. `OPENCODE_DISABLE_AUTOUPDATE` and `OPENCODE_CONFIG_DIR` are source-only for V2. Validation of caller-chosen `ses_` IDs is unknown. Unattended ChatGPT OAuth isn't documented.
- **Grok Build TUI** (Cursor's successor): its `streaming-json` schema was not researched.
