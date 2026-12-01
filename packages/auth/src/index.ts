import { UnimplementedAuthPolicy } from "@rakuen/core";

/**
 * better-auth plugins this package will mount.
 * Organizations are first-class now: a team and clients are coming, so this
 * is not a single-org install with SSO bolted on later.
 */
export const PLANNED_AUTH_PLUGINS = [
  "email-password",
  "github-oauth",
  "two-factor",
  "passkey",
  "organization",
  "api-key",
] as const;

export type PlannedAuthPlugin = (typeof PLANNED_AUTH_PLUGINS)[number];

export class BetterAuthPolicy extends UnimplementedAuthPolicy {
  readonly id = "better-auth";
}
