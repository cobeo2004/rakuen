import { createRoot } from "react-dom/client";
import { mountTerminalPane } from "../terminal/mount";
import type { YardActor } from "./api";
import { RecordingBar } from "./RecordingBar";
import { ReviewQueue } from "./ReviewQueue";
import { SaveMemoryDialog } from "./SaveMemoryDialog";
import { SettingsPage } from "./SettingsPage";

export function actorFromParams(params: URLSearchParams, endpoint: string): YardActor {
  const role = params.get("role");
  return {
    endpoint,
    role: role === "admin" || role === "member" || role === "viewer" ? role : "owner",
    userId: params.get("userId") ?? "simon",
    startedBy: params.get("startedBy") ?? undefined,
  };
}

/** Dev mounts for the recording bar, save dialog, review queue, and org settings. */
export function mountRecordingPreview(root: HTMLElement, params: URLSearchParams): void {
  const endpoint = params.get("endpoint") ?? "http://127.0.0.1:8787";
  const actor = actorFromParams(params, endpoint);
  const taskId = params.get("taskId") ?? "task-preview";
  const pane = params.get("pane");
  document.documentElement.dataset.theme = params.get("theme") === "light" ? "light" : "dark";
  document.body.style.margin = "0";
  document.body.style.background = "var(--bg-canvas)";
  root.style.minHeight = "100dvh";
  const reactRoot = createRoot(root);
  if (pane === "review") {
    reactRoot.render(<ReviewQueue actor={actor} />);
    return;
  }
  if (pane === "settings") {
    reactRoot.render(<SettingsPage actor={actor} />);
    return;
  }
  if (pane === "save") {
    root.style.display = "grid";
    root.style.placeItems = "center";
    reactRoot.render(
      <SaveMemoryDialog
        actor={actor}
        taskId={taskId}
        snippet={params.get("snippet") ?? "echo hello"}
      />,
    );
    return;
  }
  const frame = document.createElement("div");
  frame.style.display = "flex";
  frame.style.flexDirection = "column";
  frame.style.gap = "12px";
  frame.style.width = "min(720px, 100%)";
  frame.style.height = "min(560px, 100%)";
  frame.style.margin = "24px auto";
  const bar = document.createElement("div");
  const term = document.createElement("div");
  term.style.flex = "1";
  term.style.minHeight = "0";
  frame.append(bar, term);
  root.append(frame);
  createRoot(bar).render(<RecordingBar actor={actor} taskId={taskId} />);
  mountTerminalPane(term, {
    taskId,
    endpoint: endpoint.replace(/^http/, "ws"),
    role: actor.role,
    userId: actor.userId,
    startedBy: actor.startedBy,
    displayName: params.get("name") ?? actor.userId,
    workspaceLabel: "ws-rakuen-01 · sh",
  });
}
