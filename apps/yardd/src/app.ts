import { Hono } from "hono";

/** HTTP surface. Routes grow as the scheduler and auth land. */
export function createApp(): Hono {
  const app = new Hono();

  app.get("/health", (c) => c.json({ ok: true, service: "yardd" }));
  app.get("/ready", (c) => c.json({ ok: true, service: "yardd", ready: true }));

  return app;
}
