/** Account the workspace shell runs as. Never root. */
export const DOCKER_PTY_USER = "yard";

const ROOT_USERS = new Set(["root", "0"]);

export function assertNonRootUser(user: string): void {
  if (ROOT_USERS.has(user) || user.trim() === "") {
    throw new Error(`pty user must not be root (got ${user || "empty"})`);
  }
}

/** `docker exec` argv. The shell is interactive and drops to `yard`. */
export function containerCommand(container: string, user = DOCKER_PTY_USER): string[] {
  assertNonRootUser(user);
  if (container.trim() === "") throw new Error("container name is required");
  return ["docker", "exec", "-i", "-t", "-u", user, "-e", "TERM=xterm-256color", container, "sh"];
}
