import type { OrgRef } from "../data/types";
import { parseGlobalQuery, type Role } from "../router/routes";

/** The dev principal from `?role=`, `?userId=`, `?startedBy=`, `?name=` until better-auth lands. */
export interface Principal {
  role: Role;
  userId: string;
  startedBy: string | null;
  name: string;
}

export function principalFrom(search: string): Principal {
  const query = parseGlobalQuery(search);
  return {
    role: query.role,
    userId: query.userId,
    startedBy: query.startedBy,
    name: query.name ?? (query.role === "viewer" ? "Avery Q." : "Simon N."),
  };
}

/** A role as a caption reads it: "owner" is "Owner". */
export function roleName(role: Role): string {
  return role.charAt(0).toUpperCase() + role.slice(1);
}

/**
 * The role the org switcher shows under an org (B-53). Until sign-in lands the
 * dev role from `?role=` is the person's role: it is what every screen checks,
 * and it carries over when they switch orgs, so it wins wherever it is set.
 * Without it, the org on show uses the dev principal's default (what its
 * screens check), and every other org shows the role the org list gives.
 */
export function orgRoleFor(
  org: Pick<OrgRef, "slug" | "role">,
  current: string | undefined,
  search: string,
): Role {
  const query = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  if (org.slug === current || query.has("role")) return principalFrom(search).role;
  return org.role;
}
