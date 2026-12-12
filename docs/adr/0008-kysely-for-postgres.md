# ADR 0008: Kysely for the Postgres schema and store

## Status

Accepted — 11 Dec 2026 (B-07)

## Context

B-07 asked us to pick Drizzle or Kysely for the Postgres schema and migrations. `packages/store-pg` implements the `Store` port in `packages/core`, which already owns the domain types (`Task`, `TaskEvent`, `Evidence`, `Note`). Postgres is the only SQL dialect (ADR 0002). The same database is reached from Cloudflare through a tunnel or Hyperdrive (ADR 0007). better-auth will own its own tables, including `api_key`, and speaks either Drizzle or Kysely (ADR 0006). Nothing in the repo used either library yet.

## Decision

Use Kysely with the `pg` driver.

- **Migrations are TypeScript modules** (`packages/store-pg/src/migrations/NNNN_name.ts`) run by Kysely's `Migrator`. `tsc` compiles them with the rest of the package, so there is no SQL file copying and no separate generator step. They are plain DDL, which keeps check constraints, partial indexes, and later the pgvector column written as Postgres, not as a library's approximation of it.
- **The port stays the model.** Drizzle wants the table definition to be the source of the TypeScript types. Here the source of truth is the `Store` port in core. Kysely's table interfaces (`src/schema.ts`) only describe rows, and `src/mapping.ts` is the single place rows become domain objects.
- **No generator and no runtime CLI.** Drizzle migrations normally go through `drizzle-kit`, a second tool with its own config and snapshot files. Kysely's migrator is part of the library, so `pnpm db:migrate` is a small bin in the package.
- **better-auth fits either way.** It has a Kysely adapter, so B-30 can share the pool without adding Drizzle.
- **Workers.** Kysely runs on Workers with a Postgres dialect over Hyperdrive, which keeps ADR 0007 open without a second store.

## Consequences

- Schema changes are hand-written migrations. Nothing diffs a model against the database, so review is on the SQL.
- Query types come from `src/schema.ts`. A migration that changes a column must update that file in the same pull request.
- Migrations under `**/migrations/**` are a sensitive path. They need owner approval to merge (AGENTS.md).
- If we ever need Drizzle's relational query API, we would add it next to Kysely against the same tables, not fork the schema.
