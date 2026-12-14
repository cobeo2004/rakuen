import type { Budget } from "./budget.js";
import { NotImplementedError } from "./errors.js";
import type { TaskEvent } from "./events.js";
import type { HarnessId } from "./harness.js";
import type { OrgId, ProjectId, TaskId } from "./ids.js";
import type { ChildTaskRequest, NewTaskEvent, SpawnedChildren } from "./spawn.js";

export type TaskStatus = "queued" | "running" | "waiting" | "succeeded" | "failed" | "cancelled";

/** The statuses a claimed (`running`) task can end in. */
export type FinishedTaskStatus = Extract<TaskStatus, "succeeded" | "failed" | "cancelled">;

export const FINISHED_TASK_STATUSES: readonly FinishedTaskStatus[] = [
  "succeeded",
  "failed",
  "cancelled",
];

export function isFinishedTaskStatus(status: TaskStatus): status is FinishedTaskStatus {
  return (FINISHED_TASK_STATUSES as readonly TaskStatus[]).includes(status);
}

/**
 * State checks `appendNextEvent` makes under its row locks, so a task that is
 * cancelled or finishes while a tool call is in flight gets nothing written
 * after that change commits (B-16).
 */
export interface AppendGuard {
  /** The task that has to be `running` when the event is written: the tool's caller. */
  whileRunning?: TaskId;
  /** Refuse when the event's own task has finished (succeeded, failed or cancelled). */
  unlessFinished?: boolean;
}

export type TaskRole = "captain" | "worker";

/** Default length of a task claim's lease (B-50): 5 minutes. */
export const DEFAULT_TASK_LEASE_MS = 5 * 60_000;

/** Default number of lapsed leases after which a task fails instead of being requeued (B-50). */
export const DEFAULT_TASK_MAX_ATTEMPTS = 3;

/**
 * Who claims a task and for how long (B-50). The holder renews the lease
 * while the turn runs. Once `leaseMs` passes with no renewal, a sweep can
 * hand the task to someone else.
 */
export interface TaskClaim {
  /** Lease holder, unique per worker loop (for example host, pid and a random suffix). */
  claimedBy: string;
  /** Lease length in ms, counted on the store's clock. */
  leaseMs: number;
}

/** What one expired-lease sweep did (B-50). */
export interface ReclaimedTasks {
  /** Back to `queued`, claimable again. */
  requeued: TaskId[];
  /** Past the attempt limit: now `failed`, with a `status` event that says why. */
  failed: TaskId[];
}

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
   *
   * The claim takes a lease (B-50) and counts an attempt. Without `claim`, the
   * store uses its own holder id and `DEFAULT_TASK_LEASE_MS`.
   */
  claimNextTask(claim?: Partial<TaskClaim>): Promise<Task | null>;
  /**
   * Extend the lease on a task this holder still owns (B-50): `running` and
   * claimed by `claimedBy`. Returns false once the task finished, was
   * cancelled, or was reclaimed, so the holder knows to stop the turn.
   */
  renewTaskLease(id: TaskId, claimedBy: string, leaseMs: number): Promise<boolean>;
  /**
   * End a claimed task: set `status` only if the task is still `running`.
   * Returns false when it was not (already cancelled, finished, or unknown),
   * so a late result never overwrites a status someone else set mid-turn.
   * With `claimedBy`, it also has to be that holder's claim (B-50), so a
   * worker whose lease was taken over cannot finish the task.
   */
  finishRunningTask(id: TaskId, status: FinishedTaskStatus, claimedBy?: string): Promise<boolean>;
  /**
   * Sweep `running` tasks whose lease has passed (B-50). A task with fewer
   * than `maxAttempts` claims goes back to `queued`; one at the limit becomes
   * `failed` with a reason event. Safe to run from several processes at once.
   */
  reclaimExpiredTasks(options: { maxAttempts: number; limit?: number }): Promise<ReclaimedTasks>;
  listChildTasks(parentId: TaskId): Promise<Task[]>;
  /**
   * Create children under a running parent in one step (B-15). Under a lock
   * on the parent row it counts existing children, runs `planChildSpawn`,
   * takes the grants out of the parent's `budget`, inserts the children and
   * appends one `subtask.spawned` event per child on the parent. When the
   * plan throws (`BudgetError`), nothing is written.
   */
  spawnChildTasks(
    parentId: TaskId,
    requests: readonly ChildTaskRequest[],
  ): Promise<SpawnedChildren>;
  appendEvent(event: TaskEvent): Promise<TaskEvent>;
  /**
   * Append with the task's next free `seq` (`max + 1`, or 0 for the first
   * event), so callers that are not the turn's own event stream (yard-mcp
   * tools, B-16) never pick a seq themselves. With a `guard`, the states it
   * names are read under the same locks as the write; a failed check throws
   * `TaskStateError` and writes nothing.
   */
  appendNextEvent(event: NewTaskEvent, guard?: AppendGuard): Promise<TaskEvent>;
  /**
   * `ask_user` (B-16): move a `running` task to `waiting` and append its
   * `question` event, together. Returns null and writes nothing when the
   * task is not running.
   */
  setTaskWaiting(id: TaskId, question: NewTaskEvent): Promise<TaskEvent | null>;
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

  async claimNextTask(_claim?: Partial<TaskClaim>): Promise<Task | null> {
    throw new NotImplementedError(`${this.id}.claimNextTask`);
  }

  async renewTaskLease(_id: TaskId, _claimedBy: string, _leaseMs: number): Promise<boolean> {
    throw new NotImplementedError(`${this.id}.renewTaskLease`);
  }

  async finishRunningTask(
    _id: TaskId,
    _status: FinishedTaskStatus,
    _claimedBy?: string,
  ): Promise<boolean> {
    throw new NotImplementedError(`${this.id}.finishRunningTask`);
  }

  async reclaimExpiredTasks(_options: {
    maxAttempts: number;
    limit?: number;
  }): Promise<ReclaimedTasks> {
    throw new NotImplementedError(`${this.id}.reclaimExpiredTasks`);
  }

  async listChildTasks(_parentId: TaskId): Promise<Task[]> {
    throw new NotImplementedError(`${this.id}.listChildTasks`);
  }

  async spawnChildTasks(
    _parentId: TaskId,
    _requests: readonly ChildTaskRequest[],
  ): Promise<SpawnedChildren> {
    throw new NotImplementedError(`${this.id}.spawnChildTasks`);
  }

  async appendEvent(_event: TaskEvent): Promise<TaskEvent> {
    throw new NotImplementedError(`${this.id}.appendEvent`);
  }

  async appendNextEvent(_event: NewTaskEvent, _guard?: AppendGuard): Promise<TaskEvent> {
    throw new NotImplementedError(`${this.id}.appendNextEvent`);
  }

  async setTaskWaiting(_id: TaskId, _question: NewTaskEvent): Promise<TaskEvent | null> {
    throw new NotImplementedError(`${this.id}.setTaskWaiting`);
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
