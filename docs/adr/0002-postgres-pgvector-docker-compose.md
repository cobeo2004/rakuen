# ADR 0002: Postgres, pgvector, and Docker Compose from day one

## Status

Accepted — 1 Dec 2026

## Context

The plan considered an SQLite phase so a laptop could boot the yard with no services. That phase is not worth it. The memory store wants full-text search and vectors, the bus wants `LISTEN/NOTIFY`, and Cloudflare has to speak the same SQL as the machine on the desk. A second dialect (D1 is SQLite, with no interactive transactions and a size cap) would split every migration.

Workers are containers the control plane starts. The control plane itself should come up the same way.

## Decision

TypeScript, Postgres, and Docker from the first commit that has code.

- Postgres 17 with the `pgvector` extension, image `pgvector/pgvector:pg17`.
- `docker-compose.yml` runs `postgres`, `yardd` (API, scheduler, and later the context-plane MCP), and `web`.
- Migrations use Drizzle or Kysely. Both can speak Postgres and, later, D1. The choice is made in the schema pull request. Prisma is out, because it would make the D1 option harder.
- `packages/store-d1` exists so the port has a place to land. It is not a database we migrate against.

## Consequences

- CI on Linux starts the compose Postgres and checks that `CREATE EXTENSION vector` works.
- Local development needs Docker. There is no file-based fallback.
- One schema serves the self-hosted yard and the Cloudflare target. Cloudflare reaches this Postgres through a tunnel (ADR 0007), not through a second database.
- Embeddings can be added as columns when the memory tools land. The extension is already loaded.
