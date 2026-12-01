import { NotImplementedError } from "./errors.js";
import type { ProjectId, TaskId, WorkspaceId } from "./ids.js";
import type { PtySession, PtySize } from "./pty.js";

export type WorkspaceLevel = "worktree" | "container" | "desktop";

export interface Workspace {
  id: WorkspaceId;
  level: WorkspaceLevel;
  /** Working directory inside the workspace, when the provider exposes one. */
  cwd: string;
  taskId: TaskId;
}

export interface WorkspaceSpec {
  taskId: TaskId;
  projectId: ProjectId;
  level: WorkspaceLevel;
  image?: string;
  repoUrl?: string;
  baseRef?: string;
  labels?: Readonly<Record<string, string>>;
  env?: Readonly<Record<string, string>>;
}

export interface ExecResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

/**
 * What a workspace runtime must do. Modelled on box-yard's BoxProvider
 * (create, exec, files, snapshot, destroy) plus screenshot and record for
 * evidence. Sub-workers inherit the parent's level and may downgrade to a
 * worktree inside the same sandbox.
 */
export interface WorkspaceProvider {
  readonly id: string;
  create(spec: WorkspaceSpec): Promise<Workspace>;
  exec(workspaceId: WorkspaceId, command: string, args?: readonly string[]): Promise<ExecResult>;
  writeFile(workspaceId: WorkspaceId, path: string, contents: Uint8Array): Promise<void>;
  readFile(workspaceId: WorkspaceId, path: string): Promise<Uint8Array>;
  snapshot(workspaceId: WorkspaceId): Promise<{ snapshotId: string }>;
  destroy(workspaceId: WorkspaceId): Promise<void>;
  screenshot(workspaceId: WorkspaceId, label: string): Promise<{ uri: string }>;
  record(
    workspaceId: WorkspaceId,
    action: "start" | "stop",
    label: string,
  ): Promise<{ uri?: string }>;
  /**
   * Attach an interactive shell for a task. Docker is the first runtime;
   * cua comes later. The session must not run as root.
   */
  openPty(taskId: TaskId, size: PtySize): Promise<PtySession>;
}

/** Base class for providers that exist in the layout and are not built yet. */
export abstract class UnimplementedWorkspaceProvider implements WorkspaceProvider {
  abstract readonly id: string;

  async create(_spec: WorkspaceSpec): Promise<Workspace> {
    throw new NotImplementedError(`${this.id}.create`);
  }

  async exec(
    _workspaceId: WorkspaceId,
    _command: string,
    _args?: readonly string[],
  ): Promise<ExecResult> {
    throw new NotImplementedError(`${this.id}.exec`);
  }

  async writeFile(_workspaceId: WorkspaceId, _path: string, _contents: Uint8Array): Promise<void> {
    throw new NotImplementedError(`${this.id}.writeFile`);
  }

  async readFile(_workspaceId: WorkspaceId, _path: string): Promise<Uint8Array> {
    throw new NotImplementedError(`${this.id}.readFile`);
  }

  async snapshot(_workspaceId: WorkspaceId): Promise<{ snapshotId: string }> {
    throw new NotImplementedError(`${this.id}.snapshot`);
  }

  async destroy(_workspaceId: WorkspaceId): Promise<void> {
    throw new NotImplementedError(`${this.id}.destroy`);
  }

  async screenshot(_workspaceId: WorkspaceId, _label: string): Promise<{ uri: string }> {
    throw new NotImplementedError(`${this.id}.screenshot`);
  }

  async record(
    _workspaceId: WorkspaceId,
    _action: "start" | "stop",
    _label: string,
  ): Promise<{ uri?: string }> {
    throw new NotImplementedError(`${this.id}.record`);
  }

  async openPty(_taskId: TaskId, _size: PtySize): Promise<PtySession> {
    throw new NotImplementedError(`${this.id}.openPty`);
  }
}
