import {
  type OrgRole,
  type PtySession,
  type PtySize,
  redactSecrets,
  type TaskId,
  type TerminalMode,
  terminalMode,
  type WorkspaceProvider,
} from "@rakuen/core";

const SCROLLBACK_CHARS = 64_000;

export interface PtyPrincipal {
  role: OrgRole;
  userId: string;
  /** User who started the tree, when the caller is a member. */
  startedBy?: string;
}

export interface KeystrokeAudit {
  taskId: string;
  userId: string;
  bytes: number;
  at: string;
  accepted: boolean;
}

export type PtyHubEvent = { type: "output"; data: string } | { type: "exit"; code: number | null };

export interface PtyAttachment {
  mode: TerminalMode;
  scrollback: string;
  sendInput(data: string): { ok: true; flowing: boolean } | { ok: false; reason: "read-only" };
  resize(size: PtySize): void;
  subscribe(listener: (event: PtyHubEvent) => void): () => void;
  detach(): void;
}

interface LiveSession {
  session: PtySession;
  scrollback: string;
  subscribers: Set<(event: PtyHubEvent) => void>;
}

/**
 * One PTY per task, shared by every attached client. Output is redacted
 * before scrollback or a subscriber sees it. Viewer input never reaches
 * the session.
 */
export class PtyHub {
  private readonly sessions = new Map<string, LiveSession>();
  readonly audits: KeystrokeAudit[] = [];

  constructor(
    private readonly provider: WorkspaceProvider,
    private readonly now: () => Date = () => new Date(),
    private readonly onOutput?: (taskId: string, data: string) => void,
  ) {}

  async attach(taskId: TaskId, principal: PtyPrincipal, size: PtySize): Promise<PtyAttachment> {
    const live = await this.live(taskId, size);
    const mode = terminalMode(principal);
    return {
      mode,
      scrollback: live.scrollback,
      sendInput: (data) => this.sendInput(taskId, principal, mode, data),
      resize: (next) => {
        if (mode === "read-write") live.session.resize(next);
      },
      subscribe: (listener) => {
        live.subscribers.add(listener);
        return () => live.subscribers.delete(listener);
      },
      detach: () => {
        /* The PTY stays up so a reconnect can replay scrollback. */
      },
    };
  }

  applyBackpressure(taskId: TaskId, blocked: boolean): void {
    const live = this.sessions.get(taskId);
    if (!live) return;
    if (blocked) live.session.pause();
    else live.session.resume();
  }

  async closeTask(taskId: TaskId): Promise<void> {
    const live = this.sessions.get(taskId);
    if (!live) return;
    this.sessions.delete(taskId);
    live.session.close();
  }

  private sendInput(
    taskId: TaskId,
    principal: PtyPrincipal,
    mode: TerminalMode,
    data: string,
  ): { ok: true; flowing: boolean } | { ok: false; reason: "read-only" } {
    const at = this.now().toISOString();
    if (mode === "read-only") {
      this.audits.push({
        taskId,
        userId: principal.userId,
        bytes: data.length,
        at,
        accepted: false,
      });
      return { ok: false, reason: "read-only" };
    }
    const live = this.sessions.get(taskId);
    if (!live) return { ok: false, reason: "read-only" };
    const flowing = live.session.write(data);
    this.audits.push({ taskId, userId: principal.userId, bytes: data.length, at, accepted: true });
    return { ok: true, flowing };
  }

  private async live(taskId: TaskId, size: PtySize): Promise<LiveSession> {
    const existing = this.sessions.get(taskId);
    if (existing) return existing;
    const session = await this.provider.openPty(taskId, size);
    const live: LiveSession = { session, scrollback: "", subscribers: new Set() };
    session.onData((chunk) => {
      const data = redactSecrets(chunk);
      live.scrollback = (live.scrollback + data).slice(-SCROLLBACK_CHARS);
      this.onOutput?.(taskId, data);
      for (const listener of live.subscribers) listener({ type: "output", data });
    });
    session.onExit((code) => {
      for (const listener of live.subscribers) listener({ type: "exit", code });
      this.sessions.delete(taskId);
    });
    this.sessions.set(taskId, live);
    return live;
  }
}
