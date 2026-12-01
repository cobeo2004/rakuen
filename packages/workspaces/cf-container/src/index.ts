import { UnimplementedWorkspaceProvider } from "@rakuen/core";

/** Cloudflare Containers (`linux/amd64` `yard-ws-headless`) reached only through the task's Durable Object. */
export class CfContainerWorkspaceProvider extends UnimplementedWorkspaceProvider {
  readonly id = "cf-container";
}
