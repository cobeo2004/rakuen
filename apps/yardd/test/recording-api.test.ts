import { RecordingController } from "@rakuen/core";
import { MemoryService } from "@rakuen/memory";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.ts";

function app() {
  return createApp({ recording: new RecordingController(), memory: new MemoryService() });
}

const owner = { "x-rakuen-role": "owner", "x-rakuen-user": "simon" };
const viewer = {
  "x-rakuen-role": "viewer",
  "x-rakuen-user": "guest",
  "x-rakuen-started-by": "mai",
};

describe("recording api", () => {
  it("rejects a viewer pause and hides pending notes from an agent read", async () => {
    const yard = app();
    const paused = await yard.request("/api/recording/task-1/pause", {
      method: "POST",
      headers: viewer,
    });
    expect(paused.status).toBe(403);
    const ok = await yard.request("/api/recording/task-1/pause", {
      method: "POST",
      headers: owner,
    });
    expect(ok.status).toBe(200);
    const during = await yard.request("/api/recording/task-1/chunk", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ stream: "terminal", text: "echo hidden" }),
    });
    expect(await during.json()).toMatchObject({ stored: false });
    const chat = await yard.request("/api/recording/task-1/chunk", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ stream: "chat", text: "chat stays" }),
    });
    expect(await chat.json()).toMatchObject({ stored: true });

    const saved = await yard.request("/api/memory/notes", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        projectId: "proj",
        taskId: "task-1",
        body: "token Abcd1234Abcd1234Abcd",
        snippet: "echo",
        source: "terminal",
        author: "mai",
        authorRole: "member",
        scope: "subtree",
        confidence: 0.9,
      }),
    });
    expect(await saved.json()).toMatchObject({ status: "pending_review" });
    const agent = await yard.request("/api/memory/notes?projectId=proj&as=agent", {
      headers: owner,
    });
    expect(await agent.json()).toEqual({ notes: [] });
    const queue = await yard.request("/api/memory/review", { headers: owner });
    const body = (await queue.json()) as { notes: { id: string }[] };
    expect(body.notes).toHaveLength(1);
    const approved = await yard.request(`/api/memory/review/${body.notes[0]?.id}/approve`, {
      method: "POST",
      headers: { ...owner, "content-type": "application/json" },
      body: "{}",
    });
    expect(approved.status).toBe(200);
    const visible = await yard.request("/api/memory/notes?projectId=proj&as=agent", {
      headers: owner,
    });
    expect((await visible.json()) as { notes: unknown[] }).toMatchObject({
      notes: [{ status: "active" }],
    });
  });
});
