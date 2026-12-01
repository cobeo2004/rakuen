import type { ProjectId } from "@rakuen/core";

export interface CaptainTick {
  projectId: ProjectId;
  /** True when this tick woke a Captain session. The skeleton never does. */
  woke: boolean;
}

/**
 * Read-only Captain loop. A later issue wakes it on child events and gives
 * it orchestration tools with no write or exec. This tick only checks that
 * a project id was provided, so the process can boot before that loop exists.
 */
export class CaptainLoop {
  async tick(projectId: ProjectId): Promise<CaptainTick> {
    if (projectId.length === 0) {
      throw new Error("projectId is required");
    }
    return { projectId, woke: false };
  }
}
