# Control plane (`yardd`)

`apps/yardd` is a Hono process. It is the API, and later the scheduler and the Captain loop.

What runs today:

- `GET /health` returns `{ ok: true, service: "yardd" }`. `GET /ready` returns the same plus `ready: true`. Neither checks Postgres.
- The same process mounts the task chat API on an in-memory store and bus (not a second SQL dialect). The role header is `actorFromHeaders`, shared with recording. Steer uses `terminalMode`. Harness turns use `@rakuen/adapter-fake` with the flags from `HARNESS_CAPABILITIES`, so Cursor still cannot steer.
- `GET /api/tasks/:id/workspace` is the shell payload. `GET /api/tasks/:id/chat` and `POST /api/tasks/:id/chat` are the chat pane. A post body is `{ text, targetTaskId, mode: "steer" | "queue" }`. Messages are `chat.message` task events. A queue resumes that target's harness with the session id already on the book. Steer calls `adapter.steer` and does not open a second turn. `GET /api/tasks/:id/events` is the task event log. `GET /api/tasks/:id/events/stream` is the SSE feed. A viewer, or a member who did not start the tree, can read and gets 403 on send.
- The scheduler (B-10) is in `src/scheduler.ts`; see [Scheduler](#scheduler) below.
- `CaptainLoop.tick` checks that a project id was provided and returns `woke: false`. It does not start Claude.
- The image is `apps/yardd/Dockerfile`. It compiles with `tsc -b` and listens on `YARDD_PORT` (8787).
- `GET` is unchanged. A websocket at `/pty` attaches `WorkspaceProvider.openPty`. Query params `taskId`, `role`, `userId`, and `startedBy` are a stand-in until better-auth. Owners and admins steer any tree. A member steers a tree they started. Viewers get output, and an `input` message is answered with `rejected` without writing the PTY. Output is passed through `redactSecrets` before scrollback or the socket. Reconnect replays the scrollback. `resize` updates the session. If the socket buffer passes 256KB, the hub pauses the PTY. Keystroke audits store the user id and the byte count, not the text. Closing the task closes the PTY. Terminal output is also offered to the recording controller, which drops it while recording is paused. `/api/recording` and `/api/memory` implement pause, pause requests, the cast, org recording settings, and the memory review queue. Role is the `x-rakuen-role` header until better-auth. A viewer pause returns 403. Pending notes are omitted from `?as=agent`.

`packages/store-pg` and `packages/bus-pg` are the Postgres adapters for this process. The scheduler uses `PgStore` when `DATABASE_URL` is set. The chat API still runs on the in-memory store and bus.

## Scheduler

The queue is the `task` table. A task is queued when it is inserted (`status = 'queued'`) and claimed by flipping it to `running`, under a lease (B-50).

- `Scheduler` has `enqueue(newTask)`, `claimNext()`, `renew(id)`, `finish(id, status)`, `reclaimExpired()`, and a `leaseMs` field. `claimNext` returns the claimed task, already `running`, or `null` when nothing is queued.
- `StoreScheduler(store, { workerId, leaseMs, maxAttempts })` is the durable one, one instance per worker loop. `workerId` defaults to `host:pid:xxxxxxxx`. It calls `Store.insertTask`, `Store.claimNextTask({ claimedBy: workerId, leaseMs })`, `Store.renewTaskLease`, `Store.finishRunningTask(id, status, workerId)` and `Store.reclaimExpiredTasks({ maxAttempts })`. On `PgStore` the claim is one statement: `UPDATE task SET status = 'running', claimed_by = …, lease_until = now() + lease, attempts = attempts + 1 WHERE id = (SELECT id … WHERE status = 'queued' ORDER BY created_at, id LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING …`, on the `(status, created_at)` index from `0001_init`. A second claimer skips the locked row, so two claims never return the same task, across processes too. Order is FIFO by `created_at`; rows inserted in one transaction share it and break the tie on `id`.
- A priority can come later as a column with a default (for example `priority smallint NOT NULL DEFAULT 0`) and an extra leading sort key. That is an additive migration and the `claimNext()` signature does not change.
- `InMemoryScheduler` is the same interface over an array, for unit tests. A restart drops it, so it has nothing to sweep.
- `SchedulerWorker(scheduler, handler, { idleMs, renewEveryMs, finishAttempts, finishRetryMs, onError, onLeaseLost })` is the poll loop: claim, `await handler(task, { signal })`, record the outcome, repeat, and sleep `idleMs` (default 1s) when the queue is empty. It handles one task at a time. A throwing claim or handler goes to `onError` and the loop keeps going. `stop()` resolves once the task in hand finishes.
- The worker records the outcome itself: `finish(id, "succeeded")` when the handler resolves, `finish(id, "failed")` when it throws. A `finish` that throws (a database blip) goes to `onError` and is tried again, `finishAttempts` times in all (default 3), waiting `finishRetryMs` (default 200ms) and doubling; renewals keep running meanwhile. `finish` goes through `Store.finishRunningTask`, which only changes a task that is still `running` under this worker's claim and returns `false` otherwise, so a handler that already called `finish` with its own status (for example `cancelled`), or a task cancelled or reclaimed mid-turn, keeps that status.
- Delivery is at-least-once. If the process dies after the handler did its work but before `finish` lands, or every `finish` try fails, the lease lapses and another worker runs the task again, up to `YARDD_TASK_MAX_ATTEMPTS` claims. B-13 runners must make a repeated turn safe: check for the turn's own result before redoing side effects (commits, PRs, messages), or key them by task id and attempt.
- `schedulerFromEnv(env)` picks the process scheduler: `StoreScheduler` on `PgStore` when `DATABASE_URL` is set, else `InMemoryScheduler`. yardd logs `yardd scheduler: postgres` or `yardd scheduler: memory` at startup, then runs a boot check (`PgStore.checkSchema`, which selects the task and lease columns with `LIMIT 0`). If the table or a lease column is missing or Postgres is down it logs `yardd scheduler: Postgres task table is not reachable (<code>): <message>. Run pnpm db:migrate with DATABASE_URL set.` and keeps serving. `42P01` is an unmigrated database, `42703` one migrated before `0002_task_lease`. yardd does not migrate on boot.
- Not done yet: the yardd process builds the scheduler but starts no worker. `yard run` (B-13, below) is the first thing that claims and runs a task, on its own in-process queue.

### Leases (B-50)

A claim holds a lease. If the yardd process dies mid-turn, the lease lapses and the task goes back to the queue instead of staying `running` forever.

- Migration `0002_task_lease` adds `claimed_by`, `lease_until`, and `attempts` to `task` (see the table below). A claim sets `claimed_by` to the worker id, `lease_until` to `now() + leaseMs`, and adds 1 to `attempts`. All lease times use the database clock (`now()`), so clock skew between hosts does not matter.
- While the handler runs, `SchedulerWorker` calls `scheduler.renew(id)` every `renewEveryMs` (default a third of `leaseMs`). A renewal only succeeds while the task is still `running` and `claimed_by` is this worker. When it returns false (cancelled, finished elsewhere, or reclaimed), the worker aborts the handler's `signal`, calls `onLeaseLost`, and does not mark the task. A renewal that throws (Postgres down) goes to `onError` and is tried again next tick. The worker times each successful claim or renewal from when it was sent; if none has been confirmed for 90% of `leaseMs` (`LEASE_SAFETY_FRACTION`), it aborts the handler's `signal` with `onLeaseLost(task, "expired")`, since a sweep may already have given the task to another worker. If the handler still resolves after that, the worker tries `finish(id, "succeeded")` once, which the store accepts only from the current holder; a handler that throws after the stop is left for the sweep to requeue. Once the turn is over, a renewal still in flight cannot restart this timer. A renewal that finds the claim gone gives `onLeaseLost(task, "taken")`, and the worker records nothing.
- `LeaseSweeper(scheduler, { everyMs, onReclaim, onError })` calls `scheduler.reclaimExpired()` at `start()` and then every `everyMs` (default 30s). The timer is `unref`ed and overlapping sweeps share one call. On `PgStore` the sweep is one statement: it locks up to 100 `running` rows whose `lease_until` has passed (`FOR UPDATE SKIP LOCKED`, so a renewing worker or another sweeper is never blocked or doubled), sends rows with `attempts < maxAttempts` back to `queued` with the lease cleared, and marks the rest `failed`. A failed row gets a `status` event `{ status: "failed", reason: "lease_expired", attempts, claimedBy }` at the task's next `seq` (`max(seq) + 1`). A writer that is mid-insert on that task holds a key-share lock on its row, so the sweep skips the task until the next sweep instead of racing it. A writer that commits its event between the sweep's snapshot and its insert makes Postgres reject the whole statement on `event_task_id_seq_key` (no task changes either); `PgStore` runs the sweep again, up to `RECLAIM_SEQ_RETRIES` (5) tries, then throws and the next sweep picks it up. A requeued task keeps its `created_at`, so it is claimed before newer work.
- With the default `maxAttempts` of 3, a task fails on its third lapsed lease. `finish` and `renew` from the worker that lost the lease return false, so its late result never lands.
- yardd starts a `LeaseSweeper` whenever the scheduler is on Postgres, even if the boot check failed, so a database that comes up or is migrated later is swept. It logs `yardd scheduler: lease <ms>ms, <n> attempts, sweep every <ms>ms` at startup, one line per sweep that requeued or failed a task, and `yardd scheduler: lease sweep failed (<code>): <message>` when a sweep throws.
- Settings, read by `leaseSettingsFromEnv`. Each must be plain decimal digits in range, or yardd refuses to start (`1e3`, `0x10`, `+5` and `1.5` are refused): `YARDD_TASK_LEASE_MS` 1000 to 86400000 (1 second to 24 hours, default 300000), `YARDD_TASK_MAX_ATTEMPTS` 1 to 1000 (default 3), `YARDD_LEASE_SWEEP_MS` 1000 up to the lease (default 30000, or the lease when that is shorter). The 24 hour cap keeps every timer under Node's 2^31-1 ms limit, above which `setTimeout` fires after 1ms; `StoreScheduler` also refuses a `leaseMs` above that limit. Keep the lease several times longer than a renewal round trip.
- Deploy order: `0002_task_lease` and B-50 go out before the yardd process starts a worker on the Postgres queue (a B-13 follow-up). The migration gives every `running` row a lapsed lease, so the first sweep requeues all of them. That is right today, because no yardd worker runs a claimed Postgres task and `yard run` uses its own in-process queue, but it would rerun live turns if workers were already running B-10 code.
- A row left `running` by a B-10 claim (before `0002_task_lease`) has no lease. The migration gives it `lease_until = now()`, so the first sweep requeues it.

`apps/yardd/test/scheduler.test.ts` covers the interface, the worker (renewal, lost lease, renewals that throw then land, the 90% stop and a turn that finishes after it, a renewal answering after the turn ended, finish after the handler with retries, a status the handler set kept), the sweeper, the lease settings and the env pick with no database. `packages/store-pg/test/claim.test.ts` checks the compiled claim SQL. `packages/store-pg/test/claim.db.test.ts` (FIFO, skip non-queued, 40 tasks across two pools with no duplicate, a new pool after close), `packages/store-pg/test/lease.db.test.ts` (claim and renew, a crashed pool's task reclaimed and finished by another, a kept lease never claimed twice under a rival sweeper, failure with a reason event after 3 lapses, a sweep that skips a task while an event write is open, a sweep retried after a seq clash and given up after 5, two concurrent sweepers, `0002` on a database with `0001` data, run twice, down and up), and `apps/yardd/test/scheduler.db.test.ts` (enqueue, close, a fresh `schedulerFromEnv` claims the same rows; a crashed process's task run by the next one's worker and sweeper; `YARDD_TASK_MAX_ATTEMPTS`) run with `TEST_DATABASE_URL`.

## `yard run` (B-13)

`yard run` runs one prompt as one harness turn in a fresh Docker workspace and prints each event as one JSON line on stdout. Status lines, the runtime choice, and warnings go to stderr.

```sh
pnpm build
pnpm yard run --harness fake "say hello"             # node apps/yardd/dist/yard.js run …
pnpm yard run --harness claude-code --network rakuen-egress -- "fix the failing test"
```

- Code: `src/yard.ts` is the bin (`yard` in `apps/yardd/package.json`), `src/yard-run.ts` parses the arguments and wires the run, and `src/turn-runner.ts` is the scheduler handler.
- Flags: `--harness fake|claude-code` (default `fake`), `--image` (default `yard-ws-headless`, never pulled), `--runtime require-runsc|auto|<name>` (default `require-runsc`), `--network` (default `none`), `--user` (default `yard`, root refused), `--project` (default `local`). A prompt that starts with `-` goes after `--`. Codex, Cursor, Gemini, and OpenCode are refused with exit 2 until their adapters run.
- Exit status: 0 when the turn completes, 1 when it fails (including a workspace that could not be created, such as no gVisor under `require-runsc`), 2 for bad usage, 130 when interrupted. The first Ctrl-C interrupts the turn through the adapter and still removes the workspace; a second exits at once. A Ctrl-C that lands while the container is being made also counts as interrupted (130), and the provider removes whatever it started. Every `docker` call runs in its own process group, so the terminal's Ctrl-C reaches `yard` and not the `docker rm` it is waiting on. A Ctrl-C before the harness has printed anything removes the workspace at once, which ends the turn, rather than waiting for a run id to interrupt.
- SIGTERM and SIGHUP are handled like SIGINT. The second of any of them is a forced exit: `yard` SIGKILLs the `docker exec` process groups and in-flight `docker` calls, runs `docker rm -f -v` on every container it made (5 s timeout each), and exits with 128 plus the signal number (130, 143, 129). An `exit` hook does the same after an uncaught error. Only SIGKILL skips it; containers carry `dev.rakuen.owner=<hostname>:<pid>` for a later sweep. The blocking `docker rm` runs outside `yard`'s process group (through a small Node wrapper that ignores SIGINT, SIGTERM, and SIGHUP), so a third Ctrl-C cannot cut it short. Writes to a closed stdout or stderr are dropped instead of crashing `yard` before it cleans up. `test/yard-bin.test.ts` runs the built bin with a `docker` stand-in on PATH to check this wiring; it skips when `dist/` has not been built, and CI builds first.
- The claude-code prompt goes to the CLI over stdin (`docker exec -i`, `claude -p` with no prompt argument), so the host's process list never shows task text.
- Flow: build a `NewTask` (org `local`), enqueue it on an in-process `InMemoryScheduler`, and start a `SchedulerWorker` whose handler is `createTurnRunner`. The runner creates the workspace (`level: "container"`), asks for the adapter bound to it, runs `startTurn` with no MCP servers and an empty `env`, prints every event through `redactSecrets`, removes the workspace in a `finally`, and reports the outcome through `onOutcome`. The worker records it (B-50): the runner returns for a turn that succeeded and throws `TurnFailedError` for one that failed, so the worker calls `finish` with `succeeded` or `failed`. The runner calls `finish(id, "cancelled")` itself only when the user's own signal (Ctrl-C) stopped the turn; an `interrupted` failure with no Ctrl-C counts as `failed`. The queue is the process's own, so `yard run` never claims anyone else's task, and a repeated turn runs in a new container.
- gVisor: the default `require-runsc` is the B-11 follow-up; a host without `runsc` fails the run before any container starts. `--runtime auto` falls back to the daemon default with the provider's warning, for local development only.
- Harnesses: `fake` is `FakeHarness`, in process; the container is still created and removed. `claude-code` is `ClaudeCodeAdapter` with `dockerSpawner(provider, ws)`, which runs `claude -p …` inside the container through `spawnExec`, and `hostEnv: {}`.
- Keys: `yard run` reads no harness key or token from the shell and embeds none. Not `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, `CLAUDE_CODE_OAUTH_TOKEN`, `CLAUDE_CONFIG_DIR`, `OPENAI_API_KEY`, `CODEX_API_KEY`, `GEMINI_API_KEY`, `CURSOR_API_KEY`, and no GitHub, Linear, or Slack token. Neither the workspace nor the CLI gets the host's `PATH` or `HOME`. So a live claude-code turn has no login inside the container and stops at the CLI's auth error until the [auth design](../harnesses/auth.md) is built; that and a network with egress are B-13's follow-ups.
- `createTurnRunner` also takes the claim context B-50's worker passes (`{ signal }`) and interrupts the turn when that lease signal aborts. It never records that as `cancelled`: it reports `failed` with reason `lease lost` and throws, and the worker leaves the status alone, since another worker may own the task. `yard run`'s worker does not print a `TurnFailedError` as an error line, because the outcome line already says how the turn ended.

Tests: `test/yard-run.test.ts` drives `runYard` against a scripted `docker` (fake harness, `require-runsc`, `--runtime auto`, flags, failed and interrupted turns, redaction, usage errors) and runs claude-code on the recorded stream in `packages/adapters/claude/test/fixtures`, both through an injected `Spawner` and through `spawnExec` with a stand-in for `docker`. `test/turn-runner.test.ts` covers create and destroy failures and a Ctrl-C during create. `test/yard-run.docker.test.ts` runs the real CLI path against a daemon when `TEST_DOCKER_IMAGE` is set, like the workspace suite; CI does not set it.

## `store-pg`

`PgStore` implements every method of the `Store` port with Kysely and the `pg` driver. [ADR 0008](../adr/0008-kysely-for-postgres.md) records why Kysely and not Drizzle.

- The constructor takes a `pg.Pool` (shared, the caller closes it) or a connection string (the store owns the pool and `close()` ends it). The store never reads `process.env`. A store-owned pool listens for `error` on idle clients (a server restart or `pg_terminate_backend`), so Node does not exit; the default `logPoolError` prints the code and message only, and `new PgStore(url, { onPoolError })` replaces it. An injected pool is the caller's to listen on. A store-owned pool also gives up connecting after 5s (`connectionTimeoutMillis`, overridable in the options), so an unanswering host fails the boot check instead of hanging it.
- `checkSchema()` runs `SELECT id, status, claimed_by, lease_until, attempts FROM task LIMIT 0` and rejects when Postgres is unreachable or not migrated (`42P01` with no `task` table, `42703` before `0002_task_lease`).
- `claimNextTask(claim?)`, `renewTaskLease`, `finishRunningTask(id, status, claimedBy?)` and `reclaimExpiredTasks({ maxAttempts, limit })` are the B-10 claim and the B-50 leases; see [Leases](#leases-b-50). A claim with no options uses the store's own holder id (`store.claimant`, `pg-store:<uuid>`) and the 5 minute default. `finishRunningTask` without `claimedBy` does not check the holder, as in B-10.
- `insertTask` always writes `status: 'queued'`. `updateTaskStatus` throws when the task does not exist.
- `appendEvent` maps the Postgres unique violation (`23505`) on `event_task_id_seq_key` to `DuplicateEventError`, exported from the package. Other errors are rethrown unchanged.
- `listEvents(taskId, afterSeq)` returns rows with `seq > afterSeq`, ascending. `budget` and `payload` are `jsonb` and round-trip as written. `seq` is `bigint` in Postgres and a JS number in the domain. `ts` must be an ISO 8601 time with `Z` or an offset (`appendEvent` throws a `RangeError` otherwise, since Postgres would read a bare time in the session TimeZone). It comes back as millisecond UTC in `toISOString()` form, so send `new Date().toISOString()` and expect sub-millisecond digits to be dropped.
- `src/mapping.ts` is the only place snake_case columns become camelCase fields.

### Tables (migrations `0001_init`, `0002_task_lease`)

| Table      | Notes                                                                                                                                 |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `org`      | `id`, `name`, unique `slug`.                                                                                                          |
| `project`  | FK to `org`, `repo_url`.                                                                                                              |
| `task`     | The tree: `parent_id` (nullable self-FK), `root_id`, `depth >= 0`. `budget` jsonb, `needs_gui`. Lease columns from `0002`. See below. |
| `turn`     | One harness turn: `task_id`, `run_id`, `session_id`, `harness`, `status`, `usage` jsonb, timestamps. No port method writes it yet.    |
| `event`    | `seq` bigint, `type`, `ts` timestamptz, `payload` jsonb, `root_id`, `project_id`. `UNIQUE (task_id, seq)`.                            |
| `evidence` | The `Evidence` fields, `kind` checked against `EvidenceKind`, `claims text[]`.                                                        |
| `note`     | `status` is `active`, `pending_review`, or `rejected`. `author_task_id` is nullable.                                                  |

`task.parent_id` is null exactly when `depth = 0`. `role` and `status` have check constraints over `TaskRole` and `TaskStatus`. `task` is indexed on `parent_id`, `root_id`, and `(status, created_at)` for the B-10 FIFO claim.

`0002_task_lease` (B-50) adds `claimed_by text NULL` (holder of the current claim; kept after finish, cleared on requeue), `lease_until timestamptz NULL` (cleared on finish and on requeue), `attempts integer NOT NULL DEFAULT 0` with `CHECK (attempts >= 0)`, and an index on `(status, lease_until)` for the sweep. It is additive and every statement is guarded (`IF NOT EXISTS`), so existing rows and readers are unchanged; its down drops the index and the three columns.

The migration runs in one transaction and holds an `ACCESS EXCLUSIVE` lock on `task` until it commits, so claims, inserts and reads of `task` wait. Adding the columns is a metadata change, but the `attempts` check scans the table and the index build reads it. On 2 million rows (local Postgres 16) that was about 1.7s. For a big table, build the index first without blocking writes, then migrate:

```sql
ALTER TABLE task ADD COLUMN IF NOT EXISTS lease_until timestamptz;  -- metadata only, brief lock
CREATE INDEX CONCURRENTLY IF NOT EXISTS task_status_lease_until_idx ON task (status, lease_until);
SELECT indisvalid FROM pg_index WHERE indexrelid = 'task_status_lease_until_idx'::regclass;  -- must be true
```

Run these outside a transaction. If `indisvalid` is false (the build failed), `DROP INDEX CONCURRENTLY task_status_lease_until_idx` and build it again. Then `pnpm db:migrate` skips the column and the index (`IF NOT EXISTS`) and holds the lock only for the check scan and the `running` backfill: about 0.5s on the same 2 million rows.

There is no `api_key` table. better-auth owns it in B-30 (ADR 0006), and the migration says so in a SQL comment. The migration does not create the `vector` extension: the compose init script does, and the embedding column waits for B-17. Kysely's bookkeeping tables are `rakuen_migration` and `rakuen_migration_lock`. They are created unqualified, so they land in the first schema on the connection's `search_path`, next to the tables. A `DATABASE_URL` with `options=-c search_path=rakuen` keeps both in `rakuen`. `migrate({ schema })` pins the bookkeeping to one schema; only pass it when that schema is also first on `search_path`.

### Migrate

```sh
DATABASE_URL=postgres://USER:PASSWORD@localhost:5432/DB pnpm db:migrate
# same as: pnpm --filter @rakuen/store-pg migrate
```

It builds the package, applies pending migrations, and prints each one applied. A second run prints `already up to date` and exits 0. `src/bin/migrate.ts` is the only code in the package that reads `DATABASE_URL`. To add a migration, add `src/migrations/NNNN_name.ts`, register it in `src/migrations/index.ts`, and update `src/schema.ts`. Never edit a shipped migration. `docs/docs-map.json` points `**/migrations/**` at this page, and the path needs owner approval to merge.

### Tests

`packages/store-pg/test/` has pure tests (row mapping, the `23505` mapping, migration order, and the compiled migration SQL) that always run. `store.db.test.ts` runs only when `TEST_DATABASE_URL` is set. It creates a unique schema, migrates into it through `search_path`, runs the round-trip checks, and drops the schema. Point it at a throwaway database, never a shared one:

```sh
TEST_DATABASE_URL=postgres://USER@localhost:5432/rakuen_test pnpm vitest run packages/store-pg
```

The unit job has no database and reports those tests as skipped. `CI / postgres pgvector` runs them against the compose Postgres and fails if they skip. See [deployment](deployment.md).

## `bus-pg`

`PgBus` implements the `Bus` port with LISTEN/NOTIFY (B-09). There is no broker.

- The constructor takes a `pg.Pool` and an optional `channel` (default `rakuen_events`). `subscribe` opens one dedicated LISTEN connection on first use; `ready()` resolves once it is listening. `close()` releases that connection and leaves the pool open. If the LISTEN connection errors or ends, it is discarded, the error goes to `onError`, and the bus listens again on a fresh connection with doubling backoff (`reconnectDelayMs`, default 100ms, capped by `maxReconnectDelayMs`, default 5s) while subscribers remain. Events published while it was down are not replayed; catch up with `listEvents`.
- `publish` sends the whole event as JSON on the channel. An event too big for NOTIFY (about 7.9KB) goes as a pointer `{ id, taskId, rootId }`, and subscribers read the row from the `event` table, so append it with `PgStore.appendEvent` before publishing.
- Handlers are filtered by `taskId` and `rootId`. `unsubscribe` stops delivery. A throwing handler is reported to `onError` and does not stop the others.
- Delivery is at-least-once and nothing is replayed for a late subscriber: consumers dedupe with `dedupeBySeq` and catch up with `Store.listEvents(taskId, afterSeq)`.
- `test/bus.db.test.ts` uses the same `TEST_DATABASE_URL` gate and a per-run schema and channel.

Related: [core ports](core.md), [deployment](deployment.md), ADR 0002, [ADR 0008](../adr/0008-kysely-for-postgres.md).
