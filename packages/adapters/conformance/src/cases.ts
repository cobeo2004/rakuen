import {
  EVENT_TYPES,
  HARNESS_CAPABILITIES,
  HARNESS_IDS,
  type HarnessAdapter,
  type KnownHarnessId,
  type McpServerSpec,
  type NormalizedEvent,
  type StartTurnRequest,
  taskId,
  type Usage,
  type Workspace,
  workspaceId,
} from "@rakuen/core";

/**
 * The cases every `HarnessAdapter` has to pass (backlog B-05, ADR 0003).
 * Order is the order they run and are reported in.
 */
export const CONFORMANCE_CASES = [
  "capabilities",
  "start",
  "resume",
  "mcp",
  "spawn-subtasks",
  "usage",
  "empty-output",
  "nonzero-exit",
  "interrupt",
] as const;

export type ConformanceCase = (typeof CONFORMANCE_CASES)[number];

/** Cases a capability flag can rule out. Only these can be marked `unsupported`. */
export const CAPABILITY_GATED_CASES = ["resume", "mcp", "spawn-subtasks"] as const;
export type CapabilityGatedCase = (typeof CAPABILITY_GATED_CASES)[number];

export const CONFORMANCE_CASE_TITLES: Record<ConformanceCase, string> = {
  capabilities: "reports its capability flags",
  start: "starts a turn and completes it",
  resume: "resumes the previous session",
  mcp: "shows the requested MCP server names on the turn",
  "spawn-subtasks": "round-trips a yard spawn_subtasks tool call",
  usage: "reports usage for a completed turn",
  "empty-output": "fails a turn with empty output",
  "nonzero-exit": "fails a turn whose CLI exits non-zero",
  interrupt: "interrupts a running turn",
};

/** MCP servers on every conformance request: the yard server and one stdio server. */
export const CONFORMANCE_MCP: readonly McpServerSpec[] = [
  { name: "yard", transport: "http", url: "http://yardd:8787/mcp" },
  { name: "docs", transport: "stdio", command: "docs-mcp", args: ["--stdio"] },
];

/** Prompt per case. Scripted adapters ignore it; a live CLI follows it. */
export const CONFORMANCE_PROMPTS: Record<ConformanceCase, string> = {
  capabilities: "",
  start: "Reply with the single word ready.",
  resume: "Reply with the single word again.",
  mcp: "Reply with the single word ready.",
  "spawn-subtasks":
    "Call the yard spawn_subtasks tool once with one subtask titled conformance-child, then reply done.",
  usage: "Reply with the single word ready.",
  "empty-output": "Reply with nothing.",
  "nonzero-exit": "Reply with the single word ready.",
  interrupt: "Count slowly from one to one hundred, one number per line.",
};

/**
 * What `create` may return when the adapter runs a process: the adapter plus
 * the argv of each spawn so far, so the suite can check what reached the CLI
 * (for example that a resumed turn passed the session id).
 */
export interface ConformanceSubject {
  adapter: HarnessAdapter;
  spawnArgs?: () => readonly (readonly string[])[];
}

export interface ConformanceRegistration {
  /** Label in test output, for example `claude-code (fixture streams)`. */
  name: string;
  /**
   * A fresh adapter for one case. A scripted adapter (the fake, or a CLI
   * adapter on fixture streams) sets up that case's output here. Called once
   * per case; multi-turn cases (resume) use the one instance for both turns.
   * A CLI adapter returns a `ConformanceSubject` with `spawnArgs`; an
   * in-process adapter (the fake) returns the adapter.
   */
  create(caseId: ConformanceCase): HarnessAdapter | ConformanceSubject;
  /** Skip every case with this reason, for example a live key that is unset. */
  skip?: string | undefined;
  /**
   * Capability-gated cases this registration cannot run yet, with the reason.
   * They are reported as skipped. Every other case always runs.
   */
  unsupported?: Partial<Record<CapabilityGatedCase, string>>;
  /** Workspace the turns run in. Default: a container workspace at `/workspace`. */
  workspace?: Workspace;
  /** `req.env` on every request (a live entry passes its key here). Default `{}`. */
  env?: Readonly<Record<string, string>>;
  /** MCP servers on every request. Default `CONFORMANCE_MCP`. */
  mcp?: readonly McpServerSpec[];
  /**
   * Per-case deadline in milliseconds. Default 10 000. A case still running at
   * the deadline fails, and the suite interrupts its current run.
   */
  timeoutMs?: number;
}

export type CaseOutcome =
  | { status: "passed" }
  | { status: "skipped"; reason: string }
  | { status: "failed"; problems: string[] };

export const DEFAULT_CONFORMANCE_TIMEOUT_MS = 10_000;

export const DEFAULT_CONFORMANCE_WORKSPACE: Workspace = {
  id: workspaceId("ws-conformance"),
  level: "container",
  cwd: "/workspace",
  taskId: taskId("task-conformance"),
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isKnownHarness = (id: string): id is KnownHarnessId =>
  (HARNESS_IDS as readonly string[]).includes(id);
const TERMINAL = new Set<string>(["turn.completed", "turn.failed"]);
const GATED = new Set<string>(CAPABILITY_GATED_CASES);
/** The yard server's spawn_subtasks tool, as `mcp__yard__…`, `yard.…`, `yard:…`, or `yard/…`. */
const SPAWN_SUBTASKS_TOOL = /(?:^|__|[.:/])yard(?:__|[.:/])spawn_subtasks$/;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

/** The adapter and its spawn record, whichever shape `create` returned. */
export function subjectOf(created: HarnessAdapter | ConformanceSubject): ConformanceSubject {
  return "startTurn" in created ? { adapter: created } : created;
}

/** Why a case does not apply to this registration, or `undefined` when it runs. */
export function skipReason(
  registration: ConformanceRegistration,
  adapter: HarnessAdapter,
  caseId: ConformanceCase,
): string | undefined {
  if (registration.skip !== undefined) return registration.skip;
  if (GATED.has(caseId)) {
    const unsupported = registration.unsupported?.[caseId as CapabilityGatedCase];
    if (unsupported !== undefined) return unsupported;
  }
  const caps = adapter.capabilities;
  if (caseId === "resume" && !caps.resume) return "adapter does not resume";
  if (caseId === "mcp" && !caps.mcp) return "adapter has no MCP";
  if (caseId === "spawn-subtasks" && !(caps.mcp && caps.manager)) {
    return "only manager adapters with MCP spawn subtasks";
  }
  return undefined;
}

/**
 * Structural rules every turn follows, whatever the harness: one
 * `turn.started` first, exactly one terminal event last, strictly increasing
 * `seq`, the workspace's `taskId`, ISO-8601 `ts`, known event types, and one
 * `runId` on every payload.
 */
export function turnProblems(events: readonly NormalizedEvent[], ws: Workspace): string[] {
  const problems: string[] = [];
  if (events.length === 0) return ["the turn emitted no events"];
  if (events[0]?.type !== "turn.started") {
    problems.push(`first event is ${events[0]?.type}, expected turn.started`);
  }
  const started = events.filter((event) => event.type === "turn.started").length;
  if (started !== 1) problems.push(`turn.started appears ${started} times, expected once`);
  const terminals = events.filter((event) => TERMINAL.has(event.type)).length;
  if (terminals !== 1) problems.push(`${terminals} terminal events, expected exactly one`);
  const last = events.at(-1);
  if (last !== undefined && !TERMINAL.has(last.type)) {
    problems.push(`last event is ${last.type}, expected turn.completed or turn.failed`);
  }
  const runIds = new Set<unknown>();
  let previous = Number.NEGATIVE_INFINITY;
  for (const event of events) {
    const at = `${event.type} (seq ${event.seq})`;
    if (!Number.isInteger(event.seq) || event.seq <= previous) {
      problems.push(`${at}: seq is not a strictly increasing integer`);
    }
    previous = event.seq;
    if (!(EVENT_TYPES as readonly string[]).includes(event.type)) {
      problems.push(`${at}: unknown event type`);
    }
    if (event.taskId !== ws.taskId) problems.push(`${at}: taskId is not the workspace's task`);
    if (!ISO.test(event.ts) || Number.isNaN(Date.parse(event.ts))) {
      problems.push(`${at}: ts is not ISO-8601`);
    }
    const runId = event.payload.runId;
    if (typeof runId !== "string" || runId.length === 0) {
      problems.push(`${at}: payload.runId is missing`);
    }
    runIds.add(runId);
  }
  if (runIds.size > 1) problems.push("payload.runId changes within one turn");
  return problems;
}

/** Usage must be finite and non-negative. */
export function usageProblems(usage: Usage, label: string): string[] {
  const problems: string[] = [];
  for (const key of ["inputTokens", "outputTokens", "costUsd"] as const) {
    const value = usage[key];
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
      problems.push(`${label}: usage.${key} is ${String(value)}, expected a non-negative number`);
    }
  }
  if (usage.model !== undefined && typeof usage.model !== "string") {
    problems.push(`${label}: usage.model is not a string`);
  }
  return problems;
}

async function collect(events: AsyncIterable<NormalizedEvent>): Promise<NormalizedEvent[]> {
  const out: NormalizedEvent[] = [];
  for await (const event of events) out.push(event);
  return out;
}

const str = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);
const runIdOf = (events: readonly NormalizedEvent[]): string => str(events[0]?.payload.runId) ?? "";

function terminalProblems(
  events: readonly NormalizedEvent[],
  expected: "turn.completed" | { failed: string },
): string[] {
  const last = events.at(-1);
  if (expected === "turn.completed") {
    if (last?.type === "turn.completed") return [];
    const reason = last?.type === "turn.failed" ? ` (reason ${String(last.payload.reason)})` : "";
    return [`turn ended with ${last?.type}${reason}, expected turn.completed`];
  }
  if (last?.type !== "turn.failed") return [`turn ended with ${last?.type}, expected turn.failed`];
  return last.payload.reason === expected.failed
    ? []
    : [`turn.failed reason is ${String(last.payload.reason)}, expected ${expected.failed}`];
}

class Turns {
  readonly ws: Workspace;
  readonly adapter: HarnessAdapter;
  /** The run id of the turn in progress, so a deadline can interrupt it. */
  currentRunId: string | undefined;
  private readonly base: Omit<StartTurnRequest, "prompt">;

  constructor(
    readonly registration: ConformanceRegistration,
    readonly subject: ConformanceSubject,
    readonly caseId: ConformanceCase,
  ) {
    this.adapter = subject.adapter;
    this.ws = registration.workspace ?? DEFAULT_CONFORMANCE_WORKSPACE;
    this.base = { mcp: registration.mcp ?? CONFORMANCE_MCP, env: registration.env ?? {} };
  }

  request(extra: Partial<StartTurnRequest> = {}): StartTurnRequest {
    return { ...this.base, prompt: CONFORMANCE_PROMPTS[this.caseId], ...extra };
  }

  /** Every event of one turn, noting its run id as soon as it is known. */
  async *stream(extra: Partial<StartTurnRequest> = {}): AsyncGenerator<NormalizedEvent> {
    this.currentRunId = undefined;
    for await (const event of this.adapter.startTurn(this.ws, this.request(extra))) {
      this.currentRunId ??= str(event.payload.runId);
      yield event;
    }
  }

  run(extra: Partial<StartTurnRequest> = {}): Promise<NormalizedEvent[]> {
    return collect(this.stream(extra));
  }
}

/** A completed first turn, shared by start, resume, mcp, and usage. */
function completedTurnProblems(events: readonly NormalizedEvent[], ws: Workspace): string[] {
  const problems = [...turnProblems(events, ws), ...terminalProblems(events, "turn.completed")];
  const started = events[0]?.payload ?? {};
  const completed = events.at(-1)?.payload ?? {};
  const startedSession = str(started.sessionId);
  const completedSession = str(completed.sessionId);
  if (completedSession === undefined || completedSession.length === 0) {
    problems.push("turn.completed has no sessionId to resume with");
  }
  if (startedSession !== undefined && completedSession !== undefined) {
    if (startedSession !== completedSession) {
      problems.push(`session id changed within the turn: ${startedSession} → ${completedSession}`);
    }
  }
  return problems;
}

type CaseCheck = (turns: Turns) => Promise<string[]>;

const CHECKS: Record<ConformanceCase, CaseCheck> = {
  async capabilities({ adapter }) {
    const problems: string[] = [];
    const caps: Record<string, unknown> = { ...adapter.capabilities };
    for (const key of ["steer", "resume", "mcp", "manager"]) {
      if (typeof caps[key] !== "boolean") problems.push(`capabilities.${key} is not a boolean`);
    }
    if (isKnownHarness(adapter.id)) {
      const expected = HARNESS_CAPABILITIES[adapter.id];
      for (const [key, value] of Object.entries(expected)) {
        if (caps[key] !== value) {
          problems.push(
            `capabilities.${key} is ${String(caps[key])}, HARNESS_CAPABILITIES["${adapter.id}"] says ${value}`,
          );
        }
      }
    }
    if (adapter.capabilities.steer && typeof adapter.steer !== "function") {
      problems.push("capabilities.steer is true but the adapter has no steer method");
    }
    return problems;
  },

  async start(turns) {
    const events = await turns.run();
    const problems = completedTurnProblems(events, turns.ws);
    if (events[0]?.payload.resumed !== false) {
      problems.push("turn.started payload.resumed should be false on a first turn");
    }
    const deltas = events.filter((event) => event.type === "turn.delta");
    if (!deltas.some((event) => (str(event.payload.text) ?? "").length > 0)) {
      problems.push("no turn.delta with text");
    }
    return problems;
  },

  async resume(turns) {
    const first = await turns.run();
    const problems = completedTurnProblems(first, turns.ws).map((p) => `first turn: ${p}`);
    const sessionId = str(first.at(-1)?.payload.sessionId);
    if (sessionId === undefined) return problems;
    const second = await turns.run({ sessionId });
    problems.push(
      ...completedTurnProblems(second, turns.ws).map((p) => `resumed turn: ${p}`),
      ...expectEqual("resumed turn.started payload.resumed", second[0]?.payload.resumed, true),
      ...expectEqual("resumed turn.started sessionId", second[0]?.payload.sessionId, sessionId),
      ...expectEqual(
        "resumed turn.completed sessionId",
        second.at(-1)?.payload.sessionId,
        sessionId,
      ),
    );
    const lastSeq = first.at(-1)?.seq ?? 0;
    const nextSeq = second[0]?.seq ?? 0;
    if (nextSeq <= lastSeq) {
      problems.push(`seq restarted on the resumed turn (${nextSeq} after ${lastSeq})`);
    }
    if (runIdOf(first) === runIdOf(second)) problems.push("both turns share one runId");
    // The session id on events can come from the request alone; for a CLI,
    // check that the resumed spawn actually told the CLI which session to resume.
    const spawns = turns.subject.spawnArgs?.();
    if (spawns !== undefined) {
      const resumedArgs = spawns[1];
      if (resumedArgs === undefined) {
        problems.push(`expected two spawns, saw ${spawns.length}`);
      } else if (!resumedArgs.some((arg) => arg === sessionId || arg.includes(sessionId))) {
        problems.push(`the resumed spawn's argv does not carry the session id ${sessionId}`);
      }
    }
    return problems;
  },

  async mcp(turns) {
    const events = await turns.run();
    const problems = completedTurnProblems(events, turns.ws);
    const names = events[0]?.payload.mcp;
    if (!Array.isArray(names) || !names.every((name) => typeof name === "string")) {
      return [...problems, "turn.started payload.mcp is not a list of server names"];
    }
    const statuses = events[0]?.payload.mcpServers;
    const statusOf = new Map<string, unknown>();
    if (statuses !== undefined) {
      if (!Array.isArray(statuses))
        return [...problems, "turn.started payload.mcpServers is not a list"];
      for (const entry of statuses) {
        if (isRecord(entry) && typeof entry.name === "string")
          statusOf.set(entry.name, entry.status);
      }
    }
    for (const server of turns.registration.mcp ?? CONFORMANCE_MCP) {
      if (!names.includes(server.name)) {
        problems.push(`MCP server "${server.name}" is not in turn.started payload.mcp`);
      }
      if (statuses !== undefined && statusOf.get(server.name) !== "connected") {
        problems.push(
          `MCP server "${server.name}" status is ${String(statusOf.get(server.name))}, expected connected`,
        );
      }
    }
    return problems;
  },

  async "spawn-subtasks"(turns) {
    const events = await turns.run();
    const problems = completedTurnProblems(events, turns.ws);
    const callIndex = events.findIndex(
      (event) =>
        event.type === "tool.call" && SPAWN_SUBTASKS_TOOL.test(str(event.payload.name) ?? ""),
    );
    const call = events[callIndex];
    if (call === undefined) {
      return [...problems, "no tool.call to the yard server's spawn_subtasks tool"];
    }
    const id = str(call.payload.id);
    if (id === undefined || id.length === 0) problems.push("spawn_subtasks tool.call has no id");
    if (!isRecord(call.payload.input))
      problems.push("spawn_subtasks tool.call input is not an object");
    const resultIndex = events.findIndex(
      (event, i) => i > callIndex && event.type === "tool.result" && event.payload.toolUseId === id,
    );
    const result = events[resultIndex];
    if (result === undefined) {
      problems.push("no tool.result answers the spawn_subtasks call (payload.toolUseId)");
    } else if (result.payload.isError !== false) {
      problems.push("the spawn_subtasks tool.result is not marked isError: false");
    }
    return problems;
  },

  async usage(turns) {
    const events = await turns.run();
    const problems = completedTurnProblems(events, turns.ws);
    const sessionId = str(events.at(-1)?.payload.sessionId);
    const usage = turns.adapter.usage({
      runId: runIdOf(events),
      status: "completed",
      ...(sessionId === undefined ? {} : { sessionId }),
    });
    problems.push(...usageProblems(usage, "completed turn"));
    if (usage.inputTokens + usage.outputTokens <= 0) {
      problems.push("a completed turn reported zero tokens");
    }
    return problems;
  },

  async "empty-output"(turns) {
    const events = await turns.run();
    const problems = [
      ...turnProblems(events, turns.ws),
      ...terminalProblems(events, { failed: "empty" }),
    ];
    if (events.some((event) => event.type === "turn.delta")) {
      problems.push("an empty turn emitted turn.delta");
    }
    const usage = turns.adapter.usage({ runId: runIdOf(events), status: "failed" });
    problems.push(...usageProblems(usage, "empty turn"));
    if (usage.inputTokens !== 0 || usage.outputTokens !== 0 || usage.costUsd !== 0) {
      problems.push("an empty turn reported non-zero usage");
    }
    return problems;
  },

  async "nonzero-exit"(turns) {
    const events = await turns.run();
    const problems = [
      ...turnProblems(events, turns.ws),
      ...terminalProblems(events, { failed: "exit" }),
    ];
    const exitCode = events.at(-1)?.payload.exitCode;
    if (typeof exitCode !== "number" || exitCode === 0) {
      problems.push(
        `turn.failed payload.exitCode is ${String(exitCode)}, expected a non-zero code`,
      );
    }
    problems.push(
      ...usageProblems(
        turns.adapter.usage({ runId: runIdOf(events), status: "failed" }),
        "failed turn",
      ),
    );
    return problems;
  },

  async interrupt(turns) {
    const problems: string[] = [];
    try {
      await turns.adapter.interrupt(`${turns.adapter.id}:conformance-unknown-run`);
    } catch (error) {
      problems.push(`interrupt on an unknown run id threw: ${String(error)}`);
    }
    const events: NormalizedEvent[] = [];
    let interrupted = false;
    for await (const event of turns.stream()) {
      events.push(event);
      if (!interrupted && event.type === "turn.started") {
        interrupted = true;
        await turns.adapter.interrupt(runIdOf(events));
      }
    }
    problems.push(
      ...turnProblems(events, turns.ws),
      ...terminalProblems(events, { failed: "interrupted" }),
      ...usageProblems(
        turns.adapter.usage({ runId: runIdOf(events), status: "interrupted" }),
        "interrupted turn",
      ),
    );
    return problems;
  },
};

function expectEqual(label: string, actual: unknown, expected: unknown): string[] {
  return actual === expected ? [] : [`${label} is ${String(actual)}, expected ${String(expected)}`];
}

/**
 * Run one case against a registration. Framework-free, so the suite can be
 * driven from Vitest (`describeConformance`) or a script.
 */
export async function runConformanceCase(
  registration: ConformanceRegistration,
  caseId: ConformanceCase,
): Promise<CaseOutcome> {
  if (registration.skip !== undefined) return { status: "skipped", reason: registration.skip };
  const subject = subjectOf(registration.create(caseId));
  const reason = skipReason(registration, subject.adapter, caseId);
  if (reason !== undefined) return { status: "skipped", reason };
  const turns = new Turns(registration, subject, caseId);
  const ms = registration.timeoutMs ?? DEFAULT_CONFORMANCE_TIMEOUT_MS;
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<"deadline">((resolve) => {
    timer = setTimeout(() => resolve("deadline"), ms);
  });
  let problems: string[];
  try {
    const result = await Promise.race([CHECKS[caseId](turns), deadline]);
    if (result === "deadline") {
      const runId = turns.currentRunId;
      problems = [
        `did not finish within ${ms} ms${runId === undefined ? "" : `; interrupted ${runId}`}`,
      ];
      if (runId !== undefined) await subject.adapter.interrupt(runId).catch(() => {});
    } else {
      problems = result;
    }
  } catch (error) {
    problems = [`threw: ${error instanceof Error ? error.message : String(error)}`];
  } finally {
    clearTimeout(timer);
  }
  return problems.length === 0 ? { status: "passed" } : { status: "failed", problems };
}
