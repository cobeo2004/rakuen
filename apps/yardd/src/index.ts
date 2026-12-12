import { serve } from "@hono/node-server";
import { RecordingController } from "@rakuen/core";
import { MemoryService } from "@rakuen/memory";
import { DockerWorkspaceProvider } from "@rakuen/workspace-docker";
import { createApp } from "./app.js";
import { PtyHub } from "./pty-hub.js";
import { attachPtyServer } from "./pty-server.js";
import { LeaseSweeper } from "./scheduler.js";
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
// B-50: requeue tasks whose worker died, once their lease lapses. Only on
// Postgres. A sweep that fails (database down, not migrated) logs one line
// and tries again next period, so a database that comes up later is swept.
if (queue.kind === "postgres") {
  const { leaseMs, maxAttempts, sweepEveryMs } = queue.lease;
  console.log(
    `yardd scheduler: lease ${leaseMs}ms, ${maxAttempts} attempts, sweep every ${sweepEveryMs}ms`,
  );
  new LeaseSweeper(queue.scheduler, {
    everyMs: sweepEveryMs,
    onReclaim: ({ requeued, failed }) => {
      console.log(
        `yardd scheduler: lease sweep requeued ${requeued.length} [${requeued.join(", ")}], failed ${failed.length} [${failed.join(", ")}]`,
      );
    },
    onError: (err) => {
      const code = (err as { code?: unknown }).code;
      console.error(
        `yardd scheduler: lease sweep failed${typeof code === "string" ? ` (${code})` : ""}: ${(err as Error).message}`,
      );
    },
  }).start();
}
const chat = await createWorkspaceApp({ seed: true });
const app = createApp({ recording, memory });
app.route("/", chat);
const server = serve({ fetch: app.fetch, port }, (info) => {
  console.log(`yardd listening on ${info.port}`);
});
attachPtyServer((handler) => {
  server.on("upgrade", handler);
}, hub);
