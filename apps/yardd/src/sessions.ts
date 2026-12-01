/** Explicit harness session for one task. Chat resumes this id; it does not mint one. */
export interface HarnessSession {
  sessionId: string;
  runId?: string;
  turn: number;
}

export class SessionBook {
  private readonly sessions = new Map<string, HarnessSession>();

  put(taskId: string, session: HarnessSession): void {
    this.sessions.set(taskId, { ...session });
  }

  get(taskId: string): HarnessSession | undefined {
    const session = this.sessions.get(taskId);
    if (!session) return undefined;
    return { ...session };
  }

  update(taskId: string, patch: Partial<HarnessSession>): void {
    const current = this.sessions.get(taskId);
    if (!current) return;
    const next: HarnessSession = { ...current, ...patch };
    if (patch.runId === undefined && "runId" in patch) delete next.runId;
    this.sessions.set(taskId, next);
  }
}
