import type { OrgRole } from "./auth.js";
import { redactSecrets } from "./redact.js";

const MINUTE = 60_000;

export interface ReviewTriggerSettings {
  /** Locked on. Known secret patterns are redacted and do not queue a note. */
  secret: true;
  /** Locked on. */
  pii: true;
  conflict: boolean;
  orgRule: boolean;
  security: boolean;
  lowConfidence: boolean;
  oversized: boolean;
}

export interface RecordingSettings {
  memberRequestsEnabled: boolean;
  requestExpiryMs: number;
  remindAfterMs: number;
  alertAfterMs: number;
  autoResumeEnabled: boolean;
  autoResumeAfterMs: number;
  countdownMs: number;
  extendMs: number;
  review: {
    minConfidence: number;
    maxChars: number;
    maxLines: number;
    triggers: ReviewTriggerSettings;
  };
}

export const DEFAULT_RECORDING_SETTINGS: RecordingSettings = {
  memberRequestsEnabled: true,
  requestExpiryMs: 2 * MINUTE,
  remindAfterMs: 5 * MINUTE,
  alertAfterMs: 15 * MINUTE,
  autoResumeEnabled: true,
  autoResumeAfterMs: 30 * MINUTE,
  countdownMs: 60_000,
  extendMs: 15 * MINUTE,
  review: {
    minConfidence: 0.6,
    maxChars: 600,
    maxLines: 40,
    triggers: {
      secret: true,
      pii: true,
      conflict: true,
      orgRule: true,
      security: true,
      lowConfidence: true,
      oversized: true,
    },
  },
};

export interface Actor {
  role: OrgRole;
  userId: string;
  startedBy?: string;
}

export interface RecordingLogEntry {
  type: string;
  at: string;
  actor: string;
  role: OrgRole;
  taskId: string;
  fields: Readonly<Record<string, unknown>>;
}

export interface RecordedChunk {
  at: string;
  stream: "terminal" | "desktop" | "chat";
  text: string;
}

export interface TimelineGap {
  start: number;
  end: number | null;
  by: string;
  ms: number | null;
}

interface PauseRequest {
  id: string;
  by: string;
  role: OrgRole;
  reason?: string;
  expiresAt: number;
  status: "pending" | "approved" | "declined" | "cancelled" | "expired";
}

interface TreeRecording {
  startedAt: number;
  paused: boolean;
  pausedAt?: number;
  pausedBy?: string;
  requestedBy?: string;
  requestId?: string;
  reminded: boolean;
  alertedAt?: number;
  countdownStartedAt?: number;
  extendedCount: number;
  request?: PauseRequest;
  chunks: RecordedChunk[];
  gaps: TimelineGap[];
  /** Open recorded segment. Chat does not use this. */
  segmentStart: number | null;
}

export interface RecordingSnapshot {
  paused: boolean;
  pausedBy?: string;
  requestedBy?: string;
  elapsedMs: number;
  countdownMsRemaining: number | null;
  request?: {
    id: string;
    by: string;
    reason?: string;
    expiresInMs: number;
    status: PauseRequest["status"];
  };
  gaps: TimelineGap[];
}

let requestCounter = 0;

function canOperate(actor: Actor): boolean {
  return actor.role === "owner" || actor.role === "admin";
}

/**
 * Terminal and desktop recording for one org. Chat is always stored.
 * Pause, requests, reminders, and the review limits live here so tests can
 * move the clock without sleeping.
 */
export class RecordingController {
  readonly taskEvents: RecordingLogEntry[] = [];
  readonly audit: RecordingLogEntry[] = [];
  private settings: RecordingSettings;
  private readonly trees = new Map<string, TreeRecording>();

  constructor(
    private readonly clock: { now(): number } = { now: () => Date.now() },
    settings: RecordingSettings = DEFAULT_RECORDING_SETTINGS,
  ) {
    this.settings = structuredClone(settings);
  }

  getSettings(): RecordingSettings {
    return structuredClone(this.settings);
  }

  start(taskId: string): void {
    if (this.trees.has(taskId)) return;
    const now = this.clock.now();
    this.trees.set(taskId, {
      startedAt: now,
      paused: false,
      reminded: false,
      extendedCount: 0,
      chunks: [],
      gaps: [],
      segmentStart: now,
    });
  }

  pause(taskId: string, actor: Actor): RecordingLogEntry {
    this.start(taskId);
    if (!canOperate(actor)) throw new Error("only an owner or admin can pause recording");
    return this.beginPause(taskId, actor, undefined);
  }

  resume(taskId: string, actor: Actor): RecordingLogEntry {
    if (!canOperate(actor)) throw new Error("only an owner or admin can resume recording");
    const tree = this.requireTree(taskId);
    if (!tree.paused || tree.pausedAt === undefined) throw new Error("recording is not paused");
    const now = this.clock.now();
    const gapMs = now - tree.pausedAt;
    const gap = tree.gaps.at(-1);
    if (gap && gap.end === null) {
      gap.end = now;
      gap.ms = gapMs;
    }
    tree.paused = false;
    tree.segmentStart = now;
    tree.countdownStartedAt = undefined;
    tree.reminded = false;
    tree.alertedAt = undefined;
    const entry = this.log(taskId, actor, "recording.resumed", {
      gap_ms: gapMs,
      resumed_by: actor.userId,
      streams: ["terminal", "desktop"],
    });
    tree.pausedAt = undefined;
    tree.pausedBy = undefined;
    return entry;
  }

  requestPause(taskId: string, actor: Actor, reason?: string): RecordingLogEntry {
    this.start(taskId);
    if (!this.settings.memberRequestsEnabled) throw new Error("pause requests are off");
    if (actor.role !== "member" || actor.startedBy !== actor.userId) {
      throw new Error("only the member who started the tree can request a pause");
    }
    const tree = this.requireTree(taskId);
    if (tree.request?.status === "pending") throw new Error("a pause request is already open");
    const now = this.clock.now();
    const request: PauseRequest = {
      id: `pause-${++requestCounter}`,
      by: actor.userId,
      role: actor.role,
      reason,
      expiresAt: now + this.settings.requestExpiryMs,
      status: "pending",
    };
    tree.request = request;
    return this.log(taskId, actor, "recording.pause_requested", {
      request_id: request.id,
      requested_by: actor.userId,
      reason,
      expires_at: new Date(request.expiresAt).toISOString(),
    });
  }

  decide(
    taskId: string,
    actor: Actor,
    requestId: string,
    decision: "approve" | "decline",
    reason?: string,
  ): RecordingLogEntry {
    if (!canOperate(actor)) throw new Error("only an owner or admin can decide a pause request");
    const tree = this.requireTree(taskId);
    const request = tree.request;
    if (!request || request.id !== requestId) throw new Error("unknown pause request");
    if (request.status !== "pending") throw new Error("that pause request was already decided");
    if (decision === "decline") {
      request.status = "declined";
      return this.log(taskId, actor, "recording.pause_request_declined", {
        request_id: request.id,
        decider: actor.userId,
        reason,
      });
    }
    request.status = "approved";
    this.log(taskId, actor, "recording.pause_request_approved", {
      request_id: request.id,
      approver: actor.userId,
    });
    return this.beginPause(taskId, actor, request);
  }

  cancelRequest(taskId: string, actor: Actor, requestId: string): RecordingLogEntry {
    const tree = this.requireTree(taskId);
    const request = tree.request;
    if (!request || request.id !== requestId || request.by !== actor.userId) {
      throw new Error("only the requester can cancel");
    }
    if (request.status !== "pending") throw new Error("that pause request was already decided");
    request.status = "cancelled";
    return this.log(taskId, actor, "recording.pause_request_cancelled", { request_id: request.id });
  }

  extend(taskId: string, actor: Actor): RecordingLogEntry {
    if (!canOperate(actor)) throw new Error("only an owner or admin can extend a pause");
    const tree = this.requireTree(taskId);
    if (!tree.paused || tree.pausedAt === undefined) throw new Error("recording is not paused");
    tree.pausedAt += this.settings.extendMs;
    tree.countdownStartedAt = undefined;
    tree.reminded = false;
    tree.alertedAt = undefined;
    tree.extendedCount += 1;
    return this.log(taskId, actor, "recording.pause_extended", {
      by: actor.userId,
      extend_ms: this.settings.extendMs,
    });
  }

  /** Store a chunk. Terminal and desktop are dropped while paused. Chat is kept. */
  recordChunk(
    taskId: string,
    stream: RecordedChunk["stream"],
    text: string,
  ): { stored: boolean; text: string } {
    this.start(taskId);
    const tree = this.requireTree(taskId);
    const redacted = redactSecrets(text);
    if (stream !== "chat" && tree.paused) return { stored: false, text: redacted };
    tree.chunks.push({ at: new Date(this.clock.now()).toISOString(), stream, text: redacted });
    return { stored: true, text: redacted };
  }

  tick(taskId: string): RecordingLogEntry[] {
    const tree = this.trees.get(taskId);
    if (!tree) return [];
    const now = this.clock.now();
    const emitted: RecordingLogEntry[] = [];
    const request = tree.request;
    if (request?.status === "pending" && now >= request.expiresAt) {
      request.status = "expired";
      emitted.push(
        this.log(taskId, { role: "owner", userId: "system" }, "recording.pause_request_expired", {
          request_id: request.id,
          waited_ms: now - (request.expiresAt - this.settings.requestExpiryMs),
        }),
      );
    }
    if (!tree.paused || tree.pausedAt === undefined || !tree.pausedBy) return emitted;
    const elapsed = now - tree.pausedAt;
    const actor: Actor = { role: "owner", userId: tree.pausedBy };
    if (!tree.reminded && elapsed >= this.settings.remindAfterMs) {
      tree.reminded = true;
      emitted.push(
        this.log(taskId, actor, "recording.pause_reminder", {
          elapsed_ms: elapsed,
          notified: "pauser",
        }),
      );
    }
    if (elapsed >= this.settings.alertAfterMs) {
      const repeat = !this.settings.autoResumeEnabled;
      const due =
        tree.alertedAt === undefined ||
        (repeat && now - tree.alertedAt >= this.settings.alertAfterMs);
      if (due) {
        tree.alertedAt = now;
        emitted.push(
          this.log(taskId, actor, "recording.pause_reminder", {
            elapsed_ms: elapsed,
            notified: "owners_admins",
          }),
        );
      }
    }
    if (!this.settings.autoResumeEnabled) return emitted;
    if (tree.countdownStartedAt === undefined && elapsed >= this.settings.autoResumeAfterMs) {
      tree.countdownStartedAt = now;
    }
    if (
      tree.countdownStartedAt !== undefined &&
      now - tree.countdownStartedAt >= this.settings.countdownMs
    ) {
      const gapMs = now - tree.pausedAt;
      const gap = tree.gaps.at(-1);
      if (gap && gap.end === null) {
        gap.end = now;
        gap.ms = gapMs;
      }
      tree.paused = false;
      tree.segmentStart = now;
      const extended = tree.extendedCount;
      tree.pausedAt = undefined;
      tree.pausedBy = undefined;
      tree.countdownStartedAt = undefined;
      emitted.push(
        this.log(taskId, { role: "owner", userId: "system" }, "recording.auto_resumed", {
          gap_ms: gapMs,
          extended_count: extended,
        }),
      );
    }
    return emitted;
  }

  snapshot(taskId: string): RecordingSnapshot {
    this.tick(taskId);
    const tree = this.trees.get(taskId);
    const now = this.clock.now();
    if (!tree) {
      return { paused: false, elapsedMs: 0, countdownMsRemaining: null, gaps: [] };
    }
    const countdownMsRemaining =
      tree.countdownStartedAt === undefined
        ? null
        : Math.max(0, this.settings.countdownMs - (now - tree.countdownStartedAt));
    return {
      paused: tree.paused,
      pausedBy: tree.pausedBy,
      requestedBy: tree.requestedBy,
      elapsedMs: tree.pausedAt === undefined ? 0 : Math.max(0, now - tree.pausedAt),
      countdownMsRemaining,
      request: tree.request
        ? {
            id: tree.request.id,
            by: tree.request.by,
            reason: tree.request.reason,
            expiresInMs: Math.max(0, tree.request.expiresAt - now),
            status: tree.request.status,
          }
        : undefined,
      gaps: tree.gaps.map((gap) => ({ ...gap })),
    };
  }

  cast(taskId: string): RecordedChunk[] {
    return (this.trees.get(taskId)?.chunks ?? []).map((chunk) => ({ ...chunk }));
  }

  updateSettings(actor: Actor, patch: Partial<RecordingSettings>): RecordingLogEntry {
    if (!canOperate(actor)) throw new Error("only an owner or admin can change recording settings");
    const before = this.getSettings();
    const next = structuredClone(this.settings);
    if (patch.memberRequestsEnabled !== undefined)
      next.memberRequestsEnabled = patch.memberRequestsEnabled;
    if (patch.requestExpiryMs !== undefined) next.requestExpiryMs = patch.requestExpiryMs;
    if (patch.remindAfterMs !== undefined) next.remindAfterMs = patch.remindAfterMs;
    if (patch.alertAfterMs !== undefined) next.alertAfterMs = patch.alertAfterMs;
    if (patch.autoResumeEnabled !== undefined) next.autoResumeEnabled = patch.autoResumeEnabled;
    if (patch.autoResumeAfterMs !== undefined) next.autoResumeAfterMs = patch.autoResumeAfterMs;
    if (patch.countdownMs !== undefined) next.countdownMs = patch.countdownMs;
    if (patch.extendMs !== undefined) next.extendMs = patch.extendMs;
    if (patch.review) {
      next.review = {
        ...next.review,
        ...patch.review,
        triggers: { ...next.review.triggers, ...patch.review.triggers, secret: true, pii: true },
      };
    }
    const changes: { key: string; from: unknown; to: unknown }[] = [];
    const flat = (value: RecordingSettings): Record<string, unknown> => ({
      "member_requests.enabled": value.memberRequestsEnabled,
      request_expiry_min: value.requestExpiryMs / MINUTE,
      remind_after_min: value.remindAfterMs / MINUTE,
      alert_after_min: value.alertAfterMs / MINUTE,
      "auto_resume.enabled": value.autoResumeEnabled,
      auto_resume_after_min: value.autoResumeAfterMs / MINUTE,
      countdown_s: value.countdownMs / 1000,
      extend_min: value.extendMs / MINUTE,
      "review.min_confidence": value.review.minConfidence,
      "review.max_chars": value.review.maxChars,
      "review.max_lines": value.review.maxLines,
      "review.triggers.conflict": value.review.triggers.conflict,
      "review.triggers.orgRule": value.review.triggers.orgRule,
      "review.triggers.security": value.review.triggers.security,
      "review.triggers.lowConfidence": value.review.triggers.lowConfidence,
      "review.triggers.oversized": value.review.triggers.oversized,
    });
    const previous = flat(before);
    const updated = flat(next);
    for (const key of Object.keys(updated)) {
      if (previous[key] !== updated[key])
        changes.push({ key, from: previous[key], to: updated[key] });
    }
    this.settings = next;
    return this.log("org", actor, "settings.recording_memory.updated", { changes });
  }

  private beginPause(
    taskId: string,
    actor: Actor,
    request: PauseRequest | undefined,
  ): RecordingLogEntry {
    const tree = this.requireTree(taskId);
    if (tree.paused) throw new Error("recording is already paused");
    const now = this.clock.now();
    if (tree.segmentStart !== null) tree.segmentStart = null;
    tree.paused = true;
    tree.pausedAt = now;
    tree.pausedBy = actor.userId;
    tree.requestedBy = request?.by;
    tree.requestId = request?.id;
    tree.reminded = false;
    tree.alertedAt = undefined;
    tree.countdownStartedAt = undefined;
    tree.gaps.push({ start: now, end: null, by: actor.userId, ms: null });
    return this.log(taskId, actor, "recording.paused", {
      streams: ["terminal", "desktop"],
      requested_by: request?.by,
      request_id: request?.id,
    });
  }

  private requireTree(taskId: string): TreeRecording {
    const tree = this.trees.get(taskId);
    if (!tree) throw new Error(`recording has not started for ${taskId}`);
    return tree;
  }

  private log(
    taskId: string,
    actor: Actor,
    type: string,
    fields: Record<string, unknown>,
  ): RecordingLogEntry {
    const entry: RecordingLogEntry = {
      type,
      at: new Date(this.clock.now()).toISOString(),
      actor: actor.userId,
      role: actor.role,
      taskId,
      fields,
    };
    if (type !== "settings.recording_memory.updated") this.taskEvents.push(entry);
    this.audit.push(entry);
    return entry;
  }
}
