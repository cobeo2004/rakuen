import { serve } from "@hono/node-server";
import { DockerWorkspaceProvider } from "@rakuen/workspace-docker";
import { createApp } from "./app.js";
import { PtyHub } from "./pty-hub.js";
import { attachPtyServer } from "./pty-server.js";

const port = Number(process.env.YARDD_PORT ?? 8787);
const provider = new DockerWorkspaceProvider({
  fallback: process.env.YARDD_PTY === "docker" ? "error" : "memory",
});
const hub = new PtyHub(provider);
const server = serve({ fetch: createApp().fetch, port }, (info) => {
  console.log(`yardd listening on ${info.port}`);
});
attachPtyServer((handler) => {
  server.on("upgrade", handler);
}, hub);
