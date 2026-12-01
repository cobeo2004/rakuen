import { FakeHarness } from "@rakuen/adapter-fake";
import type {
  AuthPolicy,
  AuthPrincipal,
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
import { HARNESS_CAPABILITIES, taskId } from "@rakuen/core";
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
import { SessionBook } from "./sessions.js";
import { accessFlags, WorkspaceRolePolicy } from "./workspace-auth.js";

type Vars = { principal: AuthPrincipal | null; actorName: string };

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
  auth?: AuthPolicy;
  harnesses?: HarnessRegistry;
  sessions?: SessionBook;
  seed?: boolean;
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

function headerRecord(headers: Record<string, string>): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(headers)) out[key.toLowerCase()] = value;
  return out;
}

function isRole(value: string | undefined): value is OrgRole {
  return value === "owner" || value === "admin" || value === "member" || value === "viewer";
}

function devHeaders(
  auth: AuthPolicy,
  headers: Record<string, string | undefined>,
  query: { role?: string; user?: string; org?: string },
): Record<string, string | undefined> {
  if (auth.id !== "workspace-dev-auth") return headers;
  return {
    ...headers,
    "x-rakuen-role": headers["x-rakuen-role"] ?? query.role,
    "x-rakuen-user": headers["x-rakuen-user"] ?? query.user,
    "x-rakuen-org": headers["x-rakuen-org"] ?? query.org,
  };
}

function taskRef(task: Task) {
  return {
    resource: "task" as const,
    orgId: task.orgId,
    projectId: task.projectId,
    taskId: task.id,
  };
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
  principal: AuthPrincipal;
  task: Task;
  role: OrgRole;
  canSteer: boolean;
}

async function loadTask(
  c: { get: (key: "principal") => AuthPrincipal | null; req: { param: (name: string) => string } },
  store: Store,
  auth: AuthPolicy,
): Promise<LoadedTask | Response> {
  const principal = c.get("principal");
  if (!principal) return Response.json({ error: "authentication required" }, { status: 401 });
  const role = principal.roles[0];
  if (!isRole(role)) return Response.json({ error: "authentication required" }, { status: 401 });
  let id: ReturnType<typeof taskId>;
  try {
    id = taskId(c.req.param("taskId"));
  } catch {
    return Response.json({ error: "task not found" }, { status: 404 });
  }
  const task = await store.getTask(id);
  if (!task) return Response.json({ error: "task not found" }, { status: 404 });
  const canRead = await auth.authorize(principal, "read", taskRef(task));
  if (!canRead) return Response.json({ error: "forbidden" }, { status: 403 });
  const canSteer = await auth.authorize(principal, "run", taskRef(task));
  return { principal, task, role, canSteer };
}

/**
 * Health routes plus the task workspace API.
 * `createApp` does not mount this. `YARDD_WORKSPACE_DEV=1` does, with the
 * header role policy and the fake harness behind the real capability flags.
 */
export async function createWorkspaceApp(
  options: WorkspaceAppOptions = {},
): Promise<Hono<{ Variables: Vars }>> {
  const store = options.store ?? new MemoryStore();
  const bus = options.bus ?? new MemoryBus();
  const sessions = options.sessions ?? new SessionBook();
  const harnesses = options.harnesses ?? devHarnesses();
  if (options.seed) {
    if (!(store instanceof MemoryStore)) throw new Error("example seed requires MemoryStore");
    await seedExampleWorkspace(store, sessions);
  }
  const auth =
    options.auth ?? new WorkspaceRolePolicy(options.seed ? exampleStarters() : new Map());
  const chat = new ChatService(store, bus, auth, harnesses, sessions);
  const app = new Hono<{ Variables: Vars }>();

  app.get("/health", (c) => c.json({ ok: true, service: "yardd" }));
  app.get("/ready", (c) => c.json({ ok: true, service: "yardd", ready: true }));

  app.use("/api/*", async (c, next) => {
    const headers = devHeaders(auth, headerRecord(c.req.header()), {
      role: c.req.query("role"),
      user: c.req.query("user"),
      org: c.req.query("org"),
    });
    c.set("principal", await auth.authenticate(headers));
    c.set("actorName", headers["x-rakuen-name"] ?? "Simon N.");
    await next();
  });

  app.get("/api/tasks/:taskId/workspace", async (c) => {
    const loaded = await loadTask(c, store, auth);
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
    const loaded = await loadTask(c, store, auth);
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
    const loaded = await loadTask(c, store, auth);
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
    const loaded = await loadTask(c, store, auth);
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
        principal: loaded.principal,
        actorName: c.get("actorName"),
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
    const loaded = await loadTask(c, store, auth);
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
