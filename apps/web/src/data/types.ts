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
  events: TreeEventSource;
}
