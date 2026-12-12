import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { hostname } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  assertPtySize,
  taskId as asTaskId,
  type ExecResult,
  type ProjectId,
  type PtySession,
  type PtySize,
  type TaskId,
  UnimplementedWorkspaceProvider,
  type Workspace,
  type WorkspaceId,
  type WorkspaceSpec,
  workspaceId,
} from "@rakuen/core";
import {
  assertOk,
  createDockerRunner,
  DockerCommandError,
  type DockerRunner,
  killDockerCalls,
  killGroup,
} from "./docker-cli.js";
import { assertNonRootUser, containerCommand, DOCKER_PTY_USER } from "./docker-exec.js";
import { MemoryPty } from "./memory-pty.js";
import { encodeInput, encodeQuit, encodeResize, FrameDecoder } from "./pty-frames.js";
import {
  assertImage,
  assertWorkdir,
  assertWorkspaceName,
  createArgs,
  DEFAULT_PIDS_LIMIT,
  DEFAULT_WORKDIR,
  DEFAULT_WORKSPACE_IMAGE,
  destroyArgs,
  envFileContents,
  execArgs,
  inspectLabelsArgs,
  OWNER_LABEL,
  PROVIDER_LABEL,
  parseRuntimes,
  prepareWorkdirArgs,
  readFileArgs,
  streamExecArgs,
  workspaceName,
  writeFileArgs,
} from "./workspace-args.js";

/** Default cap on what one exec or readFile may return (16 MiB). */
export const DEFAULT_MAX_OUTPUT_BYTES = 16 * 1024 * 1024;

const bridgePath = path.join(path.dirname(fileURLToPath(import.meta.url)), "../bin/pty-bridge.py");

export interface DockerWorkspaceOptions {
  /** `memory` serves a local echo PTY when the task has no container. */
  fallback?: "memory" | "error";
  python?: string;
  bridgePath?: string;
  spawn?: (file: string, args: readonly string[]) => ChildProcess;
  /**
   * Image for `create` when the spec has none. Defaults to `yard-ws-headless`,
   * which B-02 builds. Until then, set this to an image that exists locally.
   */
  image?: string;
  /** Non-root account the container and every exec run as. Default `yard`. */
  user?: string;
  /** Working directory inside the container. Default `/workspace`. */
  workdir?: string;
  /**
   * `auto` (default) uses `runsc` when `docker info` lists it, and otherwise
   * the daemon default with a warning. `require-runsc` refuses to create a
   * workspace without gVisor. Any other value is passed to `--runtime` as is.
   */
  runtime?: string;
  /** `--network`. Default `none`. `host` is refused. Harness turns that call an API need a network. */
  network?: string;
  /** `--pids-limit`. Default 512. */
  pidsLimit?: number;
  /** `--memory`, for example `2g`. No limit by default. */
  memory?: string;
  /** `--cpus`, for example `1.5`. No limit by default. */
  cpus?: string;
  /** Cap on the bytes one exec or readFile may return. Default 16 MiB. */
  maxOutputBytes?: number;
  /** Runs `docker` CLI calls. Tests inject a fake. */
  docker?: DockerRunner;
  /** Where the provider reports its runtime choice. Default `console.info`. */
  log?: (message: string) => void;
  /** Where the provider warns about running without gVisor. Default `console.warn`. */
  warn?: (message: string) => void;
  /** Suffix for container names. Default: 8 random hex characters. */
  nameSuffix?: () => string;
  /**
   * Starts the host process behind `spawnExec`. Tests inject a fake. The
   * default spawns it in its own process group, so `kill` reaches `docker`
   * through the `sh -c 'cat | exec docker …'` wrapper too.
   */
  execSpawn?: (file: string, args: readonly string[], io?: ExecSpawnIo) => ChildProcess;
  /**
   * Value of the `dev.rakuen.owner` label on every container this provider
   * makes. Default `<hostname>:<pid>`, so a sweep can find containers whose
   * owner process is gone.
   */
  owner?: string;
  /** Runs one blocking `docker` call for `forceCleanupSync`. Tests inject a fake. */
  dockerSync?: (args: readonly string[], timeoutMs: number) => void;
}

/** Extra plumbing `spawnExec` asks of `execSpawn`. */
export interface ExecSpawnIo {
  /** Open a fourth pipe (fd 3) for the env file, because stdin carries input. */
  envPipe?: boolean;
}

/** How a `spawnExec` process ended. `error` is set when it could not start. */
export interface ExecStreamExit {
  code: number | null;
  signal: string | null;
  error?: Error;
}

/** A running `docker exec`, read as it prints. */
export interface ExecStream {
  readonly stdout: AsyncIterable<Buffer>;
  readonly stderr: AsyncIterable<Buffer>;
  readonly exited: Promise<ExecStreamExit>;
  /** Stops the `docker exec` client. See the note on `spawnExec`. */
  kill(signal?: NodeJS.Signals): void;
}

export interface SpawnExecOptions {
  /** Absolute directory inside the container. Default: the workdir. */
  cwd?: string;
  /** Exactly the variables the program gets on top of the image's own. Sent over a pipe. */
  env?: Readonly<Record<string, string>>;
  /** Text written to the program's stdin (`docker exec -i`), then closed. Default: none. */
  input?: string;
}

class ProcPty implements PtySession {
  readonly id: string;
  size: PtySize;
  private readonly decoder = new FrameDecoder();
  private readonly dataListeners = new Set<(data: string) => void>();
  private readonly exitListeners = new Set<(code: number | null) => void>();
  private paused = false;
  private pending: string[] = [];
  private closed = false;

  constructor(
    private readonly child: ChildProcess,
    size: PtySize,
  ) {
    assertPtySize(size);
    this.size = { ...size };
    this.id = `docker-pty-${child.pid ?? "pending"}`;
    child.stdout?.on("data", (chunk: Buffer) => {
      for (const text of this.decoder.push(chunk)) {
        if (this.paused) this.pending.push(text);
        else this.emit(text);
      }
    });
    child.on("exit", (code) => {
      if (this.closed) return;
      this.closed = true;
      for (const listener of this.exitListeners) listener(code);
    });
  }

  write(data: string): boolean {
    if (this.closed || !this.child.stdin) return false;
    return this.child.stdin.write(encodeInput(data));
  }

  resize(size: PtySize): void {
    assertPtySize(size);
    this.size = { ...size };
    this.child.stdin?.write(encodeResize(size.cols, size.rows));
  }

  pause(): void {
    this.paused = true;
  }

  resume(): void {
    this.paused = false;
    const chunk = this.pending.join("");
    this.pending = [];
    if (chunk.length > 0) this.emit(chunk);
  }

  onData(listener: (data: string) => void): () => void {
    this.dataListeners.add(listener);
    return () => this.dataListeners.delete(listener);
  }

  onExit(listener: (code: number | null) => void): () => void {
    this.exitListeners.add(listener);
    return () => this.exitListeners.delete(listener);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.child.stdin?.write(encodeQuit());
    this.child.kill();
  }

  private emit(data: string): void {
    for (const listener of this.dataListeners) listener(data);
  }
}

/** What the provider knows about a workspace it created or adopted. */
interface KnownWorkspace {
  taskId: TaskId;
  projectId: string;
}

/**
 * Headless Docker workspace, driven through the `docker` CLI.
 *
 * `create` starts a long-lived, locked-down container (non-root user, all
 * capabilities dropped but the one the setup step needs, no network by
 * default, a pids limit, `runsc` when the daemon has it, no mounts). `exec`,
 * `writeFile`, and `readFile` go through `docker exec` as that user, and
 * `destroy` removes the container. Every method acts only on workspaces this
 * provider created or adopted. `openPty` execs `sh` in the task's container.
 * With no container, `fallback: "memory"` returns an in-process session so
 * the pane and the tests still run. `snapshot`, `screenshot`, and `record`
 * throw `NotImplementedError` (desktop capture is B-32).
 */
export class DockerWorkspaceProvider extends UnimplementedWorkspaceProvider {
  readonly id = "docker";
  /** Task id to container name, for `openPty`. */
  private readonly containers = new Map<string, string>();
  /** Container name to what the provider knows about it. */
  private readonly workspaces = new Map<string, KnownWorkspace>();
  /** Tasks whose `create` is in flight, so a second concurrent create is refused. */
  private readonly creating = new Set<string>();
  /** Container names whose `create` is in flight, for `forceCleanupSync`. */
  private readonly pendingNames = new Set<string>();
  /** `spawnExec` processes still running, for `forceCleanupSync`. */
  private readonly execChildren = new Set<ChildProcess>();
  private readonly options: DockerWorkspaceOptions;
  private readonly docker: DockerRunner;
  private readonly user: string;
  private readonly workdir: string;
  private readonly maxOutputBytes: number;
  private runtime: Promise<string | undefined> | undefined;

  constructor(options: DockerWorkspaceOptions = {}) {
    super();
    this.options = options;
    this.docker = options.docker ?? createDockerRunner();
    this.user = options.user ?? DOCKER_PTY_USER;
    this.workdir = options.workdir ?? DEFAULT_WORKDIR;
    this.maxOutputBytes = options.maxOutputBytes ?? DEFAULT_MAX_OUTPUT_BYTES;
    assertNonRootUser(this.user);
    assertWorkdir(this.workdir);
    if (options.image !== undefined) assertImage(options.image);
  }

  /** Points a task's `openPty` at one of this provider's containers. */
  bindContainer(taskId: TaskId, container: string): void {
    assertWorkspaceName(container);
    this.containers.set(taskId, container);
  }

  override async create(spec: WorkspaceSpec): Promise<Workspace> {
    if (spec.level === "desktop") {
      throw new Error("the docker provider is headless; desktop workspaces need cua (B-32)");
    }
    if (spec.repoUrl !== undefined || spec.baseRef !== undefined) {
      throw new Error("the docker provider does not clone repos yet; clone with exec after create");
    }
    const existing = this.containers.get(spec.taskId);
    if (existing && this.workspaces.has(existing)) {
      throw new Error(`task ${spec.taskId} already has workspace ${existing}; destroy it first`);
    }
    if (this.creating.has(spec.taskId)) {
      throw new Error(`task ${spec.taskId} already has a workspace being created`);
    }
    // Reserve the task before the first await, so two concurrent creates
    // for one task cannot both pass the check above.
    this.creating.add(spec.taskId);
    try {
      return await this.createReserved(spec);
    } finally {
      this.creating.delete(spec.taskId);
    }
  }

  private async createReserved(spec: WorkspaceSpec): Promise<Workspace> {
    const env = spec.env ?? {};
    const envFile = envFileContents(env);
    const image = spec.image ?? this.options.image ?? DEFAULT_WORKSPACE_IMAGE;
    assertImage(image);
    const runtime = await this.resolveRuntime();
    const name = workspaceName(spec.taskId, (this.options.nameSuffix ?? defaultSuffix)());
    const argv = createArgs({
      name,
      image,
      user: this.user,
      workdir: this.workdir,
      runtime,
      network: this.options.network ?? "none",
      pidsLimit: this.options.pidsLimit ?? DEFAULT_PIDS_LIMIT,
      memory: this.options.memory,
      cpus: this.options.cpus,
      labels: {
        ...spec.labels,
        [PROVIDER_LABEL]: "docker",
        "dev.rakuen.task": spec.taskId,
        "dev.rakuen.project": spec.projectId,
        [OWNER_LABEL]: this.options.owner ?? `${hostname()}:${process.pid}`,
      },
      envFromStdin: envFile.length > 0,
    });
    this.pendingNames.add(name);
    try {
      // `docker run` can create the container and then fail to start it
      // (unknown user, OCI or runsc error). Remove it on any failure here.
      assertOk(
        "run",
        await this.docker(argv, envFile.length > 0 ? { input: envFile, stdinPipe: true } : {}),
      );
      assertOk(
        "exec (prepare workdir)",
        await this.docker(prepareWorkdirArgs(name, this.user, this.workdir)),
      );
      // The string check cannot see an image that maps a name to uid 0.
      const uid = assertOk(
        "exec (check user)",
        await this.docker(execArgs(name, this.user, this.workdir, "id", ["-u"])),
      );
      if (uid.stdout.toString("utf8").trim() === "0") {
        throw new Error(`workspace user ${this.user} is uid 0 in image ${image}`);
      }
    } catch (error) {
      // A name conflict means the container is someone else's; leave it.
      const conflict = error instanceof DockerCommandError && /already in use/i.test(error.stderr);
      if (!conflict) await this.docker(destroyArgs(name)).catch(() => undefined);
      throw error;
    } finally {
      this.pendingNames.delete(name);
    }
    this.workspaces.set(name, { taskId: spec.taskId, projectId: spec.projectId });
    this.bindContainer(spec.taskId, name);
    return { id: workspaceId(name), level: "container", cwd: this.workdir, taskId: spec.taskId };
  }

  /**
   * Takes back a workspace container this provider made earlier, for example
   * after a restart. Refuses a container without this provider's label, one
   * labelled for another project, and one whose task already has a different
   * live workspace on this provider.
   */
  async adopt(workspace: WorkspaceId, projectId: ProjectId): Promise<Workspace> {
    assertWorkspaceName(workspace);
    const known = this.workspaces.get(workspace);
    if (known) {
      if (known.projectId !== projectId) {
        throw new Error(`${workspace} belongs to project ${known.projectId}, not ${projectId}`);
      }
      return { id: workspace, level: "container", cwd: this.workdir, taskId: known.taskId };
    }
    const result = assertOk("inspect", await this.docker(inspectLabelsArgs(workspace)));
    let labels: Record<string, string> = {};
    try {
      labels = JSON.parse(result.stdout.toString("utf8")) ?? {};
    } catch {
      // treated as unlabelled below
    }
    const task = labels["dev.rakuen.task"];
    const project = labels["dev.rakuen.project"];
    if (labels[PROVIDER_LABEL] !== "docker" || !task || !project) {
      throw new Error(`${workspace} is not a Docker workspace made by this provider`);
    }
    if (project !== projectId) {
      throw new Error(`${workspace} belongs to project ${project}, not ${projectId}`);
    }
    const taskId = asTaskId(task);
    const bound = this.containers.get(taskId);
    if ((bound && this.workspaces.has(bound)) || this.creating.has(taskId)) {
      throw new Error(`task ${taskId} already has a workspace on this provider; destroy it first`);
    }
    this.workspaces.set(workspace, { taskId, projectId: project });
    this.bindContainer(taskId, workspace);
    return { id: workspace, level: "container", cwd: this.workdir, taskId };
  }

  override async exec(
    workspace: WorkspaceId,
    command: string,
    args?: readonly string[],
  ): Promise<ExecResult> {
    this.known(workspace);
    const result = await this.docker(execArgs(workspace, this.user, this.workdir, command, args), {
      maxOutputBytes: this.maxOutputBytes,
    });
    return {
      exitCode: result.exitCode,
      stdout: result.stdout.toString("utf8"),
      stderr: result.stderr.toString("utf8"),
    };
  }

  /**
   * Starts `command args` in the workspace as the workspace user and streams
   * its output (B-13: a harness CLI's stream-json). No shell is involved. Env
   * goes over stdin as an env file, under the same name rules as `create`.
   * The exit code is the program's own. `kill` stops the `docker exec`
   * client; the program inside the container may outlive it (the B-11
   * follow-up on timeouts), so callers destroy the workspace when done.
   */
  spawnExec(
    workspace: WorkspaceId,
    command: string,
    args: readonly string[],
    options: SpawnExecOptions = {},
  ): ExecStream {
    this.known(workspace);
    const cwd = options.cwd ?? this.workdir;
    const envFile = envFileContents(options.env ?? {});
    const hasEnv = envFile.length > 0;
    const hasInput = options.input !== undefined;
    const launch = this.options.execSpawn ?? defaultExecSpawn;
    let child: ChildProcess;
    if (hasEnv && hasInput) {
      // Stdin carries the input, so the env file comes on fd 3. `cat` turns
      // Node's socket into a real pipe that docker can open by path (fd 6);
      // fd 5 hands the original stdin back to docker for `-i`.
      const argv = streamExecArgs(workspace, this.user, cwd, command, args, "/dev/fd/6", true);
      child = launch(
        "sh",
        [
          "-c",
          'exec 5<&0; cat <&3 | { exec 6<&0 0<&5 5<&- 3<&-; exec "$0" "$@"; }',
          "docker",
          ...argv,
        ],
        { envPipe: true },
      );
    } else if (hasEnv) {
      const argv = streamExecArgs(workspace, this.user, cwd, command, args, true);
      child = launch("sh", ["-c", 'cat | exec "$0" "$@"', "docker", ...argv]);
    } else {
      const argv = streamExecArgs(workspace, this.user, cwd, command, args, false, hasInput);
      child = launch("docker", argv);
    }
    this.execChildren.add(child);
    const exited = new Promise<ExecStreamExit>((resolve) => {
      let settled = false;
      child.once("error", (error) => {
        this.execChildren.delete(child);
        if (settled) return;
        settled = true;
        resolve({ code: null, signal: null, error });
      });
      child.once("close", (code, signal) => {
        this.execChildren.delete(child);
        if (settled) return;
        settled = true;
        resolve({ code, signal });
      });
    });
    // A program that exits before docker reads stdin makes the write fail
    // with EPIPE. The exit code already says what happened.
    child.stdin?.on("error", () => {});
    if (hasEnv && hasInput) {
      const envPipe = child.stdio[3];
      if (!envPipe || !("write" in envPipe)) {
        throw new Error("docker exec was started without the env pipe");
      }
      envPipe.on("error", () => {});
      envPipe.end(envFile);
      child.stdin?.end(options.input);
    } else if (hasEnv) child.stdin?.end(envFile);
    else child.stdin?.end(options.input);
    const stdout = child.stdout;
    const stderr = child.stderr;
    if (!stdout || !stderr)
      throw new Error("docker exec was started without stdout or stderr pipes");
    return {
      stdout,
      stderr,
      exited,
      kill(signal: NodeJS.Signals = "SIGTERM") {
        if (child.exitCode !== null || child.signalCode !== null) return;
        // The default spawn makes the child a process-group leader; signal
        // the group so `cat` and `docker` behind `sh` stop too.
        if (isGroupLeader(child)) killGroup(child, signal);
        else child.kill(signal);
      },
    };
  }

  override async writeFile(
    workspace: WorkspaceId,
    file: string,
    contents: Uint8Array,
  ): Promise<void> {
    this.known(workspace);
    assertOk(
      "exec (write file)",
      await this.docker(writeFileArgs(workspace, this.user, this.workdir, file), {
        input: contents,
        maxOutputBytes: this.maxOutputBytes,
      }),
    );
  }

  override async readFile(workspace: WorkspaceId, file: string): Promise<Uint8Array> {
    this.known(workspace);
    const result = assertOk(
      "exec (read file)",
      await this.docker(readFileArgs(workspace, this.user, this.workdir, file), {
        maxOutputBytes: this.maxOutputBytes,
      }),
    );
    return new Uint8Array(result.stdout);
  }

  /**
   * Removes the container. A container that is already gone is not an error,
   * and an id this provider does not know is left alone (adopt it first).
   */
  override async destroy(workspace: WorkspaceId): Promise<void> {
    assertWorkspaceName(workspace);
    if (!this.workspaces.has(workspace)) return;
    const result = await this.docker(destroyArgs(workspace));
    if (result.exitCode !== 0 && !/no such container/i.test(result.stderr.toString("utf8"))) {
      assertOk("rm", result);
    }
    this.workspaces.delete(workspace);
    for (const [task, container] of this.containers) {
      if (container === workspace) this.containers.delete(task);
    }
  }

  /**
   * Last-resort cleanup before a forced exit (a second Ctrl-C, SIGTERM, an
   * uncaught error). Blocking, so it can run in a signal or `exit` handler:
   * SIGKILLs every `spawnExec` process and in-flight `docker` call, then runs
   * `docker rm -f -v` for every container this provider made or is making,
   * each with a short timeout. Returns the names it tried. Never throws.
   * A container that a killed `docker run` still manages to create after
   * this keeps its owner label; sweeping dead owners is a follow-up.
   */
  forceCleanupSync(timeoutMs = 5_000): string[] {
    for (const child of this.execChildren) {
      if (isGroupLeader(child)) killGroup(child, "SIGKILL");
      else child.kill("SIGKILL");
    }
    this.execChildren.clear();
    killDockerCalls("SIGKILL");
    const names = [...new Set([...this.workspaces.keys(), ...this.pendingNames])];
    const run = this.options.dockerSync ?? defaultDockerSync;
    for (const name of names) {
      try {
        run(destroyArgs(name), timeoutMs);
      } catch {
        // best effort: the process is exiting
      }
      this.workspaces.delete(name);
      for (const [task, container] of this.containers) {
        if (container === name) this.containers.delete(task);
      }
    }
    this.pendingNames.clear();
    return names;
  }

  /** Containers this provider made or is making and has not removed yet. */
  liveWorkspaceNames(): string[] {
    return [...new Set([...this.workspaces.keys(), ...this.pendingNames])];
  }

  private known(workspace: WorkspaceId): KnownWorkspace {
    assertWorkspaceName(workspace);
    const known = this.workspaces.get(workspace);
    if (!known) {
      throw new Error(`unknown workspace ${workspace}; create or adopt it on this provider first`);
    }
    return known;
  }

  /** The runtime `create` passes to `--runtime`, picked once and logged. */
  private resolveRuntime(): Promise<string | undefined> {
    this.runtime ??= this.detectRuntime().catch((error: unknown) => {
      // Let the next create try again, for example once the daemon is up.
      this.runtime = undefined;
      throw error;
    });
    return this.runtime;
  }

  private async detectRuntime(): Promise<string | undefined> {
    const log = this.options.log ?? ((message: string) => console.info(message));
    const warn = this.options.warn ?? ((message: string) => console.warn(message));
    const wanted = this.options.runtime ?? "auto";
    if (wanted !== "auto" && wanted !== "require-runsc") {
      log(`workspace-docker: runtime ${wanted} (configured)`);
      return wanted;
    }
    const result = assertOk("info", await this.docker(["info", "--format", "{{json .Runtimes}}"]));
    const runtimes = parseRuntimes(result.stdout.toString("utf8"));
    if (runtimes?.includes("runsc")) {
      log("workspace-docker: runtime runsc (gVisor found)");
      return "runsc";
    }
    const why = runtimes ? "runsc not installed" : "could not read docker info runtimes";
    if (wanted === "require-runsc") {
      throw new Error(`workspace-docker: runsc is required but unavailable (${why})`);
    }
    warn(`workspace-docker: runtime default, without gVisor (${why})`);
    return undefined;
  }

  override async openPty(taskId: TaskId, size: PtySize): Promise<PtySession> {
    assertPtySize(size);
    const container = this.containers.get(taskId);
    if (!container) {
      if ((this.options.fallback ?? "error") === "memory") return new MemoryPty(size);
      throw new Error(`no container for task ${taskId}`);
    }
    assertWorkspaceName(container);
    const launch = this.options.spawn ?? spawn;
    const child = launch(this.options.python ?? "python3", [
      this.options.bridgePath ?? bridgePath,
      ...containerCommand(container, this.user, this.workdir),
    ]);
    return new ProcPty(child, size);
  }
}

const groupLeaders = new WeakSet<ChildProcess>();

function isGroupLeader(child: ChildProcess): boolean {
  return groupLeaders.has(child);
}

function defaultExecSpawn(file: string, args: readonly string[], io?: ExecSpawnIo): ChildProcess {
  const stdio: Array<"pipe"> = io?.envPipe
    ? ["pipe", "pipe", "pipe", "pipe"]
    : ["pipe", "pipe", "pipe"];
  const child = spawn(file, [...args], { stdio, detached: true });
  groupLeaders.add(child);
  return child;
}

/**
 * A tiny Node program that runs `docker` in a new process group and waits
 * for it. `spawnSync` has no `detached`, so without this the blocking
 * `docker rm` would sit in yard's own group, and a third Ctrl-C from the
 * terminal would kill it halfway. The wrapper ignores those signals too, and
 * if the timeout kills the wrapper, the detached `docker` call still finishes.
 */
const DETACHED_DOCKER = [
  'const { spawn } = require("node:child_process");',
  'for (const s of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(s, () => {});',
  'const c = spawn("docker", process.argv.slice(1), { stdio: "ignore", detached: true });',
  'c.on("error", () => process.exit(127));',
  'c.on("exit", (code) => process.exit(code ?? 1));',
].join("\n");

/**
 * Runs one blocking `docker` call outside the caller's process group, so a
 * Ctrl-C at the terminal cannot reach it. Used by `forceCleanupSync`.
 * Returns the exit code, or null if it timed out.
 */
export function runDockerDetachedSync(args: readonly string[], timeoutMs: number): number | null {
  const result = spawnSync(process.execPath, ["-e", DETACHED_DOCKER, "--", ...args], {
    stdio: "ignore",
    timeout: timeoutMs,
    killSignal: "SIGKILL",
  });
  return result.status;
}

function defaultDockerSync(args: readonly string[], timeoutMs: number): void {
  runDockerDetachedSync(args, timeoutMs);
}

function defaultSuffix(): string {
  return randomUUID().replaceAll("-", "").slice(0, 8);
}

export {
  createDockerRunner,
  type DockerCallOptions,
  type DockerCallResult,
  DockerCommandError,
  DockerOutputLimitError,
  type DockerRunner,
  killDockerCalls,
} from "./docker-cli.js";
export { assertNonRootUser, containerCommand, DOCKER_PTY_USER } from "./docker-exec.js";
export { MemoryPty } from "./memory-pty.js";
export { encodeInput, encodeQuit, encodeResize, FrameDecoder } from "./pty-frames.js";
export {
  assertNoDockerSocket,
  createArgs,
  DEFAULT_PIDS_LIMIT,
  DEFAULT_WORKDIR,
  DEFAULT_WORKSPACE_IMAGE,
  OWNER_LABEL,
  PROVIDER_LABEL,
  parseRuntimes,
  streamExecArgs,
  WORKSPACE_NAME_PREFIX,
} from "./workspace-args.js";
