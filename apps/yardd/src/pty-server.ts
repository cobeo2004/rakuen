import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { assertPtySize, type OrgRole, type TaskId, taskId } from "@rakuen/core";
import { WebSocket, WebSocketServer } from "ws";
import type { PtyHub, PtyPrincipal } from "./pty-hub.js";

const ROLES = new Set<OrgRole>(["owner", "admin", "member", "viewer"]);
const OUTPUT_HIGH_WATER = 256 * 1024;

export function principalFromUrl(url: URL): { taskId: TaskId; principal: PtyPrincipal } | null {
  const role = url.searchParams.get("role");
  const userId = url.searchParams.get("userId");
  const task = url.searchParams.get("taskId");
  if (!role || !ROLES.has(role as OrgRole) || !userId || !task) return null;
  const startedBy = url.searchParams.get("startedBy") ?? undefined;
  return {
    taskId: taskId(task),
    principal: { role: role as OrgRole, userId, startedBy },
  };
}

/**
 * Websocket PTY. Browser clients cannot set headers, so the dev stand-in
 * reads role, user and task from the query. better-auth replaces this.
 * A read-only client that sends input gets `rejected` and the session is
 * not written.
 */
export function attachPtyServer(
  onUpgrade: (handler: (request: IncomingMessage, socket: Duplex, head: Buffer) => void) => void,
  hub: PtyHub,
): WebSocketServer {
  const wss = new WebSocketServer({ noServer: true });
  onUpgrade((request, socket, head) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    if (url.pathname !== "/pty") {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(request, socket, head, (ws) => {
      void handleSocket(ws, url, hub);
    });
  });
  return wss;
}

async function handleSocket(ws: WebSocket, url: URL, hub: PtyHub): Promise<void> {
  const parsed = principalFromUrl(url);
  if (!parsed) {
    ws.close(1008, "missing task or role");
    return;
  }
  const cols = Number(url.searchParams.get("cols") ?? 80);
  const rows = Number(url.searchParams.get("rows") ?? 24);
  try {
    assertPtySize({ cols, rows });
  } catch {
    ws.close(1008, "invalid size");
    return;
  }
  const attachment = await hub.attach(parsed.taskId, parsed.principal, { cols, rows });
  const send = (message: unknown) => {
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message));
  };
  send({
    type: "ready",
    mode: attachment.mode,
    userId: parsed.principal.userId,
    cols,
    rows,
    scrollback: attachment.scrollback,
  });
  const unsubscribe = attachment.subscribe((event) => {
    if (ws.bufferedAmount > OUTPUT_HIGH_WATER) {
      hub.applyBackpressure(parsed.taskId, true);
      return;
    }
    hub.applyBackpressure(parsed.taskId, false);
    send(event);
  });
  ws.on("message", (raw) => {
    let message: { type?: string; data?: string; cols?: number; rows?: number };
    try {
      message = JSON.parse(String(raw)) as typeof message;
    } catch {
      send({ type: "error", message: "invalid json" });
      return;
    }
    if (message.type === "input" && typeof message.data === "string") {
      const result = attachment.sendInput(message.data);
      if (!result.ok) send({ type: "rejected", reason: result.reason });
      else if (!result.flowing) send({ type: "backpressure" });
      return;
    }
    if (message.type === "resize" && message.cols !== undefined && message.rows !== undefined) {
      try {
        attachment.resize({ cols: message.cols, rows: message.rows });
        send({ type: "resized", cols: message.cols, rows: message.rows });
      } catch {
        send({ type: "error", message: "invalid size" });
      }
    }
  });
  ws.on("close", () => {
    unsubscribe();
    attachment.detach();
  });
}
