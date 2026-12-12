import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  type HarnessCapabilities,
  type NormalizedEvent,
  type StartTurnRequest,
  taskId,
  type Usage,
  type Workspace,
  workspaceId,
} from "@rakuen/core";
import {
  type JsonObject,
  type LineMapping,
  StreamJsonCliAdapter,
  type StreamJsonCliOptions,
  type TurnContext,
} from "../src/index.ts";

export const fixture = (name: string): string =>
  path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures", name);

export const workspace = (task = "task-1"): Workspace => ({
  id: workspaceId(`ws-${task}`),
  level: "worktree",
  cwd: "/workspace/repo",
  taskId: taskId(task),
});

export const request = (extra: Partial<StartTurnRequest> = {}): StartTurnRequest => ({
  prompt: "say hello",
  mcp: [],
  env: {},
  ...extra,
});

export async function collect(events: AsyncIterable<NormalizedEvent>): Promise<NormalizedEvent[]> {
  const out: NormalizedEvent[] = [];
  for await (const event of events) out.push(event);
  return out;
}

const num = (value: unknown): number => (typeof value === "number" ? value : 0);

/**
 * A made-up CLI ("generic") that prints:
 * {"type":"start","session"} {"type":"text","text"} {"type":"done","ok","usage"}.
 */
export class GenericCliAdapter extends StreamJsonCliAdapter {
  readonly id = "generic";
  readonly capabilities: HarnessCapabilities = {
    steer: false,
    resume: true,
    mcp: false,
    manager: false,
  };
  protected readonly command: string;
  private readonly argv: readonly string[];

  constructor(options: StreamJsonCliOptions & { command?: string; argv?: readonly string[] } = {}) {
    super(options);
    this.command = options.command ?? "generic-cli";
    this.argv = options.argv ?? [];
  }

  protected buildArgv(req: StartTurnRequest, _ctx: TurnContext): string[] {
    if (req.prompt === "explode") throw new Error("bad request");
    return req.sessionId === undefined ? [...this.argv] : [...this.argv, "--resume", req.sessionId];
  }

  protected mapLine(json: JsonObject, ctx: TurnContext): LineMapping | null {
    switch (json.type) {
      case "start":
        if (typeof json.session === "string") ctx.sessionId = json.session;
        if (typeof json.model === "string") ctx.model = json.model;
        return { started: { sessionId: ctx.sessionId } };
      case "text":
        return { events: [{ type: "turn.delta", payload: { text: json.text } }] };
      case "done":
        return json.ok === true
          ? { result: { ok: true } }
          : { result: { ok: false, detail: String(json.message) } };
      default:
        return null;
    }
  }

  protected mapUsage(json: JsonObject): Usage | null {
    if (json.type !== "done" || typeof json.usage !== "object" || json.usage === null) return null;
    const usage = json.usage as Record<string, unknown>;
    return {
      inputTokens: num(usage.in),
      outputTokens: num(usage.out),
      costUsd: num(usage.cost),
    };
  }
}
