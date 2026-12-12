import { type Kysely, sql } from "kysely";
import type { Migration } from "kysely/migration";

/**
 * Initial schema (B-07).
 *
 * Postgres only (ADR 0002). The `vector` extension is created by the compose
 * init script, not here, and the embedding column waits for B-17.
 *
 * There is deliberately no `api_key` table: better-auth owns org API keys in
 * B-30 (ADR 0006), so we do not invent a second key store.
 */
const UP: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS org (
    id text PRIMARY KEY,
    name text NOT NULL,
    slug text NOT NULL UNIQUE,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
  )`,
  `CREATE TABLE IF NOT EXISTS project (
    id text PRIMARY KEY,
    org_id text NOT NULL REFERENCES org (id) ON DELETE CASCADE,
    name text NOT NULL,
    repo_url text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
  )`,
  "CREATE INDEX IF NOT EXISTS project_org_id_idx ON project (org_id)",
  `CREATE TABLE IF NOT EXISTS task (
    id text PRIMARY KEY,
    org_id text NOT NULL REFERENCES org (id) ON DELETE CASCADE,
    project_id text NOT NULL REFERENCES project (id) ON DELETE CASCADE,
    parent_id text REFERENCES task (id) ON DELETE CASCADE,
    root_id text NOT NULL REFERENCES task (id) ON DELETE CASCADE,
    depth integer NOT NULL CONSTRAINT task_depth_nonnegative CHECK (depth >= 0),
    role text NOT NULL CONSTRAINT task_role_check CHECK (role IN ('captain', 'worker')),
    harness text NOT NULL,
    status text NOT NULL DEFAULT 'queued'
      CONSTRAINT task_status_check
      CHECK (status IN ('queued', 'running', 'waiting', 'succeeded', 'failed', 'cancelled')),
    budget jsonb NOT NULL,
    needs_gui boolean NOT NULL DEFAULT false,
    title text NOT NULL,
    prompt text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT task_root_has_no_parent CHECK ((parent_id IS NULL) = (depth = 0))
  )`,
  "CREATE INDEX IF NOT EXISTS task_parent_id_idx ON task (parent_id)",
  "CREATE INDEX IF NOT EXISTS task_root_id_idx ON task (root_id)",
  // FIFO claim for the durable scheduler (B-10).
  "CREATE INDEX IF NOT EXISTS task_status_created_at_idx ON task (status, created_at)",
  `CREATE TABLE IF NOT EXISTS turn (
    id text PRIMARY KEY,
    task_id text NOT NULL REFERENCES task (id) ON DELETE CASCADE,
    run_id text NOT NULL,
    session_id text,
    harness text NOT NULL,
    status text NOT NULL,
    usage jsonb NOT NULL DEFAULT '{}'::jsonb,
    started_at timestamptz NOT NULL DEFAULT now(),
    finished_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
  )`,
  "CREATE INDEX IF NOT EXISTS turn_task_id_idx ON turn (task_id)",
  `CREATE TABLE IF NOT EXISTS event (
    id text PRIMARY KEY,
    task_id text NOT NULL REFERENCES task (id) ON DELETE CASCADE,
    root_id text NOT NULL,
    project_id text NOT NULL REFERENCES project (id) ON DELETE CASCADE,
    seq bigint NOT NULL CONSTRAINT event_seq_nonnegative CHECK (seq >= 0),
    type text NOT NULL,
    ts timestamptz NOT NULL,
    payload jsonb NOT NULL,
    CONSTRAINT event_task_id_seq_key UNIQUE (task_id, seq)
  )`,
  "CREATE INDEX IF NOT EXISTS event_root_id_idx ON event (root_id)",
  `CREATE TABLE IF NOT EXISTS evidence (
    id text PRIMARY KEY,
    task_id text NOT NULL REFERENCES task (id) ON DELETE CASCADE,
    commit_sha text NOT NULL,
    kind text NOT NULL
      CONSTRAINT evidence_kind_check
      CHECK (kind IN ('screenshot', 'recording', 'test-log', 'coverage', 'trace', 'har')),
    label text NOT NULL,
    uri text NOT NULL,
    sha256 text NOT NULL,
    created_by text NOT NULL,
    claims text[] NOT NULL DEFAULT '{}',
    created_at timestamptz NOT NULL DEFAULT now()
  )`,
  "CREATE INDEX IF NOT EXISTS evidence_task_id_idx ON evidence (task_id)",
  `CREATE TABLE IF NOT EXISTS note (
    id text PRIMARY KEY,
    project_id text NOT NULL REFERENCES project (id) ON DELETE CASCADE,
    body text NOT NULL,
    status text NOT NULL
      CONSTRAINT note_status_check CHECK (status IN ('active', 'pending_review', 'rejected')),
    author_task_id text REFERENCES task (id) ON DELETE SET NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
  )`,
  "CREATE INDEX IF NOT EXISTS note_project_id_idx ON note (project_id)",
  `-- api_key: no table here. better-auth owns org API keys in B-30 (ADR 0006).
  COMMENT ON TABLE org IS 'Org API keys are not stored here: better-auth owns the api_key table (B-30).'`,
];

const DOWN: readonly string[] = [
  "DROP TABLE IF EXISTS note",
  "DROP TABLE IF EXISTS evidence",
  "DROP TABLE IF EXISTS event",
  "DROP TABLE IF EXISTS turn",
  "DROP TABLE IF EXISTS task",
  "DROP TABLE IF EXISTS project",
  "DROP TABLE IF EXISTS org",
];

async function run(db: Kysely<unknown>, statements: readonly string[]): Promise<void> {
  for (const statement of statements) {
    await sql.raw(statement).execute(db);
  }
}

export const migration0001Init: Migration = {
  up: (db) => run(db, UP),
  down: (db) => run(db, DOWN),
};
