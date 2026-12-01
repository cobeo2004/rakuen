# Harness adapters

One `HarnessAdapter` in core. Six packages under `packages/adapters/`.

| Package            | Id            | Today                                                                                                |
| ------------------ | ------------- | ---------------------------------------------------------------------------------------------------- |
| `adapter-claude`   | `claude-code` | Throws. Manager, steer, resume, MCP. CLI will be `claude -p --session-id` / `--resume`, stream-json. |
| `adapter-codex`    | `codex`       | Throws. Manager. CLI will be `codex exec`. Steering is the app-server path, not guessed here.        |
| `adapter-cursor`   | `cursor`      | Throws. No `steer`. Not a manager. Needs `CURSOR_API_KEY` in the workspace, not in the image.        |
| `adapter-gemini`   | `gemini`      | Throws. Not a manager. CLI will be `gemini -p --output-format stream-json`.                          |
| `adapter-opencode` | `opencode`    | Throws. Not a manager. API-key login only.                                                           |
| `adapter-fake`     | `fake`        | Runs in process. Start, resume, empty output, interrupt, and zero-cost usage on failure.             |

Capability flags come from `HARNESS_CAPABILITIES`. Tests lock each real adapter to that matrix. Resume on Gemini and OpenCode is the conformance requirement, not a claim that the CLI flag has been verified. That verification is backlog B-03.

CI does not call the real CLIs. See ADR 0003.
