import { serve } from "@hono/node-server";
import { RecordingController } from "@rakuen/core";
import { MemoryService } from "@rakuen/memory";
import { DockerWorkspaceProvider } from "@rakuen/workspace-docker";
import { createApp } from "./app.js";
import { PtyHub } from "./pty-hub.js";
import { attachPtyServer } from "./pty-server.js";
import { schedulerFromEnv } from "./scheduler-env.js";
import { createWorkspaceApp } from "./workspace-app.js";

const port = Number(process.env.YARDD_PORT ?? 8787);
const provider = new DockerWorkspaceProvider({
  fallback: process.env.YARDD_PTY === "docker" ? "error" : "memory",
});
const recording = new RecordingController();
const memory = new MemoryService();
const hub = new PtyHub(provider, undefined, (taskId, data) => {
  recording.recordChunk(taskId, "terminal", data);
});
// The scheduler is durable on Postgres when DATABASE_URL is set (B-10). No
// worker claims from it yet: `yard run` (B-13) starts a SchedulerWorker with a runner.
const queue = schedulerFromEnv(process.env);
console.log(`yardd scheduler: ${queue.kind}`);
const queueProblem = await queue.check();
if (queueProblem) console.error(queueProblem);
const chat = await createWorkspaceApp({ seed: true });
const app = createApp({ recording, memory });
app.route("/", chat);
const server = serve({ fetch: app.fetch, port }, (info) => {
  console.log(`yardd listening on ${info.port}`);
});
attachPtyServer((handler) => {
  server.on("upgrade", handler);
}, hub);
