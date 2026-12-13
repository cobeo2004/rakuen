# Rakuen docs

Wiki entry point. Working rules are in [AGENTS.md](../AGENTS.md), not here.

Area pages say what exists in the tree today. They are starter pages. Stubs are named as stubs.

## Plan and decisions

- [Orchestrator plan](plan/orchestrator-plan.md). Where §4–§6 disagree with §0.1 and §7–§14, the later sections win.
- [Backlog](backlog.md). B-01 through B-52. B-40 through B-49 are GitHub issues [#41](https://github.com/cobeo2004/rakuen/issues/41) through [#50](https://github.com/cobeo2004/rakuen/issues/50).
- ADRs, all accepted:
  - [0001 Build fresh in TypeScript](adr/0001-build-fresh-typescript.md)
  - [0002 Postgres, pgvector, and Compose](adr/0002-postgres-pgvector-docker-compose.md)
  - [0003 Five harnesses in the MVP](adr/0003-five-harnesses.md)
  - [0004 Native Linux, always on](adr/0004-native-linux-always-on.md)
  - [0005 cua behind WorkspaceProvider](adr/0005-cua-sandbox-workspace-provider.md)
  - [0006 better-auth, multi-org from the start](adr/0006-better-auth.md)
  - [0007 Self-hosted and Cloudflare](adr/0007-self-hosted-and-cloudflare.md)
  - [0008 Kysely for the Postgres schema and store](adr/0008-kysely-for-postgres.md)
  - [0009 TanStack Router with file-based routes](adr/0009-tanstack-router-file-routes.md)

## Harnesses

- [CLI matrix](harnesses/cli-matrix.md). Headless flags, streams, sessions, and auth for the five CLIs, with the source links from 1 Dec 2026.
- [Auth design](harnesses/auth.md). Approved credential rules for doctor, login, onboarding, and the self-hosted runner. Not implemented yet, apart from the adapter env rule (allowlist plus API-key strip) in the stream-json base.
- Adapters: Claude Code runs on the shared stream-json CLI base against fixture streams; no live CLI turn yet. The fake, Claude Code, and the base pass the [conformance suite](areas/harness-adapters.md#conformance-suite). Codex, Cursor, Gemini, and OpenCode still throw. See [harness adapters](areas/harness-adapters.md).

## Design

- [Design pass 5](design/SPEC.md) (1 Dec 2026). Concept B tokens, the HTML mockups, and the rendered screens live under `docs/design/`. The task workspace is §7. The 1024–1279 two-pane layout is specified there and was not rendered; the web app implements that breakpoint from the spec text. Below 1024, the phone and tablet layouts are in the [B-51 responsive handoff](design/B-51-responsive-handoff.md) (12 Dec 2026), with mockups in `docs/design/responsive/`; it replaces the derived rules in the B-38 handoff.
- [B-38 implementation handoff](design/B-38-handoff.md) (11 Dec 2026). Route map, shell, per-screen states, transport gaps, and accessibility for the dashboard screens. The web app builds every screen in it on fake data; [Web](areas/web.md) lists what is still open. Wave 1 screenshots are in `docs/design/evidence/b38/`.
- [B-52 handoff](design/B-52-handoff.md) (12 Dec 2026). The Task trees list and the Evidence index, the two sidebar items B-38 left without a page: routes, states, role gating, data gaps, and Simon's decisions on signed links, re-capture and delete. Mockups are `docs/design/trees.html` and `docs/design/evidence.html`.

## Architecture

- [Overview](architecture/overview.md)
- [Memory API](architecture/memory.md). Note status, the review queue, and terminal recording pause. Implemented in memory, core, and yardd. Desktop pixel capture is not wired yet.
- Live terminal: `openPty` on the Docker workspace, a yardd websocket, and `mountTerminalPane` in the web app. Recording and memory review are still the page above.
- `yard run` (B-13): one prompt, one harness turn (fake or Claude Code) in a fresh Docker workspace, events as JSON lines. See [yardd](areas/yardd.md#yard-run-b-13).
- Pull request out (B-20): with `yard run --repo`, the task's repository is cloned before the turn and a finished turn opens a branch and a draft pull request through a GitHub App, with one-repo tokens and a `pr.opened` event. See [yardd](areas/yardd.md#pull-request-out-b-20).

## Areas

- [Control plane (`yardd`)](areas/yardd.md)
- [Core ports](areas/core.md)
- [Harness adapters](areas/harness-adapters.md)
- [Workspaces](areas/workspaces.md)
- [yard-mcp, memory, and the code graph](areas/yard-mcp.md)
- [Web](areas/web.md). Routed dashboard screens (TanStack Router, file-based routes) (sign-in, overview, task tree, task detail, memory and code graph, memory review, settings) on fake data, plus the task workspace.
- [Auth](areas/auth.md)
- [Deployment](areas/deployment.md)

The docs gate maps a changed path to one of these pages via [docs-map.json](docs-map.json). See [AGENTS.md](../AGENTS.md) for when that check fails and how to override it.
