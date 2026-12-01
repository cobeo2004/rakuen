import { serve } from "@hono/node-server";
import { createApp } from "./app.js";

const port = Number(process.env.YARDD_PORT ?? 8787);
const workspaceDev = process.env.YARDD_WORKSPACE_DEV === "1";
const app = workspaceDev
  ? await (await import("./workspace-app.js")).createWorkspaceApp({ seed: true })
  : createApp();

serve({ fetch: app.fetch, port }, (info) => {
  console.log(`yardd listening on ${info.port}`);
});
