# MVP backlog

GitHub issue creation is not available to the token on this repo (`403 Resource not accessible by integration` for labels, milestones, and issues). This file is that backlog. Each entry is one pull request. File them in order, then replace the dependency ids below with the GitHub issue numbers.

Where the plan's §4–§6 disagree with §0.1 and §7–§14, follow §0.1 and §7–§14. ADRs 0001–0008 are in the tree.

## Milestones

| Milestone                     | What it covers                                                                                                                                                             |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Phase 0: setup                | Spikes, the `yard-ws` image, the conformance suite, dashboard design, docs wiki gate follow-ups. The monorepo, Compose, CI, ADRs, and the wiki landed in the bootstrap PR. |
| MVP W1: core + Claude Code    | Schema, store, bus, scheduler, Docker workspace, Claude Code adapter, `yard run`.                                                                                          |
| MVP W2: yard-mcp + Captain    | MCP transport, orchestration tools, memory, code graph, read-only Captain, GitHub PR out.                                                                                  |
| MVP W3: Codex/Gemini/OpenCode | Shared stream-json base, three adapters, optional cua ACP spike.                                                                                                           |
| MVP W4: Cursor CLI + auth     | Cursor adapter, better-auth (OAuth, orgs, 2FA, API keys), per-task tokens.                                                                                                 |
| MVP W5: evidence              | cua desktop provider, screenshot, recording, test logs, evidence section on the PR, dashboard screens, MVP acceptance.                                                     |

## Labels

| Label           | Use                                                                                  |
| --------------- | ------------------------------------------------------------------------------------ |
| `lane:platform` | Control plane, schema, auth, yard-mcp, GitHub PR out.                                |
| `lane:runtime`  | Harness adapters, workspace image, Docker and cua providers, evidence capture.       |
| `lane:qa`       | Conformance suite and the MVP acceptance scenario.                                   |
| `lane:design`   | Dashboard design.                                                                    |
| `lane:research` | Spikes that end in a note, not a feature.                                            |
| `type:spike`    | Time-boxed investigation. Pair with a lane label.                                    |
| `type:adr`      | A decision record. D1–D7 are already accepted; use this when a later PR changes one. |

---

## Phase 0: setup

### B-01 — Spike: cua local sandbox on the Linux host

- **Milestone:** Phase 0: setup
- **Labels:** `lane:research`, `type:spike`
- **Dependencies:** none

**Goal.** Prove the sandbox from ADR 0005 on the always-on native Linux host before we build `yard-ws` on top of it.

**Acceptance criteria**

- [ ] A note in `docs/spikes/cua-host.md` records `docker run hello-world`, whether `docker run --runtime=runsc` works, and whether `/dev/kvm` exists.
- [ ] `cua runtime doctor` output is in the note.
- [ ] `cua sb create linux` (or the current equivalent) and a screenshot succeed, and the screenshot is attached to the PR.
- [ ] The note says whether the plain Docker fallback is already required.

### B-02 — Build the `yard-ws` and `yard-ws-headless` images

- **Milestone:** Phase 0: setup
- **Labels:** `lane:runtime`
- **Dependencies:** B-01

**Goal.** One image family for every harness. Desktop tasks use the full image. Headless tasks use the variant without a desktop.

**Acceptance criteria**

- [ ] `images/yard-ws` builds `FROM ghcr.io/trycua/linux:24.04` for `linux/amd64`.
- [ ] A headless target or sibling Dockerfile has no desktop stack.
- [ ] The image contains git, `gh`, Node, Python, and ffmpeg.
- [ ] All five harness CLIs are on `PATH`, or the Dockerfile comment and the PR say which CLI cannot be installed until a key is present at build time.
- [ ] `docker run --rm <image> <cli> --version` (or the CLI's version flag) is shown for each CLI that installed.

### B-03 — Spike: one headless turn per CLI inside `yard-ws`

- **Milestone:** Phase 0: setup
- **Labels:** `lane:research`, `type:spike`
- **Dependencies:** B-02

**Goal.** Record the real argv and the JSON event shape of one scripted headless turn for each of the five CLIs, plus the fake harness, so the adapters are not guessing flags.

**Acceptance criteria**

- [ ] `docs/spikes/headless-turns/` has one redacted stream sample per harness and the argv that produced it.
- [ ] Claude uses `claude -p` with a session id. Codex uses `codex exec`. Gemini uses `gemini -p --output-format stream-json`. OpenCode uses its `run` or server mode. Cursor uses `cursor-agent -p --output-format stream-json`.
- [ ] A missing key or a changed flag is written down as a failure, not replaced with a guessed command.
- [ ] The fake harness sample is included so the shapes can be compared.

### B-04 — Spike: box-yard demo, patterns worth lifting

- **Milestone:** Phase 0: setup
- **Labels:** `lane:research`, `type:spike`
- **Dependencies:** none

**Goal.** Run box-yard's demo far enough to confirm the wake rules, `spawn_subtasks`, and the event log before we reimplement them. ADR 0001 says we borrow patterns and keep the MIT notice if we copy code.

**Acceptance criteria**

- [ ] `docs/spikes/box-yard.md` lists what we will copy as ideas (read-only Captain, wake rules, notes retro, seq-numbered log, WIP ref) and what we will not (SQLite, Upstash Box, Mac-only runners).
- [ ] Any file later copied verbatim is called out so the MIT copyright notice can travel with it. This spike does not have to copy code.

### B-05 — Adapter conformance suite

- **Milestone:** Phase 0: setup
- **Labels:** `lane:qa`
- **Dependencies:** B-02, B-03

**Goal.** One suite every `HarnessAdapter` has to pass. The fake adapter passes it in CI. Real CLIs pass it inside `yard-ws`, and skip the live process when the API key is absent.

**Acceptance criteria**

- [x] Cases: start, resume, MCP server names visible on the turn, a scripted `spawn_subtasks` round-trip, usage reported, empty output fails, a non-zero CLI exit fails, interrupt.
- [x] `pnpm test` (or a named `test:conformance` script) runs the fake adapter through those cases.
- [ ] A second entry runs the same cases inside `yard-ws` and is documented. It skips a harness whose key is unset.
- [x] Adding an adapter is a registration, not a copy of the suite.

**Status.** Partly landed as `packages/adapters/conformance` (`@rakuen/adapter-conformance`, issue #6). The fake, Claude Code on fixture streams, and the stream-json base pass it in `pnpm test` and `pnpm test:conformance`. The suite takes a whole-registration `skip` reason for a live entry. Still open: the live entry inside `yard-ws`, which waits on the image (B-02) and real-harness conformance on a self-hosted runner (B-43), where live credentials follow the [auth design](harnesses/auth.md). See [harness adapters](areas/harness-adapters.md#conformance-suite).

### B-06 — Dashboard design

- **Milestone:** Phase 0: setup
- **Labels:** `lane:design`
- **Dependencies:** none

**Goal.** Design the web dashboard before anyone builds it: task tree, live transcript, evidence gallery, budgets.

**Acceptance criteria**

- [ ] `docs/design/dashboard.md` covers four states: empty project, running turn, question waiting on the user, pull request with evidence.
- [ ] It names which yardd data each state reads (task tree, event stream, evidence URIs, budgets).
- [ ] No production UI in this PR. `apps/web` can stay a placeholder.

### B-39 — Docs wiki gate follow-ups

- **Milestone:** Phase 0: setup
- **Labels:** `lane:platform`
- **Dependencies:** none

**Goal.** Keep the docs gate accurate once packages stop being stubs, and fail CI when a wiki link points at a missing file.

**Acceptance criteria**

- [ ] `docs/docs-map.json` covers every new app and package that has behaviour, and `scripts/check-docs.test.ts` still passes.
- [ ] A script checks relative links in `docs/` and `AGENTS.md` and fails when the target file is missing.
- [ ] That link check runs in CI. `AGENTS.md` says so in "Keeping docs up to date".

### B-44 — Research: subscription login flows and headless use per harness

- **Milestone:** Phase 0: setup
- **Labels:** `lane:research`, `type:spike`
- **GitHub:** [#45](https://github.com/cobeo2004/rakuen/issues/45)
- **Dependencies:** none

**Goal.** Give B-41, B-42, and B-43 verified login facts before those are built. The headless CLI matrix is already in [docs/harnesses/cli-matrix.md](harnesses/cli-matrix.md). This item is the rest of #45.

**Acceptance criteria**

- [ ] `docs/harnesses/auth.md` has, per harness and with official links plus the CLI version checked: the subscription login command, whether device-code or headless login works on a machine with no desktop, where credentials live on disk, whether a read-only mount still refreshes tokens, how `rakuen doctor` can check auth without a prompt, and the API-key fallback variable.
- [ ] The page says whether each vendor's terms allow subscription auth for automated runs on the user's own machine, and any quota that matters for nightly CI.
- [ ] Section 8 of the CLI matrix (unverified Cursor event schema and source-only env vars) is either confirmed or left marked unverified.

---

## MVP W1: core + Claude Code

### B-07 — Postgres schema and migrations

- **Milestone:** MVP W1: core + Claude Code
- **Labels:** `lane:platform`
- **Dependencies:** none
- **Status:** merged on main in PR #62 (`packages/store-pg`). Kysely, [ADR 0008](adr/0008-kysely-for-postgres.md).

**Goal.** Tables for `org`, `project`, `task` (the tree), `turn`, `event`, `evidence`, `note`, and `api_key`, migrated with Drizzle or Kysely against the compose Postgres.

**Acceptance criteria**

- [x] The PR records the Drizzle-or-Kysely choice.
- [x] `task` has `parent_id`, `depth`, and `root_id`.
- [x] `event` has a monotonic `seq` per task and a unique `(task_id, seq)`.
- [x] `pnpm` migration command applies cleanly on `docker compose up postgres`. The `vector` extension stays installed. An embedding column may wait for B-17. (Since PR #63, `CI / postgres pgvector` starts the compose `pgvector/pgvector:pg17` service, checks the `vector` extension, and runs `store.db.test.ts`, which applies the migrations twice on every run.)
- [x] `api_key` is either better-auth's table or a comment that says better-auth will own it in B-30, so we do not invent a second key store.

### B-08 — `store-pg` implements `Store`

- **Milestone:** MVP W1: core + Claude Code
- **Labels:** `lane:platform`
- **Dependencies:** B-07
- **Status:** merged on main in PR #62 (`packages/store-pg`) with B-07. `CI / postgres pgvector` runs `store.db.test.ts` against the compose Postgres 17 with `TEST_DATABASE_URL` set, and fails if no DB test passed.

**Goal.** `packages/store-pg` is the Postgres adapter for the `Store` port.

**Acceptance criteria**

- [x] `insertTask` / `getTask` / `listChildTasks` round-trip, including `parent_id` and `depth`.
- [x] `appendEvent` rejects a duplicate `(task_id, seq)`.
- [x] `listEvents(taskId, afterSeq)` returns only newer rows, in order.
- [x] The test runs against the compose Postgres, not an in-memory fake. (`CI / postgres pgvector` runs it on the compose `pgvector/pgvector:pg17` service.)

### B-09 — `bus-pg` with LISTEN/NOTIFY

- **Milestone:** MVP W1: core + Claude Code
- **Labels:** `lane:platform`
- **Dependencies:** B-07, B-08
- **Status:** merged on main in PR #62 (`packages/bus-pg`) with B-07/B-08. `bus.db.test.ts` runs in `CI / postgres pgvector` beside B-08's DB tests.

**Goal.** Publish a task event and wake subscribers. Replays are safe because consumers use `dedupeBySeq`.

**Acceptance criteria**

- [x] `publish` then `subscribe` delivers a `TaskEvent` filtered by `taskId` and by `rootId`.
- [x] A duplicate `seq` is not surfaced twice when the subscriber uses `dedupeBySeq`.
- [x] Unsubscribe stops delivery.
- [x] No new broker. Postgres is the bus.

### B-10 — Durable scheduler in `yardd`

- **Milestone:** MVP W1: core + Claude Code
- **Labels:** `lane:platform`
- **Dependencies:** B-08
- **Status:** merged on main in PR #65: `Store.claimNextTask`, `PgStore`'s `FOR UPDATE SKIP LOCKED` claim, `StoreScheduler` and `SchedulerWorker` in yardd, no new migration. `yard run` (B-13) claims through `SchedulerWorker` on its own in-process queue; the yardd process itself still starts no worker. A task left `running` by a crash is requeued by the B-50 lease. Its DB tests run in `CI / postgres pgvector` beside B-08's.

**Goal.** Replace `InMemoryScheduler` with a scheduler that claims queued tasks from Postgres and survives a process restart.

**Acceptance criteria**

- [x] A queued task becomes `running` when claimed.
- [x] Restarting `yardd` does not drop a queued row.
- [x] Two claims cannot take the same task.
- [x] Ordering is FIFO. The interface can grow a high/normal priority later without a schema break.
- [x] The in-memory class can stay for unit tests, but the process uses Postgres.

### B-11 — Docker workspace provider

- **Milestone:** MVP W1: core + Claude Code
- **Labels:** `lane:runtime`
- **Dependencies:** B-02

**Goal.** `packages/workspaces/docker` creates a container from `yard-ws-headless` through the `docker` CLI, execs a command, reads and writes a file, and destroys the container.

**Acceptance criteria**

- [x] `create`, `exec`, `writeFile`, `readFile`, and `destroy` pass against a local Docker daemon.
- [x] The provider uses `runsc` when that runtime exists, otherwise the default runtime, and logs which one it chose.
- [x] The workspace container does not mount the Docker socket.
- [x] `screenshot` and `record` fail with `NotImplementedError` on this provider. Desktop capture is B-32.

**Status.** Merged on main in PR #68 (issue #12). Uses the `docker` CLI instead of dockerode, and takes the image as a setting until B-02 builds `yard-ws-headless`. The daemon suite runs when `TEST_DOCKER_IMAGE` is set and skips in CI. The `runsc` branch is unit-tested only; no host with gVisor has run it yet. See [workspaces](areas/workspaces.md#docker-provider-b-11).

Follow-ups:

- Exec timeouts. Streaming exec landed with B-13 as `spawnExec`.
- When an exec passes the output cap, the provider kills the `docker exec` client, but the process inside the container may keep running. Fix it with the timeouts work (kill the process in the container too).
- Done in B-13: `yard run` passes `runtime: "require-runsc"` by default, so a host without gVisor refuses to run workspaces; `--runtime auto` is the local-dev opt-out. Whoever wires yardd's own worker must do the same.
- Default `memory` and `cpus` limits for workspaces (settings exist, no default yet).
- `snapshot` is still unimplemented.
- Run the daemon suite in CI (a `.github` change, needs Simon's approval).
- Run the `runsc` path on a host with gVisor.

### B-12 — Claude Code adapter

- **Milestone:** MVP W1: core + Claude Code
- **Labels:** `lane:runtime`
- **Dependencies:** B-03, B-05, B-11

**Goal.** `packages/adapters/claude` runs `claude -p --session-id` on the first turn and `--resume` after, and parses stream-json into `NormalizedEvent`.

**Acceptance criteria**

- [x] Capabilities stay manager-capable, matching `HARNESS_CAPABILITIES["claude-code"]`.
- [x] The conformance suite passes against a fixture stream in CI with no API key.
- [ ] A live turn inside `yard-ws` passes when `ANTHROPIC_API_KEY` (or a Claude subscription path the spike documented) is set, and skips when it is not.
- [x] `usage()` maps the CLI's token counts into `Usage`.

**Status.** Partly landed (issue #13). `ClaudeCodeAdapter` runs on the B-21 base against hand-written fixture streams in CI: argv, mapping, usage, interrupt, and the env rule are tested. The conformance suite (B-05) passes on fixture streams. Still open: the live `yard-ws` turn (needs the image, B-02, and a login path from the auth design; `yard run --harness claude-code` already streams the CLI out of the container through `spawnExec`), and mid-turn `steer`.

### B-13 — `yard run` CLI

- **Milestone:** MVP W1: core + Claude Code
- **Labels:** `lane:platform`
- **Dependencies:** B-08, B-10, B-11, B-12

**Goal.** `yard run` submits one prompt, runs it in a Docker workspace, and prints events. Tests use the fake harness so CI stays offline.

**Acceptance criteria**

- [x] `yard run --harness fake` exits 0 and prints a `turn.completed` event.
- [x] `--harness claude-code` reaches `ClaudeCodeAdapter`.
- [x] The README documents the command and the keys it does not embed.

**Status.** Merged on main in PR #70 (issue #14). `apps/yardd` has the `yard` bin (`pnpm yard run …`), `createTurnRunner` (create a workspace, run one turn, stream events, destroy, record the status), and `DockerWorkspaceProvider.spawnExec`, the streaming `docker exec` that `ClaudeCodeAdapter` runs through. See [yardd](areas/yardd.md#yard-run-b-13).

Follow-ups:

- Submit to a running yardd or the shared Postgres queue. Today `yard run` uses its own in-process `InMemoryScheduler`, so it never claims someone else's task; the Postgres path needs an org and project row to exist.
- Start a `SchedulerWorker` in the yardd process with this runner (with `require-runsc`). Deploy `0002_task_lease` and B-50 first: the migration gives every `running` row a lapsed lease, so the first sweep requeues all of them.
- **B-50 overlap: done in the B-50 branch, which merged second.** `createTurnRunner` no longer calls `scheduler.finish` for a turn that succeeded or failed: it returns or throws `TurnFailedError` after `onOutcome`, and the worker records the status. It calls `finish(task, "cancelled")` only for the user's own signal (Ctrl-C), never for the lease signal. If that record fails after retries the task is left `running` for the sweep (`LeftForSweepError`), and the worker stops claiming once the Ctrl-C fires. One scheduler per worker loop: the lease holder id belongs to the `StoreScheduler`.
- **Repeated turns repeat outside effects.** With B-50 a task is run at least once: a turn whose lease lapses is run again from the start, in a new workspace. Whatever the first attempt did outside its container happens again: tokens and money spent, pushes, comments, PRs. The in-process `yard run` queue never retries, but a yardd worker on the Postgres queue will. Turns that push or spend need an idempotency key or a check before they act.
- Read the prompt from stdin or a file (`yard run -`). The harness argv no longer carries it, but `yard`'s own command line still shows what was typed.
- Sweep containers whose owner is gone. Every container carries `dev.rakuen.owner=<hostname>:<pid>`; a process killed with SIGKILL cannot clean up, so a sweep should remove containers whose owner pid is dead on this host.
- Kill the `docker exec` client on an early Ctrl-C. A Ctrl-C before the harness prints anything removes the workspace, and the client ends when its container goes; killing the client first would end the turn without waiting on `docker rm`.
- A login for `claude` inside the container, per the [auth design](harnesses/auth.md). Until then a live claude-code turn stops at the CLI's own auth error.
- Codex, Cursor, Gemini, and OpenCode in `yard run` once their adapters run.
- A network for harness turns: a live turn needs `--network` set to a Docker network with egress; the default is `none`.

### B-50 — Requeue tasks a dead scheduler worker left `running`

- **Milestone:** MVP W1: core + Claude Code
- **Labels:** `lane:platform`
- **Dependencies:** B-10
- **Status:** implemented on top of B-10, lease columns chosen by the owner on 2026-12-12. Migration `0002_task_lease`, `Store.claimNextTask` with a lease, `renewTaskLease`, `finishRunningTask` with a holder check, `reclaimExpiredTasks`; `SchedulerWorker` renews and aborts on a lost lease; yardd runs a `LeaseSweeper` on Postgres. Settings `YARDD_TASK_LEASE_MS` (1s to 24h), `YARDD_TASK_MAX_ATTEMPTS`, `YARDD_LEASE_SWEEP_MS` (up to the lease). The worker records the outcome after the handler, so delivery is at-least-once. Deploy before the yardd process starts a worker on the Postgres queue. `createTurnRunner` (B-13) now leaves the outcome to the worker and records only a Ctrl-C as `cancelled`. The migration is a sensitive path: merging waits for the owner.

**Goal.** B-10 flips a claimed task to `running`. If the yardd process dies mid-turn, that row stays `running` forever and nothing picks it up again. Give each claim a lease so a lapsed claim goes back to the queue.

**Proposal.** Migration `0002_task_lease` adds three columns to `task`: `claimed_by text NULL`, `lease_until timestamptz NULL`, and `attempts integer NOT NULL DEFAULT 0`, plus an index on `(status, lease_until)`. `claimNextTask` sets `claimed_by` and `lease_until` (lease default 5 minutes) and increments `attempts`. The running worker extends `lease_until` while the turn runs (a heartbeat), and `finishRunningTask` also checks `claimed_by`, so a worker whose lease was taken over cannot finish the task. A sweep, or the claim statement itself, also takes `running` rows whose `lease_until` has passed; when `attempts` has reached the limit the task becomes `failed` instead of being claimed again. The new columns are nullable or defaulted, so existing rows and `claimNext()` callers do not change.

**Alternatives with no migration** (raised in B-10 review, for the owner to weigh against the columns above):

- _Requeue on startup._ When yardd starts, set every `running` task back to `queued`. Only safe while one yardd process owns the queue; with two, a restart would steal the other's live tasks.
- _`updated_at` heartbeat and a sweeper._ The worker touches `task.updated_at` every N seconds while a turn runs, and a sweeper requeues `running` rows older than the timeout. Works across processes with no new column, but it reuses a column other writes also bump, has no attempt count (so no give-up after N crashes), and the sweep is a full scan unless an index on `(status, updated_at)` is added, which is itself a migration.

**Acceptance criteria**

- [x] A task whose worker stops heartbeating is claimable again after its lease runs out.
- [x] A task that keeps the lease alive is never claimed twice.
- [x] After N lapsed leases (setting, default 3) the task is `failed` with a reason event.
- [x] The migration is additive and runs twice cleanly.

---

## MVP W2: yard-mcp + Captain

### B-14 — yard-mcp transport

- **Milestone:** MVP W2: yard-mcp + Captain
- **Labels:** `lane:platform`
- **Dependencies:** none
- **Status:** merged on main in PR #76 (issue #15). Built in `packages/yard-mcp` on `@modelcontextprotocol/sdk`: `serveYardMcpStdio`, `createYardMcpFetchHandler` (stateless streamable HTTP), `YardToolRegistry`, and the `checkToken` hook. Until B-31, stdio allows every call and HTTP refuses every call unless a check is passed in. yardd does not mount the HTTP handler until B-31 brings the real token check. See [yard-mcp](areas/yard-mcp.md#transport).

**Goal.** Serve the existing tool catalogue over MCP, stdio and streamable HTTP, with a hook where B-31 will check the per-task token.

**Acceptance criteria**

- [x] An MCP client can list tools and sees every name in `YARD_TOOLS`.
- [x] Calling a catalogue tool that has no handler returns a structured not-implemented error, not a transport failure.
- [x] An unknown tool name is an error.
- [x] A handler can be registered without editing the transport.

### B-15 — `spawn_subtasks`

- **Milestone:** MVP W2: yard-mcp + Captain
- **Labels:** `lane:platform`
- **Dependencies:** B-08, B-10, B-14
- **Status:** built: `registerOrchestrationTools` in `packages/yard-mcp`, `planChildSpawn` in core, `Store.spawnChildTasks` on `PgStore` (one transaction under a lock on the parent) and `MemoryStore`. No migration: the parent's `budget` column holds its remainder. Not mounted for workers until B-31 maps the token to the calling task. See [yard-mcp](areas/yard-mcp.md#orchestration-tools-b-15-b-16).

**Goal.** The tool creates child tasks at depth ≤ 2. The child's budget is taken out of the parent's with `handDownBudget` and `assertCanSpawn`.

**Acceptance criteria**

- [x] A worker at depth 1 can spawn a child at depth 2. A worker at depth 2 cannot.
- [x] A child that asks for more tokens or cost than the parent has left is rejected, and the parent remainder does not change.
- [x] Fan-out above the parent's `maxFanout` is rejected.
- [x] The child row stores harness, prompt, and budget. A `subtask.spawned` event is appended on the parent.

### B-16 — `message_parent`, `ask_user`, `report_status`

- **Milestone:** MVP W2: yard-mcp + Captain
- **Labels:** `lane:platform`
- **Dependencies:** B-08, B-09, B-14
- **Status:** built with B-15 in `registerOrchestrationTools`. `message_parent` writes a `subtask.message` event on the parent, `ask_user` uses `Store.setTaskWaiting`, `report_status` writes a `status` event with `source: "worker"`. Recording the human's answer and resuming the task is B-55. Not mounted for workers until B-31.

**Goal.** Workers talk upward through the control plane. They never see a Slack, Linear, or GitHub token.

**Acceptance criteria**

- [x] `message_parent` appends an event the parent's bus subscription receives.
- [x] `ask_user` sets the task to `waiting` and stores the question.
- [x] `report_status` appends a `status` event.
- [x] A test shows the tool handler's environment does not include integration tokens.

### B-55 — Answer an `ask_user` question and resume the task

- **Milestone:** MVP W2: yard-mcp + Captain
- **Labels:** `lane:platform`
- **Dependencies:** B-16, B-28

**Goal.** B-16 parks a task in `waiting` with a `question` event. Nothing records the human's answer or starts the task again yet.

**Acceptance criteria**

- [ ] yardd has a route to answer a waiting task's open question. Owners, admins and the member who started the tree can answer; a viewer gets 403.
- [ ] The answer is stored as an event on the task that names the question's `seq`, and the task goes from `waiting` back to `queued` in the same transaction. A second answer to the same question is refused.
- [ ] When the task runs again, the harness resumes the same session with the answer as the next prompt, so the worker sees its question answered rather than a fresh start.
- [ ] Answering a task that is not `waiting`, or a question that is not the task's latest, is refused and changes nothing.
- [ ] `ask_user` ends the lease, so the asking turn is stopped as a lost lease today. The PR checks that this stop leaves the harness session resumable and records no failure.
- [ ] The Captain wake for a question (B-19) and the dashboard's waiting state (B-38) are named in the PR as the places that read this, even if they are built later.

### B-56 — One way to number task events

- **Milestone:** MVP W2: yard-mcp + Captain
- **Labels:** `lane:platform`
- **Dependencies:** B-16

**Goal.** Writers that choose their own `seq` with `appendEvent` can clash with the yard-mcp tools, which take the next one with `appendNextEvent`. Review saw 27 clashes in 420 mixed writes.

**Acceptance criteria**

- [ ] Every writer of task events outside a harness's own numbered stream uses `appendNextEvent`. That includes the chat API in `apps/yardd/src/chat.ts`, which sends `seq: 0` and so writes a literal 0 on `PgStore`.
- [ ] `MemoryStore.appendEvent` and `appendNextEvent` agree on where numbering starts (today `seq: 0` auto-numbers from 1, and `appendNextEvent` from 0).
- [ ] A test mixes the remaining explicit-seq writer with `appendNextEvent` on one task with no clash, or the PR says why the explicit path stays.

### B-57 — Give a finished child's unused budget back to its parent

- **Milestone:** MVP W2: yard-mcp + Captain
- **Labels:** `lane:platform`
- **Dependencies:** B-15

**Goal.** `spawn_subtasks` takes a child's grant out of the parent. When the child finishes, what it did not spend stays lost to the tree.

**Acceptance criteria**

- [ ] When a child reaches `succeeded`, `failed` or `cancelled`, its grant minus what it spent goes back to the parent's remainder, once, in the same transaction as the status change.
- [ ] Spend is read from the turns' usage. A child with no usage recorded returns its whole grant.
- [ ] A parent that already finished gets nothing back, and a test covers a child finishing after its parent.

### B-17 — Memory: notes and the decision log

- **Milestone:** MVP W2: yard-mcp + Captain
- **Labels:** `lane:platform`
- **Dependencies:** B-07, B-14

**Goal.** `memory.suggest_note`, `memory.read_notes`, `memory.log_decision`, and `memory.search` on Postgres full-text search and pgvector.

**Acceptance criteria**

- [ ] A worker can suggest a note and cannot accept it. Acceptance stays a Captain action (the retro can be a later PR; the status enum already has `accepted` and `rejected`).
- [ ] `memory.search` finds a decision by keyword.
- [ ] A vector column exists. A test inserts a known vector and runs a distance query. Generating embeddings can be a stub that writes a fixed vector.
- [ ] Rows are scoped by project id. Another project's notes are not returned.

### B-18 — `cg.*` over an existing code-graph MCP

- **Milestone:** MVP W2: yard-mcp + Captain
- **Labels:** `lane:platform`
- **Dependencies:** B-14

**Goal.** `cg.search_symbol`, `cg.refs`, `cg.callers`, `cg.impact`, `cg.repo_map`, and `cg.owners` proxy to one existing code-graph MCP. The yard tool names stay stable if we swap the backend.

**Acceptance criteria**

- [ ] The PR names the backend (codegraph, codebase-memory-mcp, or Serena) and checks its licence. AGPL backends are out.
- [ ] A fake backend test shows each `cg.*` name mapping to one backend call.
- [ ] A missing index returns a clean error the agent can read, not a stack trace.

### B-19 — Read-only Captain on Claude Code

- **Milestone:** MVP W2: yard-mcp + Captain
- **Labels:** `lane:platform`
- **Dependencies:** B-12, B-15, B-16

**Goal.** A Captain is a task with a manager policy: Claude Code, read-only workspace, orchestration tools, no write and no exec. Child events wake it.

**Acceptance criteria**

- [ ] The Captain workspace rejects writes and exec.
- [ ] The Captain can call `spawn_subtasks` and read notes.
- [ ] A child failure or a question wakes exactly one Captain tick.
- [ ] A normal status event does not have to wake it yet. The PR says so.

### B-20 — GitHub pull request out

- **Milestone:** MVP W2: yard-mcp + Captain
- **Labels:** `lane:platform`
- **Dependencies:** B-08, B-11

**Goal.** A finished task opens a branch and a pull request. The token inside the workspace is scoped to that one repo.

**Acceptance criteria**

- [x] The task gets a branch and a pull request. Opening it appends `pr.opened`.
- [x] The PR body has an Evidence heading that B-36 will fill. It can be empty in this PR.
- [x] The credential used from the workspace cannot act on a second repo. Document the test or the `gh` scope check.
- [x] Workers do not receive a user OAuth token.

**Status.** Built on a branch for issue #21, not merged. `packages/integrations` (GitHub under `src/github`: the GitHub App, one-repo installation tokens checked twice, pull request calls) and `TaskRepo` in yardd (clone before the turn; after it, commit in the workspace with no credential and push the pack from yardd; pull request, `pr.opened`), reached through `createTurnRunner({ repo })` and `yard run --repo`. See [yardd](areas/yardd.md#pull-request-out-b-20).

Follow-ups:

- Run it from a yardd worker that appends events to the store, and read the repository from the project's `repo_url` (both wait on the B-13 follow-up worker).
- Don't overwrite commits a person pushed to a task branch on a rerun (today the branch is replaced).
- Stream the pack to GitHub instead of holding it in yardd's memory (cap is 256 MiB today, and a pack can run a few hundred bytes over it), and update a reused pull request's body to the new head commit.
- Make branch names collision-proof against crafted ids (an id can be chosen to equal another id's cleaned name plus hash).
- Pass Ctrl-C into the pull request calls; today one that lands after the lookup starts does not stop the create.
- Keep the clone token out of the workspace too (fetch the pack in yardd and hand it over), if a pre-turn read token is ever judged too much.
- A live run against a real App and repository once the `yard-ws` image (B-02) has `git`; CI stays offline.
- Mark the draft ready and add the evidence check run with B-36.

---

## MVP W3: Codex/Gemini/OpenCode

### B-21 — Shared stream-json CLI base

- **Milestone:** MVP W3: Codex/Gemini/OpenCode
- **Labels:** `lane:runtime`
- **Dependencies:** B-05

**Goal.** One base that spawns a CLI, reads stream-json (or JSON lines), and emits `NormalizedEvent`. Claude may adopt it later. This PR only has to land the base and a fixture-driven test.

**Acceptance criteria**

- [x] A fixture process drives start, delta, completed, and a non-zero exit.
- [x] Usage is parsed through a per-harness mapper.
- [x] Interrupt signals the child process.
- [x] The fake conformance cases that apply to a subprocess pass through this base.

**Status.** Landed as `packages/adapters/cli-base` (`@rakuen/adapter-cli-base`, issue #22). Claude Code already runs on it. The conformance cases that apply to a subprocess pass through the base, both through Claude Code and through a generic test CLI (`packages/adapters/cli-base/test/conformance.test.ts`). See [harness adapters](areas/harness-adapters.md#stream-json-cli-base).

### B-22 — Codex adapter

- **Milestone:** MVP W3: Codex/Gemini/OpenCode
- **Labels:** `lane:runtime`
- **Dependencies:** B-03, B-11, B-21

**Goal.** `codex exec` JSON through the shared base. Manager-capable. Steering is the app-server path from the spike, not a guess.

**Acceptance criteria**

- [ ] Conformance passes on a fixture with no API key, and a live `yard-ws` turn passes when `OPENAI_API_KEY` (or the Codex auth the spike recorded) is set.
- [ ] `steer` is implemented only if B-03 showed a working app-server path. Otherwise `capabilities.steer` is updated in this PR and the conformance steer case follows the flag.
- [ ] `capabilities.manager` stays true.

### B-23 — Gemini CLI adapter

- **Milestone:** MVP W3: Codex/Gemini/OpenCode
- **Labels:** `lane:runtime`
- **Dependencies:** B-03, B-11, B-21

**Goal.** `gemini -p --output-format stream-json` through the shared base. Not a manager.

**Acceptance criteria**

- [ ] Fixture conformance passes in CI. The live turn skips without `GEMINI_API_KEY`.
- [ ] Capabilities match the matrix: not a manager, no steering unless B-03 proved a steer flag.
- [ ] Resume matches what B-03 actually observed. If the CLI cannot resume, the capability flag changes in this PR.

### B-24 — OpenCode adapter

- **Milestone:** MVP W3: Codex/Gemini/OpenCode
- **Labels:** `lane:runtime`
- **Dependencies:** B-03, B-11, B-21

**Goal.** OpenCode `run` or server mode through the shared base. API-key login only, not OAuth. Not a manager.

**Acceptance criteria**

- [ ] Fixture conformance passes in CI. The live turn skips without the provider key the spike used.
- [ ] The adapter does not start an OAuth browser flow.
- [ ] Capabilities match the matrix unless B-03 measured something different, in which case the PR updates the flag and says why.

### B-25 — Spike: cua ACP as a second path

- **Milestone:** MVP W3: Codex/Gemini/OpenCode
- **Labels:** `lane:research`, `type:spike`
- **Dependencies:** B-01, B-02

**Goal.** Try `sandbox.agents()` for `claude-code`, `openai-codex`, `gemini-cli`, and `opencode`, and decide whether it replaces the direct CLIs or stays optional.

**Acceptance criteria**

- [ ] `docs/spikes/cua-acp.md` has a yes or no per harness, including whether yard-mcp was visible to the agent.
- [ ] Cursor is recorded as out of scope for ACP.
- [ ] The spike does not delete the direct-CLI adapters.

### B-41 — `rakuen doctor` and `rakuen login <harness>`

- **Milestone:** MVP W3: Codex/Gemini/OpenCode
- **Labels:** `lane:runtime`
- **GitHub:** [#42](https://github.com/cobeo2004/rakuen/issues/42)
- **Dependencies:** B-12, B-21, B-22, B-23, B-24, B-26, B-44

**Goal.** A guided, subscription-first credential setup for all five harnesses. Most credentials are subscriptions, not API keys.

**Acceptance criteria**

- [ ] `rakuen doctor` reports each CLI (claude, codex, cursor-agent, gemini, opencode): installed, version, on `PATH`, and auth status (subscription, API key, or not authenticated), plus Docker, gVisor `runsc`, and Postgres. Human table and `--json`.
- [ ] `rakuen login <harness>` runs that vendor's own login, then re-checks status. Commands come from the [CLI matrix](harnesses/cli-matrix.md), not from memory.
- [ ] An API key is only the fallback where a subscription login cannot run. It is stored in the local credential store or the environment, never in the repo.
- [ ] Credentials stay on the host. A worker container gets a read-only mount of the CLI config dir, or a scoped tmpfs copy. Nothing is baked into an image, logged, or attached as evidence.
- [ ] The same typed status is what the onboarding page (B-42) reads.
- [ ] The wiki page and `AGENTS.md` describe the commands.

### B-43 — Real-harness conformance CI on a self-hosted runner

- **Milestone:** MVP W3: Codex/Gemini/OpenCode
- **Labels:** `lane:runtime`, `lane:qa`
- **GitHub:** [#44](https://github.com/cobeo2004/rakuen/issues/44)
- **Dependencies:** B-02, B-05, B-41, B-44

**Goal.** Run the real-harness conformance suite with Simon's subscription logins. Those credentials cannot live on a GitHub-hosted runner.

**Acceptance criteria**

- [ ] A self-hosted runner on the always-on Linux host, labelled for this repo, running as an unprivileged user. Harnesses are logged in once with `rakuen login`.
- [ ] Every PR still runs the fake-harness suite on GitHub-hosted runners. The real-harness job runs on push to `main`, nightly, `workflow_dispatch`, and PRs a maintainer labels `run:real-harness`.
- [ ] A fork pull request does not schedule onto that runner. No `pull_request_target` checkout of the PR head.
- [ ] Turns run inside `yard-ws` with credential directories mounted read-only, and the runner workspace is wiped afterwards. Job logs and artifacts are checked for leaked secrets.
- [ ] All five harnesses pass the conformance cases on the runner, and the result is a check run. A per-run turn and time cap bounds subscription use.
- [ ] Setup is a script plus a wiki page. No credentials in the repo. Simon approves the merge because this changes CI config.

### B-49 — Task workspace layout (terminal, chat, live desktop)

- **Milestone:** MVP W3: Codex/Gemini/OpenCode
- **Labels:** `lane:design`
- **GitHub:** [#50](https://github.com/cobeo2004/rakuen/issues/50)
- **Dependencies:** none

**Goal.** Design the task workspace before the W4 terminal and chat UI: terminal pane (B-45), chat pane (B-46), and click-through live desktop (B-40) side by side.

**Acceptance criteria**

- [ ] The design spec covers split, resize, and collapse, which pane is primary on a narrow screen, the read-only viewer state for terminal and chat, and the captain-versus-worker target picker in chat.
- [ ] It includes a recording indicator and a "save snippet as memory" control (B-47), plus a sketch of the TUI (B-48).
- [ ] Light and dark are both drawn. This lands before B-45 and B-46 UI work.

---

## MVP W4: Cursor CLI + auth

### B-26 — Cursor CLI adapter

- **Milestone:** MVP W4: Cursor CLI + auth
- **Labels:** `lane:runtime`
- **Dependencies:** B-03, B-11, B-21

**Goal.** `cursor-agent -p --output-format stream-json --resume`. No steering. Not a manager. `CURSOR_API_KEY` has to be inside the container for a live turn.

**Acceptance criteria**

- [ ] Fixture conformance passes in CI. The live turn skips without `CURSOR_API_KEY`.
- [ ] A follow-up is a new `startTurn` with the resume id, not `steer`.
- [ ] `capabilities.steer` and `capabilities.manager` stay false.
- [ ] The key is passed into the workspace for that turn and is not baked into `yard-ws`.

### B-27 — better-auth: email and GitHub OAuth

- **Milestone:** MVP W4: Cursor CLI + auth
- **Labels:** `lane:platform`
- **Dependencies:** B-07

**Goal.** Humans can sign up with email and sign in with GitHub. Sessions live on `yardd` against the compose Postgres.

**Acceptance criteria**

- [ ] Email sign-up and sign-in work against compose Postgres.
- [ ] GitHub OAuth is wired from `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET`. A test can use better-auth's test helpers if a real GitHub app is not available in CI.
- [ ] An unauthenticated call to a protected route returns 401.
- [ ] `.env.example` lists the variables and does not contain real client secrets.

### B-28 — Organizations, teams, and RBAC

- **Milestone:** MVP W4: Cursor CLI + auth
- **Labels:** `lane:platform`
- **Dependencies:** B-27

**Goal.** Multi-org from the start, as ADR 0006 records. A team and clients are separate orgs.

**Acceptance criteria**

- [ ] A user can be a member of two orgs. Org A cannot read org B's project.
- [ ] Roles are `owner`, `admin`, `member`, and `viewer`.
- [ ] A viewer cannot `run`. A member cannot `approve` or `merge`.
- [ ] Resources checked are `project`, `task`, `evidence`, `settings`, and `secrets`. Actions are `read`, `run`, `approve`, `merge`, and `admin`.
- [ ] Project-level grants use a `project_member` check on top of the org role.

### B-29 — TOTP 2FA and passkeys

- **Milestone:** MVP W4: Cursor CLI + auth
- **Labels:** `lane:platform`
- **Dependencies:** B-27

**Goal.** Owners and admins must enroll TOTP before they can take a mutating action. Passkeys are mounted and optional.

**Acceptance criteria**

- [ ] An owner without TOTP is blocked from `approve`, `merge`, and `admin` routes.
- [ ] A TOTP challenge succeeds in a test with a known secret.
- [ ] The passkey plugin is mounted. If WebAuthn cannot run headless in CI, the PR documents the manual check and still ships the route.
- [ ] Members who are not owners or admins are not forced through 2FA by this issue.

### B-30 — Org-owned API keys

- **Milestone:** MVP W4: Cursor CLI + auth
- **Labels:** `lane:platform`
- **Dependencies:** B-28

**Goal.** Long-lived keys for Grok Bot, CI, and the hybrid runner. A key is not a human session.

**Acceptance criteria**

- [ ] Creating a key returns a secret once, stores a prefix, and scopes it to one org.
- [ ] A request with the key can read that org and cannot read another org.
- [ ] Revoking the key makes the next request fail.
- [ ] Expiry is enforced. The key cannot `approve` or `merge`.

### B-31 — Per-task tokens for yard-mcp

- **Milestone:** MVP W4: Cursor CLI + auth
- **Labels:** `lane:platform`
- **Dependencies:** B-14, B-27

**Goal.** Every turn gets a short-lived token: `task_id`, `project_id`, allowed tool groups, depth, budget, expiry. yard-mcp checks it. A sub-worker gets a narrower token.

**Acceptance criteria**

- [ ] A token for task A is rejected on a call that names task B.
- [ ] A child token whose groups omit `codegraph` cannot call `cg.*`.
- [ ] An expired token is rejected.
- [ ] The signing key is a yardd secret, not a harness API key, and it is not written into the workspace image.
- [ ] `tools/list` also checks the token, or the PR says why listing stays open.
- [ ] Where yardd mounts `createYardMcpFetchHandler`, it caps the request body size and listens on an internal address only.
- [ ] A request with two `Authorization` headers (joined into one value) is rejected.
- [ ] The token check's errors and refusal reasons never contain the token, since they reach the server log and the agent.
- [ ] yardd mounts `registerOrchestrationTools` with a `resolveCaller` that takes the task from the token, and worker turns get the yard-mcp server instead of `mcp: []`.
- [ ] A token is bound to the claim it was issued for (holder and attempt), so a worker whose lease was taken over cannot keep calling tools as that task.

### B-42 — Harness onboarding page in the web app

- **Milestone:** MVP W4: Cursor CLI + auth
- **Labels:** `lane:platform`, `lane:design`
- **GitHub:** [#43](https://github.com/cobeo2004/rakuen/issues/43)
- **Dependencies:** B-27, B-28, B-38, B-41

**Goal.** An in-app page that shows per-harness status and walks through connecting each one, subscription first.

**Acceptance criteria**

- [ ] One card per harness (Claude Code, Codex, Cursor CLI, Gemini CLI, OpenCode) with the vendor name and the token colour, showing installed, version, auth method, and status from the same typed status as `rakuen doctor` (B-41), refreshed live.
- [ ] Connect starts the vendor subscription login on the host or runner. Device-code and browser-link flows show in the UI. CLI-only flows show the exact `rakuen login <harness>` command. An API key is offered only where a subscription login is not possible, and the key stays on the host, not in Postgres plaintext and not in the repo.
- [ ] When more than one runner exists, the page shows status per runner.
- [ ] Who can connect is the RBAC table from B-28. Light and dark themes both work.
- [ ] Evidence is a before/after screenshot and a recording of connecting one harness.

### B-45 — Live terminal pane per task

- **Milestone:** MVP W4: Cursor CLI + auth
- **Labels:** `lane:platform`, `lane:runtime`
- **GitHub:** [#46](https://github.com/cobeo2004/rakuen/issues/46)
- **Dependencies:** B-11, B-28, B-49

**Goal.** Each task gets a live terminal in the web app. Simon can watch the agent's shell and, with the steer role, type into it.

**Acceptance criteria**

- [ ] `WorkspaceProvider` gains `openPty(taskId, { cols, rows })`. Plain Docker implements it first. cua follows.
- [ ] yardd exposes a websocket PTY per task attached to that worktree, container, or cua sandbox. The same API is what the web app, the TUI (B-48), and a later desktop app use.
- [ ] `apps/web` renders it with xterm.js: fit, resize, reconnect, and scrollback.
- [ ] Only a user with steer permission on the task gets a read-write stream. A viewer gets output, and a write is rejected in yardd, not only hidden in the UI. A test covers that rejection. Every write is attributed to a user.
- [ ] The PTY closes when the task's sandbox stops.
- [ ] This touches auth, so the merge waits for Simon.

### B-46 — Task-bound chat pane

- **Milestone:** MVP W4: Cursor CLI + auth
- **Labels:** `lane:platform`, `lane:design`
- **GitHub:** [#47](https://github.com/cobeo2004/rakuen/issues/47)
- **Dependencies:** B-09, B-12, B-28, B-45, B-49

**Goal.** A chat pane next to the terminal, bound to the same task, for talking to the Captain or that task's worker.

**Acceptance criteria**

- [ ] Messages are task events on the bus and are stored with the task. The sender picks the Captain or a specific worker.
- [ ] Delivery to a running harness uses the adapter and resumes by explicit session id.
- [ ] The steer role can send. A viewer is read-only. yardd rejects a viewer's send. A test covers that.
- [ ] The web app, the TUI (B-48), and a later desktop app use this same API. The layout comes from B-49.
- [ ] Sending to a worker mid-task shows the reply in the pane and in the task event log.

---

## MVP W5: evidence

### B-32 — cua desktop workspace for `needs_gui`

- **Milestone:** MVP W5: evidence
- **Labels:** `lane:runtime`
- **Dependencies:** B-01, B-02, B-11

**Goal.** `packages/workspaces/cua` starts the desktop `yard-ws` image for tasks flagged `needs_gui`. Headless tasks stay on the Docker provider.

**Acceptance criteria**

- [ ] A `needs_gui` task gets a desktop sandbox. A normal task does not.
- [ ] `create`, `exec`, and `screenshot` work against the cua local runtime on the Linux host.
- [ ] If the cua SDK cannot start, the error names the Docker fallback rather than hanging.
- [ ] The workspace is destroyed when the task ends, including on failure.

### B-33 — `evidence.screenshot`

- **Milestone:** MVP W5: evidence
- **Labels:** `lane:runtime`
- **Dependencies:** B-08, B-14, B-32

**Goal.** `evidence.screenshot(label)` stores an `Evidence` row and the blob. This PR also adds a local-disk `ArtifactStore` behind the core port, which recordings and test logs will reuse.

**Acceptance criteria**

- [ ] The row has `task_id`, `commit_sha`, `kind: screenshot`, `label`, `uri`, `sha256`, and `created_by`.
- [ ] The blob is readable back through `ArtifactStore.get`, and `signedUrl` returns a URL that expires.
- [ ] A second project cannot read the blob with the first project's task token (B-31, or a direct store check if B-31 has not merged; the PR states which).

### B-34 — `evidence.record`

- **Milestone:** MVP W5: evidence
- **Labels:** `lane:runtime`
- **Dependencies:** B-32, B-33

**Goal.** Record the desktop. ffmpeg `x11grab` is the portable path. cua-spacesd `record_screen` is used when it is available.

**Acceptance criteria**

- [ ] `record start` then `record stop` yields a video URI and an `Evidence` row of kind `recording`.
- [ ] The PR says which path ran (ffmpeg or spacesd) on the host from B-01.
- [ ] Stop without start is an error. A second start without stop is an error.

### B-35 — Test-log evidence

- **Milestone:** MVP W5: evidence
- **Labels:** `lane:runtime`
- **Dependencies:** B-11, B-33

**Goal.** A test command's exit code and log tail become evidence of kind `test-log`, including when the command fails.

**Acceptance criteria**

- [ ] A passing command stores exit code 0 and a log tail.
- [ ] A failing command stores the non-zero exit and a log tail, and does not throw the log away.
- [ ] The row points at the commit the command ran on.

### B-36 — Evidence section on the pull request

- **Milestone:** MVP W5: evidence
- **Labels:** `lane:platform`
- **Dependencies:** B-20, B-33, B-34, B-35

**Goal.** The pull request body shows the evidence a reviewer needs: criteria, screenshots, recording links, the test summary, and the commit SHA.

**Acceptance criteria**

- [ ] The body has a table of criteria to screenshots, recording links, test summary, and commit SHA.
- [ ] Image links use signed or otherwise fetchable URLs from the artifact store.
- [ ] A later evidence update posts a comment instead of rewriting the body out from under a reviewer.
- [ ] Missing evidence for a claimed criterion is visible in the section, not omitted.

### B-37 — MVP acceptance

- **Milestone:** MVP W5: evidence
- **Labels:** `lane:qa`
- **Dependencies:** B-05, B-12, B-15, B-17, B-18, B-19, B-22, B-23, B-24, B-26, B-28, B-29, B-32, B-36

**Goal.** The plan's "MVP done when" line, run as one scenario on docker-compose.

**Acceptance criteria**

- [ ] Simon (or Grok Bot, with an org API key) submits an issue.
- [ ] The Captain splits it into worker tasks.
- [ ] Workers on at least three different harnesses run in Docker workspaces. All five harnesses pass the conformance suite.
- [ ] Those workers share memory and the code graph.
- [ ] One worker spawns a sub-worker.
- [ ] A GUI task attaches a screenshot and a recording.
- [ ] A pull request opens with the evidence section.
- [ ] The whole path is behind login and 2FA, on `docker compose`, not on a laptop-only SQLite file.

### B-38 — Dashboard screens

- **Milestone:** MVP W5: evidence
- **Labels:** `lane:design`, `lane:platform`
- **Dependencies:** B-06, B-17, B-18, B-28, B-29, B-33, B-36
- **GitHub:** [#39](https://github.com/cobeo2004/rakuen/issues/39)
- **Status:** wave 1 in review on `team/web-screens`: every screen on a typed router with fake data behind `DashboardData` (see [Web](areas/web.md) and the [handoff](design/B-38-handoff.md)). Wave 2 is real sign-in, the yardd-backed data source with a tree-level stream, and the `cg.*` data.

**Goal.** Build the dashboard screens in `apps/web` from the design spec. This sits in W5 because the task detail includes evidence and the pull-request link. Sign-in depends on the W4 auth work. The stack (React 19, Vite, Tailwind v4, TanStack Query) and the token theme are already in the app; this issue is the screens.

**Acceptance criteria**

- [ ] Sign-in, including the TOTP step for owners and admins. _Wave 1: all five steps as local UI state. Wave 2: better-auth (B-27, B-29)._
- [x] Org and project overview for a member of more than one org. _Fixture `me` has two orgs; the org switcher lists both._
- [ ] Live task tree that updates from the yard event stream. _Wave 1: updates from the fake `TreeEventSource`, deduped by `seq`. Wave 2: the yardd tree stream._
- [x] Task detail with the log stream, evidence (screenshot, recording, test log), and a link to the pull request. _On fixtures until the evidence route lands._
- [ ] A memory view and a code-graph view reading the `memory.*` and `cg.*` data. _Wave 1: both views on fixtures. Wave 2: `/api/memory/notes` and the `cg.*` routes (B-18)._
- [x] Colours, type, spacing, and radii come from `apps/web/src/styles/tokens.css`. No second palette.
- [x] Empty, running, waiting-on-the-user, and pull-request-with-evidence states from B-06 are represented where that design note exists. _`?state=empty|running|waiting|pr`._

**Fixed: the task page's link to its tree row.** It used to do nothing, because the tree rendered no element with that id (found by QA during the router move). Each tree row now has `id="task-<taskId>"`, the task page links to `#task-<taskId>`, and following the link opens the row's ancestors, scrolls it clear of the header, and selects and focuses it; the old bare `#<taskId>` links still land. This is B-52 handoff §3b, shipped ahead of the rest of B-52.

### B-40 — Click-through live desktop control from the dashboard

- **Milestone:** MVP W5: evidence
- **Labels:** `lane:platform`, `lane:runtime`
- **GitHub:** [#41](https://github.com/cobeo2004/rakuen/issues/41)
- **Dependencies:** B-28, B-32, B-38

**Goal.** An authorised user can view a `needs_gui` task's cua desktop and control it (mouse and keyboard) from the dashboard. Click-through, not view-only.

**Acceptance criteria**

- [ ] `yardd` proxies an authenticated live-desktop stream and an input channel for a running cua desktop (VNC/noVNC or the cua driver). The sandbox is not exposed directly.
- [ ] RBAC from B-28 decides who can take control. Other roles are view-only. A member of org B cannot open org A's desktop.
- [ ] Taking and releasing control is an event on the task (who, when). The worker is told, and paused, while a human has control.
- [ ] The session ends when the workspace stops. No stray ports stay open.
- [ ] Evidence is a recording of a human taking control in the dashboard.

### B-47 — Record terminal sessions and save a snippet as a memory note

- **Milestone:** MVP W5: evidence
- **Labels:** `lane:platform`, `lane:runtime`
- **GitHub:** [#48](https://github.com/cobeo2004/rakuen/issues/48)
- **Dependencies:** B-17, B-33, B-45

**Goal.** Hand-typed shell commands bypass yard-mcp, so the session itself is recorded and a selected snippet can become a memory note.

**Acceptance criteria**

- [ ] Each terminal session records input with author, output, timestamps, and exit codes as task events. The transcript is an asciinema-style cast in the artifact store, so it can be replayed and attached to a pull request.
- [ ] A user can select a snippet in the terminal or the transcript and save it through the same memory API yard-mcp uses, tagged with the task, the author, and `source=terminal`.
- [ ] Obvious secrets (environment dumps, tokens) are redacted before the recording is stored.
- [ ] A manual command shows up in the task event log with its author. The transcript replays. An agent can read the saved note through yard-mcp.

### B-51 — Phone and tablet layouts for the dashboard

- **Milestone:** MVP W5: evidence
- **Labels:** `lane:design`, `lane:platform`
- **Dependencies:** B-38
- **Status:** merged in #74, from the [B-51 handoff](design/B-51-responsive-handoff.md) with mockups in `docs/design/responsive/`. QA renders of the mockups are in `docs/design/responsive/screens/`, and QA's browser pass at 390, 768 and 1280 passed before the merge. Simon decided full parity on 12 Dec: everything desktop can do works on phones and tablets (handoff §6). Open: the approve-merge 2FA step-up sheet and touch Take control (touchpad mode, input bar, Release control) are not built, because desktop has no step-up and its Take control is a placeholder until B-40. Also follow-ups: long-press Save as memory in the terminal, the PTY width rule, the Notifications pip, and pinch zoom on the code graph (see docs/areas/web.md).

**Goal.** The B-38 screens were designed at 1440 only, and the rules below 1024 were derived. At 390 they don't hold: the task tree table overprints, task detail loses its log, titles wrap word by word, the rail takes a quarter of the width, and controls are mouse-sized. Replace the derived rules with a designed phone and tablet layout.

**Acceptance criteria**

- [ ] The task activity card keeps its height below 1280 (log, tabs and message box visible at 1100 and 390).
- [ ] Below 768: top bar and a five-item bottom nav instead of the rail, with the More sheet. 768–1023: the rail at 44px items, a menu button that opens the sidebar as a drawer, and the topbar.
- [ ] Touch targets are at least 44px below 1024 and on coarse pointers; text inputs are 16px.
- [ ] The task tree is two-line rows on phones and a four-column table on tablets; no column overprints at 360.
- [ ] Page headers stack below 768; tab and chip rows scroll sideways instead of clipping or wrapping.
- [ ] Memory review: list then a pushed detail with a sticky action bar on phones; split view on tablets.
- [ ] Full parity on touch: approve merge with the 2FA step-up as a full-screen sheet, Pause and Stop a tree from the overflow, and the workspace (terminal input with the extra-keys row, chat, Take control with touchpad mode, the input bar and Release control) all work on phones.
- [ ] The three new tokens and four phone token values from handoff §2.2, and no other token changes.
- [ ] Renders at 390×844 and 768×1024, dark and light, for overview, tree, task detail, memory review, the workspace and the step-up.

### B-52 — Task trees and Evidence screens

- **Milestone:** MVP W5: evidence
- **Labels:** `lane:design`, `lane:platform`
- **Dependencies:** B-28, B-33, B-34, B-35, B-36, B-38
- **Status:** designed in the [B-52 handoff](design/B-52-handoff.md) (mockups `docs/design/trees.html` and `evidence.html`). §3b (tree row anchors) shipped in #73, and the trees list and evidence index are built on example data; see [Web](areas/web.md#task-trees-and-evidence-b-52). The yardd routes, signed links, re-capture and delete on the server, and live updates are still open.

**Goal.** Give the two sidebar items that have no page after B-38 wave 1 a screen: Task trees, a list of every tree in the org or project, and Evidence, an index of screenshots, recordings and test logs grouped by pull request with the criteria each proves.

**Acceptance criteria**

- [ ] `/o/:org/trees` and `/o/:org/p/:project/trees` list trees with status, node counts, pull request and criteria, usage, and last activity, grouped Needs you, In progress, Finished, with Finished collapsed by default. The sidebar's Task trees item and each project item go there, and the live tree route is unchanged.
- [ ] `/o/:org/evidence` and `/o/:org/p/:project/evidence` show evidence grouped by pull request, with kind, project, unmet-criteria and stale filters, and a detail panel with the task, tree, commit, sha256, the criteria it proves, and a signed link. The sidebar's Evidence item is enabled. Coverage, trace and HAR show as file tiles; a trace or HAR viewer is a later item.
- [ ] Any role can copy a signed link. Members, owners and admins can request a re-capture of a stale item. Only owners and admins see Delete, which asks for confirmation, removes the file and writes an audit event. The server enforces all three.
- [ ] Loading, empty, empty-filter and error states match the handoff, and viewers see no New task button and only granted projects.
- [ ] yardd serves `GET /api/orgs/:org/trees` and `GET /api/orgs/:org/evidence` from the store (root-task and evidence listings by org and project, `createdAt` on tasks and evidence). Until then the screens run on fixtures behind `DashboardData`.
- [x] Each live tree row has `id="task-<taskId>"`, and the task page's link to its row expands its ancestors, scrolls it into view, selects it and focuses it, as the handoff's §3b says. This fixes the known bug under B-38.
- [ ] Dark and light screenshots at 1440, 1100 and 390 are the PR evidence, and `docs/areas/web.md` lists the routes.

### B-53 — Follow-ups from the B-52 screens (#75)

- **Milestone:** MVP W5: evidence
- **Labels:** `lane:design`
- **Dependencies:** B-52

**Goal.** Close the small items QA and review left open when the trees and evidence screens merged in #75.

**Acceptance criteria**

- [ ] Evidence thumbnail labels at 390 px wide no longer cut off the part that tells two items apart.
- [ ] After a delete, focus moves to the next item in the evidence list, or to the list when it is empty.
- [ ] The org switcher shows the person's role under each org.
- [ ] A member with no access to a project sees a message that says so, not an empty list.
- [ ] The crumb overlap QA saw is checked on main and fixed if it is still there.
- [ ] The top-bar Back on the short `/evidence` alias URLs steps back in history like the long URLs.
- [ ] A test covers the `PhoneChrome` top-bar click handler.

### B-54 — Server side for task trees and evidence

- **Milestone:** MVP W5: evidence
- **Labels:** `lane:platform`
- **Dependencies:** B-08, B-09, B-28, B-52

**Goal.** Give the B-52 screens real data. Today they run on fixtures behind `DashboardData`.

**Acceptance criteria**

- [ ] yardd serves `GET /api/orgs/:org/trees` and `GET /api/orgs/:org/evidence` (and the project-scoped forms) from the store, scoped to the projects the caller can see.
- [ ] Trees and evidence update live over the event stream.
- [ ] Re-capture of a stale item is an endpoint that members, owners and admins can call. It stores a pending re-capture record, which needs a migration and the owner's approval.
- [ ] Delete is an endpoint only owners and admins can call. It removes the file and keeps a tombstone with an audit event, which needs a migration and the owner's approval.
- [ ] Signed links are built in B-33 and the pull request join in B-36. This item wires both into the two routes.

---

## Post-MVP

### B-48 — `rakuen` TUI with chat and terminal

- **Milestone:** Post-MVP
- **Labels:** `lane:platform`
- **GitHub:** [#49](https://github.com/cobeo2004/rakuen/issues/49)
- **Dependencies:** B-45, B-46

**Goal.** A terminal UI with the same chat-and-terminal split as the web workspace, on the same yardd API. No TUI-only endpoints. This comes after the MVP. B-45 and B-46 stay client-agnostic so this can follow.

**Acceptance criteria**

- [ ] `rakuen` (or `rakuen tui`) has a task picker, a chat pane, and a terminal pane.
- [ ] The terminal uses the websocket PTY from B-45. Chat uses B-46.
- [ ] A viewer is read-only, enforced by yardd.
- [ ] A later desktop app is out of scope. It will reuse this API.

---

52 issues. B-01 through B-52. B-40 through B-49 are also GitHub issues #41 through #50. B-51 and B-52 are not filed on GitHub yet. Do not file Phase 2 (GitHub App webhooks, Linear, Slack, the Cloudflare app, the verifier sub-worker) until this list is done.
