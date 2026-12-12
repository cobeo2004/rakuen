import {
  type Bus,
  type BusFilter,
  type BusSubscription,
  type Evidence,
  type FinishedTaskStatus,
  type NewTask,
  type Note,
  NotImplementedError,
  type Org,
  type OrgId,
  type Project,
  type ProjectId,
  type ReclaimedTasks,
  type Store,
  type Task,
  type TaskClaim,
  type TaskEvent,
  type TaskId,
  type TaskStatus,
} from "@rakuen/core";

/**
 * Process-local store for the workspace dev server and tests.
 * Postgres stays the only SQL dialect; this is not a schema.
 */
export class MemoryStore implements Store {
  readonly id = "memory";
  private readonly orgs = new Map<string, Org>();
  private readonly projects = new Map<string, Project>();
  private readonly tasks = new Map<string, Task>();
  private readonly events = new Map<string, TaskEvent[]>();
  /** B-50 lease per running task. Process-local, so nothing outlives a restart to sweep. */
  private readonly leases = new Map<string, { claimedBy: string; until: number }>();

  async getOrg(id: OrgId): Promise<Org | null> {
    return this.orgs.get(id) ?? null;
  }

  async getProject(id: ProjectId): Promise<Project | null> {
    return this.projects.get(id) ?? null;
  }

  async getTask(id: TaskId): Promise<Task | null> {
    return this.tasks.get(id) ?? null;
  }

  async insertTask(input: NewTask): Promise<Task> {
    const task: Task = { ...input, status: "queued" };
    this.tasks.set(task.id, task);
    return task;
  }

  async updateTaskStatus(id: TaskId, status: TaskStatus): Promise<void> {
    const task = this.tasks.get(id);
    if (!task) throw new Error(`unknown task ${id}`);
    this.tasks.set(id, { ...task, status });
  }

  /** FIFO by insertion. The Map keeps insertion order. */
  async claimNextTask(claim: Partial<TaskClaim> = {}): Promise<Task | null> {
    for (const task of this.tasks.values()) {
      if (task.status !== "queued") continue;
      const running: Task = { ...task, status: "running" };
      this.tasks.set(task.id, running);
      this.leases.set(task.id, {
        claimedBy: claim.claimedBy ?? this.id,
        until: Date.now() + (claim.leaseMs ?? 0),
      });
      return running;
    }
    return null;
  }

  async renewTaskLease(id: TaskId, claimedBy: string, leaseMs: number): Promise<boolean> {
    const lease = this.leases.get(id);
    if (this.tasks.get(id)?.status !== "running" || lease?.claimedBy !== claimedBy) return false;
    lease.until = Date.now() + leaseMs;
    return true;
  }

  async finishRunningTask(
    id: TaskId,
    status: FinishedTaskStatus,
    claimedBy?: string,
  ): Promise<boolean> {
    const task = this.tasks.get(id);
    if (task?.status !== "running") return false;
    if (claimedBy !== undefined && this.leases.get(id)?.claimedBy !== claimedBy) return false;
    this.tasks.set(id, { ...task, status });
    this.leases.delete(id);
    return true;
  }

  /** A process-local store dies with its holders, so there is never a lapsed lease to sweep. */
  async reclaimExpiredTasks(_options: {
    maxAttempts: number;
    limit?: number;
  }): Promise<ReclaimedTasks> {
    return { requeued: [], failed: [] };
  }

  async listChildTasks(parentId: TaskId): Promise<Task[]> {
    return [...this.tasks.values()].filter((task) => task.parentId === parentId);
  }

  async appendEvent(event: TaskEvent): Promise<TaskEvent> {
    const list = this.events.get(event.taskId) ?? [];
    const seq =
      event.seq > 0 ? event.seq : list.reduce((max, row) => Math.max(max, row.seq), 0) + 1;
    if (list.some((row) => row.seq === seq)) {
      throw new Error(`duplicate seq ${seq} on ${event.taskId}`);
    }
    const stored: TaskEvent = { ...event, seq, payload: { ...event.payload } };
    list.push(stored);
    list.sort((a, b) => a.seq - b.seq);
    this.events.set(event.taskId, list);
    return stored;
  }

  async listEvents(taskId: TaskId, afterSeq?: number): Promise<TaskEvent[]> {
    const list = this.events.get(taskId) ?? [];
    const filtered = afterSeq === undefined ? list : list.filter((event) => event.seq > afterSeq);
    return filtered.map((event) => ({ ...event, payload: { ...event.payload } }));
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

  putOrg(org: Org): void {
    this.orgs.set(org.id, org);
  }

  putProject(project: Project): void {
    this.projects.set(project.id, project);
  }
}

/** In-process bus. Delivery is synchronous and at-least-once within the process. */
export class MemoryBus implements Bus {
  readonly id = "memory";
  private readonly handlers = new Set<(event: TaskEvent) => void>();

  async publish(event: TaskEvent): Promise<void> {
    for (const handler of this.handlers) handler(event);
  }

  subscribe(filter: BusFilter, handler: (event: TaskEvent) => void): BusSubscription {
    const wrapped = (event: TaskEvent) => {
      if (filter.taskId !== undefined && event.taskId !== filter.taskId) return;
      if (filter.rootId !== undefined && event.rootId !== filter.rootId) return;
      handler(event);
    };
    this.handlers.add(wrapped);
    return {
      unsubscribe: () => {
        this.handlers.delete(wrapped);
      },
    };
  }
}
