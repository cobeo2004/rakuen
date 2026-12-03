import { type ChildProcess, spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  assertPtySize,
  type PtySession,
  type PtySize,
  type TaskId,
  UnimplementedWorkspaceProvider,
} from "@rakuen/core";
import { containerCommand } from "./docker-exec.js";
import { MemoryPty } from "./memory-pty.js";
import { encodeInput, encodeQuit, encodeResize, FrameDecoder } from "./pty-frames.js";

const bridgePath = path.join(path.dirname(fileURLToPath(import.meta.url)), "../bin/pty-bridge.py");

export interface DockerWorkspaceOptions {
  /** `memory` serves a local echo PTY when the task has no container. */
  fallback?: "memory" | "error";
  python?: string;
  bridgePath?: string;
  spawn?: (file: string, args: readonly string[]) => ChildProcess;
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
 * Plain Docker PTY. `openPty` execs `sh` as the `yard` user inside the task
 * container. With no container, `fallback: "memory"` returns an in-process
 * session so the pane and the tests still run.
 */
export class DockerWorkspaceProvider extends UnimplementedWorkspaceProvider {
  readonly id = "docker";
  private readonly containers = new Map<string, string>();
  private readonly options: DockerWorkspaceOptions;

  constructor(options: DockerWorkspaceOptions = {}) {
    super();
    this.options = options;
  }

  bindContainer(taskId: TaskId, container: string): void {
    this.containers.set(taskId, container);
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
      ...containerCommand(container),
    ]);
    return new ProcPty(child, size);
  }
}

export { assertNonRootUser, containerCommand, DOCKER_PTY_USER } from "./docker-exec.js";
export { MemoryPty } from "./memory-pty.js";
export { encodeInput, encodeQuit, encodeResize, FrameDecoder } from "./pty-frames.js";
