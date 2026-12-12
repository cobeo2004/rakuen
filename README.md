# Rakuen (楽園)

Rakuen is a multi-harness captain→worker orchestration system. A TypeScript control plane (`yardd`) schedules a read-only Captain and Docker-isolated workers across Claude Code, Codex, the Cursor CLI, Gemini CLI, and OpenCode. Workers share one context-plane MCP server (memory and a code graph), and evidence — screenshots, recordings, and logs — is attached to the GitHub pull request a task opens. It is built fresh, borrowing patterns from [box-yard](https://github.com/agentsystemlabs/box-yard) (MIT), and it targets both a self-hosted Docker Compose stack and Cloudflare, with the same self-hosted Postgres reached through a Cloudflare Tunnel.

This repository is the Phase 0 skeleton: the workspace layout, the ports in `packages/core`, stub adapters, Compose, and CI. Working rules are in [AGENTS.md](AGENTS.md). The wiki index is [docs/index.md](docs/index.md). Behaviour from the plan is tracked in [docs/backlog.md](docs/backlog.md). Decisions are in [docs/adr](docs/adr). The plan itself is [docs/plan/orchestrator-plan.md](docs/plan/orchestrator-plan.md). Where the plan disagrees with itself, §0.1 and §7–§14 win.

## Layout

- `apps/yardd` — Hono API, in-memory scheduler, Captain loop skeleton
- `apps/web` — React 19, Vite, Tailwind CSS v4, TanStack Query. Design tokens live in `apps/web/src/styles/tokens.css`.
- `packages/core` — types and the ports: `Store`, `Bus`, `WorkspaceProvider`, `HarnessAdapter`, `ArtifactStore`, `AuthPolicy`
- `packages/adapters/{claude,codex,cursor,gemini,opencode,fake}` — one adapter per harness; `fake` runs in tests
- `packages/adapters/{cli-base,conformance}` — the shared stream-json CLI base, and the conformance suite every adapter registers with
- `packages/workspaces/{docker,cua,cf-container,e2b}` — workspace providers
- `packages/yard-mcp` — context-plane tool catalogue
- `packages/{memory,codegraph,auth,store-pg,store-d1,bus-pg,bus-cf}` — stubs for the remaining ports

## Develop

Node 22.12 or newer and pnpm 10.

```sh
pnpm install
pnpm build
pnpm test
```

`pnpm typecheck` and `pnpm lint` are what CI runs alongside the tests. Postgres 17 with pgvector:

```sh
docker compose up -d postgres
docker compose exec postgres psql -U yard -d yard -c "SELECT extname FROM pg_extension WHERE extname = 'vector';"
```

The database password in Compose is a local default. Real harness keys (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, `CURSOR_API_KEY`, and the OpenCode provider key) are not part of this repo and are not required to boot the skeleton. See `.env.example`.
