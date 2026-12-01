import { UnimplementedWorkspaceProvider } from "@rakuen/core";

/** cua local runtime (Docker + gVisor). Desktop tasks use `ghcr.io/trycua/linux:24.04`. This is the primary WorkspaceProvider. */
export class CuaWorkspaceProvider extends UnimplementedWorkspaceProvider {
  readonly id = "cua";
}
