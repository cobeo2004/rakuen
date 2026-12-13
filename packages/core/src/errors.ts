/** Thrown by Phase 0 stubs so a missing adapter fails loudly instead of returning an empty success. */
export class NotImplementedError extends Error {
  readonly scope: string;

  constructor(scope: string) {
    super(`${scope} is not implemented`);
    this.name = "NotImplementedError";
    this.scope = scope;
  }
}

/**
 * A write that needs a task in a given state found it in another, read under
 * the store's lock on that task's row (B-16). `role` says which task:
 * `caller` is the task that has to be running, `target` the task the event
 * lands on, which must not have finished.
 */
export class TaskStateError extends Error {
  readonly taskId: string;
  readonly status: string;
  readonly role: "caller" | "target";

  constructor(taskId: string, status: string, role: "caller" | "target") {
    super(
      role === "caller"
        ? `task ${taskId} is ${status}, not running`
        : `task ${taskId} is ${status}`,
    );
    this.name = "TaskStateError";
    this.taskId = taskId;
    this.status = status;
    this.role = role;
  }
}

/** A spawn would exceed the depth cap or the budget the parent can hand down. */
export class BudgetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BudgetError";
  }
}
