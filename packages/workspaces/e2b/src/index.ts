import { UnimplementedWorkspaceProvider } from "@rakuen/core";

/** Runner-up hard isolation: E2B Embed (Firecracker) for untrusted or long-lived work when the host has `/dev/kvm`. */
export class E2bWorkspaceProvider extends UnimplementedWorkspaceProvider {
  readonly id = "e2b";
}
