# Architecture

Rakuen is a captain → worker yard. `yardd` is the control plane. A read-only Captain splits work. Workers run a harness inside a workspace and share one context-plane MCP server (memory and a code graph). Finished work leaves as a GitHub pull request with evidence attached: screenshots, recordings, and logs.

The shape is fixed by the ADRs. The code is a Phase 0 skeleton.

```
owner / Grok Bot
        │
        ▼
     yardd  ── Store, Bus, AuthPolicy ── Postgres
        │
        ├── HarnessAdapter (claude, codex, cursor, gemini, opencode, fake)
        ├── WorkspaceProvider (docker, cua, cf-container, e2b)
        └── yard-mcp  (tools served over stdio and HTTP, handlers not implemented)
                │
                web (placeholder)
```

Today:

- Ports and a few pure rules live in `packages/core` (budget hand-down, seq dedupe, the capability matrix).
- `yardd` serves `/health` and `/ready`, queues turns in memory, and does not wake a Captain.
- Five harness adapters throw `NotImplementedError`. The fake adapter runs a scripted turn.
- Workspace, memory, code graph, auth, store, and bus packages are typed stubs.
- The web app renders one page from the design tokens. It does not call `yardd`.
- Compose brings up Postgres 17 with pgvector, plus images for `yardd` and `web`.

Not built yet: the Postgres scheduler, a real CLI turn, `spawn_subtasks`, better-auth, evidence capture, and the Cloudflare app. Those are backlog items, not hidden code.

The task workspace will also have a task-bound chat (B-46). The live terminal (B-45) is in place: `WorkspaceProvider.openPty(taskId, { cols, rows })` is implemented for Docker, and cua still throws. yardd is the only place that accepts a terminal write, and it checks the caller's role there. Owners and admins can steer any tree. A member can steer a tree they started. A viewer receives the stream and is rejected on write. The web pane, the later TUI, and a desktop client use that same websocket. Chat writes are not accepted yet.

Memory notes, review, and terminal recording policy are in [Memory](memory.md). That behaviour is not implemented yet.
