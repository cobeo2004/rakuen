import type { TaskId } from "./ids.js";

/** Columns and rows for a PTY. Both are positive integers. */
export interface PtySize {
  cols: number;
  rows: number;
}

export function assertPtySize(size: PtySize): void {
  if (!Number.isInteger(size.cols) || size.cols < 2 || size.cols > 500) {
    throw new Error(`invalid pty cols: ${size.cols}`);
  }
  if (!Number.isInteger(size.rows) || size.rows < 1 || size.rows > 200) {
    throw new Error(`invalid pty rows: ${size.rows}`);
  }
}

/**
 * One interactive shell. `write` returns false when the session is holding
 * output (backpressure). The bytes are kept and emitted after `resume`.
 */
export interface PtySession {
  readonly id: string;
  readonly size: PtySize;
  write(data: string): boolean;
  resize(size: PtySize): void;
  pause(): void;
  resume(): void;
  onData(listener: (data: string) => void): () => void;
  onExit(listener: (code: number | null) => void): () => void;
  close(): void;
}

/** What `WorkspaceProvider.openPty` receives. */
export interface OpenPtyRequest {
  taskId: TaskId;
  size: PtySize;
}
