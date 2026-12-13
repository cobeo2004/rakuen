import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { createYardMcpServer, type YardMcpServerOptions } from "./server.js";

/**
 * Streamable HTTP in stateless mode: each POST gets its own server and
 * transport, so the handler works the same behind Node (Hono) and on
 * Cloudflare later. GET and DELETE are not used without sessions.
 *
 * With no `checkToken`, every tool call is refused ("token check not
 * configured"). Pass the real check (B-31) before mounting it anywhere.
 */
export function createYardMcpFetchHandler(
  options: YardMcpServerOptions = {},
): (request: Request) => Promise<Response> {
  return async (request) => {
    if (request.method !== "POST") {
      return Response.json(
        { jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed." }, id: null },
        { status: 405, headers: { allow: "POST" } },
      );
    }
    const server = createYardMcpServer({ ...options, transport: "http" });
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    await server.connect(transport);
    try {
      return await transport.handleRequest(request);
    } finally {
      await transport.close();
      await server.close();
    }
  };
}
