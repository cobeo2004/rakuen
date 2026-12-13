import type { Readable, Writable } from "node:stream";
import type { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import type { JSONRPCMessage } from "@modelcontextprotocol/sdk/types.js";
import { createYardMcpServer, type YardMcpServerOptions } from "./server.js";
import { allowAllTokens } from "./token-check.js";

export interface YardMcpStdioOptions extends YardMcpServerOptions {
  /** Defaults to `process.env.YARD_TASK_TOKEN`. */
  token?: string;
  stdin?: Readable;
  stdout?: Writable;
}

/** Serve the catalogue over stdio, the way a harness inside a workspace spawns it. */
export async function serveYardMcpStdio(options: YardMcpStdioOptions = {}): Promise<Server> {
  const server = createYardMcpServer({
    registry: options.registry,
    // Only the spawning process can reach a stdio server; B-31 replaces this.
    checkToken: options.checkToken ?? allowAllTokens,
    onError: options.onError,
    transport: "stdio",
    token: options.token ?? process.env.YARD_TASK_TOKEN,
  });
  const transport = new StdioServerTransport(options.stdin, options.stdout);
  await server.connect(transport);
  answerUnreadableLines(transport);
  return server;
}

/**
 * The SDK's stdio transport drops a line it cannot read and only reports it
 * to `onerror`. JSON-RPC wants an answer: -32700 for text that is not JSON,
 * -32600 for JSON that is not a JSON-RPC message. The id is unknown, so null.
 */
function answerUnreadableLines(transport: StdioServerTransport): void {
  const previous = transport.onerror;
  transport.onerror = (error) => {
    previous?.(error);
    const code = error instanceof SyntaxError ? -32700 : error?.name === "ZodError" ? -32600 : 0;
    if (!code) return;
    const message = code === -32700 ? "Parse error" : "Invalid Request";
    const reply = { jsonrpc: "2.0", id: null, error: { code, message } };
    void transport.send(reply as unknown as JSONRPCMessage).catch(() => {});
  };
}
