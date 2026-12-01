import { serve } from "@hono/node-server";
import { createApp } from "./app.js";

const port = Number(process.env.YARDD_PORT ?? 8787);

serve({ fetch: createApp().fetch, port }, (info) => {
  console.log(`yardd listening on ${info.port}`);
});
