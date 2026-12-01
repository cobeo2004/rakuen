# ADR 0004: The host is native Linux and always on

## Status

Accepted — 1 Dec 2026

## Context

§14 asked which machine this runs on, and whether that machine stays up. Those answers decide whether gVisor and KVM exist, and whether "the laptop is closed" has to be designed in the first month.

cua's macOS pieces (Lume, the Cua Spaces app, macOS VMs) need Apple Silicon and macOS 26. Windows with WSL2 drops gVisor, and KVM only works there with nested virtualization. A host that sleeps forces either a VPS or the Cloudflare target forward into the MVP.

## Decision

The host is native Linux, and it is always on.

- Not a Mac. No Lume, no Cua Spaces app, no macOS guests. Desktop evidence is a Linux desktop inside a container.
- Not Windows-on-the-metal and not "develop on WSL2" as the supported host. The runtime assumptions in §9.3 for native Linux apply: Docker, gVisor `runsc` where we install it, and KVM when the hardware has it.
- The machine stays up. A Linux VPS is not required to cover the powered-off case. Cloudflare remains a second deployment target (ADR 0007), not a workaround for a laptop lid.

The distro and CPU architecture are not pinned here beyond "native Linux". Ubuntu 24.04-class x86_64 is the shape the workspace image and the docs assume. `yard-ws` is built for `linux/amd64`, and for arm64 as well if a host is ARM.

## Consequences

- Sandbox isolation can be gVisor, with runc as the fallback, and QEMU or Firecracker later where `/dev/kvm` exists.
- Phase 0 spikes (cua sandbox, one headless turn per CLI) run on this host, not in a throwaway VM we will abandon.
- "Runs while the PC is off" is the Cloudflare hybrid runner, not a second always-on box we have to buy for the MVP.
