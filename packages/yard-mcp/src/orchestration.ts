import { randomUUID } from "node:crypto";
import {
  type AppendGuard,
  type Budget,
  BudgetError,
  type Bus,
  type ChildTaskRequest,
  HARNESS_IDS,
  isFinishedTaskStatus,
  type NewTaskEvent,
  type Store,
  type Task,
  type TaskEvent,
  type TaskId,
  TaskStateError,
  taskId,
} from "@rakuen/core";
import { z } from "zod";
import type { ToolCallContext, YardToolRegistry } from "./registry.js";
import { YardToolPublicError } from "./server.js";

/** Most children one `spawn_subtasks` call may ask for. `maxFanout` still applies. */
export const MAX_SPAWN_PER_CALL = 8;
export const MAX_TITLE_LENGTH = 200;
export const MAX_PROMPT_LENGTH = 100_000;
/** All prompts in one `spawn_subtasks` call together. */
export const MAX_SPAWN_PROMPT_TOTAL = 200_000;
export const MAX_MESSAGE_LENGTH = 10_000;
export const MAX_QUESTION_LENGTH = 4_000;
export const MAX_CHOICES = 10;
export const MAX_CHOICE_LENGTH = 200;
export const MAX_STATUS_LENGTH = 2_000;

/** What a worker may say about itself with `report_status`. */
export const WORKER_STATES = ["working", "blocked", "done"] as const;

export interface OrchestrationToolsOptions {
  store: Store;
  bus: Bus;
  /**
   * The task that made the call. B-31 reads it from the per-task token
   * (ADR 0006); until then whoever mounts the tools decides. Throw
   * `YardToolPublicError` to refuse with a reason the worker may see.
   */
  resolveCaller: (context: ToolCallContext) => TaskId | Promise<TaskId>;
  /** New child ids. Defaults to `randomUUID`. */
  newTaskId?: () => string;
  /** New event ids. Defaults to `randomUUID`. */
  newEventId?: () => string;
  now?: () => Date;
  /**
   * A bus publish that fails after the store write. The write stands (the
   * store is the record and the bus is at-least-once), so the tool still
   * answers ok and a retry cannot spawn twice. Defaults to `console.error`.
   */
  onPublishError?: (error: unknown, event: TaskEvent) => void;
}

const count = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const text = (max: number) => z.string().trim().min(1).max(max);

const childSchema = z.strictObject({
  title: text(MAX_TITLE_LENGTH),
  prompt: text(MAX_PROMPT_LENGTH),
  harness: z.string().min(1).optional(),
  needsGui: z.boolean().optional(),
  budget: z.strictObject({
    inputTokens: count,
    outputTokens: count,
    costUsd: z.number().finite().nonnegative(),
    maxDepth: count.optional(),
    maxFanout: count.optional(),
  }),
});

const spawnSchema = z.strictObject({
  tasks: z
    .array(childSchema)
    .min(1)
    .max(MAX_SPAWN_PER_CALL)
    .refine(
      (tasks) => tasks.reduce((sum, task) => sum + task.prompt.length, 0) <= MAX_SPAWN_PROMPT_TOTAL,
      { message: `prompts add up to more than ${MAX_SPAWN_PROMPT_TOTAL} characters` },
    ),
});

const messageSchema = z.strictObject({ body: text(MAX_MESSAGE_LENGTH) });

const askSchema = z.strictObject({
  question: text(MAX_QUESTION_LENGTH),
  choices: z.array(text(MAX_CHOICE_LENGTH)).min(2).max(MAX_CHOICES).optional(),
});

const statusSchema = z.strictObject({
  message: text(MAX_STATUS_LENGTH),
  state: z.enum(WORKER_STATES).optional(),
});

function parse<T>(schema: z.ZodType<T>, tool: string, args: unknown): T {
  const result = schema.safeParse(args);
  if (result.success) return result.data;
  const issue = result.error.issues[0];
  const where = issue && issue.path.length > 0 ? `${issue.path.join(".")}: ` : "";
  throw new YardToolPublicError(`${tool}: ${where}${issue?.message ?? "invalid arguments"}`, {
    code: "invalid_arguments",
  });
}

/**
 * The orchestration tools that talk upward through the control plane (B-15,
 * B-16): `spawn_subtasks`, `message_parent`, `ask_user` and `report_status`.
 * The handlers only see the store, the bus and the caller's task id. No
 * Slack, Linear or GitHub credential is passed in, and none is read from the
 * environment, so a worker cannot reach one through these tools.
 */
export function registerOrchestrationTools(
  registry: YardToolRegistry,
  options: OrchestrationToolsOptions,
): YardToolRegistry {
  const { store, bus } = options;
  const newTaskId = options.newTaskId ?? randomUUID;
  const newEventId = options.newEventId ?? randomUUID;
  const now = options.now ?? (() => new Date());
  const onPublishError =
    options.onPublishError ??
    ((error: unknown, event: TaskEvent) => {
      console.error(`yard-mcp: bus publish failed for ${event.type} on ${event.taskId}`, error);
    });

  /**
   * The calling task, which has to be `running`: a cancelled, finished or
   * waiting worker has no turn to speak from. This read gives the early,
   * readable refusal; every tool checks again inside the store's lock, so a
   * cancel that commits mid-call still stops the write.
   */
  async function caller(context: ToolCallContext, tool: string): Promise<Task> {
    const id = await options.resolveCaller(context);
    const task = await store.getTask(id);
    if (!task) throw new YardToolPublicError("calling task not found", { code: "refused" });
    if (task.status !== "running") {
      throw new YardToolPublicError(`${tool}: task is ${task.status}, not running`, {
        code: "refused",
      });
    }
    return task;
  }

  /** `appendNextEvent` with its state checks, a failed check refused like the early read. */
  async function appendGuarded(
    tool: string,
    event: NewTaskEvent,
    guard: AppendGuard,
  ): Promise<TaskEvent> {
    try {
      return await store.appendNextEvent(event, guard);
    } catch (error) {
      if (!(error instanceof TaskStateError)) throw error;
      const message =
        error.role === "caller"
          ? `${tool}: task is ${error.status}, not running`
          : `${tool}: parent task is ${error.status}`;
      throw new YardToolPublicError(message, { code: "refused" });
    }
  }

  async function publish(events: readonly TaskEvent[]): Promise<void> {
    for (const event of events) {
      try {
        await bus.publish(event);
      } catch (error) {
        onPublishError(error, event);
      }
    }
  }

  function draft(
    task: Task,
    type: TaskEvent["type"],
    payload: Record<string, unknown>,
  ): NewTaskEvent {
    return {
      id: newEventId(),
      type,
      ts: now().toISOString(),
      taskId: task.id,
      rootId: task.rootId,
      projectId: task.projectId,
      payload,
    };
  }

  registry.register("spawn_subtasks", async (args, context) => {
    const input = parse(spawnSchema, "spawn_subtasks", args);
    const parent = await caller(context, "spawn_subtasks");
    const requests: ChildTaskRequest[] = input.tasks.map((child) => {
      const harness = child.harness ?? parent.harness;
      if (harness !== parent.harness && !(HARNESS_IDS as readonly string[]).includes(harness)) {
        throw new YardToolPublicError(`spawn_subtasks: unknown harness ${harness.slice(0, 64)}`, {
          code: "invalid_arguments",
        });
      }
      const budget: Budget = {
        inputTokens: child.budget.inputTokens,
        outputTokens: child.budget.outputTokens,
        costUsd: child.budget.costUsd,
        maxDepth: child.budget.maxDepth ?? parent.budget.maxDepth,
        // A child spawns nothing unless the parent hands it a fan-out.
        maxFanout: child.budget.maxFanout ?? 0,
      };
      return {
        id: taskId(newTaskId()),
        title: child.title,
        prompt: child.prompt,
        harness,
        budget,
        needsGui: child.needsGui ?? false,
      };
    });
    let spawned: Awaited<ReturnType<Store["spawnChildTasks"]>>;
    try {
      spawned = await store.spawnChildTasks(parent.id, requests);
    } catch (error) {
      if (error instanceof BudgetError) {
        throw new YardToolPublicError(`spawn_subtasks: ${error.message}`, { code: "refused" });
      }
      throw error;
    }
    await publish(spawned.events);
    return {
      ok: true,
      children: spawned.children.map((child) => ({
        id: child.id,
        title: child.title,
        depth: child.depth,
        harness: child.harness,
        budget: child.budget,
      })),
      remaining: spawned.parent.budget,
    };
  });

  registry.register("message_parent", async (args, context) => {
    const input = parse(messageSchema, "message_parent", args);
    const child = await caller(context, "message_parent");
    if (child.parentId === null) {
      throw new YardToolPublicError("message_parent: this task has no parent", { code: "refused" });
    }
    const parent = await store.getTask(child.parentId);
    if (!parent) {
      throw new YardToolPublicError("message_parent: parent task not found", { code: "refused" });
    }
    if (isFinishedTaskStatus(parent.status)) {
      throw new YardToolPublicError(`message_parent: parent task is ${parent.status}`, {
        code: "refused",
      });
    }
    const event = await appendGuarded(
      "message_parent",
      draft(parent, "subtask.message", { fromTaskId: child.id, body: input.body }),
      { whileRunning: child.id, unlessFinished: true },
    );
    await publish([event]);
    return { ok: true, parentId: parent.id, seq: event.seq };
  });

  registry.register("ask_user", async (args, context) => {
    const input = parse(askSchema, "ask_user", args);
    const task = await caller(context, "ask_user");
    const payload: Record<string, unknown> = { question: input.question };
    if (input.choices) payload.choices = input.choices;
    const event = await store.setTaskWaiting(task.id, draft(task, "question", payload));
    if (!event) {
      throw new YardToolPublicError("ask_user: task is no longer running", { code: "refused" });
    }
    await publish([event]);
    return { ok: true, status: "waiting", seq: event.seq };
  });

  // `state: "done"` is the worker's own word and only an event. The task
  // finishes when its turn ends and the scheduler records the outcome.
  registry.register("report_status", async (args, context) => {
    const input = parse(statusSchema, "report_status", args);
    const task = await caller(context, "report_status");
    const payload: Record<string, unknown> = { source: "worker", message: input.message };
    if (input.state) payload.state = input.state;
    const event = await appendGuarded("report_status", draft(task, "status", payload), {
      whileRunning: task.id,
    });
    await publish([event]);
    return { ok: true, seq: event.seq };
  });

  return registry;
}
