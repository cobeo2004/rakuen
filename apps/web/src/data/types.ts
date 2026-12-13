/**
 * The dashboard data seam. Screens only see these types and `DashboardData`.
 * `fakeDashboardData` serves example fixtures today; a yardd-backed
 * implementation replaces it later without touching the screens.
 *
 * Shapes mirror `@rakuen/core` (`TaskStatus`, `TaskEvent`). apps/web does not
 * depend on core yet, so they are restated here.
 */

import type { DemoState, Role } from "../router/routes";

export type TaskStatus = "queued" | "running" | "waiting" | "succeeded" | "failed" | "cancelled";
export type HarnessId = "claude" | "codex" | "cursor" | "gemini" | "opencode";

/** `api` is real per-token spend (`$`). `notional` is a subscription login (`≈$`). */
export interface Usage {
  tokens: number;
  usd: number | null;
  kind: "api" | "notional";
}

export interface FlatTask {
  id: string;
  parentId: string | null;
  rootId: string;
  depth: number;
  title: string;
  harness: HarnessId;
  role: "captain" | "worker";
  roleTag: "Captain" | "Verifier" | null;
  status: TaskStatus;
  statusLabel: string;
  turn: number;
  /** 0–100, or null while queued or when the harness reports no progress. */
  progress: number | null;
  usage: Usage;
  prNumber: number | null;
  lastError: string | null;
}

/** Same fields as core `TaskEvent`. */
export interface TreeEvent {
  id: string;
  seq: number;
  type: string;
  ts: string;
  taskId: string;
  rootId: string;
  projectId: string;
  payload: Readonly<Record<string, unknown>>;
}

export interface OrgRef {
  id: string;
  slug: string;
  name: string;
  role: Role;
  initials: string;
}

export interface Me {
  user: { id: string; name: string; email: string; initials: string };
  orgs: OrgRef[];
  twoFactor: boolean;
}

export interface ProjectSummary {
  slug: string;
  name: string;
  captain: HarnessId;
  repo: string;
  branch: string;
  workspaceKind: string;
  trees: number;
  running: number;
  needsYou: number;
  prs: number;
  budget: { used: number; limit: number };
  apiUsd: number;
  notionalUsd: number;
  lastRunFailed: boolean;
  latestTree: string | null;
  archived: boolean;
}

export type NeedsYouItem =
  | {
      kind: "question";
      id: string;
      text: string;
      taskTitle: string;
      taskId: string;
      harness: HarnessId;
      age: string;
      quickReplies: string[];
    }
  | {
      kind: "approval";
      id: string;
      text: string;
      detail: string;
      project: string;
      /** The pull request waiting on approval; "View evidence" filters the evidence index to it. */
      prNumber: number;
    }
  | { kind: "pause"; id: string; text: string }
  | { kind: "memory"; id: string; text: string; count: number };

export interface ActivityRow {
  id: string;
  harness: HarnessId;
  title: string;
  subline: string;
  status: TaskStatus;
  statusLabel: string;
  review: boolean;
}

export interface HarnessHealth {
  harness: HarnessId;
  state: "ready" | "rate-limited" | "no-key";
  running: number;
  max: number;
}

export interface Overview {
  orgName: string;
  greetingName: string;
  stats: {
    runningTasks: number;
    runningTrees: number;
    harnesses: number;
    needsYou: number;
    needsYouDetail: string;
    prsInReview: number;
    prsWithEvidence: number;
    tokensToday: number;
    apiUsdToday: number;
    notionalUsdToday: number;
  };
  projects: ProjectSummary[];
  activity: ActivityRow[];
  needsYou: NeedsYouItem[];
  harnesses: HarnessHealth[];
  integrations: { name: string; detail: string; warn: boolean }[];
}

export interface TreeSnapshot {
  rootId: string;
  treeKey: string;
  title: string;
  startedBy: string;
  startedAgo: string;
  source: string;
  budgetTokens: number;
  maxDepth: number;
  tasks: FlatTask[];
  events: TreeEvent[];
  captainMessage: string | null;
}

export type LogKind = "turn" | "agent" | "tool" | "ok" | "warn" | "error" | "diff";

export interface LogLine {
  n: number;
  time: string;
  kind: LogKind;
  message: string;
  /** For `tool`: the tool name, coloured separately from its arguments. */
  tool?: string;
}

export interface EvidenceItem {
  id: string;
  kind: "desktop" | "screenshot" | "recording" | "test-log";
  label: string;
  duration?: string;
  passed?: number;
  failed?: number;
  stale?: boolean;
}

export interface Claim {
  id: string;
  text: string;
  evidence: string;
  met: boolean;
}

export interface PullRequest {
  number: number;
  title: string;
  state: "draft" | "open" | "merged";
  head: string;
  base: string;
  additions: number;
  deletions: number;
  files: number;
  url: string;
  checks: { name: string; state: "passed" | "pending" | "failed"; detail: string }[];
}

export interface TaskDetail {
  task: FlatTask;
  treeKey: string;
  parent: { id: string; title: string } | null;
  branch: string;
  workspaceName: string;
  elapsed: string;
  budgetTokens: number;
  canSteer: boolean;
  counts: { log: number; tools: number; messages: number; errors: number; files: number };
  seq: number;
  log: LogLine[];
  question: string | null;
  pr: PullRequest | null;
  commit: string;
  evidence: EvidenceItem[];
  claims: Claim[];
}

export type MemoryStatus = "auto" | "review" | "approved" | "rejected";

export interface MemoryNoteView {
  id: string;
  status: MemoryStatus;
  scope: "Project" | "Subtree";
  scopeKey: string | null;
  pinned: boolean;
  readBy: number | null;
  body: string;
  triggers: string[];
  author: { name: string; harness: HarnessId | null; role: string };
  provenance: string;
  rejectReason: string | null;
  mine: boolean;
}

export interface GraphNode {
  id: string;
  name: string;
  path: string;
  column: "caller" | "center" | "callee";
  changed: boolean;
  hot: boolean;
}

export interface MemoryData {
  counts: { notes: number; decisions: number; recaps: number; review: number };
  budget: { tokens: number; limit: number; notes: number; maxNotes: number };
  notes: MemoryNoteView[];
  graph: {
    symbol: string;
    kind: string;
    overlay: string;
    nodes: GraphNode[];
    file: string;
    summary: string;
    references: number;
    impact: string;
    touchedBy: { harness: HarnessId; title: string }[];
  };
}

export interface ReviewItem {
  id: string;
  author: string;
  authorHarness: HarnessId | null;
  source: string;
  age: string;
  body: string;
  triggers: { label: string; group: string; reason: string }[];
  conflict: { existing: string; meta: string } | null;
  captured: string[];
  redacted: string[];
  proposed: string;
}

export interface ReviewData {
  oldest: string;
  median: string;
  lastDecision: string;
  items: ReviewItem[];
  recentlyDecided: {
    badge: "Approved" | "Edited and approved" | "Rejected";
    text: string;
    who: string;
  }[];
}

export interface RecordingSettings {
  memberRequestsEnabled: boolean;
  requestExpiryMin: number;
  remindAfterMin: number;
  alertAfterMin: number;
  autoResumeEnabled: boolean;
  autoResumeAfterMin: number;
  countdownSec: number;
  extendMin: number;
  review: {
    minConfidence: number;
    lowConfidence: boolean;
    maxChars: number;
    maxLines: number;
    oversized: boolean;
    conflict: boolean;
    orgRule: boolean;
    security: boolean;
  };
  audit: string;
}

/** Live tree events. `subscribe` returns an unsubscribe function. */
export interface TreeEventSource {
  subscribe(rootId: string, onEvents: (events: TreeEvent[]) => void): () => void;
}

export interface DashboardData {
  /** True while every answer is example data. Gates the "Example data" tag. */
  readonly fixtures: boolean;
  readonly state: DemoState;
  me(): Promise<Me>;
  overview(org: string, project: string | null): Promise<Overview>;
  tree(project: string, treeKeyOrTaskId: string): Promise<TreeSnapshot | null>;
  taskDetail(taskId: string): Promise<TaskDetail | null>;
  memory(project: string): Promise<MemoryData>;
  review(project: string, empty: boolean): Promise<ReviewData>;
  recordingSettings(org: string): Promise<RecordingSettings>;
  /** The org's trees, or one project's (B-52). yardd: `GET /api/orgs/:org/trees`. */
  trees(org: string, query: TreeListQuery): Promise<TreeList>;
  /** Evidence grouped by pull request (B-52). yardd: `GET /api/orgs/:org/evidence`. */
  evidence(org: string, query: EvidenceQuery): Promise<EvidenceIndex>;
  /** Evidence the reader can see, or null. Resolves `?item=` when it is not on the loaded page. */
  evidenceItem(
    org: string,
    id: string,
    viewer: EvidenceQuery["viewer"],
  ): Promise<EvidenceGroup | null>;
  /** A signed link for "Copy link" and "Open full size", or null when none can be issued (example data). */
  evidenceLink(id: string): Promise<EvidenceLink | null>;
  /**
   * Ask for a stale item to be captured again on the PR head (owner, admin, member).
   * yardd: `POST /api/evidence/:id/recapture`; refuses a second request while one is pending.
   */
  recaptureEvidence(
    id: string,
    viewer: EvidenceQuery["viewer"] & { name?: string },
  ): Promise<EvidenceRecapture>;
  /** Owners and admins only. yardd: `DELETE /api/evidence/:id` with `{ reason? }`; no undo. */
  deleteEvidence(id: string, reason: string | null, viewer: EvidenceQuery["viewer"]): Promise<void>;
  events: TreeEventSource;
}

/* Task trees list and evidence index (B-52). */

/** Where a tree came from: a Linear issue, a GitHub issue, or a task started in the dashboard. */
export interface TreeSource {
  kind: "linear" | "github" | "dashboard";
  /** "LIN-142", "#212"; null for a dashboard task. */
  key: string | null;
}

/** Bars in the Nodes cell. `review` is a running node with an open PR, as in the live tree. */
export type NodeBucket =
  | "running"
  | "waiting"
  | "review"
  | "succeeded"
  | "failed"
  | "cancelled"
  | "queued";

export type PrState = "draft" | "open" | "review" | "merged";

/** Real API spend and notional subscription usage, side by side (a tree mixes both). */
export interface UsageTotal {
  tokens: number;
  api: number | null;
  notional: number | null;
}

/** One row of the trees list. Field names follow the handoff's `TreeSummary`. */
export interface TreeListItem {
  treeKey: string;
  rootTaskId: string;
  project: string;
  title: string;
  source: TreeSource;
  captainHarness: HarnessId;
  status: TaskStatus;
  /** "Running", "Needs input", "Needs approval", "Rate-limited", "In review", "Done", "Failed", "Cancelled". */
  statusLabel: string;
  /** Waiting on a person: a question or a merge approval. Rate-limited is waiting but not this. */
  needsYou: boolean;
  nodeCounts: Partial<Record<NodeBucket, number>>;
  depth: number;
  /** The tree's pull requests, the one whose state the row shows first. */
  prs: { number: number; state: PrState }[];
  /** The tree's acceptance criteria, null with no pull request. */
  criteria: { met: number; total: number } | null;
  usage: UsageTotal;
  startedBy: { id: string; name: string };
  startedAt: string;
  updatedAt: string;
  lastError: string | null;
}

export interface TreeListQuery {
  /** The project a project-scoped list is locked to, or the org list's `?project=`. */
  project: string | null;
  status: "all" | "active" | "finished";
  needs: boolean;
  /** `?by=me`: the reader's user id. */
  startedBy: string | null;
  q: string | null;
  sort: "activity" | "started" | "usage";
  /** Opaque, from `nextCursor`. */
  cursor: string | null;
  /** The dev principal until sign-in exists; yardd reads the session instead. */
  viewer: { role: Role; userId: string };
}

export interface TreeList {
  items: TreeListItem[];
  nextCursor: string | null;
  /** Rows matching every filter, across all pages. */
  total: number;
  /** For the segmented control and the chip: every filter but the state and Needs you. */
  counts: { all: number; active: number; finished: number; needsYou: number };
  /** For the header: the reader's whole list, filters ignored. */
  summary: {
    running: number;
    runningProjects: number;
    needsYou: number;
    last30Days: number;
    lastFinishedAt: string | null;
  };
  /** Projects the reader can see, for the Project filter. */
  projects: string[];
}

export type EvidenceKind = "screenshot" | "recording" | "test-log" | "coverage" | "trace" | "har";

export interface EvidenceSummary {
  id: string;
  kind: EvidenceKind;
  label: string;
  taskId: string;
  taskTitle: string;
  taskHarness: HarnessId;
  commitSha: string;
  /** The commit is not the PR head. */
  stale: boolean;
  /** Commits between this evidence and the PR head, when stale. */
  behind: number | null;
  /** Criteria this item proves, and whether each is met. */
  claims: { id: string; met: boolean }[];
  createdAt: string;
  createdBy: "worker" | "verifier" | "person";
  sha256: string;
  screenshot?: { width: number; height: number; format: string };
  recording?: { durationSec: number; format: string };
  testLog?: { passed: number; failed: number; pending: number; file: string };
  /** Coverage, trace, HAR: the headline value and one line about it. */
  other?: { headline: string; detail: string };
  /** Which drawn placeholder stands in for the image in example data. */
  sketch?: "form" | "form-error" | "doc" | "doc-error" | "phone";
  /** Signed, short-lived; absent in example data and when the blob failed to load. */
  thumbUrl?: string;
  previewFailed?: boolean;
  /** A pending re-capture request, so the button reads "Re-capture requested" after a reload. */
  recapture?: EvidenceRecapture;
}

export interface EvidenceRecapture {
  requestedAt: string;
  /** User id. */
  requestedBy: string;
  /** Display name for "Requested by"; yardd takes it from the session, never from the client. */
  requestedByName: string;
}

export interface EvidenceGroup {
  pr: { number: number; title: string; state: PrState; headSha: string; url: string } | null;
  project: string;
  treeKey: string;
  treeTitle: string;
  /** "LIN-142", "#212": the tree's source key, for the group caption. */
  sourceKey: string;
  criteria: { id: string; text: string; met: boolean }[];
  items: EvidenceSummary[];
}

export interface EvidenceQuery {
  project: string | null;
  kind: "all" | "screenshot" | "recording" | "test-log" | "other";
  pr: string | null;
  task: string | null;
  unmet: boolean;
  stale: boolean;
  q: string | null;
  cursor: string | null;
  viewer: { role: Role; userId: string };
}

export interface EvidenceIndex {
  groups: EvidenceGroup[];
  nextCursor: string | null;
  counts: {
    all: number;
    screenshot: number;
    recording: number;
    testLog: number;
    other: number;
    unmetGroups: number;
    stale: number;
  };
  projects: string[];
}

/** A signed link to one piece of evidence (yardd `POST /api/evidence/:id/link`). */
export interface EvidenceLink {
  url: string;
  expiresAt: string;
}
