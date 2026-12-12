import { randomUUID } from "node:crypto";
import {
  type JsonObject,
  type LineMapping,
  StreamJsonCliAdapter,
  type StreamJsonCliOptions,
  type TurnContext,
} from "@rakuen/adapter-cli-base";
import {
  type EventType,
  HARNESS_CAPABILITIES,
  type McpServerSpec,
  NotImplementedError,
  type StartTurnRequest,
  type Usage,
} from "@rakuen/core";

/**
 * Non-interactive permission flags. Never hang on a prompt.
 * docs/harnesses/cli-matrix.md §2.1: since v2.1.302 `-p` denies anything that
 * needs approval, and `--permission-prompts none` (v2.1.259+) denies prompts
 * instead of waiting. `acceptEdits` lets the worker edit inside its cwd.
 * `bypassPermissions` is refused as root and is too wide for a host worktree,
 * so it is opt-in through `permissionMode`.
 */
export const CLAUDE_PERMISSION_FLAGS = [
  "--permission-mode",
  "acceptEdits",
  "--permission-prompts",
  "none",
] as const;

/** Host variable that moves Claude's config and session store (matrix §2.6). */
export const CLAUDE_CONFIG_DIR_VAR = "CLAUDE_CONFIG_DIR";

export interface ClaudeCodeAdapterOptions extends StreamJsonCliOptions {
  /** Replaces `acceptEdits` in `--permission-mode`. `--permission-prompts none` stays. */
  permissionMode?: "default" | "acceptEdits" | "plan" | "auto" | "dontAsk" | "bypassPermissions";
  /** Passed as one comma-separated `--allowedTools` value (matrix §2.1, changelog 2.1.333). */
  allowedTools?: readonly string[];
  /** Session id for a first turn. Default: a random UUID. */
  newSessionId?: () => string;
  /**
   * Where the prompt goes. `argv` (default) passes it after `--`. `stdin`
   * writes it to the CLI's stdin (`claude -p` reads the prompt from there),
   * which keeps task text out of the host's process list; `yard run` uses it.
   */
  promptVia?: "argv" | "stdin";
}

/** `{"mcpServers":{...}}` for `--mcp-config`, from the request's MCP servers. */
export function buildClaudeMcpConfig(servers: readonly McpServerSpec[]): string {
  const mcpServers: Record<string, Record<string, unknown>> = {};
  for (const server of servers) {
    if (server.name.length === 0) throw new Error("MCP server needs a name");
    if (Object.hasOwn(mcpServers, server.name)) {
      throw new Error(`MCP server "${server.name}" is listed twice`);
    }
    if (server.transport === "http") {
      if (server.url === undefined) throw new Error(`MCP server "${server.name}" needs a url`);
      mcpServers[server.name] = { type: "http", url: server.url };
    } else {
      if (server.command === undefined) {
        throw new Error(`MCP server "${server.name}" needs a command`);
      }
      mcpServers[server.name] = {
        type: "stdio",
        command: server.command,
        args: [...(server.args ?? [])],
        env: { ...(server.env ?? {}) },
      };
    }
  }
  return JSON.stringify({ mcpServers });
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const str = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);
const num = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined;

function contentBlocks(json: JsonObject): Record<string, unknown>[] {
  const message = json.message;
  if (!isRecord(message) || !Array.isArray(message.content)) return [];
  return message.content.filter(isRecord);
}

function toolResultText(content: unknown): unknown {
  if (!Array.isArray(content)) return content;
  const texts = content.filter(isRecord).map((block) => str(block.text));
  return texts.every((text) => text !== undefined) ? texts.join("") : content;
}

/**
 * Direct CLI: `claude -p --output-format stream-json --verbose … -- <prompt>`
 * (or the prompt on stdin with `promptVia: "stdin"`),
 * `--session-id <uuid>` on the first turn and `--resume <id>` after.
 * Manager-capable. Mid-turn `steer` is a later issue.
 */
export class ClaudeCodeAdapter extends StreamJsonCliAdapter {
  readonly id = "claude-code" as const;
  readonly capabilities = HARNESS_CAPABILITIES["claude-code"];
  protected readonly command = "claude";
  protected override readonly configDirVar = CLAUDE_CONFIG_DIR_VAR;

  private readonly permissionMode: string;
  private readonly allowedTools: readonly string[];
  private readonly newSessionId: () => string;
  private readonly promptVia: "argv" | "stdin";

  constructor(options: ClaudeCodeAdapterOptions = {}) {
    super(options);
    this.permissionMode = options.permissionMode ?? CLAUDE_PERMISSION_FLAGS[1];
    this.allowedTools = options.allowedTools ?? [];
    this.newSessionId = options.newSessionId ?? randomUUID;
    this.promptVia = options.promptVia ?? "argv";
  }

  async steer(_runId: string, _message: string): Promise<void> {
    throw new NotImplementedError(`${this.id}.steer`);
  }

  protected buildArgv(req: StartTurnRequest, ctx: TurnContext): string[] {
    // `-p` is a boolean flag; the prompt is positional. It goes last, after
    // `--`, so task text that starts with `-` is never read as an option and
    // variadic flags such as `--mcp-config` cannot swallow it.
    const argv = ["-p", "--output-format", "stream-json", "--verbose"];
    if (req.sessionId === undefined) {
      ctx.sessionId = this.newSessionId();
      argv.push("--session-id", ctx.sessionId);
    } else {
      argv.push("--resume", req.sessionId);
    }
    const [modeFlag, , promptsFlag, prompts] = CLAUDE_PERMISSION_FLAGS;
    argv.push(modeFlag, this.permissionMode, promptsFlag, prompts);
    // Always strict: -p would otherwise load an untrusted repo's .mcp.json (matrix §2.4).
    // Re-passed on every resume (matrix §2.3).
    argv.push("--mcp-config", buildClaudeMcpConfig(req.mcp), "--strict-mcp-config");
    if (this.allowedTools.length > 0) argv.push("--allowedTools", this.allowedTools.join(","));
    if (req.model !== undefined) argv.push("--model", req.model);
    if (req.effort !== undefined) argv.push("--effort", req.effort);
    if (this.promptVia === "argv") argv.push("--", req.prompt);
    return argv;
  }

  protected override buildStdin(req: StartTurnRequest): string | undefined {
    return this.promptVia === "stdin" ? req.prompt : undefined;
  }

  protected mapLine(json: JsonObject, ctx: TurnContext): LineMapping | null {
    switch (json.type) {
      case "system":
        return json.subtype === "init" ? this.mapInit(json, ctx) : null;
      case "assistant":
        return this.mapAssistant(json);
      case "user":
        return this.mapUser(json);
      case "result":
        return this.mapResult(json, ctx);
      default:
        // keep_alive, stream_event, and any type this adapter does not know.
        return null;
    }
  }

  protected mapUsage(json: JsonObject): Usage | null {
    if (json.type !== "result") return null;
    const models = isRecord(json.modelUsage) ? Object.entries(json.modelUsage) : [];
    let modelInput = 0;
    let modelOutput = 0;
    let modelCost = 0;
    let model: string | undefined;
    let topOutput = -1;
    for (const [name, entry] of models) {
      if (!isRecord(entry)) continue;
      const output = num(entry.outputTokens) ?? 0;
      modelInput += num(entry.inputTokens) ?? 0;
      modelOutput += output;
      modelCost += num(entry.costUSD) ?? 0;
      if (output > topOutput) {
        topOutput = output;
        model = name;
      }
    }
    const usage = isRecord(json.usage) ? json.usage : {};
    const input = num(usage.input_tokens);
    const output = num(usage.output_tokens);
    return {
      inputTokens: input ?? modelInput,
      outputTokens: output ?? modelOutput,
      costUsd: num(json.total_cost_usd) ?? modelCost,
      ...(model === undefined ? {} : { model }),
    };
  }

  private mapInit(json: JsonObject, ctx: TurnContext): LineMapping {
    const sessionId = str(json.session_id);
    if (sessionId !== undefined) ctx.sessionId = sessionId;
    const model = str(json.model);
    if (model !== undefined) ctx.model = model;
    const servers = Array.isArray(json.mcp_servers) ? json.mcp_servers.filter(isRecord) : [];
    const names = servers.map((server) => str(server.name)).filter((n) => n !== undefined);
    return {
      started: {
        sessionId: ctx.sessionId,
        ...(ctx.model === undefined ? {} : { model: ctx.model }),
        mcp: names,
        mcpServers: servers.map((server) => ({
          name: str(server.name),
          status: str(server.status),
        })),
      },
    };
  }

  private mapAssistant(json: JsonObject): LineMapping | null {
    const parent = str(json.parent_tool_use_id);
    const extra = parent === undefined ? {} : { parentToolUseId: parent };
    const events: { type: EventType; payload: Record<string, unknown> }[] = [];
    for (const block of contentBlocks(json)) {
      if (block.type === "text" && typeof block.text === "string") {
        events.push({ type: "turn.delta", payload: { text: block.text, ...extra } });
      } else if (block.type === "tool_use") {
        events.push({
          type: "tool.call",
          payload: { id: str(block.id), name: str(block.name), input: block.input, ...extra },
        });
      }
    }
    return events.length === 0 ? null : { events };
  }

  private mapUser(json: JsonObject): LineMapping | null {
    const events = contentBlocks(json)
      .filter((block) => block.type === "tool_result")
      .map((block) => ({
        type: "tool.result" as const,
        payload: {
          toolUseId: str(block.tool_use_id),
          isError: block.is_error === true,
          content: toolResultText(block.content),
        },
      }));
    return events.length === 0 ? null : { events };
  }

  private mapResult(json: JsonObject, ctx: TurnContext): LineMapping {
    const sessionId = str(json.session_id);
    if (sessionId !== undefined) ctx.sessionId = sessionId;
    const subtype = str(json.subtype) ?? "unknown";
    const common = {
      subtype,
      ...(num(json.num_turns) === undefined ? {} : { numTurns: num(json.num_turns) }),
      ...(num(json.duration_ms) === undefined ? {} : { durationMs: num(json.duration_ms) }),
    };
    if (subtype === "success" && json.is_error !== true) {
      return { result: { ok: true, payload: { ...common, result: str(json.result) } } };
    }
    const errors = Array.isArray(json.errors)
      ? json.errors.filter((e) => typeof e === "string")
      : [];
    const detail = errors.length > 0 ? errors.join("; ") : (str(json.result) ?? subtype);
    return { result: { ok: false, detail, payload: { ...common, errors } } };
  }
}
