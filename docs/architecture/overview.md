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
        └── yard-mcp  (tools listed, not implemented)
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

The task workspace will also have a live terminal and a task-bound chat (B-45, B-46). `WorkspaceProvider` will gain `openPty(taskId, { cols, rows })`, implemented for plain Docker first and then for cua. yardd is the only place that accepts a terminal or chat write, and it checks the caller's role there: a steer role can write, a viewer receives the stream and is rejected on write. The web app, the later TUI, and a desktop client all use that same API. None of this is in the port or in yardd today.

Memory notes, review, and terminal recording policy are in [Memory](memory.md). That behaviour is not implemented yet.
