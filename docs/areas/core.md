# Core ports

`packages/core` is the boundary. Other packages implement these interfaces. Core does not import them.

| Port                | Role today                                                             |
| ------------------- | ---------------------------------------------------------------------- |
| `Store`             | Task tree, events, evidence, notes. `UnimplementedStore` throws.       |
| `Bus`               | At-least-once events. Subscribers are expected to use `dedupeBySeq`.   |
| `WorkspaceProvider` | create, exec, files, snapshot, destroy, screenshot, record, `openPty`. |
| `HarnessAdapter`    | `startTurn`, optional `steer`, `interrupt`, `usage`.                   |
| `ArtifactStore`     | put, signed URL, get. No package implements it yet.                    |
| `AuthPolicy`        | `authenticate` and `authorize`.                                        |

Also in core, and tested:

- `handDownBudget`, `debitBudget`, `assertCanSpawn`. MVP max depth is 2 (`MVP_MAX_DEPTH`).
- `dedupeBySeq` keeps the first event for each `seq`.
- `EVENT_TYPES` includes `chat.message` for a task-bound chat line (who spoke, the target, and whether it was queued or steered). Harness replies stay `turn.delta` and the other `turn.*` types.
- `HARNESS_CAPABILITIES` for the five harness ids. Claude Code and Codex are the managers. Cursor cannot steer.
- Branded ids (`orgId`, `taskId`, and the rest) reject an empty string.
- `terminalMode` is read-write for owners, admins, and the member who started the tree. Viewers and other members are read-only.
- `redactSecrets` masks vendor tokens (`ghp_`, API-key assignments, bearer values) before they are stored or sent.

`packages/store-d1` exists so the port has a place to land later. It is not a schema we migrate. See ADR 0002 and ADR 0007.
