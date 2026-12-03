export interface WorkspaceAccess {
  role: "owner" | "admin" | "member" | "viewer";
  canSteer: boolean;
  canPauseRecording: boolean;
  canRequestPause?: boolean;
  canControlTask: boolean;
  canTakeDesktop: boolean;
}

export interface ChatTarget {
  taskId: string;
  title: string;
  role: "captain" | "worker";
  harness: string;
  harnessLabel: string;
  status: string;
  statusLabel: string;
  subtitle: string;
  turn: number;
  finished: boolean;
  canSteer: boolean;
  current: boolean;
}

export interface ChatMessage {
  id: string;
  seq: number;
  speaker: "user" | "captain" | "worker";
  author: string;
  harness: string | null;
  targetTitle: string | null;
  text: string;
  turn: number | null;
  queued: boolean;
  reason: string | null;
  deliveryLabel: string;
}

export interface TaskEventRow {
  id: string;
  seq: number;
  type: string;
  ts: string;
}

export interface WorkspacePayload {
  orgName: string;
  projectName: string;
  treeKey: string;
  task: {
    id: string;
    title: string;
    role: string;
    depth: number;
    harness: string;
    harnessLabel: string;
    status: string;
    statusLabel: string;
    turn: number;
    workspaceName: string;
    shell: string;
    columns: number;
    rows: number;
    desktopSize: string;
  };
  access: WorkspaceAccess;
  recording: { active: boolean; streams: readonly string[] };
  targets: ChatTarget[];
}

export interface ChatPayload {
  taskId: string;
  access: WorkspaceAccess;
  targets: ChatTarget[];
  messages: ChatMessage[];
  events: TaskEventRow[];
}

import { type YardActor, yardHeaders } from "../recording/api";

export function workspaceActor(): YardActor & { name: string } {
  const params = new URLSearchParams(window.location.search);
  const role = params.get("role");
  const resolved = role === "admin" || role === "member" || role === "viewer" ? role : "owner";
  return {
    endpoint: "",
    role: resolved,
    userId: params.get("userId") ?? params.get("user") ?? "simon",
    startedBy: params.get("startedBy") ?? undefined,
    name: params.get("name") ?? (resolved === "viewer" ? "Avery Q." : "Simon N."),
  };
}

function headers(): Headers {
  const who = workspaceActor();
  return new Headers({
    ...yardHeaders(who, true),
    "x-rakuen-name": who.name,
  });
}

export function sessionKey(): string {
  const who = workspaceActor();
  return `${who.role}:${who.userId}:${who.startedBy ?? ""}`;
}

export function taskIdFromLocation(): string {
  return new URLSearchParams(window.location.search).get("task") ?? "task-web";
}

async function errorMessage(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { error?: string };
    if (body.error) return body.error;
  } catch {
    // The body was not JSON.
  }
  return `request failed (${response.status})`;
}

export async function loadWorkspace(taskId: string): Promise<WorkspacePayload> {
  const response = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/workspace`, {
    headers: headers(),
  });
  if (!response.ok) throw new Error(await errorMessage(response));
  return (await response.json()) as WorkspacePayload;
}

export async function loadChat(taskId: string): Promise<ChatPayload> {
  const response = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/chat`, {
    headers: headers(),
  });
  if (!response.ok) throw new Error(await errorMessage(response));
  return (await response.json()) as ChatPayload;
}

export async function sendChat(
  taskId: string,
  input: { text: string; targetTaskId: string; mode: "steer" | "queue" },
): Promise<{ messages: ChatMessage[]; events: TaskEventRow[] }> {
  const response = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/chat`, {
    method: "POST",
    headers: headers(),
    body: JSON.stringify(input),
  });
  if (!response.ok) throw new Error(await errorMessage(response));
  return (await response.json()) as { messages: ChatMessage[]; events: TaskEventRow[] };
}
