import type { Actor, OrgRole, RecordingController } from "@rakuen/core";
import type { MemoryService, NoteDraft } from "@rakuen/memory";
import type { Hono } from "hono";

const ROLES = new Set<OrgRole>(["owner", "admin", "member", "viewer"]);

/** One header stand-in for role, user, and who started the tree. better-auth replaces it. */
export function actorFromHeaders(headers: { get(name: string): string | undefined }): Actor | null {
  const role = headers.get("x-rakuen-role");
  const userId = headers.get("x-rakuen-user");
  if (!role || !ROLES.has(role as OrgRole) || !userId) return null;
  return {
    role: role as OrgRole,
    userId,
    startedBy: headers.get("x-rakuen-started-by") ?? undefined,
  };
}

function denied(error: unknown): { status: 400 | 403; body: { ok: false; error: string } } {
  const message = error instanceof Error ? error.message : "error";
  const status = /only an owner|only the member|already decided|are off|cannot/.test(message)
    ? 403
    : 400;
  return { status, body: { ok: false, error: message } };
}

/** Recording, review, and org settings. Role comes from headers until better-auth. */
export function mountRecordingRoutes(
  app: Hono,
  recording: RecordingController,
  memory: MemoryService,
): void {
  const actor = (c: { req: { header(name: string): string | undefined } }): Actor | null =>
    actorFromHeaders({
      get: (name) => c.req.header(name),
    });

  app.get("/api/recording/:taskId", (c) => {
    return c.json(recording.snapshot(c.req.param("taskId")));
  });

  app.get("/api/recording/:taskId/cast", (c) => {
    return c.json({
      chunks: recording.cast(c.req.param("taskId")),
      gaps: recording.snapshot(c.req.param("taskId")).gaps,
    });
  });

  app.post("/api/recording/:taskId/chunk", async (c) => {
    const body = (await c.req.json()) as {
      stream?: "terminal" | "desktop" | "chat";
      text?: string;
    };
    if (!body.stream || body.text === undefined)
      return c.json({ ok: false, error: "stream and text" }, 400);
    return c.json(recording.recordChunk(c.req.param("taskId"), body.stream, body.text));
  });

  app.post("/api/recording/:taskId/:action", async (c) => {
    const who = actor(c);
    if (!who) return c.json({ ok: false, error: "missing role" }, 401);
    const taskId = c.req.param("taskId");
    const action = c.req.param("action");
    const body = (await c.req.json().catch(() => ({}))) as {
      reason?: string;
      requestId?: string;
      decision?: "approve" | "decline";
    };
    try {
      if (action === "pause") return c.json(recording.pause(taskId, who));
      if (action === "resume") return c.json(recording.resume(taskId, who));
      if (action === "request") return c.json(recording.requestPause(taskId, who, body.reason));
      if (action === "cancel") {
        if (!body.requestId) return c.json({ ok: false, error: "requestId" }, 400);
        return c.json(recording.cancelRequest(taskId, who, body.requestId));
      }
      if (action === "decide") {
        if (!body.requestId || !body.decision)
          return c.json({ ok: false, error: "requestId" }, 400);
        return c.json(recording.decide(taskId, who, body.requestId, body.decision, body.reason));
      }
      if (action === "extend") return c.json(recording.extend(taskId, who));
      return c.json({ ok: false, error: "unknown action" }, 404);
    } catch (error) {
      const result = denied(error);
      return c.json(result.body, result.status);
    }
  });

  app.get("/api/settings/recording", (c) => c.json(recording.getSettings()));

  app.put("/api/settings/recording", async (c) => {
    const who = actor(c);
    if (!who) return c.json({ ok: false, error: "missing role" }, 401);
    const patch = await c.req.json();
    try {
      const entry = recording.updateSettings(who, patch);
      memory.setReview(recording.getSettings().review);
      return c.json(entry);
    } catch (error) {
      const result = denied(error);
      return c.json(result.body, result.status);
    }
  });

  app.post("/api/memory/preview", async (c) => {
    const draft = (await c.req.json()) as NoteDraft;
    return c.json(memory.preview(draft));
  });

  app.post("/api/memory/notes", async (c) => {
    const draft = (await c.req.json()) as NoteDraft;
    const saved = memory.save(draft);
    return c.json(saved);
  });

  app.get("/api/memory/notes", (c) => {
    const who = actor(c);
    const projectId = c.req.query("projectId") ?? "";
    if (!who) return c.json({ ok: false, error: "missing role" }, 401);
    const agent = c.req.query("as") === "agent";
    const notes = agent ? memory.readForAgent(projectId) : memory.readFor(who, projectId);
    return c.json({ notes });
  });

  app.get("/api/memory/review", (c) => {
    const who = actor(c);
    if (!who || (who.role !== "owner" && who.role !== "admin")) {
      return c.json({ ok: false, error: "only an owner or admin can review" }, 403);
    }
    return c.json({ notes: memory.queue() });
  });

  app.post("/api/memory/review/:noteId/:decision", async (c) => {
    const who = actor(c);
    if (!who) return c.json({ ok: false, error: "missing role" }, 401);
    const body = (await c.req.json().catch(() => ({}))) as {
      reason?: string;
      resolution?: "keep_both" | "replace";
    };
    try {
      const noteId = c.req.param("noteId");
      if (c.req.param("decision") === "approve") {
        return c.json(memory.approve(who, noteId, body.resolution));
      }
      return c.json(memory.reject(who, noteId, body.reason ?? ""));
    } catch (error) {
      const result = denied(error);
      return c.json(result.body, result.status);
    }
  });
}
