# Rakuen agent guide

This file is the source of truth for anyone working in the repo, human or agent.
The wiki index is [docs/index.md](docs/index.md). Read that before editing an area.
There are no other agent-instruction files. If one is added (`CLAUDE.md`, `GEMINI.md`,
`.cursor/rules`, and the like), it must be a short pointer to this file, not a second copy.

## Hard rules

1. Do not merge unless you are the Engineering Lead agent and every auto-merge
   condition under "Pull request gates" holds. Anything else waits for the owner
   (Simon, @cobeo2004). Sensitive paths always wait for him.
2. No secrets in source, tests, logs, evidence, fixtures, or docs. That includes
   harness API keys, OAuth client secrets, session secrets, and tunnel credentials.
   `.env.example` lists names and local placeholders only.
3. TypeScript stays strict. Packages extend `tsconfig.base.json`. Do not turn off
   `strict`, `noUncheckedIndexedAccess`, or `verbatimModuleSyntax` to land a change.
4. Ports and adapters stay apart. `packages/core` defines `Store`, `Bus`,
   `WorkspaceProvider`, `HarnessAdapter`, `ArtifactStore`, and `AuthPolicy`.
   Implementations live in their own packages. Core does not import an adapter.
   An adapter does not import another adapter's internals.
5. Postgres is the only SQL dialect. Do not add a parallel D1 or SQLite schema.
6. Harness processes never receive a human session or a GitHub, Linear, or Slack
   token. They call yard-mcp. The control plane is what posts outward.
7. box-yard is MIT. If you copy a file from it, keep its copyright notice on that file.

## Harness credentials

The approved design is [docs/harnesses/auth.md](docs/harnesses/auth.md). It is not implemented yet.

- Only the vendor's own CLI or official SDK ever uses credentials.
- One job at a time per login.
- Never pass a token through to another harness.
- No Rakuen-held OAuth tokens.
- No credentials in git, PR logs, or any Rakuen store.
- Adapters clear API-key env vars when subscription auth is in use.
- `rakuen doctor` and evidence output must redact tokens.

## Run

Node 22.12 or newer, pnpm 10.

```sh
pnpm install
pnpm typecheck
pnpm lint
pnpm build
pnpm test
```

`pnpm test` reads the built web CSS for the token check, so build first. CI builds
before it tests. Postgres 17 with pgvector:

```sh
docker compose up -d --wait postgres
```

The database password in Compose is a local default. CI does not call Claude, Codex,
Cursor, Gemini, or OpenCode. Do not "fix" a red test by hitting a live API.

## Write tests

Vitest. Colocate tests at `packages/<name>/test/*.test.ts` or `apps/<name>/test/*.test.ts`.
A package with logic needs at least one test. A stub that only throws
`NotImplementedError` does not.

- Assert adapter capability flags against `HARNESS_CAPABILITIES` in `packages/core`.
- Until a CLI adapter exists, `startTurn` must throw `NotImplementedError`.
- Use `@rakuen/adapter-fake` for a scripted turn. It covers start, resume, tool
  calls, empty output, a non-zero exit, and interrupt.
- A working adapter registers with the conformance suite (`describeConformance` from
  `@rakuen/adapter-conformance/vitest`). Do not copy its cases into the adapter's own tests.
- Argv, flag, and line-mapping tests stay in each adapter's own tests. The suite only
  checks behaviour every harness shares.
- Prefer pure checks (budget hand-down, `dedupeBySeq`) over starting Docker.
- Do not commit real transcripts or credentials. Redact spike samples.

## Pull request gates

CI jobs: `CI / install, typecheck, lint, test`, `CI / postgres pgvector`, `CI / docs gate`,
`CI / evidence gate`, and `CI / merge policy`. The first four must be green. Merge policy
stays green and, when the diff is sensitive, prints `needs-owner-approval`.

### Evidence

Every PR has a before/after block inside `<!-- evidence -->` … `<!-- /evidence -->`,
in the sstack layout: a table, one row per change, before on the left and after on
the right. UI changes use screenshots and a GIF or short recording. Backend and CLI
changes use command output or logs. The evidence gate fails when that block is missing
or has neither an image nor a real log.

Overrides, both intentional:

- Label `evidence:not-needed`.
- A body line `Evidence: N/A — <reason>` (the reason is required). Pure docs and
  comment-only fixes use this. The template's empty table is not evidence.

### Docs

Docs were updated, or a docs-gate override was used. The gate fails when a
behaviour-bearing path changes and neither `docs/` nor `AGENTS.md` does. Behaviour
paths are `apps/**`, `packages/**/src/**`, `docker-compose.yml`, and `**/migrations/**`.
The failure names the page in `docs/docs-map.json`, or `docs/index.md` if none matches.

Overrides:

- Label `docs:not-needed`.
- A body line that begins with `Docs: N/A` and a reason. The template checklist
  mentions N/A as a choice. That checklist line is not the override.

`pnpm docs:check` diffs against `origin/main`. Map tuning and a link check are backlog B-39.

### Who may merge

The Engineering Lead agent may auto-merge only when all of these hold:

- CI is green, including the docs gate and the evidence gate.
- The QA bot's acceptance checks pass.
- At least one agent other than the author has reviewed the PR.
- The diff does not touch a sensitive path in `.github/merge-policy.json`:
  `.github/**`, `docker-compose*`, Dockerfiles, `deploy/**`, Cloudflare config
  (`wrangler.toml`, `wrangler.jsonc`, `apps/yard-cf/**`), `packages/auth/**`,
  `**/migrations/**`, and env files other than `.env.example`.

Those paths also list `@cobeo2004` in `.github/CODEOWNERS`. If the diff touches one,
auto-merge is off until Simon says so. `CI / merge policy` prints
`needs-owner-approval`, names the paths, and tries to add that label. If the token
cannot label, it still prints `label-not-applied` and a warning. That output is the
machine-checkable signal. It does not turn the job red, because owner approval is
separate from CI being green.

Anyone else, including other agents, does not merge.

Every merge, auto or by Simon, gets a short confidence comment: what was checked,
what risk is left, and why the merger is confident. No merge without that note.

## Keeping docs up to date

The wiki starts at [docs/index.md](docs/index.md). A behaviour change updates the matching area page, and `docs/index.md` when a link or a "what exists today" line would be wrong. A locked decision is an ADR. New work is a backlog entry. The docs gate enforces the file touch. The template Docs checkbox is a reminder, not a substitute for the edit or a `Docs: N/A` line.

## Where to edit

| Change                          | Start here                                                       |
| ------------------------------- | ---------------------------------------------------------------- |
| Control plane, scheduler, HTTP  | [docs/areas/yardd.md](docs/areas/yardd.md)                       |
| Port types and budget rules     | [docs/areas/core.md](docs/areas/core.md)                         |
| A harness CLI                   | [docs/areas/harness-adapters.md](docs/areas/harness-adapters.md) |
| Harness credentials             | [docs/harnesses/auth.md](docs/harnesses/auth.md)                 |
| Docker, cua, or another sandbox | [docs/areas/workspaces.md](docs/areas/workspaces.md)             |
| MCP tools, memory, code graph   | [docs/areas/yard-mcp.md](docs/areas/yard-mcp.md)                 |
| The dashboard                   | [docs/areas/web.md](docs/areas/web.md)                           |
| better-auth, orgs, tokens       | [docs/areas/auth.md](docs/areas/auth.md)                         |
| Compose, CI, Cloudflare         | [docs/areas/deployment.md](docs/areas/deployment.md)             |
| Why a decision is locked        | `docs/adr/`                                                      |
| What to build next              | [docs/backlog.md](docs/backlog.md)                               |
