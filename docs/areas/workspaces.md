# Workspaces

`WorkspaceProvider` is the port. Four packages extend `UnimplementedWorkspaceProvider` and throw on every method. Nothing talks to Docker or cua yet.

| Package                            | `id`           | Intended runtime                                                                                       |
| ---------------------------------- | -------------- | ------------------------------------------------------------------------------------------------------ |
| `packages/workspaces/docker`       | `docker`       | dockerode on `yard-ws-headless`. `runsc` when it is installed, otherwise runc. Fallback if cua breaks. |
| `packages/workspaces/cua`          | `cua`          | cua local runtime, Docker + gVisor. Desktop image `ghcr.io/trycua/linux:24.04` for `needs_gui`.        |
| `packages/workspaces/cf-container` | `cf-container` | Cloudflare Containers, `linux/amd64` headless image.                                                   |
| `packages/workspaces/e2b`          | `e2b`          | E2B Embed, later, when the host has `/dev/kvm`. Not the MVP default.                                   |

The `yard-ws` image is not in the repo yet (backlog B-02). Sub-workers are meant to inherit the parent's level and may downgrade to a worktree. That rule is not implemented.

ADR 0005 is the decision. ADR 0004 is the host: native Linux, always on.
