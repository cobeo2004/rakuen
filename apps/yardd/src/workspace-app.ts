import { FakeHarness } from "@rakuen/adapter-fake";
import type {
  Actor,
  Bus,
  HarnessAdapter,
  HarnessCapabilities,
  HarnessId,
  NormalizedEvent,
  OrgRole,
  RunResult,
  StartTurnRequest,
  Store,
  Task,
  Usage,
  Workspace,
} from "@rakuen/core";
import { HARNESS_CAPABILITIES, taskId, terminalMode } from "@rakuen/core";
import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { ChatError, type ChatMode, ChatService, type HarnessRegistry } from "./chat.js";
import { harnessLabel, projectChat } from "./chat-view.js";
import {
  EXAMPLE_ORG,
  EXAMPLE_PROJECT,
  EXAMPLE_WEB,
  exampleStarters,
  faceFor,
  seedExampleWorkspace,
} from "./example-workspace.js";
import { MemoryBus, MemoryStore } from "./memory.js";
import { actorFromHeaders } from "./recording-routes.js";
import { SessionBook } from "./sessions.js";

class MapHarnessRegistry implements HarnessRegistry {
  constructor(private readonly adapters: ReadonlyMap<string, HarnessAdapter>) {}

  resolve(id: HarnessId): HarnessAdapter | undefined {
    return this.adapters.get(id);
  }
}

/** Reports the real harness flags and runs the inner adapter (the fake, in dev). */
export class ReportingHarness implements HarnessAdapter {
  readonly id: HarnessId;
  readonly capabilities: HarnessCapabilities;

  constructor(
    id: HarnessId,
    capabilities: HarnessCapabilities,
    private readonly inner: HarnessAdapter,
  ) {
    this.id = id;
    this.capabilities = capabilities;
  }

  startTurn(ws: Workspace, req: StartTurnRequest): AsyncIterable<NormalizedEvent> {
    return this.inner.startTurn(ws, req);
  }

  steer(runId: string, message: string): Promise<void> {
    if (!this.inner.steer) return Promise.reject(new Error(`${this.id} cannot steer`));
    return this.inner.steer(runId, message);
  }

  interrupt(runId: string): Promise<void> {
    return this.inner.interrupt(runId);
  }

  usage(run: RunResult): Usage {
    return this.inner.usage(run);
  }
}

export interface WorkspaceAppOptions {
  store?: Store;
  bus?: Bus;
  harnesses?: HarnessRegistry;
  sessions?: SessionBook;
  /** task id → user id who started that tree. */
  starters?: ReadonlyMap<string, string>;
  seed?: boolean;
}

export function accessFlags(role: OrgRole, canSteer: boolean) {
  const staff = role === "owner" || role === "admin";
  return {
    role,
    canSteer,
    canPauseRecording: staff,
    canRequestPause: role === "member" && canSteer,
    canControlTask: role !== "viewer",
    canTakeDesktop: canSteer,
  };
}

function devHarnesses(): MapHarnessRegistry {
  const fake = new FakeHarness({
    delta: "Updated LockoutBanner.tsx and its test. N comes from retryAfter, rounded up.",
  });
  const adapters = new Map<string, HarnessAdapter>();
  const ids = Object.keys(HARNESS_CAPABILITIES) as Array<keyof typeof HARNESS_CAPABILITIES>;
  for (const id of ids) {
    const capabilities = HARNESS_CAPABILITIES[id];
    adapters.set(id, new ReportingHarness(id, capabilities, fake));
  }
  return new MapHarnessRegistry(adapters);
}

const FINISHED = new Set(["succeeded", "failed", "cancelled"]);

async function treeTasks(store: Store, task: Task): Promise<Task[]> {
  const root = (await store.getTask(task.rootId)) ?? task;
  const children = await store.listChildTasks(root.id);
  const seen = new Set<string>();
  const tasks: Task[] = [];
  for (const entry of [root, ...children]) {
    if (seen.has(entry.id)) continue;
    seen.add(entry.id);
    tasks.push(entry);
  }
  return tasks;
}

function targetView(
  task: Task,
  currentId: string,
  sessions: SessionBook,
  harnesses: HarnessRegistry,
) {
  const face = faceFor(task.id);
  const session = sessions.get(task.id);
  const adapter = harnesses.resolve(task.harness);
  const finished = FINISHED.has(task.status);
  return {
    taskId: task.id,
    title: task.title,
    role: task.role,
    harness: task.harness,
    harnessLabel: harnessLabel(task.harness),
    status: task.status,
    statusLabel: face?.statusLabel ?? task.status,
    subtitle: face?.subtitle ?? `${harnessLabel(task.harness)} · ${task.role}`,
    turn: session?.turn ?? face?.turn ?? 1,
    finished,
    canSteer: Boolean(adapter?.capabilities.steer) && !finished,
    current: task.id === currentId,
  };
}

interface LoadedTask {
  actor: Actor;
  task: Task;
  role: OrgRole;
  canSteer: boolean;
  treeStartedBy?: string;
}

async function loadTask(
  c: { req: { header(name: string): string | undefined; param(name: string): string } },
  store: Store,
  starters: ReadonlyMap<string, string>,
): Promise<LoadedTask | Response> {
  const actor = actorFromHeaders({ get: (name) => c.req.header(name) });
  if (!actor) return Response.json({ error: "authentication required" }, { status: 401 });
  let id: ReturnType<typeof taskId>;
  try {
    id = taskId(c.req.param("taskId"));
  } catch {
    return Response.json({ error: "task not found" }, { status: 404 });
  }
  const task = await store.getTask(id);
  if (!task) return Response.json({ error: "task not found" }, { status: 404 });
  const treeStartedBy = starters.get(task.rootId) ?? starters.get(task.id);
  const canSteer =
    terminalMode({
      role: actor.role,
      userId: actor.userId,
      startedBy: treeStartedBy ?? actor.startedBy,
    }) === "read-write";
  return { actor, task, role: actor.role, canSteer, treeStartedBy };
}

/**
 * Task chat routes. Role comes from `actorFromHeaders`, the same stand-in the
 * recording routes use. Steer uses `terminalMode`.
 */
export async function createWorkspaceApp(options: WorkspaceAppOptions = {}): Promise<Hono> {
  const store = options.store ?? new MemoryStore();
  const bus = options.bus ?? new MemoryBus();
  const sessions = options.sessions ?? new SessionBook();
  const harnesses = options.harnesses ?? devHarnesses();
  if (options.seed) {
    if (!(store instanceof MemoryStore)) throw new Error("example seed requires MemoryStore");
    await seedExampleWorkspace(store, sessions);
  }
  const starters = options.starters ?? (options.seed ? exampleStarters() : new Map());
  const chat = new ChatService(store, bus, harnesses, sessions);
  const app = new Hono();

  app.get("/health", (c) => c.json({ ok: true, service: "yardd" }));
  app.get("/ready", (c) => c.json({ ok: true, service: "yardd", ready: true }));

  app.get("/api/tasks/:taskId/workspace", async (c) => {
    const loaded = await loadTask(c, store, starters);
    if (loaded instanceof Response) return loaded;
    const org = await store.getOrg(loaded.task.orgId);
    const project = await store.getProject(loaded.task.projectId);
    const face = faceFor(loaded.task.id);
    const session = sessions.get(loaded.task.id);
    const tasks = await treeTasks(store, loaded.task);
    return c.json({
      orgName: org?.name ?? "Org",
      projectName: project?.name ?? "project",
      treeKey: loaded.task.projectId === EXAMPLE_PROJECT ? "LIN-142" : loaded.task.rootId,
      task: {
        id: loaded.task.id,
        title: loaded.task.title,
        role: loaded.task.role,
        depth: loaded.task.depth,
        harness: loaded.task.harness,
        harnessLabel: harnessLabel(loaded.task.harness),
        status: loaded.task.status,
        statusLabel: face?.statusLabel ?? loaded.task.status,
        turn: session?.turn ?? face?.turn ?? 1,
        workspaceName: loaded.task.id === EXAMPLE_WEB ? "ws-rakuen-01" : `ws-${loaded.task.id}`,
        shell: "zsh",
        columns: 96,
        rows: 28,
        desktopSize: "1280×800",
      },
      access: accessFlags(loaded.role, loaded.canSteer),
      recording: { active: true, streams: ["terminal", "desktop"] as const },
      targets: tasks.map((task) => targetView(task, loaded.task.id, sessions, harnesses)),
    });
  });

  app.get("/api/tasks/:taskId/chat", async (c) => {
    const loaded = await loadTask(c, store, starters);
    if (loaded instanceof Response) return loaded;
    const events = await store.listEvents(loaded.task.id);
    const tasks = await treeTasks(store, loaded.task);
    return c.json({
      taskId: loaded.task.id,
      access: accessFlags(loaded.role, loaded.canSteer),
      targets: tasks.map((task) => targetView(task, loaded.task.id, sessions, harnesses)),
      messages: projectChat(events, loaded.task),
      events,
    });
  });

  app.get("/api/tasks/:taskId/events", async (c) => {
    const loaded = await loadTask(c, store, starters);
    if (loaded instanceof Response) return loaded;
    const after = c.req.query("afterSeq");
    const afterSeq = after === undefined ? undefined : Number(after);
    if (afterSeq !== undefined && !Number.isFinite(afterSeq)) {
      return c.json({ error: "afterSeq must be a number" }, 400);
    }
    return c.json({
      taskId: loaded.task.id,
      events: await store.listEvents(loaded.task.id, afterSeq),
    });
  });

  app.post("/api/tasks/:taskId/chat", async (c) => {
    const loaded = await loadTask(c, store, starters);
    if (loaded instanceof Response) return loaded;
    const body: unknown = await c.req.json().catch(() => null);
    if (!body || typeof body !== "object") return c.json({ error: "expected a JSON object" }, 400);
    const record = body as Record<string, unknown>;
    const text = typeof record.text === "string" ? record.text : "";
    const targetRaw = typeof record.targetTaskId === "string" ? record.targetTaskId : "";
    const mode: ChatMode | null =
      record.mode === "steer" || record.mode === "queue" ? record.mode : null;
    if (!mode) return c.json({ error: "mode must be steer or queue" }, 400);
    let target: ReturnType<typeof taskId>;
    try {
      target = taskId(targetRaw);
    } catch {
      return c.json({ error: "targetTaskId is required" }, 400);
    }
    try {
      await chat.send({
        taskId: loaded.task.id,
        targetTaskId: target,
        text,
        mode,
        actor: loaded.actor,
        treeStartedBy: loaded.treeStartedBy,
        actorName: c.req.header("x-rakuen-name") ?? loaded.actor.userId,
      });
    } catch (error) {
      if (error instanceof ChatError) return c.json({ error: error.message }, error.status);
      console.error("chat send failed");
      return c.json({ error: "chat delivery failed" }, 500);
    }
    const events = await store.listEvents(loaded.task.id);
    return c.json({
      taskId: loaded.task.id,
      messages: projectChat(events, loaded.task),
      events,
    });
  });

  app.get("/api/tasks/:taskId/events/stream", async (c) => {
    const loaded = await loadTask(c, store, starters);
    if (loaded instanceof Response) return loaded;
    const task = loaded.task;
    return streamSSE(c, async (stream) => {
      const subscription = bus.subscribe({ taskId: task.id }, (event) => {
        void stream.writeSSE({ event: "task-event", data: JSON.stringify(event) });
      });
      try {
        while (!c.req.raw.signal.aborted) {
          await stream.sleep(15_000);
          await stream.writeSSE({ event: "ping", data: "{}" });
        }
      } finally {
        subscription.unsubscribe();
      }
    });
  });

  return app;
}

export const EXAMPLE_IDS = { org: EXAMPLE_ORG, project: EXAMPLE_PROJECT, task: EXAMPLE_WEB };
