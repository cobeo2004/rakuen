import type { Readable, Writable } from "node:stream";
import type { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createYardMcpServer, type YardMcpServerOptions } from "./server.js";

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
    checkToken: options.checkToken,
    onError: options.onError,
    transport: "stdio",
    token: options.token ?? process.env.YARD_TASK_TOKEN,
  });
  await server.connect(new StdioServerTransport(options.stdin, options.stdout));
  return server;
}
