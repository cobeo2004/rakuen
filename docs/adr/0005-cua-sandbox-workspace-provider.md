# ADR 0005: cua's local runtime behind WorkspaceProvider

## Status

Accepted — 1 Dec 2026

## Context

Each task needs a workspace: a git worktree at the cheap end, a container for an untrusted or tooled run, and a desktop when the task has to click the product and bring back evidence. box-yard used Upstash Box for the remote case. That hosted product is not what we are building on. Cua's hosted cloud ended on 18 Oct 2026, so whatever we pick, we run it.

cua's local runtime is Docker or Podman plus gVisor, with a TypeScript SDK, screenshots, a desktop image (`ghcr.io/trycua/linux:24.04`, which ships cua-spacesd), and an Agent Client Protocol runner for Claude Code, Codex, Gemini CLI, and OpenCode. Cursor is the harness it does not cover. The SDK is MIT. cua-spacesd, which we need for streaming and `record_screen`, is FSL-1.1-MIT: fine to use and to self-host, not fine to sell as a competing hosted service.

E2B Embed is the closest open-source match to Upstash Box (Firecracker, egress allow-lists, pause/resume) and is the runner-up. It needs KVM and a heavier stack. Plain Docker plus gVisor, driven by dockerode, does the headless job with less magic and is the fallback if the cua SDK churns.

## Decision

The sandbox is cua's local runtime (Docker + gVisor) behind our own `WorkspaceProvider`.

- Primary provider: `packages/workspaces/cua`, image family `yard-ws` built `FROM ghcr.io/trycua/linux:24.04` for desktop tasks, and a headless variant for everything else.
- Fallback on the same image: `packages/workspaces/docker` (dockerode, `runsc` when it is installed, runc otherwise). The workspace container does not get the Docker socket.
- E2B Embed stays a second provider (`packages/workspaces/e2b`) for untrusted or long-lived work once the host's KVM story is confirmed. It is not the MVP default.
- A git worktree inside the parent sandbox is the cheap downgrade for a sub-worker. Sub-workers inherit the parent's level unless they downgrade.

Evidence capture uses this provider: `screenshot`, ffmpeg `x11grab` as the portable recording path, and cua-spacesd `record_screen` where it is available. Those blobs go to the `ArtifactStore` and into the pull request.

## Consequences

- We link against MIT code. We do not vendor cua-perception (AGPL) and we do not use `cuabot`.
- If cua's SDK breaks, headless tasks still run on the Docker provider. Desktop evidence is the part that would stall.
- Selling a hosted desktop product on top of cua-spacesd is out of scope. Self-hosting it is in scope.
- The Phase 0 spike on the Linux host (`cua sb create linux`, a screenshot, `runsc` if present) is what tells us whether the fallback is already required.

## Note — 12 Dec 2026

The Docker fallback (B-11, `packages/workspaces/docker`) drives the `docker` CLI instead of dockerode. The rest of this decision stands: `runsc` when the daemon lists it, runc otherwise, and no Docker socket in the workspace container. Why: the provider's PTY already shells out to `docker exec`, so the CLI keeps one way of talking to Docker and adds no new dependency, and every call is a plain argv that unit tests check without a daemon. Details are in [workspaces](../areas/workspaces.md#docker-provider-b-11).
