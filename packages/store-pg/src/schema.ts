import type { ColumnType } from "kysely";

/** Read as a Date (node-postgres parses timestamptz), written as Date or ISO string. */
type Timestamp = ColumnType<Date, Date | string, Date | string>;
type DefaultTimestamp = ColumnType<Date, Date | string | undefined, Date | string>;
/** node-postgres returns bigint as a string so it cannot lose precision. */
type BigIntColumn = ColumnType<string, number | string | bigint, number | string | bigint>;
/** Written as a JSON string, read back parsed. */
type Jsonb<T> = ColumnType<T, string, string>;

export interface OrgTable {
  id: string;
  name: string;
  slug: string;
  created_at: DefaultTimestamp;
  updated_at: DefaultTimestamp;
}

export interface ProjectTable {
  id: string;
  org_id: string;
  name: string;
  repo_url: string;
  created_at: DefaultTimestamp;
  updated_at: DefaultTimestamp;
}

export interface TaskTable {
  id: string;
  org_id: string;
  project_id: string;
  parent_id: string | null;
  root_id: string;
  depth: number;
  role: string;
  harness: string;
  status: ColumnType<string, string | undefined, string>;
  budget: Jsonb<unknown>;
  needs_gui: boolean;
  title: string;
  prompt: string;
  /** Lease holder of the current or last claim (B-50, migration 0002). */
  claimed_by: string | null;
  /** When the current claim's lease lapses; null when not running. */
  lease_until: Timestamp | null;
  /** Claims so far, counted by `claimNextTask`. */
  attempts: ColumnType<number, number | undefined, number>;
  created_at: DefaultTimestamp;
  updated_at: DefaultTimestamp;
}

export interface TurnTable {
  id: string;
  task_id: string;
  run_id: string;
  session_id: string | null;
  harness: string;
  status: string;
  usage: ColumnType<unknown, string | undefined, string>;
  started_at: DefaultTimestamp;
  finished_at: Timestamp | null;
  created_at: DefaultTimestamp;
  updated_at: DefaultTimestamp;
}

export interface EventTable {
  id: string;
  task_id: string;
  root_id: string;
  project_id: string;
  seq: BigIntColumn;
  type: string;
  ts: Timestamp;
  payload: Jsonb<unknown>;
}

export interface EvidenceTable {
  id: string;
  task_id: string;
  commit_sha: string;
  kind: string;
  label: string;
  uri: string;
  sha256: string;
  created_by: string;
  claims: ColumnType<string[], readonly string[] | string[], readonly string[] | string[]>;
  created_at: DefaultTimestamp;
}

export interface NoteTable {
  id: string;
  project_id: string;
  body: string;
  status: string;
  author_task_id: string | null;
  created_at: DefaultTimestamp;
  updated_at: DefaultTimestamp;
}

export interface Database {
  org: OrgTable;
  project: ProjectTable;
  task: TaskTable;
  turn: TurnTable;
  event: EventTable;
  evidence: EvidenceTable;
  note: NoteTable;
}
