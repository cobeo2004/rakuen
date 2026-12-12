# Workspaces

`WorkspaceProvider` is the port. cua, Cloudflare Containers, and E2B still throw. Docker implements `create`, `exec`, `writeFile`, `readFile`, `destroy`, and `openPty`, and throws `NotImplementedError` on `snapshot`, `screenshot`, and `record`.

| Package                            | `id`           | Intended runtime                                                                                                                                          |
| ---------------------------------- | -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/workspaces/docker`       | `docker`       | Headless container through the `docker` CLI. `openPty` runs `docker exec -it -u yard`. No container bound: in-process echo PTY when `fallback: "memory"`. |
| `packages/workspaces/cua`          | `cua`          | cua local runtime, Docker + gVisor. Desktop image `ghcr.io/trycua/linux:24.04` for `needs_gui`.                                                           |
| `packages/workspaces/cf-container` | `cf-container` | Cloudflare Containers, `linux/amd64` headless image.                                                                                                      |
| `packages/workspaces/e2b`          | `e2b`          | E2B Embed, later, when the host has `/dev/kvm`. Not the MVP default.                                                                                      |

`openPty(taskId, { cols, rows })` is the interactive shell. The Docker argv always passes `-u yard`. `root` and `0` are rejected. A host helper, `bin/pty-bridge.py`, allocates the pty and forwards resize. yardd uses `fallback: "memory"` unless `YARDD_PTY=docker`. cua's `openPty` is still unimplemented.

## Docker provider (B-11)

`DockerWorkspaceProvider` drives the `docker` CLI, the same way the PTY does, rather than dockerode (see the 12 Dec note on ADR 0005). The CLI keeps the package free of a new dependency and every call is a plain argv that the unit tests check without a daemon.

- `create(spec)` runs `docker run -d --init` with `--user yard`, `--workdir /workspace`, `--security-opt no-new-privileges`, and labels `dev.rakuen.task` and `dev.rakuen.project` plus `spec.labels`. The container idles on `tail -f /dev/null`. A fixed setup command then creates the workdir and gives it to the workspace user, because Docker creates `--workdir` as root. The workspace id is the container name, `rakuen-ws-<task>-<8 hex>`.
- Image: `spec.image`, else the `image` option, else `yard-ws-headless`. That image does not exist until B-02, so set `image` (or `spec.image`) to a local image for now. The image needs `sh`, `tail`, `cat`, `mkdir`, `chown`, and the workspace user.
- Runtime: `runtime: "auto"` (default) reads `docker info --format '{{json .Runtimes}}'` once per provider, uses `--runtime runsc` when gVisor is listed and the daemon default otherwise, and logs `workspace-docker: runtime runsc (gVisor found)` or `workspace-docker: runtime default (runsc not installed)`. Any other value is passed to `--runtime` as given.
- No mounts at all. `createArgs` never adds `-v` or `--mount`, and `assertNoDockerSocket` throws if an argv ever binds `docker.sock`.
- `spec.env`: only the names go in the argv (`-e NAME`); the values reach the `docker` client through its own environment, so they never show in a process list or a log.
- `exec(id, command, args)` runs as the workspace user in the workdir. With `args` (even `[]`), `command` is the program and no shell is involved. Without `args`, `command` runs under `sh -c`. Output is buffered; there is no streaming exec yet.
- `writeFile` pipes the bytes to `cat` over stdin and creates parent folders; `readFile` returns `cat`'s stdout. Relative paths resolve against `/workspace`. Paths are passed as arguments, never spliced into a script.
- `destroy` runs `docker rm -f -v`. A container that is already gone is not an error.
- Every method refuses an id that does not start with `rakuen-ws-`, so the provider never touches another container. Root users (`root`, `0`, `0:0`, `root:*`) are rejected.
- `level: "desktop"` and a spec with `repoUrl` or `baseRef` are rejected for now: desktop is cua (B-32), and cloning needs a token path the control plane owns.
- `create` binds the container to the task, so `openPty(taskId)` opens a shell in it.

Tests: `test/workspace.test.ts` checks argv and behaviour against a scripted `docker`. `test/workspace.docker.test.ts` runs against a real daemon when `TEST_DOCKER_IMAGE` names a pulled image, for example `TEST_DOCKER_IMAGE=alpine:3.20 pnpm test`. It uses uid `1000:1000` (override with `TEST_DOCKER_USER`) because stock images have no `yard` user. CI does not set the variable, so that suite skips there.

yardd does not call `create` yet; that wiring comes with the scheduler and `yard run` (B-10, B-13).

## Image

The `yard-ws` image is not in the repo yet (backlog B-02). Sub-workers are meant to inherit the parent's level and may downgrade to a worktree. That rule is not implemented.

ADR 0005 is the decision. ADR 0004 is the host: native Linux, always on.
