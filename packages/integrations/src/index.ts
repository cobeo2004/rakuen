/**
 * Outward integrations that the control plane talks to, grouped by service.
 * GitHub today; Linear and Slack belong here when they are built. Workers never
 * import this package (AGENTS.md rule 6): only yardd posts outward.
 */
export * from "./github/index.js";
