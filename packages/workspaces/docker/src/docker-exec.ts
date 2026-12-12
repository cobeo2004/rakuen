/** Account the workspace shell runs as. Never root. */
export const DOCKER_PTY_USER = "yard";

const ROOT_USERS = new Set(["root", "0"]);

/** Rejects `root`, uid `0`, and either one with a group (`0:0`, `root:wheel`). */
export function assertNonRootUser(user: string): void {
  const name = user.split(":")[0]?.trim() ?? "";
  if (name === "" || ROOT_USERS.has(name)) {
    throw new Error(`workspace user must not be root (got ${user || "empty"})`);
  }
}

/** `docker exec` argv. The shell is interactive and drops to `yard`. */
export function containerCommand(container: string, user = DOCKER_PTY_USER): string[] {
  assertNonRootUser(user);
  if (container.trim() === "") throw new Error("container name is required");
  return ["docker", "exec", "-i", "-t", "-u", user, "-e", "TERM=xterm-256color", container, "sh"];
}
