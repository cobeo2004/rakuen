import { type ChildProcess, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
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
  PROVIDER_LABEL,
  parseRuntimes,
  prepareWorkdirArgs,
  readFileArgs,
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
      },
      envFromStdin: envFile.length > 0,
    });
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
  PROVIDER_LABEL,
  parseRuntimes,
  WORKSPACE_NAME_PREFIX,
} from "./workspace-args.js";
