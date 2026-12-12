/**
 * Pure argv builders for the Docker workspace. Nothing here starts a process,
 * so the shape of every `docker` call is unit-tested without a daemon.
 */
import { assertNonRootUser } from "./docker-exec.js";

/** Image the provider uses when neither the spec nor the options name one. Built by B-02. */
export const DEFAULT_WORKSPACE_IMAGE = "yard-ws-headless";
/** Working directory inside the container. */
export const DEFAULT_WORKDIR = "/workspace";
/** Every workspace container name starts with this. */
export const WORKSPACE_NAME_PREFIX = "rakuen-ws-";
/** Label that marks a container as this provider's, checked by `adopt`. */
export const PROVIDER_LABEL = "dev.rakuen.provider";
/** `<hostname>:<pid>` of the process that made the container, for a dead-owner sweep. */
export const OWNER_LABEL = "dev.rakuen.owner";
/** Default `--pids-limit`. */
export const DEFAULT_PIDS_LIMIT = 512;

const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
/**
 * Names that look like a GitHub, Slack, or Linear credential. AGENTS.md hard
 * rule 6 keeps those out of harness processes. This is a backstop; the caller
 * owns what goes into `spec.env`.
 */
const OUTWARD_TOKEN = /^(GH|GITHUB|SLACK|LINEAR)_.*(TOKEN|KEY|SECRET|PAT)/i;
/** Docker image reference: optional registry host, lowercase path, tag, digest. No leading `-`. */
const IMAGE_REF =
  /^(?:[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?(?::[0-9]+)?\/)?[a-z0-9]+(?:(?:[._]|__|-+)[a-z0-9]+)*(?:\/[a-z0-9]+(?:(?:[._]|__|-+)[a-z0-9]+)*)*(?::[A-Za-z0-9_][A-Za-z0-9_.-]{0,127})?(?:@sha256:[a-f0-9]{64})?$/;
const NETWORK = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/;

export interface CreateArgsInput {
  name: string;
  image: string;
  user: string;
  workdir: string;
  /** `runsc` or another named runtime. Undefined means the daemon default. */
  runtime?: string;
  /** `none` by default. `host` and `container:*` are refused. */
  network: string;
  pidsLimit: number;
  /** `docker run --memory`, for example `2g`. */
  memory?: string;
  /** `docker run --cpus`, for example `1.5`. */
  cpus?: string;
  labels: Readonly<Record<string, string>>;
  /**
   * When true, `docker run` reads workspace env from stdin (`--env-file
   * /dev/stdin`). Pipe `envFileContents(env)` to it. Values never appear in
   * the argv or in the `docker` client's own environment.
   */
  envFromStdin: boolean;
}

export function assertWorkdir(workdir: string): void {
  if (!workdir.startsWith("/") || /[\0\n\r]/.test(workdir)) {
    throw new Error(`workdir must be an absolute path (got ${workdir})`);
  }
}

export function assertImage(image: string): void {
  if (!IMAGE_REF.test(image)) throw new Error(`invalid image reference ${JSON.stringify(image)}`);
}

export function assertEnvName(name: string): void {
  if (!ENV_NAME.test(name)) throw new Error(`invalid env name ${JSON.stringify(name)}`);
  if (/^DOCKER_/i.test(name)) {
    throw new Error(`workspace env must not set ${name}; DOCKER_* variables are refused`);
  }
  if (OUTWARD_TOKEN.test(name)) {
    throw new Error(`workspace env must not carry ${name}; harnesses never get outward tokens`);
  }
}

/**
 * `NAME=value` lines for `docker run --env-file /dev/stdin`. The env file is
 * line based, so values with a newline, carriage return, or NUL are refused.
 */
export function envFileContents(env: Readonly<Record<string, string>>): Buffer {
  const lines: string[] = [];
  for (const [name, value] of Object.entries(env)) {
    assertEnvName(name);
    if (/[\r\n\0]/.test(value)) {
      throw new Error(`env value for ${name} must not contain a newline or NUL`);
    }
    lines.push(`${name}=${value}\n`);
  }
  return Buffer.from(lines.join(""), "utf8");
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
 * Runtime names from `docker info --format '{{json .Runtimes}}'`, or
 * `undefined` when the output cannot be read.
 */
export function parseRuntimes(runtimesJson: string): string[] | undefined {
  try {
    const runtimes: unknown = JSON.parse(runtimesJson);
    if (runtimes && typeof runtimes === "object" && !Array.isArray(runtimes)) {
      return Object.keys(runtimes);
    }
  } catch {
    // fall through
  }
  return undefined;
}

/**
 * Throws when an argv would bind the Docker socket or run privileged. The
 * builders never add a mount; this guards future edits.
 */
export function assertNoDockerSocket(argv: readonly string[]): void {
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? "";
    if (/^--privileged(=|$)/.test(arg)) {
      throw new Error("workspace containers must not run privileged");
    }
    let value: string | undefined;
    if (/^(-v|--volume|--mount)$/.test(arg)) value = argv[i + 1];
    else if (/^(--volume|--mount)=/.test(arg)) value = arg;
    else if (/^-v./.test(arg)) value = arg;
    if (value && /docker\.sock/i.test(value)) {
      throw new Error("workspace containers must not mount the Docker socket");
    }
  }
}

/** `docker run -d ...` for a long-lived, non-root, locked-down workspace container. */
export function createArgs(input: CreateArgsInput): string[] {
  assertNonRootUser(input.user);
  assertWorkdir(input.workdir);
  assertWorkspaceName(input.name);
  assertImage(input.image);
  if (!NETWORK.test(input.network) || input.network === "host") {
    throw new Error(`invalid workspace network ${JSON.stringify(input.network)}`);
  }
  if (!Number.isInteger(input.pidsLimit) || input.pidsLimit < 1) {
    throw new Error("pidsLimit must be a positive integer");
  }
  if (input.memory !== undefined && !/^[0-9]+[bkmg]?$/i.test(input.memory)) {
    throw new Error(`invalid memory limit ${JSON.stringify(input.memory)}`);
  }
  if (input.cpus !== undefined && !/^[0-9]+(\.[0-9]+)?$/.test(input.cpus)) {
    throw new Error(`invalid cpus limit ${JSON.stringify(input.cpus)}`);
  }
  const argv = ["run", "-d", "--init", "--name", input.name, "--pull", "never"];
  if (input.runtime) argv.push("--runtime", input.runtime);
  argv.push(
    "--user",
    input.user,
    "--workdir",
    input.workdir,
    "--security-opt",
    "no-new-privileges",
    // CHOWN stays in the bounding set only for the uid-0 setup step that hands
    // the workdir to the user. The non-root user never holds it.
    "--cap-drop",
    "ALL",
    "--cap-add",
    "CHOWN",
    "--network",
    input.network,
    "--pids-limit",
    String(input.pidsLimit),
  );
  if (input.memory) argv.push("--memory", input.memory);
  if (input.cpus) argv.push("--cpus", input.cpus);
  for (const [key, value] of Object.entries(input.labels)) argv.push("--label", `${key}=${value}`);
  if (input.envFromStdin) argv.push("--env-file", "/dev/stdin");
  argv.push("--entrypoint", "tail", input.image, "-f", "/dev/null");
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

/**
 * Streaming `docker exec` for a long-running program such as a harness CLI.
 * Always program plus arguments, never `sh -c`. `envFile` names where the
 * call reads `NAME=value` lines (`true` is `/dev/stdin`; `/dev/fd/N` when
 * stdin carries input), so values stay out of the argv and the `docker`
 * client's own environment. `interactive` adds `-i`, forwarding stdin to the
 * program; without it the program's stdin is empty.
 */
export function streamExecArgs(
  name: string,
  user: string,
  workdir: string,
  command: string,
  args: readonly string[],
  envFile: boolean | `/dev/fd/${number}`,
  interactive = false,
): string[] {
  assertNonRootUser(user);
  assertWorkdir(workdir);
  if (command.trim() === "") throw new Error("command is required");
  const envPath = envFile === true ? "/dev/stdin" : envFile === false ? undefined : envFile;
  return [
    "exec",
    ...(interactive ? ["-i"] : []),
    ...(envPath === undefined ? [] : ["--env-file", envPath]),
    "-u",
    user,
    "-w",
    workdir,
    name,
    command,
    ...args,
  ];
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

export function inspectLabelsArgs(name: string): string[] {
  assertWorkspaceName(name);
  return ["inspect", "--type", "container", "--format", "{{json .Config.Labels}}", name];
}

export function destroyArgs(name: string): string[] {
  assertWorkspaceName(name);
  return ["rm", "-f", "-v", name];
}
