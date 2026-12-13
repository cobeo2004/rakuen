import { toolByName, type YardTool } from "./catalogue.js";

/** Which MCP transport a call arrived on. */
export type YardTransport = "stdio" | "http";

export interface ToolCallContext {
  tool: YardTool;
  /** Per-task token presented by the caller, if any. B-31 decides what it means. */
  token: string | undefined;
  transport: YardTransport;
}

export type ToolHandler = (
  args: Record<string, unknown>,
  context: ToolCallContext,
) => unknown | Promise<unknown>;

/**
 * Handlers for catalogue tools. The transport looks handlers up here, so a
 * new handler is a `register` call and never an edit to the transport.
 */
export class YardToolRegistry {
  readonly #handlers = new Map<string, ToolHandler>();

  register(name: string, handler: ToolHandler): this {
    if (!toolByName(name)) {
      throw new Error(`unknown yard-mcp tool: ${name}`);
    }
    if (this.#handlers.has(name)) {
      throw new Error(`yard-mcp tool already has a handler: ${name}`);
    }
    this.#handlers.set(name, handler);
    return this;
  }

  handlerFor(name: string): ToolHandler | undefined {
    return this.#handlers.get(name);
  }

  has(name: string): boolean {
    return this.#handlers.has(name);
  }
}
