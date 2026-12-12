import type {
  Budget,
  EventType,
  Evidence,
  EvidenceKind,
  HarnessId,
  NewTask,
  Note,
  Org,
  OrgId,
  Project,
  ProjectId,
  Task,
  TaskEvent,
  TaskId,
  TaskRole,
  TaskStatus,
} from "@rakuen/core";
import type { Insertable, Selectable } from "kysely";
import type {
  EventTable,
  EvidenceTable,
  NoteTable,
  OrgTable,
  ProjectTable,
  TaskTable,
} from "./schema.js";

/*
 * The one place snake_case columns become camelCase domain fields and back.
 * The casts to branded ids and unions are safe because the migration's check
 * constraints and foreign keys are what admitted the row.
 */

export type OrgRow = Pick<Selectable<OrgTable>, "id" | "name" | "slug">;
export type ProjectRow = Pick<Selectable<ProjectTable>, "id" | "org_id" | "name" | "repo_url">;
export type TaskRow = Omit<
  Selectable<TaskTable>,
  "created_at" | "updated_at" | "claimed_by" | "lease_until" | "attempts"
>;
export type EventRow = Selectable<EventTable>;
export type EvidenceRow = Omit<Selectable<EvidenceTable>, "created_at">;
export type NoteRow = Omit<Selectable<NoteTable>, "created_at" | "updated_at">;

export function orgFromRow(row: OrgRow): Org {
  return { id: row.id as OrgId, name: row.name, slug: row.slug };
}

export function projectFromRow(row: ProjectRow): Project {
  return {
    id: row.id as ProjectId,
    orgId: row.org_id as OrgId,
    name: row.name,
    repoUrl: row.repo_url,
  };
}

export function taskFromRow(row: TaskRow): Task {
  return {
    id: row.id as TaskId,
    orgId: row.org_id as OrgId,
    projectId: row.project_id as ProjectId,
    parentId: row.parent_id as TaskId | null,
    rootId: row.root_id as TaskId,
    depth: row.depth,
    role: row.role as TaskRole,
    title: row.title,
    prompt: row.prompt,
    harness: row.harness as HarnessId,
    status: row.status as TaskStatus,
    budget: row.budget as Budget,
    needsGui: row.needs_gui,
  };
}

export function taskToRow(task: NewTask): Insertable<TaskTable> {
  return {
    id: task.id,
    org_id: task.orgId,
    project_id: task.projectId,
    parent_id: task.parentId,
    root_id: task.rootId,
    depth: task.depth,
    role: task.role,
    title: task.title,
    prompt: task.prompt,
    harness: task.harness,
    status: "queued",
    budget: JSON.stringify(task.budget),
    needs_gui: task.needsGui,
  };
}

/** bigint arrives as a string; `seq` is a per-task counter, well inside 2^53. */
function toSeq(value: string | number | bigint): number {
  const seq = Number(value);
  if (!Number.isSafeInteger(seq)) throw new RangeError(`event seq ${String(value)} is not safe`);
  return seq;
}

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

export function eventFromRow(row: EventRow): TaskEvent {
  return {
    id: row.id,
    taskId: row.task_id as TaskId,
    rootId: row.root_id as TaskId,
    projectId: row.project_id as ProjectId,
    seq: toSeq(row.seq),
    type: row.type as EventType,
    ts: toIso(row.ts),
    payload: row.payload as Readonly<Record<string, unknown>>,
  };
}

/** An ISO 8601 timestamp that ends in `Z` or a `+HH:MM` / `-HH:MM` offset. */
const ISO_WITH_OFFSET = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/i;

/**
 * `ts` must carry an offset. Without one, Postgres would read it in the
 * session TimeZone. It comes back as millisecond UTC (`toISOString()` form),
 * so callers should send `new Date().toISOString()`.
 */
export function assertEventTs(ts: string): void {
  if (!ISO_WITH_OFFSET.test(ts) || Number.isNaN(Date.parse(ts))) {
    throw new RangeError(`event ts ${JSON.stringify(ts)} is not an ISO 8601 time with an offset`);
  }
}

export function eventToRow(event: TaskEvent): Insertable<EventTable> {
  assertEventTs(event.ts);
  return {
    id: event.id,
    task_id: event.taskId,
    root_id: event.rootId,
    project_id: event.projectId,
    seq: event.seq,
    type: event.type,
    ts: event.ts,
    payload: JSON.stringify(event.payload),
  };
}

export function evidenceFromRow(row: EvidenceRow): Evidence {
  return {
    id: row.id,
    taskId: row.task_id as TaskId,
    commitSha: row.commit_sha,
    kind: row.kind as EvidenceKind,
    label: row.label,
    uri: row.uri,
    sha256: row.sha256,
    createdBy: row.created_by,
    claims: [...row.claims],
  };
}

export function evidenceToRow(evidence: Evidence): Insertable<EvidenceTable> {
  return {
    id: evidence.id,
    task_id: evidence.taskId,
    commit_sha: evidence.commitSha,
    kind: evidence.kind,
    label: evidence.label,
    uri: evidence.uri,
    sha256: evidence.sha256,
    created_by: evidence.createdBy,
    claims: [...evidence.claims],
  };
}

export function noteFromRow(row: NoteRow): Note {
  return {
    id: row.id,
    projectId: row.project_id as ProjectId,
    body: row.body,
    status: row.status as Note["status"],
    authorTaskId: row.author_task_id as TaskId | null,
  };
}

export function noteToRow(note: Note): Insertable<NoteTable> {
  return {
    id: note.id,
    project_id: note.projectId,
    body: note.body,
    status: note.status,
    author_task_id: note.authorTaskId,
  };
}
