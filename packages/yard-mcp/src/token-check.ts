import type { YardTool } from "./catalogue.js";
import type { YardTransport } from "./registry.js";

export interface TokenCheckRequest {
  token: string | undefined;
  tool: YardTool;
  transport: YardTransport;
}

export type TokenDecision = { ok: true } | { ok: false; reason: string };

/**
 * Runs before every tool call. B-31 replaces the default with the per-task
 * token check from ADR 0006 (task, project, tool groups, depth, budget, expiry).
 */
export type TokenCheck = (request: TokenCheckRequest) => TokenDecision | Promise<TokenDecision>;

/**
 * Stdio default until B-31: every call passes. A stdio server is only reachable
 * by the process that spawned it, and nothing behind the tools is built yet.
 */
export const allowAllTokens: TokenCheck = () => ({ ok: true });

/**
 * HTTP default: every call is refused until the caller passes a real
 * `checkToken`, so a handler mounted without one never serves tools.
 */
export const denyUnconfiguredTokens: TokenCheck = () => ({
  ok: false,
  reason: "token check not configured",
});
