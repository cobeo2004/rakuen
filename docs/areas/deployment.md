# Deployment

Two targets, one database. ADR 0004 and ADR 0007.

Self-hosted, which is what runs today:

- `docker-compose.yml` starts Postgres 17 (`pgvector/pgvector:pg17`), `yardd`, and `web`.
- `docker/postgres/init/01-vector.sql` creates the `vector` extension on first boot. The local password is `yard` and is not a secret.
- CI job `CI / postgres pgvector` boots that service, checks the extension, then installs dependencies and runs every DB suite (any file whose path contains `.db.test.ts`, today `packages/store-pg/test/store.db.test.ts` and `packages/bus-pg/test/bus.db.test.ts`) with `TEST_DATABASE_URL=postgres://yard:yard@localhost:5432/yard`. Each suite works in its own schema and drops it. `scripts/check-db-tests.mjs` reads the Vitest JSON report and fails the job if any DB test or suite failed, any test skipped, or none passed, so a missing `TEST_DATABASE_URL` can no longer pass as green. To add a DB suite, name it `*.db.test.ts` and gate it on `TEST_DATABASE_URL`; the step picks it up by name.
- Schema migrations are Kysely modules in `packages/store-pg` ([ADR 0008](../adr/0008-kysely-for-postgres.md)). Compose does not run them. After `docker compose up -d --wait postgres`, run `pnpm db:migrate` with `DATABASE_URL` set to the compose database (the default in `.env.example`). It is idempotent. The migration does not touch the `vector` extension, which the init script owns. CI does not run migrations yet; that needs a `.github/` change. See [yardd](yardd.md#migrate).
- CI job `CI / install, typecheck, lint, test` is install, typecheck, lint, build, and test on Ubuntu. It has no database, so the DB suites report as skipped there; they run in `CI / postgres pgvector`.
- CI job `CI / docs gate` fails a pull request that changes behaviour without a docs update.
- CI job `CI / evidence gate` fails a pull request whose before/after block is missing or empty.
- CI job `CI / merge policy` prints `needs-owner-approval` when the diff touches auth, secrets, migrations, or CI/deploy config. It does not fail the build. See [AGENTS.md](../../AGENTS.md).

Not running: Cloudflare Workers, Durable Objects, Containers, the tunnel to this Postgres, and the hybrid local runner for desktop tasks. `packages/store-d1` and `packages/bus-cf` are stubs for that target. `packages/workspaces/cf-container` is the container provider stub.

`apps/yard-cf` does not exist yet. That is Phase 2 in the plan, not an MVP backlog item.
