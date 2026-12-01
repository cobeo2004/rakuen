import type { RecordingController } from "@rakuen/core";
import type { MemoryService } from "@rakuen/memory";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { mountRecordingRoutes } from "./recording-routes.js";

export interface YardDeps {
  recording: RecordingController;
  memory: MemoryService;
}

/** HTTP surface. Routes grow as the scheduler and auth land. */
export function createApp(deps?: YardDeps): Hono {
  const app = new Hono();
  app.use("*", cors());

  app.get("/health", (c) => c.json({ ok: true, service: "yardd" }));
  app.get("/ready", (c) => c.json({ ok: true, service: "yardd", ready: true }));

  if (deps) mountRecordingRoutes(app, deps.recording, deps.memory);
  return app;
}
