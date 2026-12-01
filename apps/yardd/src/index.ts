import { serve } from "@hono/node-server";
import { RecordingController } from "@rakuen/core";
import { MemoryService } from "@rakuen/memory";
import { DockerWorkspaceProvider } from "@rakuen/workspace-docker";
import { createApp } from "./app.js";
import { PtyHub } from "./pty-hub.js";
import { attachPtyServer } from "./pty-server.js";

const port = Number(process.env.YARDD_PORT ?? 8787);
const provider = new DockerWorkspaceProvider({
  fallback: process.env.YARDD_PTY === "docker" ? "error" : "memory",
});
const recording = new RecordingController();
const memory = new MemoryService();
const hub = new PtyHub(provider, undefined, (taskId, data) => {
  recording.recordChunk(taskId, "terminal", data);
});
const server = serve({ fetch: createApp({ recording, memory }).fetch, port }, (info) => {
  console.log(`yardd listening on ${info.port}`);
});
attachPtyServer((handler) => {
  server.on("upgrade", handler);
}, hub);
