export interface TerminalConnection {
  taskId: string;
  endpoint: string;
  role: "owner" | "admin" | "member" | "viewer";
  userId: string;
  startedBy?: string;
  cols: number;
  rows: number;
}

/** Delay before another attempt. Caps at 15s. */
export function reconnectDelayMs(attempt: number): number {
  const step = Math.max(0, attempt);
  return Math.min(1000 * 2 ** step, 15_000);
}

/** WebSocket URL for the yardd PTY. Role is a dev stand-in until better-auth. */
export function ptySocketUrl(input: TerminalConnection): string {
  const base = input.endpoint.endsWith("/") ? input.endpoint : `${input.endpoint}/`;
  const url = new URL("pty", base);
  url.searchParams.set("taskId", input.taskId);
  url.searchParams.set("role", input.role);
  url.searchParams.set("userId", input.userId);
  if (input.startedBy) url.searchParams.set("startedBy", input.startedBy);
  url.searchParams.set("cols", String(input.cols));
  url.searchParams.set("rows", String(input.rows));
  return url.toString();
}
