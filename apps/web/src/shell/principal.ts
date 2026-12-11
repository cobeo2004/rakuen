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
