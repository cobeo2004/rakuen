import { randomUUID } from "node:crypto";
import type {
  Actor,
  Bus,
  HarnessAdapter,
  HarnessId,
  Store,
  Task,
  TaskEvent,
  TaskId,
  Workspace,
} from "@rakuen/core";
import { terminalMode, workspaceId } from "@rakuen/core";
import { harnessLabel } from "./chat-view.js";
import type { SessionBook } from "./sessions.js";

export type ChatMode = "steer" | "queue";

export class ChatError extends Error {
  readonly status: 400 | 403 | 404 | 409 | 500;

  constructor(status: 400 | 403 | 404 | 409 | 500, message: string) {
    super(message);
    this.name = "ChatError";
    this.status = status;
  }
}

export interface HarnessRegistry {
  resolve(id: HarnessId): HarnessAdapter | undefined;
}

export interface SendChatInput {
  taskId: TaskId;
  targetTaskId: TaskId;
  text: string;
  mode: ChatMode;
  actor: Actor;
  /** Server-side starter for the tree, when the store knows it. */
  treeStartedBy?: string;
  actorName: string;
}

const FINISHED = new Set(["succeeded", "failed", "cancelled"]);

function newEventId(): string {
  return `evt_${randomUUID()}`;
}

function workspaceFor(task: Task): Workspace {
  return {
    id: workspaceId(`ws-${task.id}`),
    level: task.needsGui ? "desktop" : "container",
    cwd: "/workspace",
    taskId: task.id,
  };
}

/**
 * Task-bound chat. A message is a `chat.message` event on the open task.
 * Delivery resumes the target harness with the session id already on the book.
 * `steer` calls `adapter.steer` only when that harness can steer a live run.
 */
export class ChatService {
  constructor(
    private readonly store: Store,
    private readonly bus: Bus,
    private readonly harnesses: HarnessRegistry,
    private readonly sessions: SessionBook,
  ) {}

  async send(input: SendChatInput): Promise<TaskEvent[]> {
    const text = input.text.trim();
    if (text.length === 0) throw new ChatError(400, "message is empty");
    if (text.length > 8000) throw new ChatError(400, "message is too long");

    const open = await this.store.getTask(input.taskId);
    if (!open) throw new ChatError(404, "task not found");
    const startedBy = input.treeStartedBy ?? input.actor.startedBy;
    if (
      terminalMode({ role: input.actor.role, userId: input.actor.userId, startedBy }) !==
      "read-write"
    ) {
      throw new ChatError(403, "steer is required to message the captain or a worker");
    }

    const target = await this.store.getTask(input.targetTaskId);
    if (!target || target.rootId !== open.rootId) {
      throw new ChatError(404, "target is not in this tree");
    }
    if (FINISHED.has(target.status)) {
      throw new ChatError(409, "finished workers can be read but not messaged");
    }

    const adapter = this.harnesses.resolve(target.harness);
    if (!adapter) throw new ChatError(409, `no harness adapter for ${target.harness}`);
    const session = this.sessions.get(target.id);
    if (!session) throw new ChatError(409, "no harness session to resume");

    if (input.mode === "steer") {
      if (!adapter.capabilities.steer || !adapter.steer) {
        throw new ChatError(409, `${harnessLabel(adapter.id)} can't be steered mid-turn`);
      }
      if (!session.runId) throw new ChatError(409, "no turn in progress to steer");
    }

    const turn = input.mode === "queue" ? session.turn + 1 : session.turn;
    const queued = input.mode === "queue";
    const reason =
      queued && !adapter.capabilities.steer
        ? `${harnessLabel(adapter.id)} can't be steered mid-turn`
        : null;

    const logs = target.id === open.id ? [open] : [open, target];
    const stored: TaskEvent[] = [];
    const userPayload = {
      speaker: "user",
      text,
      actorUserId: input.actor.userId,
      actorName: input.actorName,
      targetTaskId: target.id,
      targetTitle: target.title,
      targetRole: target.role,
      harness: target.harness,
      mode: input.mode,
      delivery: queued ? "queued" : "steered",
      turn,
      reason,
    };
    const sentAt = new Date().toISOString();
    for (const destination of logs) {
      const row = await this.append(destination, "chat.message", userPayload, sentAt);
      if (destination.id === open.id) stored.push(row);
    }

    if (input.mode === "steer" && session.runId && adapter.steer) {
      await adapter.steer(session.runId, text);
      return stored;
    }

    const produced = await this.resume(logs, target, adapter, session.sessionId, text, turn);
    stored.push(...produced);
    return stored;
  }

  private async resume(
    logs: readonly Task[],
    target: Task,
    adapter: HarnessAdapter,
    sessionId: string,
    prompt: string,
    turn: number,
  ): Promise<TaskEvent[]> {
    const open = logs[0];
    const stored: TaskEvent[] = [];
    let runId: string | undefined;
    for await (const event of adapter.startTurn(workspaceFor(target), {
      sessionId,
      prompt,
      mcp: [],
      env: {},
    })) {
      const payload: Record<string, unknown> = { ...event.payload, turn };
      for (const destination of logs) {
        const row = await this.append(destination, event.type, payload, event.ts);
        if (open && destination.id === open.id) stored.push(row);
      }
      if (event.type === "turn.started") {
        const started = event.payload.runId;
        if (typeof started === "string") runId = started;
      }
      if (event.type === "turn.completed" || event.type === "turn.failed") {
        runId = undefined;
      }
    }
    this.sessions.update(target.id, { turn, runId });
    return stored;
  }

  private async append(
    task: Task,
    type: TaskEvent["type"],
    payload: Record<string, unknown>,
    ts: string,
  ): Promise<TaskEvent> {
    const stored = await this.store.appendEvent({
      id: newEventId(),
      seq: 0,
      type,
      ts,
      taskId: task.id,
      rootId: task.rootId,
      projectId: task.projectId,
      payload,
    });
    await this.bus.publish(stored);
    return stored;
  }
}
