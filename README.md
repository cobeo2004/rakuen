# Rakuen (楽園)

Rakuen is a multi-harness captain→worker orchestration system. A TypeScript control plane (`yardd`) schedules a read-only Captain and Docker-isolated workers across Claude Code, Codex, the Cursor CLI, Gemini CLI, and OpenCode. Workers share one context-plane MCP server (memory and a code graph), and evidence — screenshots, recordings, and logs — is attached to the GitHub pull request a task opens. It is built fresh, borrowing patterns from [box-yard](https://github.com/agentsystemlabs/box-yard) (MIT), and it targets both a self-hosted Docker Compose stack and Cloudflare, with the same self-hosted Postgres reached through a Cloudflare Tunnel.

This repository is the Phase 0 skeleton: the workspace layout, the ports in `packages/core`, stub adapters, Compose, and CI. Working rules are in [AGENTS.md](AGENTS.md). The wiki index is [docs/index.md](docs/index.md). Behaviour from the plan is tracked in [docs/backlog.md](docs/backlog.md). Decisions are in [docs/adr](docs/adr). The plan itself is [docs/plan/orchestrator-plan.md](docs/plan/orchestrator-plan.md). Where the plan disagrees with itself, §0.1 and §7–§14 win.

## Layout

- `apps/yardd` — Hono API, scheduler, Captain loop skeleton, and the `yard run` CLI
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

### `yard run`

`yard run` runs one prompt as one harness turn in a fresh, locked-down Docker workspace, prints each event as a JSON line, and removes the workspace when the turn ends. It needs a Docker daemon and an image that is already pulled (it never pulls). Build first:

```sh
pnpm build
pnpm yard run --harness fake --image alpine:3.20 --user 1000:1000 --runtime auto "say hello"
pnpm yard run --harness claude-code --network <docker-network> -- "fix the failing test"
```

- `--harness` is `fake` (default) or `claude-code`. The other three harnesses are refused until their adapters run.
- `--runtime` defaults to `require-runsc`: without gVisor the run fails before a container starts. `--runtime auto` falls back to the daemon default with a warning, for local development only.
- `--image` defaults to `yard-ws-headless`, which B-02 builds. A stock image has no `yard` user, so pass `--user 1000:1000` with it. Root is refused.
- `--network` defaults to `none`. A live harness turn needs a Docker network with egress.
- Exit status: 0 completed, 1 failed, 2 bad usage, 130 interrupted. Ctrl-C, SIGTERM, and SIGHUP interrupt the turn and still remove the workspace; a second one exits at once after force-removing it (130, 143, or 129). `yard run --help` lists every flag.
- The prompt reaches the harness CLI over stdin, so it does not show in the host's process list.

Keys it does not embed: `yard run` reads no key or token from your shell and passes none into the workspace. That includes `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, `CLAUDE_CODE_OAUTH_TOKEN`, `CLAUDE_CONFIG_DIR`, `OPENAI_API_KEY`, `CODEX_API_KEY`, `GEMINI_API_KEY`, `CURSOR_API_KEY`, and any GitHub, Linear, or Slack token, and it does not copy your `PATH` or `HOME` into the container. A live `claude-code` turn therefore has no login inside the container yet and stops at the CLI's own auth error; how a harness gets credentials is the [auth design](docs/harnesses/auth.md), which is not built. Details: [yardd](docs/areas/yardd.md#yard-run-b-13).
