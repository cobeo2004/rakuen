# ADR 0003: All five harnesses are in the MVP

## Status

Accepted — 1 Dec 2026

## Context

An earlier draft of the plan shipped two harnesses (Claude Code and Codex) and left the rest for later. The harnesses we actually need to run are Claude Code, Codex, the Cursor CLI, Gemini CLI, and OpenCode. Cursor is not in cua's Agent Client Protocol list, so it cannot ride the ACP shortcut. Gemini was never in box-yard, so there is no adapter to copy. Cutting the MVP to two would just move the hard adapters to a phase that has the same interface work.

## Decision

The MVP includes all five, behind one `HarnessAdapter`:

| Harness     | Path                                                                                                                                                     | Manager |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| Claude Code | `claude -p --session-id` / `--resume`, stream-json. Optional later path: cua ACP `claude-code`.                                                          | yes     |
| Codex       | `codex exec` JSON. Steering via the app-server path. Optional later path: cua ACP `openai-codex`.                                                        | yes     |
| Gemini CLI  | `gemini -p --output-format stream-json`. Optional later path: cua ACP `gemini-cli`.                                                                      | no      |
| OpenCode    | `run` or server mode, API-key login only. Optional later path: cua ACP `opencode`.                                                                       | no      |
| Cursor CLI  | Direct only: `cursor-agent -p --output-format stream-json --resume`. Needs `CURSOR_API_KEY` in the container. No steering; a follow-up is the next turn. | no      |

Order of work: Claude Code, then a shared stream-json base with Codex, Gemini, and OpenCode, then Cursor. A fake harness ships in the skeleton so tests do not need a live CLI. Every real adapter has to pass one conformance suite (start, resume, MCP tools visible, `spawn_subtasks` round-trip, usage, clean failure on empty or error output, interrupt, and a run inside `yard-ws`).

## Consequences

- The MVP is longer than a two-harness cut. The ports do not change when the fourth and fifth adapters arrive.
- CI does not call the real CLIs. Live keys are injected into a workspace for a real turn and are absent in GitHub Actions.
- Captain sessions start on Claude Code. Codex can be a manager. The others stay task workers until we have a reason to widen that.
