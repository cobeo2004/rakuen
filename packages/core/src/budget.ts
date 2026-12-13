import { BudgetError } from "./errors.js";

/**
 * What a task is allowed to spend. A child's budget is taken out of its
 * parent's remainder (the plan's hand-down rule), so the sum of a subtree
 * cannot exceed the root grant.
 */
export interface Budget {
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  /** Inclusive depth cap for this node and its descendants. */
  maxDepth: number;
  /** Max direct children this node may spawn. */
  maxFanout: number;
}

/** box-yard's default, kept as the later cap. The MVP is stricter. */
export const DEFAULT_MAX_DEPTH = 3;

/** Phase 1 MVP: `spawn_subtasks` refuses anything deeper than this. */
export const MVP_MAX_DEPTH = 2;

/**
 * Dollars to whole micro-dollars, so a grant of $0.10 + $0.20 fits a $0.30
 * remainder. Binary floats would make that `0.30000000000000004 > 0.3`.
 */
export function toMicroUsd(usd: number): number {
  return Math.round(usd * 1_000_000);
}

function assertNonNegative(budget: Budget): void {
  if (
    budget.inputTokens < 0 ||
    budget.outputTokens < 0 ||
    budget.costUsd < 0 ||
    budget.maxDepth < 0 ||
    budget.maxFanout < 0
  ) {
    throw new BudgetError("budget values cannot be negative");
  }
}

/**
 * Grant `requested` to a child, or throw if it asks for more than `parent`
 * still holds. Does not mutate `parent`; call `debitBudget` when the grant
 * is accepted.
 */
export function handDownBudget(parent: Budget, requested: Budget): Budget {
  assertNonNegative(parent);
  assertNonNegative(requested);
  if (requested.inputTokens > parent.inputTokens) {
    throw new BudgetError("child inputTokens exceed the parent remainder");
  }
  if (requested.outputTokens > parent.outputTokens) {
    throw new BudgetError("child outputTokens exceed the parent remainder");
  }
  if (toMicroUsd(requested.costUsd) > toMicroUsd(parent.costUsd)) {
    throw new BudgetError("child costUsd exceeds the parent remainder");
  }
  if (requested.maxDepth > parent.maxDepth) {
    throw new BudgetError("child maxDepth exceeds the parent maxDepth");
  }
  if (requested.maxFanout > parent.maxFanout) {
    throw new BudgetError("child maxFanout exceeds the parent maxFanout");
  }
  // Grant the cost the checks above compared, so the child holds no fraction of a micro-dollar.
  return { ...requested, costUsd: toMicroUsd(requested.costUsd) / 1_000_000 };
}

/** Subtract a granted child budget from the parent remainder. */
export function debitBudget(parent: Budget, child: Budget): Budget {
  assertNonNegative(parent);
  assertNonNegative(child);
  return {
    inputTokens: parent.inputTokens - child.inputTokens,
    outputTokens: parent.outputTokens - child.outputTokens,
    costUsd: (toMicroUsd(parent.costUsd) - toMicroUsd(child.costUsd)) / 1_000_000,
    maxDepth: parent.maxDepth,
    maxFanout: parent.maxFanout,
  };
}

/**
 * A spawn is legal when the child depth (`parentDepth + 1`) is still within
 * `maxDepth`. Depth 0 is the Captain.
 */
export function assertCanSpawn(parentDepth: number, maxDepth: number): void {
  if (parentDepth < 0 || maxDepth < 0) {
    throw new BudgetError("depth cannot be negative");
  }
  const childDepth = parentDepth + 1;
  if (childDepth > maxDepth) {
    throw new BudgetError(`depth ${childDepth} exceeds maxDepth ${maxDepth}`);
  }
}
