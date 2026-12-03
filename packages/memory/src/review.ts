import type { OrgRole, RecordingSettings } from "@rakuen/core";
import { DEFAULT_RECORDING_SETTINGS, redactSecrets } from "@rakuen/core";

export type NoteStatus = "active" | "pending_review" | "rejected";
export type NoteSource = "agent" | "terminal" | "user" | "chat";

export interface NoteTrigger {
  id: "secret" | "pii" | "conflict" | "org_rule" | "security" | "low_confidence" | "oversized";
  reason: string;
}

export interface MemoryNote {
  id: string;
  projectId: string;
  taskId: string;
  body: string;
  snippet: string;
  source: NoteSource;
  author: string;
  authorRole: OrgRole;
  status: NoteStatus;
  scope: "project" | "subtree";
  confidence: number;
  triggers: NoteTrigger[];
  redactions: string[];
  createdAt: string;
  reviewer?: string;
  reason?: string;
  resolution?: "keep_both" | "replace";
  edited: boolean;
}

export interface NoteDraft {
  projectId: string;
  taskId: string;
  body: string;
  snippet: string;
  source: NoteSource;
  author: string;
  authorRole: OrgRole;
  scope: "project" | "subtree";
  confidence: number;
  confirmSecret?: boolean;
}

export interface ClassifiedDraft {
  redactedBody: string;
  redactedSnippet: string;
  redactions: string[];
  triggers: NoteTrigger[];
  status: NoteStatus | "needs_confirm";
}

const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
const PHONE = /(?:\+\d{1,3}[\s-]?)?(?:\(?\d{3}\)?[\s-]?)\d{3}[\s-]?\d{4}/;
const ORG_RULE = /\b(always|org-wide|project-wide|everyone must)\b/i;
const SECURITY = /\b(password|permission|auth|rbac|token policy|api key)\b/i;
const ENTROPY = /\b(?=[A-Za-z0-9_-]*[A-Za-z])(?=[A-Za-z0-9_-]*\d)[A-Za-z0-9_-]{20,}\b/g;

let noteCounter = 0;

export function classifyNote(
  draft: NoteDraft,
  existing: readonly MemoryNote[],
  settings: RecordingSettings["review"] = DEFAULT_RECORDING_SETTINGS.review,
): ClassifiedDraft {
  const redactedBody = redactSecrets(draft.body);
  const redactedSnippet = redactSecrets(draft.snippet);
  const redactions: string[] = [];
  if (redactedBody !== draft.body) redactions.push("body");
  if (redactedSnippet !== draft.snippet) redactions.push("snippet");
  const triggers: NoteTrigger[] = [];
  const visible = `${redactedBody}\n${redactedSnippet}`;
  const unknownSecret = visible.match(ENTROPY)?.some((token) => !token.includes("REDACTED"));
  if (unknownSecret) {
    triggers.push({
      id: "secret",
      reason: "High-entropy value that is not a known token pattern.",
    });
  }
  if (EMAIL.test(visible) || PHONE.test(visible)) {
    triggers.push({ id: "pii", reason: "Email address or phone number." });
  }
  const conflict = existing.find(
    (note) =>
      note.status === "active" &&
      note.body.trim().toLowerCase() === redactedBody.trim().toLowerCase(),
  );
  if (conflict && settings.triggers.conflict) {
    triggers.push({ id: "conflict", reason: `Conflicts with note ${conflict.id}.` });
  }
  if (settings.triggers.orgRule && (draft.scope === "project" || ORG_RULE.test(redactedBody))) {
    triggers.push({ id: "org_rule", reason: "Project scope or convention phrasing." });
  }
  if (settings.triggers.security && SECURITY.test(redactedBody)) {
    triggers.push({ id: "security", reason: "Security, auth, or permission guidance." });
  }
  if (settings.triggers.lowConfidence && draft.confidence < settings.minConfidence) {
    triggers.push({
      id: "low_confidence",
      reason: `Confidence ${draft.confidence} is under ${settings.minConfidence}.`,
    });
  }
  const lines = redactedSnippet.split("\n").length;
  if (
    settings.triggers.oversized &&
    (redactedBody.length > settings.maxChars || lines > settings.maxLines)
  ) {
    triggers.push({
      id: "oversized",
      reason: `Over ${settings.maxChars} characters or ${settings.maxLines} lines.`,
    });
  }
  const privileged = draft.authorRole === "owner" || draft.authorRole === "admin";
  const secretOrPii = triggers.some((trigger) => trigger.id === "secret" || trigger.id === "pii");
  if (privileged && secretOrPii && !draft.confirmSecret) {
    return { redactedBody, redactedSnippet, redactions, triggers, status: "needs_confirm" };
  }
  if (privileged || triggers.length === 0) {
    return { redactedBody, redactedSnippet, redactions, triggers, status: "active" };
  }
  return { redactedBody, redactedSnippet, redactions, triggers, status: "pending_review" };
}

export interface MemoryAudit {
  type: string;
  at: string;
  actor: string;
  noteId: string;
  fields: Readonly<Record<string, unknown>>;
}

/**
 * In-process memory. Pending and rejected notes are hidden from yard-mcp.
 * The author can still read their own pending notes.
 */
export class MemoryService {
  readonly notes: MemoryNote[] = [];
  readonly audit: MemoryAudit[] = [];

  constructor(
    private readonly clock: { now(): number } = { now: () => Date.now() },
    private review: RecordingSettings["review"] = structuredClone(
      DEFAULT_RECORDING_SETTINGS.review,
    ),
  ) {}

  setReview(review: RecordingSettings["review"]): void {
    this.review = {
      ...review,
      triggers: { ...review.triggers, secret: true, pii: true },
    };
  }

  preview(draft: NoteDraft): ClassifiedDraft {
    return classifyNote(draft, this.notes, this.review);
  }

  save(draft: NoteDraft): MemoryNote | ClassifiedDraft {
    const classified = this.preview(draft);
    if (classified.status === "needs_confirm") return classified;
    const note: MemoryNote = {
      id: `note-${++noteCounter}`,
      projectId: draft.projectId,
      taskId: draft.taskId,
      body: classified.redactedBody,
      snippet: classified.redactedSnippet,
      source: draft.source,
      author: draft.author,
      authorRole: draft.authorRole,
      status: classified.status,
      scope: draft.scope,
      confidence: draft.confidence,
      triggers: classified.triggers,
      redactions: classified.redactions,
      createdAt: new Date(this.clock.now()).toISOString(),
      edited: false,
    };
    this.notes.push(note);
    this.audit.push({
      type: note.status === "active" ? "memory.note.saved" : "memory.note.review_requested",
      at: note.createdAt,
      actor: draft.author,
      noteId: note.id,
      fields: {
        status: note.status,
        triggers: note.triggers.map((trigger) => trigger.id),
        source: note.source,
      },
    });
    return note;
  }

  /** What an agent receives through yard-mcp. Pending notes are absent. */
  readForAgent(projectId: string): MemoryNote[] {
    return this.notes.filter((note) => note.projectId === projectId && note.status === "active");
  }

  readFor(actor: { role: OrgRole; userId: string }, projectId: string): MemoryNote[] {
    return this.notes.filter((note) => {
      if (note.projectId !== projectId) return false;
      if (actor.role === "owner" || actor.role === "admin") return true;
      if (note.status === "active") return true;
      return note.author === actor.userId;
    });
  }

  queue(): MemoryNote[] {
    return this.notes.filter((note) => note.status === "pending_review");
  }

  approve(
    actor: { role: OrgRole; userId: string },
    noteId: string,
    resolution: "keep_both" | "replace" = "keep_both",
  ): MemoryNote {
    if (actor.role !== "owner" && actor.role !== "admin")
      throw new Error("only an owner or admin can approve");
    const note = this.require(noteId);
    if (note.status !== "pending_review") throw new Error("note is not waiting for review");
    note.status = "active";
    note.reviewer = actor.userId;
    note.resolution = resolution;
    this.audit.push({
      type: "memory.note.approved",
      at: new Date(this.clock.now()).toISOString(),
      actor: actor.userId,
      noteId,
      fields: { resolution, edited: note.edited },
    });
    return note;
  }

  reject(actor: { role: OrgRole; userId: string }, noteId: string, reason: string): MemoryNote {
    if (actor.role !== "owner" && actor.role !== "admin")
      throw new Error("only an owner or admin can reject");
    const note = this.require(noteId);
    if (note.status !== "pending_review") throw new Error("note is not waiting for review");
    note.status = "rejected";
    note.reviewer = actor.userId;
    note.reason = reason;
    this.audit.push({
      type: "memory.note.rejected",
      at: new Date(this.clock.now()).toISOString(),
      actor: actor.userId,
      noteId,
      fields: { reason },
    });
    return note;
  }

  private require(id: string): MemoryNote {
    const note = this.notes.find((item) => item.id === id);
    if (!note) throw new Error(`unknown note ${id}`);
    return note;
  }
}
