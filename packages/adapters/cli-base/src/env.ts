/**
 * Child env rules (AGENTS.md hard rule 6, docs/harnesses/auth.md):
 * the CLI gets `req.env` plus a short allowlist read from the host, and
 * nothing else. `process.env` is never spread into a child. Env values are
 * never logged.
 */

/** Host variables every CLI may inherit. Adapters add their config-dir variable. */
export const BASE_ENV_ALLOWLIST = ["PATH", "HOME", "LANG"] as const;

/**
 * API-key variables that silently override a subscription login (matrix §7.9,
 * auth.md). Any other `*_API_KEY` name is stripped too.
 */
export const API_KEY_ENV_VARS = [
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_AUTH_TOKEN",
  "OPENAI_API_KEY",
  "CODEX_API_KEY",
  "GEMINI_API_KEY",
  "GOOGLE_API_KEY",
  "CURSOR_API_KEY",
  "GROK_BUILD_API_KEY",
] as const;

const API_KEY_PATTERN = /(^|_)API_KEY$/;

/** `subscription`: the vendor CLI uses its own login; API-key variables are removed. */
export type AuthMode = "subscription" | "api-key";

export function isApiKeyVar(name: string): boolean {
  return (API_KEY_ENV_VARS as readonly string[]).includes(name) || API_KEY_PATTERN.test(name);
}

/** Return a copy without any API-key variable. */
export function stripApiKeys(env: Readonly<Record<string, string>>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(env)) {
    if (!isApiKeyVar(name)) out[name] = value;
  }
  return out;
}

export interface ChildEnvOptions {
  /** Host variable names to copy when set. `BASE_ENV_ALLOWLIST` is always included. */
  allow?: readonly string[];
  /** Where allowlisted values are read from. Only the allowlisted names are read. */
  host: Readonly<Record<string, string | undefined>>;
  auth: AuthMode;
}

/**
 * Build a child env from `reqEnv` plus allowlisted host variables. `reqEnv`
 * wins over the host. In subscription mode every API-key variable is
 * removed, whichever side it came from.
 */
export function buildChildEnv(
  reqEnv: Readonly<Record<string, string>>,
  options: ChildEnvOptions,
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const name of new Set([...BASE_ENV_ALLOWLIST, ...(options.allow ?? [])])) {
    const value = options.host[name];
    if (typeof value === "string") env[name] = value;
  }
  for (const [name, value] of Object.entries(reqEnv)) env[name] = value;
  return options.auth === "subscription" ? stripApiKeys(env) : env;
}
