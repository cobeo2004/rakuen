import {
  type Budget,
  type NewTask,
  orgId,
  projectId,
  type TaskEvent,
  type TaskId,
  taskId,
} from "@rakuen/core";
import {
  allowAllTokens,
  createYardMcpFetchHandler,
  MAX_PROMPT_LENGTH,
  MAX_SPAWN_PROMPT_TOTAL,
  registerOrchestrationTools,
  type ToolCallContext,
  YardToolPublicError,
  YardToolRegistry,
} from "@rakuen/yard-mcp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryBus, MemoryStore } from "../src/memory.js";

const budget: Budget = {
  inputTokens: 1_000,
  outputTokens: 1_000,
  costUsd: 1,
  maxDepth: 2,
  maxFanout: 3,
};

const org = orgId("org");
const project = projectId("proj");

function newTask(id: string, parent: { id: string; depth: number } | null, b = budget): NewTask {
  return {
    id: taskId(id),
    orgId: org,
    projectId: project,
    parentId: parent ? taskId(parent.id) : null,
    rootId: taskId("captain"),
    depth: parent ? parent.depth + 1 : 0,
    role: parent ? "worker" : "captain",
    title: id,
    prompt: `prompt ${id}`,
    harness: "claude-code",
    budget: b,
    needsGui: false,
  };
}

interface CallResult {
  isError?: boolean;
  structuredContent?: Record<string, unknown>;
}

let store: MemoryStore;
let bus: MemoryBus;
let published: TaskEvent[];
let ids: number;
let call: (name: string, args: unknown, token?: string) => Promise<CallResult>;
let contexts: ToolCallContext[];

/** Insert a task and mark it running, as a claimed worker would be. */
async function running(task: NewTask): Promise<void> {
  await store.insertTask(task);
  await store.updateTaskStatus(task.id, "running");
}

function mount(options: { publishFails?: boolean; onPublishError?: () => void } = {}) {
  const registry = registerOrchestrationTools(new YardToolRegistry(), {
    store,
    bus: options.publishFails
      ? {
          id: "broken",
          publish: async () => {
            throw new Error("bus down");
          },
          subscribe: () => ({ unsubscribe() {} }),
        }
      : bus,
    // Stand-in for B-31: the bearer token is the calling task's id.
    resolveCaller: (context) => {
      contexts.push(context);
      if (!context.token) throw new YardToolPublicError("no task token");
      return taskId(context.token);
    },
    newTaskId: () => `child-${++ids}`,
    onPublishError: options.onPublishError ?? (() => {}),
  });
  const handler = createYardMcpFetchHandler({
    registry,
    checkToken: allowAllTokens,
    onError: () => {},
  });
  let rpc = 0;
  call = async (name, args, token) => {
    const response = await handler(
      new Request("http://yardd.test/mcp", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          ...(token ? { authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: ++rpc,
          method: "tools/call",
          params: { name, arguments: args },
        }),
      }),
    );
    const body = (await response.json()) as { result: CallResult };
    return body.result;
  };
}

beforeEach(async () => {
  store = new MemoryStore();
  bus = new MemoryBus();
  published = [];
  contexts = [];
  ids = 0;
  bus.subscribe({}, (event) => published.push(event));
  await running(newTask("captain", null));
  await running(newTask("worker", { id: "captain", depth: 0 }));
  // The leaf sits under its own depth 1 parent, so "worker" starts with no children.
  await running(newTask("sibling", { id: "captain", depth: 0 }));
  await running(newTask("leaf", { id: "sibling", depth: 1 }));
  mount();
});

const grant = { inputTokens: 100, outputTokens: 100, costUsd: 0.1 };

describe("spawn_subtasks (B-15)", () => {
  it("lets a depth 1 worker spawn a depth 2 child that stores harness, prompt and budget", async () => {
    const result = await call(
      "spawn_subtasks",
      {
        tasks: [
          { title: "Write tests", prompt: "Cover the parser", harness: "codex", budget: grant },
        ],
      },
      "worker",
    );
    expect(result.isError).toBeUndefined();
    const child = await store.getTask(taskId("child-1"));
    expect(child).toMatchObject({
      parentId: "worker",
      rootId: "captain",
      depth: 2,
      role: "worker",
      status: "queued",
      harness: "codex",
      prompt: "Cover the parser",
      budget: { ...grant, maxDepth: 2, maxFanout: 0 },
    });
    expect(result.structuredContent).toMatchObject({
      ok: true,
      children: [{ id: "child-1", depth: 2, harness: "codex" }],
      remaining: { inputTokens: 900, outputTokens: 900, costUsd: 0.9, maxFanout: 3 },
    });
    expect((await store.getTask(taskId("worker")))?.budget.inputTokens).toBe(900);
  });

  it("appends a subtask.spawned event on the parent and publishes it", async () => {
    await call(
      "spawn_subtasks",
      {
        tasks: [
          { title: "a", prompt: "a", budget: grant },
          { title: "b", prompt: "b", budget: grant },
        ],
      },
      "worker",
    );
    const events = await store.listEvents(taskId("worker"));
    expect(events.map((event) => [event.type, event.seq, event.payload.childId])).toEqual([
      ["subtask.spawned", 0, "child-1"],
      ["subtask.spawned", 1, "child-2"],
    ]);
    expect(published.map((event) => event.id)).toEqual(events.map((event) => event.id));
  });

  it("refuses a spawn from a depth 2 worker and writes nothing", async () => {
    const result = await call(
      "spawn_subtasks",
      { tasks: [{ title: "a", prompt: "a", budget: grant }] },
      "leaf",
    );
    expect(result).toMatchObject({
      isError: true,
      structuredContent: {
        error: "refused",
        message: "spawn_subtasks: depth 3 exceeds maxDepth 2",
      },
    });
    expect(await store.listChildTasks(taskId("leaf"))).toEqual([]);
    expect(await store.listEvents(taskId("leaf"))).toEqual([]);
  });

  it.each([
    [
      "inputTokens",
      { ...grant, inputTokens: 1_001 },
      "child inputTokens exceed the parent remainder",
    ],
    [
      "outputTokens",
      { ...grant, outputTokens: 1_001 },
      "child outputTokens exceed the parent remainder",
    ],
    ["costUsd", { ...grant, costUsd: 1.01 }, "child costUsd exceeds the parent remainder"],
  ])(
    "refuses a child that asks for more %s than the parent has left",
    async (_, asked, message) => {
      const result = await call(
        "spawn_subtasks",
        { tasks: [{ title: "a", prompt: "a", budget: asked }] },
        "worker",
      );
      expect(result.structuredContent?.message).toBe(`spawn_subtasks: ${message}`);
      expect((await store.getTask(taskId("worker")))?.budget).toEqual(budget);
      expect(await store.listChildTasks(taskId("worker"))).toEqual([]);
    },
  );

  it("checks the remainder after earlier spawns, not the first grant", async () => {
    const big = { ...grant, inputTokens: 600 };
    await call("spawn_subtasks", { tasks: [{ title: "a", prompt: "a", budget: big }] }, "worker");
    const second = await call(
      "spawn_subtasks",
      { tasks: [{ title: "b", prompt: "b", budget: big }] },
      "worker",
    );
    expect(second.isError).toBe(true);
    expect((await store.getTask(taskId("worker")))?.budget.inputTokens).toBe(400);
    expect(await store.listChildTasks(taskId("worker"))).toHaveLength(1);
  });

  it("refuses fan-out above maxFanout, counting children spawned earlier", async () => {
    const two = [
      { title: "a", prompt: "a", budget: grant },
      { title: "b", prompt: "b", budget: grant },
    ];
    expect((await call("spawn_subtasks", { tasks: two }, "worker")).isError).toBeUndefined();
    const result = await call("spawn_subtasks", { tasks: two }, "worker");
    expect(result.structuredContent?.message).toBe("spawn_subtasks: fan-out 4 exceeds maxFanout 3");
    expect(await store.listChildTasks(taskId("worker"))).toHaveLength(2);
    expect((await store.getTask(taskId("worker")))?.budget.inputTokens).toBe(800);
  });

  it("refuses a harness outside the known list and bad arguments, with the reason", async () => {
    const harness = await call(
      "spawn_subtasks",
      { tasks: [{ title: "a", prompt: "a", harness: "rm -rf", budget: grant }] },
      "worker",
    );
    expect(harness.structuredContent).toMatchObject({
      error: "invalid_arguments",
      message: "spawn_subtasks: unknown harness rm -rf",
    });
    const negative = await call(
      "spawn_subtasks",
      { tasks: [{ title: "a", prompt: "a", budget: { ...grant, inputTokens: -1 } }] },
      "worker",
    );
    expect(negative.structuredContent?.error).toBe("invalid_arguments");
    expect(negative.structuredContent?.message).toMatch(
      /^spawn_subtasks: tasks\.0\.budget\.inputTokens: /,
    );
    const extra = await call("spawn_subtasks", { tasks: [], depth: 0 }, "worker");
    expect(extra.isError).toBe(true);
    expect(await store.listChildTasks(taskId("worker"))).toEqual([]);
  });

  it("refuses a child that asks for more fan-out than its parent, so a tree cannot grow past it", async () => {
    const result = await call(
      "spawn_subtasks",
      { tasks: [{ title: "a", prompt: "a", budget: { ...grant, maxFanout: 1_000_000 } }] },
      "worker",
    );
    expect(result.structuredContent).toMatchObject({
      error: "refused",
      message: "spawn_subtasks: child maxFanout exceeds the parent maxFanout",
    });
    expect(await store.listChildTasks(taskId("worker"))).toEqual([]);
  });

  it("refuses a child with a zero budget", async () => {
    const result = await call(
      "spawn_subtasks",
      { tasks: [{ title: "a", prompt: "a", budget: { ...grant, inputTokens: 0 } }] },
      "worker",
    );
    expect(result.structuredContent?.message).toBe(
      "spawn_subtasks: child budget needs tokens and cost above zero",
    );
  });

  it("splits cost exactly, so $0.30 covers $0.10 and $0.20", async () => {
    await running(newTask("cheap", { id: "captain", depth: 0 }, { ...budget, costUsd: 0.3 }));
    const result = await call(
      "spawn_subtasks",
      {
        tasks: [
          { title: "a", prompt: "a", budget: { ...grant, costUsd: 0.1 } },
          { title: "b", prompt: "b", budget: { ...grant, costUsd: 0.2 } },
        ],
      },
      "cheap",
    );
    expect(result.structuredContent).toMatchObject({ ok: true, remaining: { costUsd: 0 } });
  });

  it("refuses prompts that add up to more than the per-call cap", async () => {
    const prompt = "x".repeat(MAX_PROMPT_LENGTH);
    const tasks = [1, 2, 3].map((n) => ({ title: `t${n}`, prompt, budget: grant }));
    const result = await call("spawn_subtasks", { tasks }, "worker");
    expect(result.structuredContent).toMatchObject({
      error: "invalid_arguments",
      message: `spawn_subtasks: tasks: prompts add up to more than ${MAX_SPAWN_PROMPT_TOTAL} characters`,
    });
  });

  it("answers ok when the bus fails after the write, so a retry cannot spawn twice", async () => {
    const onPublishError = vi.fn();
    mount({ publishFails: true, onPublishError });
    const result = await call(
      "spawn_subtasks",
      { tasks: [{ title: "a", prompt: "a", budget: grant }] },
      "worker",
    );
    expect(result.structuredContent?.ok).toBe(true);
    expect(onPublishError).toHaveBeenCalledOnce();
    expect(await store.listEvents(taskId("worker"))).toHaveLength(1);
  });
});

describe("message_parent, ask_user, report_status (B-16)", () => {
  it("message_parent appends an event that the parent's bus subscription receives", async () => {
    const parentSeen: TaskEvent[] = [];
    bus.subscribe({ taskId: taskId("sibling") }, (event) => parentSeen.push(event));
    const result = await call("message_parent", { body: "Parser tests are green" }, "leaf");
    expect(result.structuredContent).toEqual({ ok: true, parentId: "sibling", seq: 0 });
    expect(parentSeen).toHaveLength(1);
    expect(parentSeen[0]).toMatchObject({
      type: "subtask.message",
      taskId: "sibling",
      rootId: "captain",
      payload: { fromTaskId: "leaf", body: "Parser tests are green" },
    });
    expect(await store.listEvents(taskId("sibling"))).toEqual(parentSeen);
  });

  it("message_parent from the captain is refused, since it has no parent", async () => {
    const result = await call("message_parent", { body: "hi" }, "captain");
    expect(result.structuredContent?.message).toBe("message_parent: this task has no parent");
  });

  it("ask_user sets the task to waiting and stores the question", async () => {
    const result = await call(
      "ask_user",
      { question: "Which branch should I target?", choices: ["main", "develop"] },
      "leaf",
    );
    expect(result.structuredContent).toEqual({ ok: true, status: "waiting", seq: 0 });
    expect((await store.getTask(taskId("leaf")))?.status).toBe("waiting");
    const [question] = await store.listEvents(taskId("leaf"));
    expect(question).toMatchObject({
      type: "question",
      payload: { question: "Which branch should I target?", choices: ["main", "develop"] },
    });
    expect(published).toContainEqual(question);
  });

  it("ask_user on a task that is not running is refused and stores nothing", async () => {
    await call("ask_user", { question: "first?" }, "leaf");
    const again = await call("ask_user", { question: "second?" }, "leaf");
    expect(again.structuredContent).toMatchObject({
      error: "refused",
      message: "ask_user: task is waiting, not running",
    });
    expect(await store.listEvents(taskId("leaf"))).toHaveLength(1);
  });

  it("report_status appends a status event", async () => {
    const result = await call(
      "report_status",
      { message: "Halfway through the parser", state: "working" },
      "leaf",
    );
    expect(result.structuredContent).toEqual({ ok: true, seq: 0 });
    const [event] = await store.listEvents(taskId("leaf"));
    expect(event).toMatchObject({
      type: "status",
      payload: { source: "worker", message: "Halfway through the parser", state: "working" },
    });
  });

  it.each([
    ["message_parent", { body: "hi" }],
    ["report_status", { message: "hi" }],
    ["ask_user", { question: "hi?" }],
    ["spawn_subtasks", { tasks: [{ title: "a", prompt: "a", budget: grant }] }],
  ])("%s from a cancelled task is refused and writes nothing", async (tool, args) => {
    await store.updateTaskStatus(taskId("leaf"), "cancelled");
    const result = await call(tool, args, "leaf");
    expect(result.structuredContent).toMatchObject({
      error: "refused",
      message: `${tool}: task is cancelled, not running`,
    });
    expect(await store.listEvents(taskId("leaf"))).toEqual([]);
    expect(await store.listEvents(taskId("sibling"))).toEqual([]);
  });

  it("message_parent to a finished parent is refused", async () => {
    await store.updateTaskStatus(taskId("sibling"), "cancelled");
    const result = await call("message_parent", { body: "hi" }, "leaf");
    expect(result.structuredContent?.message).toBe("message_parent: parent task is cancelled");
    expect(await store.listEvents(taskId("sibling"))).toEqual([]);
  });

  // The tool's first read can be stale: the cancel commits after it and before
  // the write. The store's own check under its lock is what refuses then.
  function staleRunning(...stale: string[]) {
    const real = store.getTask.bind(store);
    return vi.spyOn(store, "getTask").mockImplementation(async (id) => {
      const task = await real(id);
      return task && stale.includes(id) ? { ...task, status: "running" } : task;
    });
  }

  it.each([
    ["message_parent", { body: "hi" }],
    ["report_status", { message: "hi" }],
  ])(
    "%s is refused when the caller is cancelled after the tool's first read",
    async (tool, args) => {
      await store.updateTaskStatus(taskId("leaf"), "cancelled");
      staleRunning("leaf");
      const result = await call(tool, args, "leaf");
      expect(result.structuredContent).toMatchObject({
        error: "refused",
        message: `${tool}: task is cancelled, not running`,
      });
      expect(await store.listEvents(taskId("leaf"))).toEqual([]);
      expect(await store.listEvents(taskId("sibling"))).toEqual([]);
    },
  );

  it("message_parent is refused when the parent finishes after the tool's first read", async () => {
    await store.updateTaskStatus(taskId("sibling"), "succeeded");
    staleRunning("sibling");
    const result = await call("message_parent", { body: "hi" }, "leaf");
    expect(result.structuredContent).toMatchObject({
      error: "refused",
      message: "message_parent: parent task is succeeded",
    });
    expect(await store.listEvents(taskId("sibling"))).toEqual([]);
  });

  it("message_parent to a waiting parent is kept, so the answer to its question can use it", async () => {
    await call("ask_user", { question: "which?" }, "sibling");
    const result = await call("message_parent", { body: "done" }, "leaf");
    expect(result.structuredContent?.ok).toBe(true);
  });

  it("report_status done is only an event; the task stays running until its turn ends", async () => {
    await call("report_status", { message: "finished", state: "done" }, "leaf");
    expect((await store.getTask(taskId("leaf")))?.status).toBe("running");
  });

  it("refuses a call with no token through the caller check", async () => {
    const result = await call("report_status", { message: "hi" });
    expect(result.structuredContent?.message).toBe("no task token");
  });
});

describe("integration tokens (B-16)", () => {
  const planted: Record<string, string> = {
    GH_TOKEN: "planted-gh-token-value",
    GITHUB_TOKEN: "planted-github-token-value",
    SLACK_BOT_TOKEN: "planted-slack-token-value",
    LINEAR_API_KEY: "planted-linear-key-value",
  };

  beforeEach(() => {
    for (const [name, value] of Object.entries(planted)) vi.stubEnv(name, value);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("gives handlers only the tool, token and transport, and nothing they write holds a token", async () => {
    const results = [
      await call(
        "spawn_subtasks",
        { tasks: [{ title: "a", prompt: "a", budget: grant }] },
        "worker",
      ),
      await call("message_parent", { body: "hello" }, "leaf"),
      await call("report_status", { message: "working" }, "leaf"),
      await call("ask_user", { question: "ok?" }, "leaf"),
    ];
    for (const context of contexts) {
      expect(Object.keys(context).sort()).toEqual(["token", "tool", "transport"]);
    }
    const everything = JSON.stringify({
      results,
      contexts,
      published,
      tasks: await Promise.all(
        ["captain", "worker", "sibling", "leaf", "child-1"].map((id) =>
          store.getTask(taskId(id) as TaskId),
        ),
      ),
      events: await Promise.all(
        ["worker", "sibling", "leaf"].map((id) => store.listEvents(taskId(id))),
      ),
    });
    for (const value of Object.values(planted)) expect(everything).not.toContain(value);
  });
});
