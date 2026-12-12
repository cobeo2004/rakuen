import type { Budget } from "./budget.js";
import { NotImplementedError } from "./errors.js";
import type { TaskEvent } from "./events.js";
import type { HarnessId } from "./harness.js";
import type { OrgId, ProjectId, TaskId } from "./ids.js";

export type TaskStatus = "queued" | "running" | "waiting" | "succeeded" | "failed" | "cancelled";

/** The statuses a claimed (`running`) task can end in. */
export type FinishedTaskStatus = Extract<TaskStatus, "succeeded" | "failed" | "cancelled">;

export type TaskRole = "captain" | "worker";

export interface Org {
  id: OrgId;
  name: string;
  slug: string;
}

export interface Project {
  id: ProjectId;
  orgId: OrgId;
  name: string;
  repoUrl: string;
}

export interface Task {
  id: TaskId;
  orgId: OrgId;
  projectId: ProjectId;
  parentId: TaskId | null;
  rootId: TaskId;
  depth: number;
  role: TaskRole;
  title: string;
  prompt: string;
  harness: HarnessId;
  status: TaskStatus;
  budget: Budget;
  needsGui: boolean;
}

/** `status` starts as `queued`. The store fills it in. */
export interface NewTask {
  id: TaskId;
  orgId: OrgId;
  projectId: ProjectId;
  parentId: TaskId | null;
  rootId: TaskId;
  depth: number;
  role: TaskRole;
  title: string;
  prompt: string;
  harness: HarnessId;
  budget: Budget;
  needsGui: boolean;
}

export type EvidenceKind = "screenshot" | "recording" | "test-log" | "coverage" | "trace" | "har";

export interface Evidence {
  id: string;
  taskId: TaskId;
  commitSha: string;
  kind: EvidenceKind;
  label: string;
  uri: string;
  sha256: string;
  createdBy: string;
  claims: readonly string[];
}

export interface Note {
  id: string;
  projectId: ProjectId;
  body: string;
  /** `active` is readable. `pending_review` stays hidden from yard-mcp. */
  status: "active" | "pending_review" | "rejected";
  authorTaskId: TaskId | null;
}

/**
 * Relational port.
 *
 * Postgres is the dialect (self-hosted, and the same Postgres from Cloudflare
 * via a tunnel or Hyperdrive). D1 is a later option and must not fork the schema.
 * Org-owned API keys live with better-auth, not on this port.
 */
export interface Store {
  readonly id: string;
  getOrg(id: OrgId): Promise<Org | null>;
  getProject(id: ProjectId): Promise<Project | null>;
  getTask(id: TaskId): Promise<Task | null>;
  insertTask(input: NewTask): Promise<Task>;
  updateTaskStatus(id: TaskId, status: TaskStatus): Promise<void>;
  /**
   * Claim the oldest `queued` task and mark it `running`, atomically (B-10).
   * Returns `null` when nothing is queued. Two callers never get the same task.
   * Order is FIFO by insertion. A priority can be added later as an extra sort
   * key without changing this signature.
   */
  claimNextTask(): Promise<Task | null>;
  /**
   * End a claimed task: set `status` only if the task is still `running`.
   * Returns false when it was not (already cancelled, finished, or unknown),
   * so a late result never overwrites a status someone else set mid-turn.
   */
  finishRunningTask(id: TaskId, status: FinishedTaskStatus): Promise<boolean>;
  listChildTasks(parentId: TaskId): Promise<Task[]>;
  appendEvent(event: TaskEvent): Promise<TaskEvent>;
  listEvents(taskId: TaskId, afterSeq?: number): Promise<TaskEvent[]>;
  insertEvidence(input: Evidence): Promise<Evidence>;
  listEvidence(taskId: TaskId): Promise<Evidence[]>;
  insertNote(input: Note): Promise<Note>;
  listNotes(projectId: ProjectId): Promise<Note[]>;
}

export abstract class UnimplementedStore implements Store {
  abstract readonly id: string;

  async getOrg(_id: OrgId): Promise<Org | null> {
    throw new NotImplementedError(`${this.id}.getOrg`);
  }

  async getProject(_id: ProjectId): Promise<Project | null> {
    throw new NotImplementedError(`${this.id}.getProject`);
  }

  async getTask(_id: TaskId): Promise<Task | null> {
    throw new NotImplementedError(`${this.id}.getTask`);
  }

  async insertTask(_input: NewTask): Promise<Task> {
    throw new NotImplementedError(`${this.id}.insertTask`);
  }

  async updateTaskStatus(_id: TaskId, _status: TaskStatus): Promise<void> {
    throw new NotImplementedError(`${this.id}.updateTaskStatus`);
  }

  async claimNextTask(): Promise<Task | null> {
    throw new NotImplementedError(`${this.id}.claimNextTask`);
  }

  async finishRunningTask(_id: TaskId, _status: FinishedTaskStatus): Promise<boolean> {
    throw new NotImplementedError(`${this.id}.finishRunningTask`);
  }

  async listChildTasks(_parentId: TaskId): Promise<Task[]> {
    throw new NotImplementedError(`${this.id}.listChildTasks`);
  }

  async appendEvent(_event: TaskEvent): Promise<TaskEvent> {
    throw new NotImplementedError(`${this.id}.appendEvent`);
  }

  async listEvents(_taskId: TaskId, _afterSeq?: number): Promise<TaskEvent[]> {
    throw new NotImplementedError(`${this.id}.listEvents`);
  }

  async insertEvidence(_input: Evidence): Promise<Evidence> {
    throw new NotImplementedError(`${this.id}.insertEvidence`);
  }

  async listEvidence(_taskId: TaskId): Promise<Evidence[]> {
    throw new NotImplementedError(`${this.id}.listEvidence`);
  }

  async insertNote(_input: Note): Promise<Note> {
    throw new NotImplementedError(`${this.id}.insertNote`);
  }

  async listNotes(_projectId: ProjectId): Promise<Note[]> {
    throw new NotImplementedError(`${this.id}.listNotes`);
  }
}
