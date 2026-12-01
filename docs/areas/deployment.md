# Deployment

Two targets, one database. ADR 0004 and ADR 0007.

Self-hosted, which is what runs today:

- `docker-compose.yml` starts Postgres 17 (`pgvector/pgvector:pg17`), `yardd`, and `web`.
- `docker/postgres/init/01-vector.sql` creates the `vector` extension on first boot. The local password is `yard` and is not a secret.
- CI job `CI / postgres pgvector` boots that service and checks the extension.
- CI job `CI / install, typecheck, lint, test` is install, typecheck, lint, build, and test on Ubuntu.
- CI job `CI / docs gate` fails a pull request that changes behaviour without a docs update.
- CI job `CI / evidence gate` fails a pull request whose before/after block is missing or empty.
- CI job `CI / merge policy` prints `needs-owner-approval` when the diff touches auth, secrets, migrations, or CI/deploy config. It does not fail the build. See [AGENTS.md](../../AGENTS.md).

Not running: Cloudflare Workers, Durable Objects, Containers, the tunnel to this Postgres, and the hybrid local runner for desktop tasks. `packages/store-d1` and `packages/bus-cf` are stubs for that target. `packages/workspaces/cf-container` is the container provider stub.

`apps/yard-cf` does not exist yet. That is Phase 2 in the plan, not an MVP backlog item.
