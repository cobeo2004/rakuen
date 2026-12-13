import { PassThrough } from "node:stream";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { ReadBuffer, serializeMessage } from "@modelcontextprotocol/sdk/shared/stdio.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import type { JSONRPCMessage } from "@modelcontextprotocol/sdk/types.js";
import { afterEach, describe, expect, it } from "vitest";
import {
  allowAllTokens,
  createYardMcpFetchHandler,
  serveYardMcpStdio,
  type TokenCheck,
  YARD_TOOLS,
  type YardMcpServerOptions,
  YardToolPublicError,
  YardToolRegistry,
} from "../src/index.ts";

/** Client side of a stdio pipe, framed the way the SDK frames stdio (one JSON message per line). */
class PipeClientTransport implements Transport {
  onmessage?: (message: JSONRPCMessage) => void;
  onclose?: () => void;
  onerror?: (error: Error) => void;
  readonly #buffer = new ReadBuffer();
  constructor(
    private readonly input: PassThrough,
    private readonly output: PassThrough,
  ) {}
  async start() {
    this.input.on("data", (chunk: Buffer) => {
      this.#buffer.append(chunk);
      for (
        let message = this.#buffer.readMessage();
        message;
        message = this.#buffer.readMessage()
      ) {
        this.onmessage?.(message);
      }
    });
  }
  async send(message: JSONRPCMessage) {
    this.output.write(serializeMessage(message));
  }
  async close() {
    this.onclose?.();
  }
}

const open: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (open.length) await open.pop()?.();
});

const quiet = { onError: () => {} };

async function stdioClient(options: YardMcpServerOptions & { token?: string } = {}) {
  const toServer = new PassThrough();
  const toClient = new PassThrough();
  const server = await serveYardMcpStdio({
    ...quiet,
    ...options,
    stdin: toServer,
    stdout: toClient,
  });
  const client = new Client({ name: "test", version: "0" });
  await client.connect(new PipeClientTransport(toClient, toServer));
  open.push(async () => {
    await client.close();
    await server.close();
  });
  return client;
}

/** HTTP denies by default, so these tests pass a check unless they test the default. */
async function httpClient(
  options: YardMcpServerOptions = { checkToken: allowAllTokens },
  token?: string,
) {
  const handler = createYardMcpFetchHandler({ ...quiet, ...options });
  const client = new Client({ name: "test", version: "0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL("http://yardd.test/mcp"), {
      fetch: (url, init) => handler(new Request(url, init)),
      requestInit: token ? { headers: { authorization: `Bearer ${token}` } } : undefined,
    }),
  );
  open.push(() => client.close());
  return client;
}

const transports = [
  ["stdio", stdioClient],
  ["streamable HTTP", httpClient],
] as const;

describe.each(transports)("yard-mcp over %s", (_name, connect) => {
  it("lists every catalogue tool", async () => {
    const client = await connect();
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name).sort()).toEqual(
      YARD_TOOLS.map((tool) => tool.name).sort(),
    );
    const spawn = tools.find((tool) => tool.name === "spawn_subtasks");
    expect(spawn?._meta).toEqual({ "rakuen/group": "orchestration" });
    expect(spawn?.inputSchema.type).toBe("object");
  });

  it("returns a structured not-implemented result for a tool with no handler", async () => {
    const client = await connect();
    const result = await client.callTool({ name: "memory.search", arguments: { q: "x" } });
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toEqual({
      ok: false,
      error: "not_implemented",
      tool: "memory.search",
    });
  });

  it("rejects an unknown tool name as an error", async () => {
    const client = await connect();
    await expect(client.callTool({ name: "rm_rf", arguments: {} })).rejects.toThrow(
      /unknown yard-mcp tool: rm_rf/,
    );
  });

  it("runs a registered handler without any change to the transport", async () => {
    const registry = new YardToolRegistry().register("report_status", (args, context) => ({
      ok: true,
      echoed: args.status,
      transport: context.transport,
    }));
    const client = await connect({ registry, checkToken: allowAllTokens });
    const result = await client.callTool({ name: "report_status", arguments: { status: "green" } });
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toMatchObject({ ok: true, echoed: "green" });
  });

  it("turns a throwing handler into a generic error and logs the real one", async () => {
    const logged: unknown[] = [];
    const registry = new YardToolRegistry().register("ask_user", () => {
      throw new Error("db password is hunter2");
    });
    const client = await connect({
      registry,
      checkToken: allowAllTokens,
      onError: (error) => logged.push(error),
    });
    const result = await client.callTool({ name: "ask_user", arguments: {} });
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toEqual({
      ok: false,
      error: "handler_failed",
      tool: "ask_user",
      message: "handler failed",
    });
    expect(JSON.stringify(result)).not.toContain("hunter2");
    expect(logged).toHaveLength(1);
  });

  it("passes on the message of a YardToolPublicError", async () => {
    const registry = new YardToolRegistry().register("ask_user", () => {
      throw new YardToolPublicError("question is empty");
    });
    const client = await connect({ registry, checkToken: allowAllTokens });
    const result = await client.callTool({ name: "ask_user", arguments: {} });
    expect(result.structuredContent).toMatchObject({ message: "question is empty" });
  });

  it("refuses the call when the token check throws, without leaking its error", async () => {
    const logged: string[] = [];
    let ran = false;
    const registry = new YardToolRegistry().register("report_status", () => {
      ran = true;
      return { ok: true };
    });
    const client = await connect({
      registry,
      checkToken: () => {
        throw new Error("signing key /etc/yard/key missing");
      },
      onError: (_error, context) => logged.push(context.stage),
    });
    const result = await client.callTool({ name: "report_status", arguments: {} });
    expect(result.structuredContent).toEqual({
      ok: false,
      error: "unauthorized",
      tool: "report_status",
      reason: "token check failed",
    });
    expect(JSON.stringify(result)).not.toContain("signing key");
    expect(ran).toBe(false);
    expect(logged).toEqual(["token_check"]);
  });
});

describe("token check hook", () => {
  const onlySecret: TokenCheck = ({ token }) =>
    token === "task-token" ? { ok: true } : { ok: false, reason: "bad token" };

  it("reads the bearer token on HTTP and stops the call when the check says no", async () => {
    const seen: Array<string | undefined> = [];
    const checkToken: TokenCheck = (request) => {
      seen.push(request.token);
      return onlySecret(request);
    };
    const denied = await httpClient({ checkToken }, "wrong");
    const result = await denied.callTool({ name: "spawn_subtasks", arguments: {} });
    expect(result.structuredContent).toEqual({
      ok: false,
      error: "unauthorized",
      tool: "spawn_subtasks",
      reason: "bad token",
    });

    const allowed = await httpClient({ checkToken }, "task-token");
    const ok = await allowed.callTool({ name: "spawn_subtasks", arguments: {} });
    expect(ok.structuredContent).toMatchObject({ error: "not_implemented" });
    expect(seen).toEqual(["wrong", "task-token"]);
  });

  it("uses the token given to the stdio server for every call", async () => {
    const client = await stdioClient({ checkToken: onlySecret, token: "task-token" });
    const result = await client.callTool({ name: "cg.refs", arguments: {} });
    expect(result.structuredContent).toMatchObject({ error: "not_implemented" });

    const denied = await stdioClient({ checkToken: onlySecret, token: undefined });
    const no = await denied.callTool({ name: "cg.refs", arguments: {} });
    expect(no.structuredContent).toMatchObject({ error: "unauthorized" });
  });

  it.each([
    ["{ ok: 1 }", { ok: 1 }],
    ['{ ok: "false" }', { ok: "false" }],
    ["{}", {}],
    ["undefined", undefined],
    ["null", null],
  ])("refuses the call when the check answers %s", async (_label, answer) => {
    let ran = false;
    const registry = new YardToolRegistry().register("report_status", () => {
      ran = true;
      return { ok: true };
    });
    const checkToken = (() => answer) as unknown as TokenCheck;
    const client = await httpClient({ registry, checkToken }, "t");
    const result = await client.callTool({ name: "report_status", arguments: {} });
    expect(result.structuredContent).toEqual({
      ok: false,
      error: "unauthorized",
      tool: "report_status",
      reason: "token check failed",
    });
    expect(ran).toBe(false);
  });

  it("does not let a handler run when the check says no", async () => {
    let ran = false;
    const registry = new YardToolRegistry().register("message_parent", () => {
      ran = true;
      return { ok: true };
    });
    const client = await httpClient({ registry, checkToken: onlySecret });
    await client.callTool({ name: "message_parent", arguments: {} });
    expect(ran).toBe(false);
  });
});

describe("defaults", () => {
  it("refuses every HTTP tool call when no token check is configured", async () => {
    const registry = new YardToolRegistry().register("report_status", () => ({ ok: true }));
    const client = await httpClient({ registry }, "any-token");
    const result = await client.callTool({ name: "report_status", arguments: {} });
    expect(result.structuredContent).toEqual({
      ok: false,
      error: "unauthorized",
      tool: "report_status",
      reason: "token check not configured",
    });
  });

  it("refuses an HTTP call from a handler made with no options at all", async () => {
    const handler = createYardMcpFetchHandler();
    const client = new Client({ name: "test", version: "0" });
    await client.connect(
      new StreamableHTTPClientTransport(new URL("http://yardd.test/mcp"), {
        fetch: (url, init) => handler(new Request(url, init)),
      }),
    );
    open.push(() => client.close());
    const result = await client.callTool({ name: "spawn_subtasks", arguments: {} });
    expect(result.structuredContent).toMatchObject({
      error: "unauthorized",
      reason: "token check not configured",
    });
  });

  it("lets stdio calls through with no token check, for the spawning process", async () => {
    const client = await stdioClient();
    const result = await client.callTool({ name: "spawn_subtasks", arguments: {} });
    expect(result.structuredContent).toMatchObject({ error: "not_implemented" });
  });
});

describe("HTTP handler", () => {
  it("answers GET with 405 because the server is stateless", async () => {
    const response = await createYardMcpFetchHandler()(new Request("http://yardd.test/mcp"));
    expect(response.status).toBe(405);
    expect(response.headers.get("allow")).toBe("POST");
  });
});

describe("YardToolRegistry", () => {
  it("only takes catalogue names, once each", () => {
    const registry = new YardToolRegistry().register("cg.owners", () => ({}));
    expect(registry.has("cg.owners")).toBe(true);
    expect(() => registry.register("cg.owners", () => ({}))).toThrow(/already has a handler/);
    expect(() => registry.register("not_a_tool", () => ({}))).toThrow(/unknown yard-mcp tool/);
  });
});

describe("malformed input", () => {
  /** Raw stdio: write lines, read reply lines. */
  async function rawStdio() {
    const toServer = new PassThrough();
    const toClient = new PassThrough();
    const server = await serveYardMcpStdio({ ...quiet, stdin: toServer, stdout: toClient });
    open.push(() => server.close());
    // Plain JSON.parse per line: the SDK's reader rejects `id: null`, which a
    // parse-error reply has to carry.
    const replies: Array<Record<string, unknown>> = [];
    let pending = "";
    toClient.on("data", (chunk: Buffer) => {
      pending += chunk.toString("utf8");
      let index = pending.indexOf("\n");
      while (index !== -1) {
        replies.push(JSON.parse(pending.slice(0, index)));
        pending = pending.slice(index + 1);
        index = pending.indexOf("\n");
      }
    });
    const send = async (line: string) => {
      const before = replies.length;
      toServer.write(`${line}\n`);
      for (let i = 0; i < 50 && replies.length === before; i++) {
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
      return replies.at(-1) as { id: unknown; error?: { code: number; message: string } };
    };
    await send(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 0,
        method: "initialize",
        params: {
          protocolVersion: "2025-06-18",
          capabilities: {},
          clientInfo: { name: "raw", version: "0" },
        },
      }),
    );
    toServer.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);
    return send;
  }

  it("answers badly typed tools/call params with -32602, not -32603", async () => {
    const send = await rawStdio();
    const numeric = await send(
      JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: 5 } }),
    );
    expect(numeric.error?.code).toBe(-32602);
    const stringArgs = await send(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: "ask_user", arguments: "oops" },
      }),
    );
    expect(stringArgs.error?.code).toBe(-32602);
  });

  it("answers a line that is not JSON with a -32700 parse error on stdio", async () => {
    const send = await rawStdio();
    const reply = await send("{not json");
    expect(reply).toEqual({
      jsonrpc: "2.0",
      id: null,
      error: { code: -32700, message: "Parse error" },
    });
  });

  it("answers JSON that is not JSON-RPC with -32600 on stdio", async () => {
    const send = await rawStdio();
    const reply = await send(JSON.stringify({ hello: "world" }));
    expect(reply.error?.code).toBe(-32600);
  });

  it("does not echo a very long unknown tool name in full", async () => {
    const client = await stdioClient();
    const long = "x".repeat(5000);
    const error = await client.callTool({ name: long, arguments: {} }).catch((e: Error) => e);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message.length).toBeLessThan(200);
    expect((error as Error).message).toContain(`${"x".repeat(64)}…`);
  });
});
