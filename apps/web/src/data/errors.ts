/**
 * A project-scoped list asked for a project the reader isn't granted (B-53).
 * yardd answers that with 403; the screens show a "no access" state for it
 * instead of an empty list. `code` survives a structured clone, where
 * `instanceof` would not, so check with `isNoAccess`.
 */
export class NoAccessError extends Error {
  readonly code = "no-access";
  constructor(readonly project: string) {
    super(`You don't have access to ${project}.`);
    this.name = "NoAccessError";
  }
}

export function isNoAccess(error: unknown): error is { code: "no-access"; project: string } {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { code?: unknown }).code === "no-access" &&
    typeof (error as { project?: unknown }).project === "string"
  );
}

/** Retry a failed query up to three times, but never a "no access" answer. */
export function retryUnlessNoAccess(failures: number, error: Error): boolean {
  return !isNoAccess(error) && failures < 3;
}

/**
 * The "no access" answer for a list scoped to `project`, or null when the
 * reader may see it. `visible` is the reader's granted projects, null for all.
 */
export function noAccessTo(
  project: string | null,
  visible: readonly string[] | null,
): NoAccessError | null {
  if (project === null || visible === null || visible.includes(project)) return null;
  return new NoAccessError(project);
}
