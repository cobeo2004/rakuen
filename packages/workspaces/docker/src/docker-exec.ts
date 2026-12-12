/** Account the workspace shell runs as. Never root. */
export const DOCKER_PTY_USER = "yard";

const USER_PART = /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/;

/**
 * Rejects `root`, uid 0 in any spelling (`0`, `00`), the root group as gid
 * (`yard:0`, `yard:root`), and anything that is not a plain `user[:group]`.
 * This is a string check. The provider also checks `id -u` inside the
 * container after `create`, because an image can map another name to uid 0.
 */
export function assertNonRootUser(user: string): void {
  const [name = "", group, ...rest] = user.split(":");
  const valid =
    rest.length === 0 && USER_PART.test(name) && (group === undefined || USER_PART.test(group));
  const isRoot = (part: string | undefined) => part === "root" || /^0+$/.test(part ?? "");
  if (!valid || isRoot(name) || isRoot(group)) {
    throw new Error(`workspace user must not be root (got ${user || "empty"})`);
  }
}

/** `docker exec` argv. The shell is interactive, drops to `yard`, and starts in the workdir. */
export function containerCommand(
  container: string,
  user = DOCKER_PTY_USER,
  workdir = "/workspace",
): string[] {
  assertNonRootUser(user);
  if (container.trim() === "") throw new Error("container name is required");
  return [
    "docker",
    "exec",
    "-i",
    "-t",
    "-u",
    user,
    "-w",
    workdir,
    "-e",
    "TERM=xterm-256color",
    container,
    "sh",
  ];
}
