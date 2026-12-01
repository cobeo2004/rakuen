# ADR 0006: Auth with better-auth, multi-org from the start

## Status

Accepted — 1 Dec 2026

## Context

Humans sign in. Agents and integrations do not share those sessions. The yard also needs organizations, roles, 2FA for people who can approve a merge or a deploy, and long-lived keys for Grok Bot, CI, and the hybrid runner.

§14 asked whether anyone besides Simon would use this. A team and clients are coming, so a single-org install with SSO "later" is the wrong cut. Multi-org matters in the first auth pull request.

better-auth (MIT) covers email and password, social OAuth, TOTP and backup codes, passkeys, the organization plugin (members, teams, roles, access-control statements), and org-owned API keys. It speaks Postgres through Drizzle or Kysely, and it runs on Cloudflare Workers with `nodejs_compat`. The `agent-auth` plugin is marked unstable, so we do not depend on it.

## Decision

Authentication and authorization go through better-auth, in `packages/auth`, implementing the `AuthPolicy` port.

- Humans: email and password, plus GitHub OAuth (which also records the GitHub identity used for pull requests).
- TOTP 2FA is required for owners and admins. Passkeys are supported and optional.
- Organizations, teams, and RBAC from the start. A person can belong to more than one org. Org roles are `owner`, `admin`, `member`, and `viewer`. A `project_member` grant covers the project. Resources are `project`, `task`, `evidence`, `settings`, and `secrets`. Actions are `read`, `run`, `approve`, `merge`, and `admin`.
- Harness processes never receive a human session. Each turn gets a short-lived token scoped to that task (`task_id`, `project_id`, tool groups, depth, budget, expiry about the length of a turn). yard-mcp checks it on every call. A sub-worker gets a narrower token derived from the parent's.
- Org-owned API keys are the long-lived credentials: Grok Bot as coordinator, CI, the hybrid runner, and webhook receivers. They are not human sessions.
- Approval actions (merge, deploy, reading secrets) require `approve` and can require a fresh 2FA step-up.

## Consequences

- The MVP is not done until the scenario in the plan runs behind login and 2FA.
- Client work and Simon's own work are different orgs, with different members, from the beginning. We do not have to migrate a single-tenant schema later.
- GitHub, Linear, and Slack tokens stay in the control plane. Workers call `report_status` and `ask_user`.
- Enterprise SSO and SCIM (`@better-auth/sso`, `@better-auth/scim`) wait until a client actually needs them. The organization model does not.
