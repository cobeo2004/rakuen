import { FakeHarness } from "@rakuen/adapter-fake";
import type { HarnessId, NormalizedEvent, StartTurnRequest, Workspace } from "@rakuen/core";
import { HARNESS_CAPABILITIES, orgId, projectId, taskId, userId } from "@rakuen/core";
import { describe, expect, it } from "vitest";
import type { HarnessRegistry } from "../src/chat.ts";
import { projectChat } from "../src/chat-view.ts";
import { MemoryBus, MemoryStore } from "../src/memory.ts";
import { SessionBook } from "../src/sessions.ts";
import { createWorkspaceApp, ReportingHarness } from "../src/workspace-app.ts";
import { WorkspaceRolePolicy } from "../src/workspace-auth.ts";

const org = orgId("org-test");
const project = projectId("proj-test");
const root = taskId("task-root");
const worker = taskId("task-worker");

class RecordingHarness extends FakeHarness {
  readonly starts: StartTurnRequest[] = [];
  readonly steers: { runId: string; message: string }[] = [];

  override startTurn(ws: Workspace, req: StartTurnRequest): AsyncIterable<NormalizedEvent> {
    this.starts.push(req);
    return super.startTurn(ws, req);
  }

  override async steer(runId: string, message: string): Promise<void> {
    this.steers.push({ runId, message });
    await super.steer(runId, message);
  }
}

const budget = {
  inputTokens: 10,
  outputTokens: 10,
  costUsd: 1,
  maxDepth: 2,
  maxFanout: 2,
};

async function setup(options: { harness: HarnessId; starter: string; running?: boolean }) {
  const store = new MemoryStore();
  const bus = new MemoryBus();
  const sessions = new SessionBook();
  const seen: unknown[] = [];
  bus.subscribe({ taskId: worker }, (event) => {
    seen.push(event);
  });
  store.putOrg({ id: org, name: "Test", slug: "test" });
  store.putProject({ id: project, orgId: org, name: "test", repoUrl: "https://example.test/repo" });
  await store.insertTask({
    id: root,
    orgId: org,
    projectId: project,
    parentId: null,
    rootId: root,
    depth: 0,
    role: "captain",
    title: "Captain",
    prompt: "plan",
    harness: "claude-code",
    budget,
    needsGui: false,
  });
  await store.updateTaskStatus(root, "running");
  await store.insertTask({
    id: worker,
    orgId: org,
    projectId: project,
    parentId: root,
    rootId: root,
    depth: 1,
    role: "worker",
    title: "Worker",
    prompt: "build",
    harness: options.harness,
    budget,
    needsGui: false,
  });
  await store.updateTaskStatus(worker, options.running === false ? "succeeded" : "running");
  sessions.put(worker, { sessionId: "sess-explicit", runId: "run-live", turn: 6 });
  sessions.put(root, { sessionId: "sess-root", runId: "run-root", turn: 2 });
  const inner = new RecordingHarness({ delta: "shot_33 recaptured" });
  const registry: HarnessRegistry = {
    resolve(id) {
      if (id !== "cursor" && id !== "claude-code") return undefined;
      return new ReportingHarness(id, HARNESS_CAPABILITIES[id], inner);
    },
  };
  const starters = new Map([
    [root, userId(options.starter)],
    [worker, userId(options.starter)],
  ]);
  const app = await createWorkspaceApp({
    store,
    bus,
    auth: new WorkspaceRolePolicy(starters),
    harnesses: registry,
    sessions,
    seed: false,
  });
  return { app, store, inner, seen };
}

function headers(role: string, user = "user-simon"): Record<string, string> {
  return {
    "content-type": "application/json",
    "x-rakuen-role": role,
    "x-rakuen-user": user,
    "x-rakuen-org": org,
    "x-rakuen-name": "Simon N.",
  };
}

function send(
  app: Awaited<ReturnType<typeof createWorkspaceApp>>,
  role: string,
  body: { text: string; targetTaskId: string; mode: "queue" | "steer" },
  user = "user-simon",
) {
  return app.request(`/api/tasks/${worker}/chat`, {
    method: "POST",
    headers: headers(role, user),
    body: JSON.stringify(body),
  });
}

describe("task chat", () => {
  it("rejects a viewer and a member who did not start the tree", async () => {
    const { app, store } = await setup({ harness: "cursor", starter: "user-mai" });
    const viewer = await send(app, "viewer", {
      text: "hello",
      targetTaskId: worker,
      mode: "queue",
    });
    expect(viewer.status).toBe(403);
    const member = await send(
      app,
      "member",
      { text: "hello", targetTaskId: worker, mode: "queue" },
      "user-other",
    );
    expect(member.status).toBe(403);
    expect(await store.listEvents(worker)).toEqual([]);
    const missing = await app.request(`/api/tasks/${worker}/chat`);
    expect(missing.status).toBe(401);
  });

  it("resumes the worker by the explicit session id and records the reply", async () => {
    const { app, store, inner, seen } = await setup({ harness: "cursor", starter: "user-mai" });
    const response = await send(
      app,
      "member",
      { text: "Check the focus ring", targetTaskId: worker, mode: "queue" },
      "user-mai",
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      messages: { text: string; queued: boolean }[];
      events: { type: string; payload: Record<string, unknown> }[];
    };
    expect(inner.starts).toHaveLength(1);
    expect(inner.starts[0]?.sessionId).toBe("sess-explicit");
    expect(inner.steers).toEqual([]);
    const types = body.events.map((event) => event.type);
    expect(types).toContain("chat.message");
    expect(types).toContain("turn.delta");
    const started = body.events.find((event) => event.type === "turn.started");
    expect(started?.payload.resumed).toBe(true);
    expect(body.messages.some((message) => message.text === "shot_33 recaptured")).toBe(true);
    expect(
      body.messages.some((message) => message.queued && message.text === "Check the focus ring"),
    ).toBe(true);
    const log = await app.request(`/api/tasks/${worker}/events`, {
      headers: headers("member", "user-mai"),
    });
    expect(log.status).toBe(200);
    const listed = (await log.json()) as { events: { type: string }[] };
    expect(listed.events.map((event) => event.type)).toEqual(types);
    expect(await store.listEvents(worker)).toHaveLength(types.length);
    expect(seen.length).toBeGreaterThan(0);
  });

  it("refuses to steer a harness that cannot, and steers one that can", async () => {
    const cursor = await setup({ harness: "cursor", starter: "user-simon" });
    const refused = await send(cursor.app, "owner", {
      text: "now",
      targetTaskId: worker,
      mode: "steer",
    });
    expect(refused.status).toBe(409);
    expect(cursor.inner.starts).toEqual([]);
    expect(cursor.inner.steers).toEqual([]);
    expect(await cursor.store.listEvents(worker)).toEqual([]);

    const claude = await setup({ harness: "claude-code", starter: "user-simon" });
    const steered = await send(claude.app, "admin", {
      text: "use the generic copy",
      targetTaskId: worker,
      mode: "steer",
    });
    expect(steered.status).toBe(200);
    expect(claude.inner.steers).toEqual([{ runId: "run-live", message: "use the generic copy" }]);
    expect(claude.inner.starts).toEqual([]);
    const events = await claude.store.listEvents(worker);
    expect(events.map((event) => event.type)).toEqual(["chat.message"]);
    expect(events[0]?.payload.delivery).toBe("steered");
  });

  it("does not message a finished worker", async () => {
    const { app } = await setup({ harness: "cursor", starter: "user-simon", running: false });
    const response = await send(app, "owner", {
      text: "again",
      targetTaskId: worker,
      mode: "queue",
    });
    expect(response.status).toBe(409);
  });

  it("projects the seeded conversation", () => {
    const views = projectChat(
      [
        {
          id: "1",
          seq: 4790,
          type: "chat.message",
          ts: "2026-12-01T03:02:00.000Z",
          taskId: worker,
          rootId: root,
          projectId: project,
          payload: {
            speaker: "user",
            text: "Use the generic copy",
            actorName: "Simon N.",
            targetTitle: "Worker",
            delivery: "delivered",
            turn: 5,
            reason: null,
          },
        },
        {
          id: "2",
          seq: 4801,
          type: "turn.delta",
          ts: "2026-12-01T03:04:00.000Z",
          taskId: worker,
          rootId: root,
          projectId: project,
          payload: { text: "Updated the banner", turn: 5 },
        },
      ],
      { title: "Worker", harness: "cursor" },
    );
    expect(views[0]?.deliveryLabel).toBe("Delivered at turn 5 · seq 4,790");
    expect(views[1]?.speaker).toBe("worker");
    expect(views[1]?.text).toBe("Updated the banner");
  });
});
