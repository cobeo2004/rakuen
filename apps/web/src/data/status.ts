import type { DemoState, Role } from "../router/routes";
import type { FlatTask, MemoryNoteView, ProjectSummary, TaskStatus } from "./types";

/** CSS tone for a status pill. A running task with an open PR reads as review. */
export type Tone =
  | "queued"
  | "running"
  | "waiting"
  | "review"
  | "succeeded"
  | "failed"
  | "cancelled";

export function statusTone(task: Pick<FlatTask, "status" | "prNumber">): Tone {
  if (task.status === "running" && task.prNumber !== null) return "review";
  return task.status;
}

export interface TreeSummary {
  nodes: number;
  running: number;
  needsYou: number;
  done: number;
  failed: number;
  depth: number;
  tokens: number;
}

export function treeSummary(tasks: readonly FlatTask[]): TreeSummary {
  const count = (status: TaskStatus) => tasks.filter((task) => task.status === status).length;
  return {
    nodes: tasks.length,
    running: count("running"),
    needsYou: count("waiting"),
    done: count("succeeded"),
    failed: count("failed"),
    depth: tasks.reduce((max, task) => Math.max(max, task.depth), 0),
    tokens: tasks.reduce((sum, task) => sum + task.usage.tokens, 0),
  };
}

/** The 6px dot beside a project in the sidebar. Failure wins, then attention, then activity. */
export function projectTone(
  project: Pick<ProjectSummary, "running" | "needsYou" | "lastRunFailed">,
): Tone {
  if (project.lastRunFailed) return "failed";
  if (project.needsYou > 0) return "waiting";
  if (project.running > 0) return "running";
  return "succeeded";
}

export function isOwnerOrAdmin(role: Role): boolean {
  return role === "owner" || role === "admin";
}

/** Notes a role may see. Rejected notes: owners, admins, and the author. Held notes: reviewers and the author. */
export function visibleNotes(notes: readonly MemoryNoteView[], role: Role): MemoryNoteView[] {
  if (isOwnerOrAdmin(role)) return [...notes];
  return notes.filter((note) => {
    if (role === "viewer") return note.status === "approved" || note.status === "auto";
    if (note.status === "rejected" || note.status === "review") return note.mine;
    return true;
  });
}

export function filterNotes(
  notes: readonly MemoryNoteView[],
  filter: "all" | "live" | "review" | "mine",
): MemoryNoteView[] {
  switch (filter) {
    case "all":
      return [...notes];
    case "live":
      return notes.filter((note) => note.status === "approved" || note.status === "auto");
    case "review":
      return notes.filter((note) => note.status === "review");
    case "mine":
      return notes.filter((note) => note.mine);
  }
}

/** Which B-06 state the fake data is showing, for the header and the fixture picker. */
export const DEMO_STATES: readonly { id: DemoState; label: string }[] = [
  { id: "running", label: "Running" },
  { id: "waiting", label: "Waiting on you" },
  { id: "pr", label: "PR with evidence" },
  { id: "empty", label: "Empty project" },
];

export function greeting(hour: number): string {
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

/** `ceil(retryAfter / 60)` minutes, never less than one. */
export function lockoutMinutes(retryAfterSeconds: number): number {
  return Math.max(1, Math.ceil(retryAfterSeconds / 60));
}
