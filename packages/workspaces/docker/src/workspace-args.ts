/**
 * Pure argv builders for the Docker workspace. Nothing here starts a process,
 * so the shape of every `docker` call is unit-tested without a daemon.
 */
import { assertNonRootUser } from "./docker-exec.js";

/** Image the provider uses when neither the spec nor the options name one. Built by B-02. */
export const DEFAULT_WORKSPACE_IMAGE = "yard-ws-headless";
/** Working directory inside the container. */
export const DEFAULT_WORKDIR = "/workspace";
/** Every workspace container name starts with this, so the provider never acts on another container. */
export const WORKSPACE_NAME_PREFIX = "rakuen-ws-";

const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const SOCKET_HINT = /docker\.sock/i;

export interface CreateArgsInput {
  name: string;
  image: string;
  user: string;
  workdir: string;
  /** `runsc` or another named runtime. Undefined means the daemon default. */
  runtime?: string;
  labels: Readonly<Record<string, string>>;
  /** Names only. Values reach `docker` through its environment, never the argv. */
  envNames: readonly string[];
}

export function assertWorkdir(workdir: string): void {
  if (!workdir.startsWith("/") || workdir.includes("\0")) {
    throw new Error(`workdir must be an absolute path (got ${workdir})`);
  }
}

export function assertEnvName(name: string): void {
  if (!ENV_NAME.test(name)) throw new Error(`invalid env name ${JSON.stringify(name)}`);
}

export function assertFilePath(path: string): void {
  if (path.length === 0 || path.includes("\0")) {
    throw new Error("file path must be a non-empty string without NUL bytes");
  }
}

export function assertWorkspaceName(name: string): void {
  if (!name.startsWith(WORKSPACE_NAME_PREFIX) || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]+$/.test(name)) {
    throw new Error(`not a Docker workspace: ${name}`);
  }
}

/** `rakuen-ws-<task>-<suffix>`, trimmed to Docker's allowed characters. */
export function workspaceName(task: string, suffix: string): string {
  const slug = task
    .toLowerCase()
    .replace(/[^a-z0-9_.-]+/g, "-")
    .replace(/^[-_.]+|[-_.]+$/g, "")
    .slice(0, 40);
  const name = `${WORKSPACE_NAME_PREFIX}${slug || "task"}-${suffix}`;
  assertWorkspaceName(name);
  return name;
}

/**
 * Picks `runsc` (gVisor) when the daemon lists it, otherwise the default
 * runtime. `runtimesJson` is `docker info --format '{{json .Runtimes}}'`.
 */
export function pickRuntime(runtimesJson: string): string | undefined {
  let runtimes: unknown;
  try {
    runtimes = JSON.parse(runtimesJson);
  } catch {
    return undefined;
  }
  if (runtimes && typeof runtimes === "object" && "runsc" in runtimes) return "runsc";
  return undefined;
}

/**
 * Throws when an argv would bind the Docker socket into the container.
 * The builders never add a mount; this guards future edits.
 */
export function assertNoDockerSocket(argv: readonly string[]): void {
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? "";
    const isMountFlag = /^(-v|--volume|--mount)(=|$)/.test(arg);
    const value = arg.includes("=") && isMountFlag ? arg : argv[i + 1];
    if (isMountFlag && value && SOCKET_HINT.test(value)) {
      throw new Error("workspace containers must not mount the Docker socket");
    }
  }
}

/** `docker run -d ...` for a long-lived, non-root workspace container. */
export function createArgs(input: CreateArgsInput): string[] {
  assertNonRootUser(input.user);
  assertWorkdir(input.workdir);
  assertWorkspaceName(input.name);
  if (input.image.trim() === "") throw new Error("image is required");
  const argv = ["run", "-d", "--init", "--name", input.name];
  if (input.runtime) argv.push("--runtime", input.runtime);
  argv.push(
    "--user",
    input.user,
    "--workdir",
    input.workdir,
    "--security-opt",
    "no-new-privileges",
  );
  for (const [key, value] of Object.entries(input.labels)) argv.push("--label", `${key}=${value}`);
  for (const name of input.envNames) {
    assertEnvName(name);
    argv.push("-e", name);
  }
  argv.push(input.image, "tail", "-f", "/dev/null");
  assertNoDockerSocket(argv);
  return argv;
}

/**
 * Makes the workdir exist and belong to the workspace user. Docker creates
 * `--workdir` as root, so this one fixed command runs as uid 0 at setup.
 */
export function prepareWorkdirArgs(name: string, user: string, workdir: string): string[] {
  assertNonRootUser(user);
  assertWorkdir(workdir);
  return [
    "exec",
    "-u",
    "0",
    name,
    "sh",
    "-c",
    'mkdir -p -- "$1" && chown -- "$2" "$1"',
    "sh",
    workdir,
    user,
  ];
}

/**
 * `docker exec` as the workspace user. With `args`, `command` is the program
 * and nothing goes through a shell. Without `args`, `command` runs under `sh -c`.
 */
export function execArgs(
  name: string,
  user: string,
  workdir: string,
  command: string,
  args?: readonly string[],
  stdin = false,
): string[] {
  assertNonRootUser(user);
  assertWorkdir(workdir);
  if (command.trim() === "") throw new Error("command is required");
  const argv = ["exec", ...(stdin ? ["-i"] : []), "-u", user, "-w", workdir, name];
  if (args) argv.push(command, ...args);
  else argv.push("sh", "-c", command);
  return argv;
}

/** Reads stdin into `path`, creating parent folders. Relative paths resolve against the workdir. */
export function writeFileArgs(name: string, user: string, workdir: string, path: string): string[] {
  assertFilePath(path);
  return execArgs(
    name,
    user,
    workdir,
    "sh",
    ["-c", 'mkdir -p -- "$(dirname -- "$1")" && cat > "$1"', "sh", path],
    true,
  );
}

export function readFileArgs(name: string, user: string, workdir: string, path: string): string[] {
  assertFilePath(path);
  return execArgs(name, user, workdir, "cat", ["--", path]);
}

export function destroyArgs(name: string): string[] {
  assertWorkspaceName(name);
  return ["rm", "-f", "-v", name];
}
