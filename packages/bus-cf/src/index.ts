import { UnimplementedBus } from "@rakuen/core";

/** Durable Object WebSocket/SSE fan-out plus Cloudflare Queues for cross-object work. */
export class CfBus extends UnimplementedBus {
  readonly id = "cf";
}
