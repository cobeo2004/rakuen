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

**Create.** `create(spec)` runs `docker run -d --init --pull never` and idles the container on `--entrypoint tail` with `-f /dev/null`. The workspace id is the container name, `rakuen-ws-<task>-<8 hex>`. Labels are `dev.rakuen.provider=docker`, `dev.rakuen.task`, `dev.rakuen.project`, plus `spec.labels`.

- Hardening on every container: `--user yard` (non-root), `--workdir /workspace`, `--security-opt no-new-privileges`, `--cap-drop ALL --cap-add CHOWN`, `--network none`, `--pids-limit 512`, and no mounts at all. `--memory` and `--cpus` are added when those options are set; there is no default yet. `assertNoDockerSocket` throws if an argv ever binds `docker.sock` (in any `-v`, `--volume`, or `--mount` form) or asks for `--privileged`.
- Network: `none` by default, so a workspace cannot reach anything. A harness that calls a model API needs a network, so `yard run --network <name>` (B-13) sets it to a named Docker network. `host` and `container:*` are refused.
- After `docker run`, a fixed setup command (as uid 0) creates the workdir and gives it to the workspace user, because Docker creates `--workdir` as root. Then `id -u` runs as the workspace user, and `create` fails if the image maps that user to uid 0.
- If `docker run`, setup, or the uid check fails, `create` runs `docker rm -f -v` on the container (`docker run` can create a container and then fail to start it, for example on an unknown user). It skips that on a name conflict, which means the container is someone else's.
- One workspace per task: a second `create` for a task that still has a workspace on this provider is refused, including two creates that run at the same time (the task is reserved before the first `docker` call).
- Image: `spec.image`, else the `image` option, else `yard-ws-headless`. That image does not exist until B-02, so set `image` to a local image for now. The image needs `sh`, `tail`, `cat`, `mkdir`, `chown`, `id`, and the workspace user. Images are never pulled, and a string that is not an image reference (a leading `-`, spaces, upper case) is refused.
- Root users (`root`, or any all-zero uid such as `0` or `000`), the root group (`yard:0`, `yard:root`), and anything that is not a plain `user[:group]` are refused.

**Runtime.** `runtime: "auto"` (default) reads `docker info --format '{{json .Runtimes}}'` once per provider and uses `--runtime runsc` when gVisor is listed, logging `workspace-docker: runtime runsc (gVisor found)`. Otherwise it uses the daemon default and warns `workspace-docker: runtime default, without gVisor (runsc not installed)` (or `could not read docker info runtimes`). `runtime: "require-runsc"` refuses to create a container without gVisor. Any other value is passed to `--runtime` as given.

**Env.** `spec.env` goes to `docker run --env-file /dev/stdin` as `NAME=value` lines. Values stay out of the argv, the process list, and logs, and never enter the `docker` client's own environment (where `DOCKER_HOST`, `HOME`, or `PATH` would change which daemon, config, or binary is used). The runner gives `docker` a real pipe for this (`sh -c 'cat | exec docker ...'`), because Node's stdin socket cannot be opened through `/dev/stdin`. `DOCKER_*` names, invalid names, and values with a newline, carriage return, or NUL are refused. Docker's env-file reader fails on a line over 64 KiB (`bufio.Scanner: token too long`), so a single `NAME=value` that large makes `create` fail.

The values are not secret from the host: anyone who can run `docker inspect` on the container sees them in `.Config.Env`, as with any container env.

Token hygiene (AGENTS.md hard rule 6). The provider does not decide what goes in `spec.env`. The control plane builds it, and the `cli-base` adapter's env allowlist decides what reaches a harness process. As a backstop, the provider refuses names that look like an outward token: `GH_`, `GITHUB_`, `SLACK_`, or `LINEAR_` names that end in a token, key, secret, or PAT word. That check is by name only, so it does not replace the control plane's rule.

**Exec and files.** `exec(id, command, args)` runs as the workspace user in the workdir. With `args` (even `[]`), `command` is the program and no shell is involved. Without `args`, `command` runs under `sh -c`. Output is buffered and capped at 16 MiB per call (`maxOutputBytes`); past that the call is killed and fails with `DockerOutputLimitError`. There is no timeout yet. `writeFile` pipes the bytes to `cat` over stdin and creates parent folders; `readFile` returns `cat`'s stdout. Relative paths resolve against `/workspace`. Paths are passed as arguments, never spliced into a script.

**Known workspaces only.** `exec`, `writeFile`, and `readFile` act only on a workspace this provider created, or one passed to `adopt(id, projectId)` (for a provider that restarted). `adopt` checks the container's `dev.rakuen.provider=docker` label, refuses a container labelled for another project, and refuses one whose task already has a different live workspace on this provider. `destroy` runs `docker rm -f -v` on a known workspace, ignores an unknown id, and treats a container that is already gone as destroyed. Every method also refuses an id that does not start with `rakuen-ws-`.

**Other.** `level: "desktop"` and a spec with `repoUrl` or `baseRef` are rejected for now: desktop is cua (B-32), and cloning needs a token path the control plane owns. `create` binds the container to the task, so `openPty(taskId)` opens a shell in it, as the workspace user in the workdir.

Tests: `test/workspace.test.ts` checks argv and behaviour against a scripted `docker`. `test/workspace.docker.test.ts` runs against a real daemon when `TEST_DOCKER_IMAGE` names a pulled image, for example `TEST_DOCKER_IMAGE=alpine:3.20 pnpm test`. It uses uid `1000:1000` (override with `TEST_DOCKER_USER`) because stock images have no `yard` user. CI does not set the variable, so that suite skips there.

**Owner label and forced cleanup.** Every container carries `dev.rakuen.owner`, `<hostname>:<pid>` of the process that made it (the `owner` option overrides). `forceCleanupSync()` is the blocking last resort for a forced exit: it SIGKILLs every `spawnExec` process group and every in-flight `docker` call, then runs `docker rm -f -v` with a short timeout on each container the provider made or is still making. Each blocking call goes through `runDockerDetachedSync`, which starts `docker` in a new process group (`spawnSync` cannot), so a Ctrl-C at the terminal does not reach it. A container that a killed `docker run` manages to create after that keeps its owner label; sweeping containers of dead owners is a follow-up.

**Process groups.** `createDockerRunner` spawns each `docker` call (and the `sh -c 'cat | exec docker …'` pipe) detached, in its own process group, so a Ctrl-C at the terminal reaches the caller and not a `docker run` or `docker rm` in flight; the caller decides how to stop and still cleans up. The output cap kills the whole group.

**Streaming exec (B-13).** `spawnExec(id, command, args, { cwd, env, input })` starts a program as the workspace user and returns its stdout and stderr as streams, an `exited` promise with the program's own exit code, and `kill`. It is what a harness CLI runs through (`yard run --harness claude-code`). Argv is `docker exec [--env-file /dev/stdin] -u yard -w <cwd> <name> <command> <args…>`: always program plus arguments, never `sh -c`, and no `-i`. Env goes over stdin with the same name rules and the same `sh -c 'cat | exec docker …'` pipe as `create`, so values stay out of the argv and the client's environment. `cwd` must be absolute and defaults to the workdir. The default spawn puts that pipe in its own process group, so `kill` stops `cat` and the `docker exec` client together. The program inside the container can outlive the client (the timeouts follow-up), so callers destroy the workspace when the turn ends, as `yard run` does. `input` is written to the program's stdin through `docker exec -i`; with both `env` and `input`, the env file goes on its own pipe (fd 3, opened by docker as `/dev/fd/6`) so stdin stays free. There is no byte cap on the stream, because the caller reads as it goes; the CLI adapters' line reader caps a single line instead ([line cap](harness-adapters.md#spawner-seam)). The `execSpawn` option replaces the spawn in tests.

`yard run` (B-13) is the first caller of `create`; yardd's own process does not call it yet.

## Image

The `yard-ws` image is not in the repo yet (backlog B-02). Sub-workers are meant to inherit the parent's level and may downgrade to a worktree. That rule is not implemented.

ADR 0005 is the decision. ADR 0004 is the host: native Linux, always on.
