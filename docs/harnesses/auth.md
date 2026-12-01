# Rakuen auth design (from t3code)

Status: approved by Simon on 1 Dec 2026. Not implemented yet. The matrix it cites is [cli-matrix.md](cli-matrix.md).

From a shallow clone of [pingdotgg/t3code](https://github.com/pingdotgg/t3code) at `9c711703` (2026-11-30), and Researchy’s `/workspace/research/harness-cli-matrix.md` §§7, 9–10 (2026-12-01; not legal advice).

**Principle.** Copy t3code’s _existing-CLI_ path, not its managed ChatGPT token store. Login and work go through the vendor’s own unmodified CLI/SDK. Credentials stay where that CLI wrote them. Never copy them into the repo, the cloud, or a Rakuen-managed store. Subscription use is only defensible with one serialized stream per login, on a private repo (matrix §9.3).

## What t3code does

`t3 doctor` is unrelated (database compaction: `apps/server/src/cli/doctor.ts`). Provider status is a live probe, not a file-existence check.

- **Claude.** `claude --version` (missing → “not found on PATH”: `ClaudeProvider.ts` L702–L731). Then the official Agent SDK `query()` with a never-yielding prompt (no API request) and `pathToClaudeCodeExecutable` set to the user’s `claude` (`L478–L610`; sessions in `ClaudeAdapterV2.ts` L70, L1421–L1836). Auth is `initializationResult().account`: signed in if `tokenSource !== "none"` or an API key / email / subscription is present (`claudeAuthStatus`, L210–L225, L833–L905). Config dir is `CLAUDE_CONFIG_DIR` or `~/.claude` (`ClaudeHome.ts` L16–L46). The UI shows email plus a plan label, or “Claude API Key”.
- **Codex (CLI mode).** Spawn `${binary} app-server`, `initialize`, then `account.account` vs `requiresOpenaiAuth` (`CodexProvider.ts` L645–L685, L1123–L1160). Home is `CODEX_HOME` or `~/.codex`. T3 watches `auth.json` and re-probes after `codex login` / `logout` rewrite it (`CodexDriver.ts` L419–L433).
- **OpenCode.** CLI on PATH; user runs `opencode auth login` (`docs/user/install.md` L89). T3 may read OpenCode’s `auth.json` for usage only.
- **Cursor / Grok Build.** In-app SDK login or `CURSOR_API_KEY` (`packages/provider-cursor/src/server/auth.ts`).
- **Gemini.** T3 uses Antigravity, not the Gemini CLI. Consumer Gemini CLI subscriptions are closed (matrix §9.1).

**Interactive login.** For Claude and “existing Codex CLI”, T3 does not spawn the vendor command itself. The Welcome page opens a PTY, types the command, and waits for Enter (`WelcomePage.tsx` L528–L551, L1393–L1536; `providerReadiness.logic.ts` L67–L84): install scripts if missing, else `claude auth login` or `codex login` (with `CLAUDE_CONFIG_DIR` / `CODEX_HOME` when set). On exit, T3 re-probes. Interactive Claude login is **`claude auth login`**, not `setup-token` (mentioned only as a Chrome-extension limit, `providers-claude.md` L43).

**Do not copy:** Codex “Connect with ChatGPT” is T3’s own OAuth to `auth.openai.com`. Tokens land in the server `secrets/` dir (`CodexChatGptAuth.ts` L37–L39, L168–L172, L500–L633; `ProviderCredentialStore.ts`) and are injected via a token broker, with `OPENAI_API_KEY` deleted (`CodexManagedRuntime.ts` L119–L127). That is a wrapper-held ChatGPT token, which matrix §9.3 flags.

**Env.** T3 does not auto-scrub `ANTHROPIC_API_KEY`. Users can set it empty so an inherited key does not override a subscription (`instanceEnvironment.ts` L8–L35; `providers-claude.md` L47–L53). API keys, OpenRouter, and Bedrock are fallbacks. Credentials stay in the vendor dir / OS keychain (T3 avoids changing `HOME` for Claude so Keychain still works, `ClaudeHome.ts` L44–L45).

## Proposal for #42, #43, #44

**`rakuen doctor`.** Probe each of the five harnesses as above. Print installed + version, signed-in (email/plan if reported), or the exact fix command.

**`rakuen login <harness>`.** Open a PTY, type the command, do not auto-run. Re-probe on exit.

| Harness  | Interactive command        | Where creds stay              |
| -------- | -------------------------- | ----------------------------- |
| claude   | `claude auth login`        | vendor dir / keychain         |
| codex    | `codex login`              | writable `~/.codex/auth.json` |
| cursor   | vendor CLI login (`agent`) | vendor store                  |
| opencode | `opencode auth login`      | OpenCode `auth.json`          |
| gemini   | **no subscription login**  | —                             |

API key / Vertex / Bedrock is a fallback, stored only on the machine. When using a Claude or Codex subscription, set `ANTHROPIC_API_KEY=` (empty) and scrub `CODEX_API_KEY` / `OPENAI_API_KEY` so a leftover key cannot take over (matrix §7.9).

**Onboarding page (#43).** Same Welcome flow: list the five harnesses, Install / Sign in / Ready, embed the PTY, API-key form as a secondary path. Codex’s subscription path is `codex login`, not in-app ChatGPT OAuth into a Rakuen store. Ready when at least one harness is installed and authenticated.

**Self-hosted CI runner (#44).** Real-harness jobs only on Simon’s machine, serialized, private repo.

- **Claude.** Once on the runner: `claude setup-token` (Anthropic’s documented CI path, matrix §7.9, §9.1). Keep `CLAUDE_CODE_OAUTH_TOKEN` as a runner-local secret and inject it only into unmodified `claude`. Do not pass `--bare`. Alternative: a `claude auth login` left in the runner’s `~/.claude`.
- **Codex.** `codex login` on the runner; mount a writable `CODEX_HOME` so refreshed `auth.json` is written back (~8-day stale tokens, matrix §7.9). One file per serialized stream. Do not build T3’s token broker.
- **Gemini: API key or Vertex only.**
- **Cursor.** Prefer `CURSOR_API_KEY` / `GROK_BUILD_API_KEY` (docs vs AUP conflict, matrix §9.1). A stored login, if used, is vendor CLI only, serialized.
- **OpenCode.** CI: provider API key or Console service account. Never pass a Claude or ChatGPT subscription token through OpenCode.

**Guardrails (AGENTS.md / #42).** Vendor CLI or official SDK only. One serialized stream per login. No token passthrough. No credentials in git, PR logs, or a Rakuen cloud store. Doctor and evidence output must redact tokens.
