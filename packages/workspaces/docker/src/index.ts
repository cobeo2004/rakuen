import { type ChildProcess, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  assertPtySize,
  type ExecResult,
  type PtySession,
  type PtySize,
  type TaskId,
  UnimplementedWorkspaceProvider,
  type Workspace,
  type WorkspaceId,
  type WorkspaceSpec,
  workspaceId,
} from "@rakuen/core";
import { assertOk, createDockerRunner, type DockerRunner } from "./docker-cli.js";
import { assertNonRootUser, containerCommand, DOCKER_PTY_USER } from "./docker-exec.js";
import { MemoryPty } from "./memory-pty.js";
import { encodeInput, encodeQuit, encodeResize, FrameDecoder } from "./pty-frames.js";
import {
  assertWorkdir,
  assertWorkspaceName,
  createArgs,
  DEFAULT_WORKDIR,
  DEFAULT_WORKSPACE_IMAGE,
  destroyArgs,
  execArgs,
  pickRuntime,
  prepareWorkdirArgs,
  readFileArgs,
  workspaceName,
  writeFileArgs,
} from "./workspace-args.js";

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
   * `auto` (default) uses `runsc` when `docker info` lists it, else the
   * daemon default. Any other value is passed to `--runtime` as is.
   */
  runtime?: string;
  /** Runs `docker` CLI calls. Tests inject a fake. */
  docker?: DockerRunner;
  /** Where the provider reports its runtime choice. Default `console.info`. */
  log?: (message: string) => void;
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

/**
 * Headless Docker workspace, driven through the `docker` CLI.
 *
 * `create` starts a long-lived container as a non-root user, with `runsc`
 * when the daemon has it, and never mounts the Docker socket. `exec`,
 * `writeFile`, and `readFile` go through `docker exec` as that user, and
 * `destroy` removes the container. `openPty` execs `sh` in the task's
 * container. With no container, `fallback: "memory"` returns an in-process
 * session so the pane and the tests still run. `snapshot`, `screenshot`, and
 * `record` throw `NotImplementedError` (desktop capture is B-32).
 */
export class DockerWorkspaceProvider extends UnimplementedWorkspaceProvider {
  readonly id = "docker";
  private readonly containers = new Map<string, string>();
  private readonly options: DockerWorkspaceOptions;
  private readonly docker: DockerRunner;
  private readonly user: string;
  private readonly workdir: string;
  private runtime: Promise<string | undefined> | undefined;

  constructor(options: DockerWorkspaceOptions = {}) {
    super();
    this.options = options;
    this.docker = options.docker ?? createDockerRunner();
    this.user = options.user ?? DOCKER_PTY_USER;
    this.workdir = options.workdir ?? DEFAULT_WORKDIR;
    assertNonRootUser(this.user);
    assertWorkdir(this.workdir);
  }

  bindContainer(taskId: TaskId, container: string): void {
    this.containers.set(taskId, container);
  }

  override async create(spec: WorkspaceSpec): Promise<Workspace> {
    if (spec.level === "desktop") {
      throw new Error("the docker provider is headless; desktop workspaces need cua (B-32)");
    }
    if (spec.repoUrl !== undefined || spec.baseRef !== undefined) {
      throw new Error("the docker provider does not clone repos yet; clone with exec after create");
    }
    const runtime = await this.resolveRuntime();
    const name = workspaceName(spec.taskId, (this.options.nameSuffix ?? defaultSuffix)());
    const env = spec.env ?? {};
    const argv = createArgs({
      name,
      image: spec.image ?? this.options.image ?? DEFAULT_WORKSPACE_IMAGE,
      user: this.user,
      workdir: this.workdir,
      runtime,
      labels: {
        ...spec.labels,
        "dev.rakuen.task": spec.taskId,
        "dev.rakuen.project": spec.projectId,
      },
      envNames: Object.keys(env),
    });
    assertOk("run", await this.docker(argv, { env }));
    try {
      assertOk(
        "exec (prepare workdir)",
        await this.docker(prepareWorkdirArgs(name, this.user, this.workdir)),
      );
    } catch (error) {
      await this.docker(destroyArgs(name)).catch(() => undefined);
      throw error;
    }
    this.bindContainer(spec.taskId, name);
    return { id: workspaceId(name), level: "container", cwd: this.workdir, taskId: spec.taskId };
  }

  override async exec(
    workspace: WorkspaceId,
    command: string,
    args?: readonly string[],
  ): Promise<ExecResult> {
    assertWorkspaceName(workspace);
    const result = await this.docker(execArgs(workspace, this.user, this.workdir, command, args));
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
    assertWorkspaceName(workspace);
    assertOk(
      "exec (write file)",
      await this.docker(writeFileArgs(workspace, this.user, this.workdir, file), {
        input: contents,
      }),
    );
  }

  override async readFile(workspace: WorkspaceId, file: string): Promise<Uint8Array> {
    assertWorkspaceName(workspace);
    const result = assertOk(
      "exec (read file)",
      await this.docker(readFileArgs(workspace, this.user, this.workdir, file)),
    );
    return new Uint8Array(result.stdout);
  }

  /** Removes the container. A container that is already gone is not an error. */
  override async destroy(workspace: WorkspaceId): Promise<void> {
    assertWorkspaceName(workspace);
    const result = await this.docker(destroyArgs(workspace));
    if (result.exitCode !== 0 && !/no such container/i.test(result.stderr.toString("utf8"))) {
      assertOk("rm", result);
    }
    for (const [task, container] of this.containers) {
      if (container === workspace) this.containers.delete(task);
    }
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
    const wanted = this.options.runtime ?? "auto";
    if (wanted !== "auto") {
      log(`workspace-docker: runtime ${wanted} (configured)`);
      return wanted;
    }
    const result = assertOk("info", await this.docker(["info", "--format", "{{json .Runtimes}}"]));
    const runtime = pickRuntime(result.stdout.toString("utf8"));
    log(
      `workspace-docker: runtime ${runtime ?? "default"} (${runtime ? "gVisor found" : "runsc not installed"})`,
    );
    return runtime;
  }

  override async openPty(taskId: TaskId, size: PtySize): Promise<PtySession> {
    assertPtySize(size);
    const container = this.containers.get(taskId);
    if (!container) {
      if ((this.options.fallback ?? "error") === "memory") return new MemoryPty(size);
      throw new Error(`no container for task ${taskId}`);
    }
    const launch = this.options.spawn ?? spawn;
    const child = launch(this.options.python ?? "python3", [
      this.options.bridgePath ?? bridgePath,
      ...containerCommand(container, this.user),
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
  type DockerRunner,
} from "./docker-cli.js";
export { assertNonRootUser, containerCommand, DOCKER_PTY_USER } from "./docker-exec.js";
export { MemoryPty } from "./memory-pty.js";
export { encodeInput, encodeQuit, encodeResize, FrameDecoder } from "./pty-frames.js";
export {
  assertNoDockerSocket,
  createArgs,
  DEFAULT_WORKDIR,
  DEFAULT_WORKSPACE_IMAGE,
  pickRuntime,
  WORKSPACE_NAME_PREFIX,
} from "./workspace-args.js";
