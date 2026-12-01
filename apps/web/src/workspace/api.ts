export interface WorkspaceAccess {
  role: "owner" | "admin" | "member" | "viewer";
  canSteer: boolean;
  canPauseRecording: boolean;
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

function identity(): { role: string; user: string; org: string; name: string } {
  const params = new URLSearchParams(window.location.search);
  const role = params.get("role") ?? "owner";
  const user = params.get("user") ?? "user-simon";
  const org = params.get("org") ?? "org-acme";
  const name = params.get("name") ?? (role === "viewer" ? "Avery Q." : "Simon N.");
  return { role, user, org, name };
}

function headers(): Headers {
  const who = identity();
  return new Headers({
    "content-type": "application/json",
    "x-rakuen-role": who.role,
    "x-rakuen-user": who.user,
    "x-rakuen-org": who.org,
    "x-rakuen-name": who.name,
  });
}

export function sessionKey(): string {
  const who = identity();
  return `${who.role}:${who.user}:${who.org}`;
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

export function openEventStream(taskId: string, onEvent: () => void): () => void {
  const who = identity();
  const query = new URLSearchParams({ role: who.role, user: who.user, org: who.org });
  const source = new EventSource(
    `/api/tasks/${encodeURIComponent(taskId)}/events/stream?${query.toString()}`,
  );
  source.addEventListener("task-event", () => {
    onEvent();
  });
  return () => {
    source.close();
  };
}
