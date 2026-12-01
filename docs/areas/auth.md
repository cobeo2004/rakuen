# Auth

`packages/auth` exports `BetterAuthPolicy`, which extends `UnimplementedAuthPolicy` and throws, and `PLANNED_AUTH_PLUGINS`:

`email-password`, `github-oauth`, `two-factor`, `passkey`, `organization`, `api-key`.

That list is the scope of ADR 0006. Organizations matter from the first auth PR: a team and clients are separate orgs, not a single-tenant install. Org roles are `owner`, `admin`, `member`, and `viewer`. Resources and actions are the `AuthPolicy` types in core.

Not wired: better-auth itself, GitHub OAuth, TOTP, passkeys, API keys, and per-task tokens for yard-mcp. `.env.example` has empty `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET`, and a local placeholder for `BETTER_AUTH_SECRET`. Harnesses do not get those values.

Backlog B-27 through B-31.
