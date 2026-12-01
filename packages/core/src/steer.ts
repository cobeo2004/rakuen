import type { OrgRole } from "./auth.js";

export type TerminalMode = "read-write" | "read-only";

/**
 * Who may type into a task terminal. Owners and admins steer any tree.
 * Members steer trees they started. Everyone else, including viewers, is
 * read-only. The server is the authority; the pane only mirrors this.
 */
export function terminalMode(input: {
  role: OrgRole;
  userId: string;
  startedBy?: string;
}): TerminalMode {
  if (input.role === "owner" || input.role === "admin") return "read-write";
  if (
    input.role === "member" &&
    input.startedBy !== undefined &&
    input.startedBy === input.userId
  ) {
    return "read-write";
  }
  return "read-only";
}
