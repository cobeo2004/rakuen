import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { mountRecordingPreview } from "./recording/mount";
import "./styles/theme.css";
import "./styles/workspace.css";
import "./styles/dashboard.css";
import "./styles/lists.css";
import "./styles/responsive.css";
import { RouterProvider } from "@tanstack/react-router";
import { watchHistorySteps } from "./router/historySteps";
import { createAppRouter } from "./router/router";
import { legacyPaneOf } from "./router/routes";
import { mountTerminalPane } from "./terminal/mount";

const queryClient = new QueryClient();
const root = document.querySelector("#app");
if (!root || !(root instanceof HTMLElement)) {
  throw new Error("missing #app");
}

const params = new URLSearchParams(location.search);
const theme = params.get("theme");
if (theme === "light") document.documentElement.dataset.theme = "light";
if (theme === "dark") delete document.documentElement.dataset.theme;

// Legacy `?pane=` previews win on any path and still mount outside the router.
const yardPane = legacyPaneOf(location.search);
if (
  yardPane === "workspace" ||
  yardPane === "review" ||
  yardPane === "settings" ||
  yardPane === "save"
) {
  mountRecordingPreview(root, params);
} else if (yardPane === "terminal") {
  document.body.style.margin = "0";
  document.body.style.background = "var(--bg-canvas)";
  root.style.height = "100dvh";
  root.style.display = "grid";
  root.style.placeItems = "center";
  root.style.padding = "24px";
  root.style.boxSizing = "border-box";
  const frame = document.createElement("div");
  frame.style.width = "min(720px, 100%)";
  frame.style.height = "min(480px, 100%)";
  root.append(frame);
  const role = params.get("role");
  mountTerminalPane(frame, {
    taskId: params.get("taskId") ?? "task-preview",
    endpoint: params.get("endpoint") ?? "ws://127.0.0.1:8787",
    role: role === "admin" || role === "member" || role === "viewer" ? role : "owner",
    userId: params.get("userId") ?? "simon",
    startedBy: params.get("startedBy") ?? "simon",
    displayName: params.get("name") ?? "Simon N.",
    workspaceLabel: "ws-rakuen-01 · sh",
  });
} else {
  watchHistorySteps(window);
  const router = createAppRouter();
  createRoot(root).render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </StrictMode>,
  );
}
