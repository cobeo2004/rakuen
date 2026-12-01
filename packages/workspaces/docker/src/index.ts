import { UnimplementedWorkspaceProvider } from "@rakuen/core";

/** Plain dockerode on `yard-ws-headless`. Uses gVisor `runsc` when that runtime is installed, otherwise runc. Fallback if the cua SDK breaks. */
export class DockerWorkspaceProvider extends UnimplementedWorkspaceProvider {
  readonly id = "docker";
}
