import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import {
  type CallToolRequest,
  type CallToolResult,
  ErrorCode,
  ListToolsRequestSchema,
  type Tool,
} from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { toolByName, YARD_TOOLS } from "./catalogue.js";
import { type ToolCallContext, YardToolRegistry, type YardTransport } from "./registry.js";
import { denyUnconfiguredTokens, type TokenCheck } from "./token-check.js";

export const YARD_MCP_SERVER_NAME = "rakuen-yard";
export const YARD_MCP_SERVER_VERSION = "0.0.0";

export interface YardMcpServerOptions {
  registry?: YardToolRegistry;
  /**
   * Runs before every tool call. With none, every call is refused
   * (`denyUnconfiguredTokens`), except that `serveYardMcpStdio` passes
   * `allowAllTokens` for the process that spawned it.
   */
  checkToken?: TokenCheck;
  /** Server-side log for a token check or handler that throws. Defaults to `console.error`. */
  onError?: (error: unknown, context: { tool: string; stage: "token_check" | "handler" }) => void;
}

/** The `error` code a `YardToolPublicError` reaches the agent with. */
export type YardToolPublicCode = "handler_failed" | "invalid_arguments" | "refused";

/**
 * Throw this from a handler when the message is safe for the agent to read.
 * Any other error reaches the agent as a generic "handler failed". `code`
 * tells the agent what kind of failure it was: `invalid_arguments` (fix the
 * call), `refused` (a rule said no, such as budget or depth) or the default
 * `handler_failed`.
 */
export class YardToolPublicError extends Error {
  override name = "YardToolPublicError";
  readonly code: YardToolPublicCode;

  constructor(message: string, options: { code?: YardToolPublicCode } = {}) {
    super(message);
    this.code = options.code ?? "handler_failed";
  }
}

export interface YardMcpSessionOptions extends YardMcpServerOptions {
  transport: YardTransport;
  /**
   * Token for every call on this connection. Stdio has no headers, so the
   * token comes from the spawning process. HTTP reads `Authorization: Bearer`
   * per request and ignores this.
   */
  token?: string;
}

/** Structured body of a failed tool call. It is a tool result, not a transport error. */
export type YardToolError =
  | { ok: false; error: "not_implemented"; tool: string }
  | { ok: false; error: "unauthorized"; tool: string; reason: string }
  | { ok: false; error: YardToolPublicCode; tool: string; message: string };

export function toMcpTool(name: string): Tool {
  const tool = toolByName(name);
  if (!tool) throw new Error(`unknown yard-mcp tool: ${name}`);
  return {
    name: tool.name,
    description: tool.description,
    // Each handler validates its own arguments when it lands (B-15 onwards).
    inputSchema: { type: "object", additionalProperties: true },
    _meta: { "rakuen/group": tool.group },
  };
}

function errorResult(body: YardToolError): CallToolResult {
  return {
    isError: true,
    content: [{ type: "text", text: JSON.stringify(body) }],
    structuredContent: body,
  };
}

function okResult(value: unknown): CallToolResult {
  const result: CallToolResult = {
    content: [{ type: "text", text: JSON.stringify(value ?? null) }],
  };
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    result.structuredContent = value as Record<string, unknown>;
  }
  return result;
}

/**
 * Registered for `tools/call` in place of the SDK's strict schema. The SDK's
 * own `tools/call` wrapper still validates the request with the strict schema,
 * and answers a bad one with -32602 (InvalidParams). Registering the strict
 * schema here would fail first, outside that wrapper, as -32603.
 */
const LooseCallToolRequest = z.looseObject({
  method: z.literal("tools/call"),
  params: z.unknown().optional(),
});

/** Unknown names are echoed back, so cap them; a caller can send any length. */
function shortName(name: string): string {
  return name.length > 64 ? `${name.slice(0, 64)}…` : name;
}

function bearerToken(headers: Record<string, string | string[] | undefined> | undefined) {
  const raw = headers?.authorization;
  const value = Array.isArray(raw) ? raw[0] : raw;
  const match = value?.match(/^Bearer\s+(.+)$/i);
  return match?.[1]?.trim() || undefined;
}

/** One MCP server for one connection (stdio) or one request (stateless HTTP). */
export function createYardMcpServer(options: YardMcpSessionOptions): Server {
  const registry = options.registry ?? new YardToolRegistry();
  // Deny unless the caller passed a check. The stdio wrapper passes
  // allowAllTokens itself; the transport label never turns allow-all on.
  const checkToken = options.checkToken ?? denyUnconfiguredTokens;
  const onError =
    options.onError ??
    ((error, context) => {
      console.error(`yard-mcp ${context.stage} failed for ${context.tool}`, error);
    });
  const server = new Server(
    { name: YARD_MCP_SERVER_NAME, version: YARD_MCP_SERVER_VERSION },
    { capabilities: { tools: {} } },
  );

  server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: YARD_TOOLS.map((tool) => toMcpTool(tool.name)),
  }));

  server.setRequestHandler(LooseCallToolRequest, async (loose, extra) => {
    // The SDK's wrapper has already checked this against CallToolRequestSchema.
    const request = loose as unknown as CallToolRequest;
    const name = request.params.name;
    const tool = toolByName(name);
    if (!tool) {
      // A plain Error with a code, so the JSON-RPC message is not prefixed twice
      // ("MCP error -32602: MCP error -32602: …") once the client wraps it.
      throw Object.assign(new Error(`unknown yard-mcp tool: ${shortName(name)}`), {
        code: ErrorCode.InvalidParams,
      });
    }
    const token =
      options.transport === "http" ? bearerToken(extra.requestInfo?.headers) : options.token;
    // Only a literal `{ ok: true }` lets the call through. Anything else, a
    // throw, or a malformed answer (`{ ok: 1 }`, `undefined`) is a refusal.
    let refusal: string | undefined;
    try {
      const decision: unknown = await checkToken({ token, tool, transport: options.transport });
      const answer = decision as { ok?: unknown; reason?: unknown } | null | undefined;
      if (answer?.ok !== true) {
        refusal =
          answer?.ok === false && typeof answer.reason === "string"
            ? answer.reason
            : "token check failed";
      }
    } catch (error) {
      onError(error, { tool: name, stage: "token_check" });
      refusal = "token check failed";
    }
    if (refusal !== undefined) {
      return errorResult({ ok: false, error: "unauthorized", tool: name, reason: refusal });
    }
    const handler = registry.handlerFor(name);
    if (!handler) {
      return errorResult({ ok: false, error: "not_implemented", tool: name });
    }
    const context: ToolCallContext = { tool, token, transport: options.transport };
    try {
      return okResult(await handler(request.params.arguments ?? {}, context));
    } catch (error) {
      if (error instanceof YardToolPublicError) {
        return errorResult({
          ok: false,
          error: error.code,
          tool: name,
          message: error.message,
        });
      }
      onError(error, { tool: name, stage: "handler" });
      return errorResult({
        ok: false,
        error: "handler_failed",
        tool: name,
        message: "handler failed",
      });
    }
  });

  return server;
}
