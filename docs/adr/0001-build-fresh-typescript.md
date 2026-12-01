# ADR 0001: Build fresh in TypeScript

## Status

Accepted — 1 Dec 2026

## Context

[box-yard](https://github.com/agentsystemlabs/box-yard) (MIT, © 2026 Cody Seibert) already runs several harnesses, recursive sub-workers, curated project notes, and a seq-numbered event log. It is also built around one person's workflow: SQLite, Upstash Box, and managers limited to Claude Code and Codex. Its author warns of breaking changes. The pieces Rakuen is actually for — a shared context plane, a code graph, desktops and evidence, Gemini CLI, and Linear and Slack as places work comes from — would all cut across the largest files in that repo.

The control plane has to be something we can run ourselves and later move to Cloudflare without a rewrite. Grok Bot sits above it as the coordinator and talks to the yard over its API and MCP.

Two product constraints are part of this decision, not follow-ups:

- Integrations are GitHub, Linear, and Slack. Intake turns external events into an intent. Outward posts come from the control plane. Agents do not hold those tokens.
- Evidence — screenshots, recordings, and logs — is attached to the pull request a task opens.

## Decision

Build a new TypeScript codebase. Borrow box-yard's patterns: a read-only Captain, wake rules, curated notes, `spawn_subtasks` semantics, a seq-numbered event log, hidden-ref WIP pushes, and fake harnesses. Lift source only where it fits, and keep the MIT copyright notice on anything copied.

Do not fork box-yard, and do not start from SQLite.

## Consequences

- `packages/core` owns the ports (`Store`, `Bus`, `WorkspaceProvider`, `HarnessAdapter`, `ArtifactStore`, `AuthPolicy`). Adapters are chosen per deployment.
- The first working yard is slower than adopting box-yard as-is. The context plane, five harnesses, and evidence are designed in instead of threaded through someone else's server.
- There is no upstream to track.
- "Manager" is a policy any capable harness can hold. Claude Code and Codex are the only managers at first, matching what box-yard learned, not a permanent limit.
- A GitHub pull request is the unit of outbound work, and it carries the evidence for the claims the workers make.
