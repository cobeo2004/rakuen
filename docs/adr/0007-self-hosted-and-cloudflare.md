# ADR 0007: Self-hosted and Cloudflare, one Postgres, a hybrid runner for desktops

## Status

Accepted — 1 Dec 2026

## Context

The yard has to run on the always-on Linux host (ADR 0004) and also as a Cloudflare deployment: Workers, Durable Objects, and Containers. §14 asked whether the Cloudflare target should use a managed Postgres (Neon or Supabase via Hyperdrive) or the self-hosted database through a tunnel. A second database means a second place for notes, the task tree, and evidence metadata to drift. D1 would mean a second SQL dialect, which ADR 0002 already rejects as the primary store.

Cloudflare Containers are microVMs. They can run the headless `yard-ws` image. They cannot host KVM guests, gVisor-in-Docker, or a full desktop VM. GUI, GPU, and LAN work has to run on the Linux host even when the control plane is on Cloudflare.

## Decision

Two deployment targets, plus a hybrid for desktop tasks.

1. **Self-hosted.** `docker-compose.yml` on the Linux host: Postgres, `yardd`, and `web`. This is the MVP runtime.
2. **Cloudflare.** `apps/yard-cf` (Phase 2) is a Workers API plus Durable Objects plus Containers for headless workers. The relational store is the same self-hosted Postgres. Workers reach it through a Cloudflare Tunnel. We do not stand up Neon, Supabase, or D1 for this. Hyperdrive may sit in front of that tunnelled Postgres as a connection pool; it is not a different database.
3. **Hybrid local runner.** The host runs a `yard-runner` that dials out to Cloudflare with an org API key. It needs no inbound port. It advertises what it can do (`gui`, `kvm`, `gpu`, `harnesses`). The task's Durable Object places headless work on a Cloudflare Container and places `needs_gui`, VM, GPU, or LAN work on the runner, which uses the cua `WorkspaceProvider`. Evidence is uploaded either way.

The ports in `packages/core` are how these stay one codebase. See the portability table in the plan (§11): `Store`, `Bus`, `WorkspaceProvider`, `ArtifactStore`, `AuthPolicy`. Hot per-task state on Cloudflare is a Durable Object; on the host it is Postgres rows. That split is intentional and does not change the ports above.

R2 (or S3/MinIO on the host) holds evidence blobs. The artifact URI is what the pull request embeds.

## Consequences

- Phase 2 can start the Cloudflare port without a data migration.
- The tunnel is a production dependency of the Cloudflare target. The self-hosted compose stack does not need it.
- Desktop tasks never pretend to run inside a Cloudflare Container. The runner is the desktop path.
- Container images for Cloudflare are `linux/amd64`.
- A Worker binding or a tunnel credential is a deploy secret, not something that goes in `.env.example` or in a workspace container.
