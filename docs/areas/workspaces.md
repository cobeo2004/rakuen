# Workspaces

`WorkspaceProvider` is the port. cua, Cloudflare Containers, and E2B still throw. Docker implements `openPty` and throws on the other methods.

| Package                            | `id`           | Intended runtime                                                                                             |
| ---------------------------------- | -------------- | ------------------------------------------------------------------------------------------------------------ |
| `packages/workspaces/docker`       | `docker`       | `openPty` runs `docker exec -it -u yard`. No container bound: in-process echo PTY when `fallback: "memory"`. |
| `packages/workspaces/cua`          | `cua`          | cua local runtime, Docker + gVisor. Desktop image `ghcr.io/trycua/linux:24.04` for `needs_gui`.              |
| `packages/workspaces/cf-container` | `cf-container` | Cloudflare Containers, `linux/amd64` headless image.                                                         |
| `packages/workspaces/e2b`          | `e2b`          | E2B Embed, later, when the host has `/dev/kvm`. Not the MVP default.                                         |

`openPty(taskId, { cols, rows })` is the interactive shell. The Docker argv always passes `-u yard`. `root` and `0` are rejected. A host helper, `bin/pty-bridge.py`, allocates the pty and forwards resize. yardd uses `fallback: "memory"` unless `YARDD_PTY=docker`. cua's `openPty` is still unimplemented.

The `yard-ws` image is not in the repo yet (backlog B-02). Sub-workers are meant to inherit the parent's level and may downgrade to a worktree. That rule is not implemented.

ADR 0005 is the decision. ADR 0004 is the host: native Linux, always on.
