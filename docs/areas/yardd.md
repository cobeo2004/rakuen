# Control plane (`yardd`)

`apps/yardd` is a Hono process. It is the API, and later the scheduler and the Captain loop.

What runs today:

- `GET /health` returns `{ ok: true, service: "yardd" }`. `GET /ready` returns the same plus `ready: true`. Neither checks Postgres.
- `YARDD_WORKSPACE_DEV=1` also mounts the task workspace API on an in-memory store and bus (not a second SQL dialect). Auth is the header stand-in `x-rakuen-role`, `x-rakuen-user`, and `x-rakuen-org` until better-auth lands. Harness turns use `@rakuen/adapter-fake` with the capability flags from `HARNESS_CAPABILITIES`, so Cursor still cannot steer.
- `GET /api/tasks/:id/workspace` is the shell payload. `GET /api/tasks/:id/chat` and `POST /api/tasks/:id/chat` are the chat pane. A post body is `{ text, targetTaskId, mode: "steer" | "queue" }`. Messages are `chat.message` task events. A queue resumes that target's harness with the session id already on the book. Steer calls `adapter.steer` and does not open a second turn. `GET /api/tasks/:id/events` is the task event log. `GET /api/tasks/:id/events/stream` is the SSE feed. A viewer, or a member who did not start the tree, can read and gets 403 on send.
- `InMemoryScheduler` is a FIFO queue in the process. A restart drops it. The durable scheduler is B-10.
- `CaptainLoop.tick` checks that a project id was provided and returns `woke: false`. It does not start Claude.
- The image is `apps/yardd/Dockerfile`. It compiles with `tsc -b` and listens on `YARDD_PORT` (8787).

`packages/store-pg` and `packages/bus-pg` are the Postgres adapters for this process. Both classes extend the unimplemented bases in core and throw. Migrations do not exist yet. When they do, `docs/docs-map.json` points `**/migrations/**` at this page.

Related: [core ports](core.md), [deployment](deployment.md), ADR 0002.
