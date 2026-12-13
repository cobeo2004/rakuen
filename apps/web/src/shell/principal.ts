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

/**
 * A role as a caption reads it: "owner" is "Owner". The org switcher shows the
 * dev principal's role under every org (B-53): until sign-in lands that one
 * role is what every screen checks, in whichever org is on show, so the menu
 * and the caption after a switch agree. Per-org roles come with B-27.
 */
export function roleName(role: Role): string {
  return role.charAt(0).toUpperCase() + role.slice(1);
}
