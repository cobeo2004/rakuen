# Harness adapters

One `HarnessAdapter` in core. Six packages under `packages/adapters/`.

| Package            | Id            | Today                                                                                                                                                           |
| ------------------ | ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `adapter-claude`   | `claude-code` | Throws. Manager, steer, resume, MCP. CLI will be `claude -p --session-id` / `--resume`, stream-json.                                                            |
| `adapter-codex`    | `codex`       | Throws. Manager. CLI will be `codex exec`. `exec` has no `-a` / `--ask-for-approval`; that flag is TUI-only. Steering is the app-server path, not guessed here. |
| `adapter-cursor`   | `cursor`      | Throws. No `steer`. Not a manager. Auth checks `GROK_BUILD_API_KEY` before `CURSOR_API_KEY`. The key stays in the workspace, not the image.                     |
| `adapter-gemini`   | `gemini`      | Throws. Not a manager. CLI will be `gemini -p --output-format stream-json`.                                                                                     |
| `adapter-opencode` | `opencode`    | Throws. Not a manager. API-key login only.                                                                                                                      |
| `adapter-fake`     | `fake`        | Runs in process. Start, resume, empty output, interrupt, and zero-cost usage on failure.                                                                        |

Capability flags come from `HARNESS_CAPABILITIES`. Tests lock each real adapter to that matrix. Resume on Gemini and OpenCode is the conformance requirement, not a claim that the CLI flag has been verified. That verification is backlog B-03.

The command-level source is the [CLI matrix](../harnesses/cli-matrix.md). Where credentials stay, and how `rakuen doctor` and `rakuen login` probe them, is the approved [auth design](../harnesses/auth.md). Adapters follow these rules from the matrix:

- Run the workspace container as a non-root user. Claude refuses `--dangerously-skip-permissions` when the process is root.
- Scrub API-key environment variables per harness before a subscription turn. If `ANTHROPIC_API_KEY` or `CODEX_API_KEY` is set, Claude and Codex silently use the key and ignore the subscription login.
- There is no shared final event. Claude and Cursor emit `result` (Cursor may emit nothing on failure). Gemini's `result` has no session id. Codex ends on `turn.completed` or `turn.failed`. OpenCode has no result event. The adapter decides success from the exit code, stderr, and the stream together.
- Resume with an explicit session id, and keep the worktree path the same between turns. Do not resume with "latest" or `--continue`.

Cursor's binary is `agent` (also `cursor-agent`). As of 30 Nov 2026 that CLI is also called Grok Build; `agent -p` still runs. Checked auth order is `--auth-token`, then `CURSOR_AUTH_TOKEN`, then `--api-key`, then `GROK_BUILD_API_KEY`, then `CURSOR_API_KEY`, then a stored `agent login`. Gemini in a container is a paid API key or Vertex, not a consumer subscription.

Claude `-p` and CI use `CLAUDE_CODE_OAUTH_TOKEN` from `claude setup-token`. `CLAUDE_CODE_OAUTH_REFRESH_TOKEN` is documented only for `claude auth login`. `--bare` does not read the OAuth token. `codex exec` hard-codes approval to never, so do not pass `-a`. OpenCode V2 has no `OPENCODE_PERMISSION`; put permissions in config. The V1 doc that names that variable is stale.

CI does not call the real CLIs. See ADR 0003.
