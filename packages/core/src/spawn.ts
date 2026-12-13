import {
  assertCanSpawn,
  type Budget,
  debitBudget,
  handDownBudget,
  MVP_MAX_DEPTH,
  toMicroUsd,
} from "./budget.js";
import { BudgetError } from "./errors.js";
import type { TaskEvent } from "./events.js";
import type { HarnessId } from "./harness.js";
import type { TaskId } from "./ids.js";
import type { NewTask, Task } from "./store.js";

/** A `TaskEvent` before the store picks its `seq` (the task's next free one). */
export type NewTaskEvent = Omit<TaskEvent, "seq">;

/** One child that `spawn_subtasks` asks for (B-15). The caller picks the id. */
export interface ChildTaskRequest {
  id: TaskId;
  title: string;
  prompt: string;
  harness: HarnessId;
  budget: Budget;
  needsGui: boolean;
}

/** What a spawn wrote (B-15). */
export interface SpawnedChildren {
  /** The parent after the debit: `budget` is what it has left to hand down. */
  parent: Task;
  children: Task[];
  /** One `subtask.spawned` event on the parent per child, in request order. */
  events: TaskEvent[];
}

export interface ChildSpawnPlan {
  children: NewTask[];
  /** The parent's remainder once every child's grant is taken out. */
  parentBudget: Budget;
}

/**
 * Check a spawn against the parent and work out what to write (B-15). Pure,
 * so every store runs the same rules inside its own lock or transaction.
 * Throws `BudgetError` and writes nothing when any child does not fit:
 *
 * - the parent has to be `running` (it is the worker calling the tool);
 * - the child depth stays within the parent's `maxDepth` and `MVP_MAX_DEPTH`;
 * - existing plus new children stay within the parent's `maxFanout`;
 * - each grant is above zero on tokens and cost, so a tree cannot fill up
 *   with children that can do nothing;
 * - each grant fits in what is left after the grants before it, and hands
 *   down no more depth or fan-out than the parent has.
 *
 * With depth capped at 2 and fan-out never growing on the way down, one root
 * can have at most `maxFanout + maxFanout²` tasks under it.
 */
export function planChildSpawn(
  parent: Task,
  existingChildren: number,
  requests: readonly ChildTaskRequest[],
): ChildSpawnPlan {
  if (requests.length === 0) {
    throw new BudgetError("spawn needs at least one child");
  }
  if (parent.status !== "running") {
    throw new BudgetError(`parent task is ${parent.status}, not running`);
  }
  assertCanSpawn(parent.depth, Math.min(parent.budget.maxDepth, MVP_MAX_DEPTH));
  if (existingChildren + requests.length > parent.budget.maxFanout) {
    throw new BudgetError(
      `fan-out ${existingChildren + requests.length} exceeds maxFanout ${parent.budget.maxFanout}`,
    );
  }
  let remainder = parent.budget;
  const children: NewTask[] = [];
  for (const request of requests) {
    const asked = request.budget;
    if (asked.inputTokens <= 0 || asked.outputTokens <= 0 || toMicroUsd(asked.costUsd) <= 0) {
      throw new BudgetError("child budget needs tokens and cost above zero");
    }
    const granted = handDownBudget(remainder, request.budget);
    remainder = debitBudget(remainder, granted);
    children.push({
      id: request.id,
      orgId: parent.orgId,
      projectId: parent.projectId,
      parentId: parent.id,
      rootId: parent.rootId,
      depth: parent.depth + 1,
      role: "worker",
      title: request.title,
      prompt: request.prompt,
      harness: request.harness,
      budget: granted,
      needsGui: request.needsGui,
    });
  }
  return { children, parentBudget: remainder };
}

/** The `subtask.spawned` payload a store writes on the parent for each child. */
export function subtaskSpawnedPayload(child: NewTask): Record<string, unknown> {
  return {
    childId: child.id,
    title: child.title,
    harness: child.harness,
    depth: child.depth,
    budget: { ...child.budget },
  };
}
