import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import {
  CallToolRequestSchema,
  type CallToolResult,
  ErrorCode,
  ListToolsRequestSchema,
  type Tool,
} from "@modelcontextprotocol/sdk/types.js";
import { toolByName, YARD_TOOLS } from "./catalogue.js";
import { type ToolCallContext, YardToolRegistry, type YardTransport } from "./registry.js";
import { allowAllTokens, type TokenCheck } from "./token-check.js";

export const YARD_MCP_SERVER_NAME = "rakuen-yard";
export const YARD_MCP_SERVER_VERSION = "0.0.0";

export interface YardMcpServerOptions {
  registry?: YardToolRegistry;
  checkToken?: TokenCheck;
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
  | { ok: false; error: "handler_failed"; tool: string; message: string };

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

function bearerToken(headers: Record<string, string | string[] | undefined> | undefined) {
  const raw = headers?.authorization;
  const value = Array.isArray(raw) ? raw[0] : raw;
  const match = value?.match(/^Bearer\s+(.+)$/i);
  return match?.[1]?.trim() || undefined;
}

/** One MCP server for one connection (stdio) or one request (stateless HTTP). */
export function createYardMcpServer(options: YardMcpSessionOptions): Server {
  const registry = options.registry ?? new YardToolRegistry();
  const checkToken = options.checkToken ?? allowAllTokens;
  const server = new Server(
    { name: YARD_MCP_SERVER_NAME, version: YARD_MCP_SERVER_VERSION },
    { capabilities: { tools: {} } },
  );

  server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: YARD_TOOLS.map((tool) => toMcpTool(tool.name)),
  }));

  server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
    const name = request.params.name;
    const tool = toolByName(name);
    if (!tool) {
      // A plain Error with a code, so the JSON-RPC message is not prefixed twice
      // ("MCP error -32602: MCP error -32602: …") once the client wraps it.
      throw Object.assign(new Error(`unknown yard-mcp tool: ${name}`), {
        code: ErrorCode.InvalidParams,
      });
    }
    const token =
      options.transport === "http" ? bearerToken(extra.requestInfo?.headers) : options.token;
    const decision = await checkToken({ token, tool, transport: options.transport });
    if (!decision.ok) {
      return errorResult({ ok: false, error: "unauthorized", tool: name, reason: decision.reason });
    }
    const handler = registry.handlerFor(name);
    if (!handler) {
      return errorResult({ ok: false, error: "not_implemented", tool: name });
    }
    const context: ToolCallContext = { tool, token, transport: options.transport };
    try {
      return okResult(await handler(request.params.arguments ?? {}, context));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return errorResult({ ok: false, error: "handler_failed", tool: name, message });
    }
  });

  return server;
}
