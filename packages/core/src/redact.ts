/**
 * Mask credential-shaped substrings before they reach a websocket, a log,
 * scrollback, or a recording. Patterns follow docs/harnesses/auth.md: vendor
 * API keys and OAuth tokens never land in a Rakuen store.
 */
const REPLACEMENTS: readonly { pattern: RegExp; replacement: string }[] = [
  // PEM private keys (a GitHub App key, an SSH key), whole or cut off before the end line.
  {
    pattern:
      /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g,
    replacement: "[REDACTED PRIVATE KEY]",
  },
  { pattern: /ghp_[A-Za-z0-9]+/g, replacement: "ghp_•••••••••" },
  // GitHub App installation (ghs_), OAuth (gho_), user-to-server (ghu_), and refresh (ghr_) tokens.
  { pattern: /\b(gh[osur])_[A-Za-z0-9]+/g, replacement: "$1_•••••••••" },
  { pattern: /github_pat_[A-Za-z0-9_]+/g, replacement: "github_pat_•••••••••" },
  { pattern: /sk-ant-[A-Za-z0-9_-]+/g, replacement: "sk-ant-•••••••••" },
  { pattern: /sk-[A-Za-z0-9]{16,}/g, replacement: "sk-•••••••••" },
  { pattern: /xox[baprs]-[A-Za-z0-9-]+/g, replacement: "xox-•••••••••" },
  { pattern: /AKIA[0-9A-Z]{16}/g, replacement: "AKIA•••••••••" },
  {
    pattern:
      /(CLAUDE_CODE_OAUTH_TOKEN|ANTHROPIC_API_KEY|CODEX_API_KEY|OPENAI_API_KEY|CURSOR_API_KEY|GROK_BUILD_API_KEY|CURSOR_AUTH_TOKEN)=([^\s]+)/g,
    replacement: "$1=[REDACTED]",
  },
  { pattern: /Bearer\s+[A-Za-z0-9._~+/-]+=*/g, replacement: "Bearer [REDACTED]" },
  // git's http.extraheader with HTTP basic (B-20 clones with one).
  { pattern: /(authorization:\s*basic)\s+[A-Za-z0-9+/]+=*/gi, replacement: "$1 [REDACTED]" },
  {
    pattern: /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g,
    replacement: "[REDACTED]",
  },
];

export function redactSecrets(input: string): string {
  let output = input;
  for (const rule of REPLACEMENTS) {
    output = output.replace(rule.pattern, rule.replacement);
  }
  return output;
}
