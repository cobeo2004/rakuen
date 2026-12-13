# Core ports

`packages/core` is the boundary. Other packages implement these interfaces. Core does not import them.

| Port                | Role today                                                             |
| ------------------- | ---------------------------------------------------------------------- |
| `Store`             | Task tree, events, evidence, notes, claim, leases, child spawn.        |
| `Bus`               | At-least-once events. Subscribers are expected to use `dedupeBySeq`.   |
| `WorkspaceProvider` | create, exec, files, snapshot, destroy, screenshot, record, `openPty`. |
| `HarnessAdapter`    | `startTurn`, optional `steer`, `interrupt`, `usage`.                   |
| `ArtifactStore`     | put, signed URL, get. No package implements it yet.                    |
| `AuthPolicy`        | `authenticate` and `authorize`.                                        |

Also in core, and tested:

- `handDownBudget`, `debitBudget`, `assertCanSpawn`. MVP max depth is 2 (`MVP_MAX_DEPTH`). A child gets no more `maxDepth` or `maxFanout` than its parent. Cost is compared, granted and debited in whole micro-dollars (`toMicroUsd`), so float rounding never refuses an exact split and a child never holds a fraction of a micro-dollar.
- `planChildSpawn(parent, existingChildren, requests)` is the B-15 spawn check that every store runs inside its own lock: parent `running`, depth within `min(maxDepth, MVP_MAX_DEPTH)`, fan-out within `maxFanout` counting existing children, each grant above zero on tokens and cost and out of the remainder the earlier ones left. It returns the child rows and the parent's new budget, or throws `BudgetError`.
- `Store.spawnChildTasks`, `Store.appendNextEvent` (the store picks `max(seq) + 1`, or 0; an optional `AppendGuard` checks that the caller is still `running` and the target has not finished, under the store's lock, throwing `TaskStateError`) and `Store.setTaskWaiting` (`running` to `waiting` with a `question` event) back the yard-mcp orchestration tools. A task's stored `budget` is what it still has to hand down.
- `dedupeBySeq` keeps the first event for each `seq`.
- `EVENT_TYPES` includes `subtask.message` for a worker's `message_parent` line on its parent, and `chat.message` for a task-bound chat line (who spoke, the target, and whether it was queued or steered). Harness replies stay `turn.delta` and the other `turn.*` types.
- `HARNESS_CAPABILITIES` for the five harness ids. Claude Code and Codex are the managers. Cursor cannot steer.
- Branded ids (`orgId`, `taskId`, and the rest) reject an empty string.
- `terminalMode` is read-write for owners, admins, and the member who started the tree. Viewers and other members are read-only.
- `redactSecrets` masks vendor tokens (`ghp_`, API-key assignments, bearer values) before they are stored or sent.

`packages/store-d1` exists so the port has a place to land later. It is not a schema we migrate. See ADR 0002 and ADR 0007.
