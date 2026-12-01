/** Thrown by Phase 0 stubs so a missing adapter fails loudly instead of returning an empty success. */
export class NotImplementedError extends Error {
  readonly scope: string;

  constructor(scope: string) {
    super(`${scope} is not implemented`);
    this.name = "NotImplementedError";
    this.scope = scope;
  }
}

/** A spawn would exceed the depth cap or the budget the parent can hand down. */
export class BudgetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BudgetError";
  }
}
