# Control plane (`yardd`)

`apps/yardd` is a Hono process. It is the API, and later the scheduler and the Captain loop.

What runs today:

- `GET /health` returns `{ ok: true, service: "yardd" }`. `GET /ready` returns the same plus `ready: true`. Neither checks Postgres.
- The same process mounts the task chat API on an in-memory store and bus (not a second SQL dialect). The role header is `actorFromHeaders`, shared with recording. Steer uses `terminalMode`. Harness turns use `@rakuen/adapter-fake` with the flags from `HARNESS_CAPABILITIES`, so Cursor still cannot steer.
- `GET /api/tasks/:id/workspace` is the shell payload. `GET /api/tasks/:id/chat` and `POST /api/tasks/:id/chat` are the chat pane. A post body is `{ text, targetTaskId, mode: "steer" | "queue" }`. Messages are `chat.message` task events. A queue resumes that target's harness with the session id already on the book. Steer calls `adapter.steer` and does not open a second turn. `GET /api/tasks/:id/events` is the task event log. `GET /api/tasks/:id/events/stream` is the SSE feed. A viewer, or a member who did not start the tree, can read and gets 403 on send.
- `InMemoryScheduler` is a FIFO queue in the process. A restart drops it. The durable scheduler is B-10.
- `CaptainLoop.tick` checks that a project id was provided and returns `woke: false`. It does not start Claude.
- The image is `apps/yardd/Dockerfile`. It compiles with `tsc -b` and listens on `YARDD_PORT` (8787).
- `GET` is unchanged. A websocket at `/pty` attaches `WorkspaceProvider.openPty`. Query params `taskId`, `role`, `userId`, and `startedBy` are a stand-in until better-auth. Owners and admins steer any tree. A member steers a tree they started. Viewers get output, and an `input` message is answered with `rejected` without writing the PTY. Output is passed through `redactSecrets` before scrollback or the socket. Reconnect replays the scrollback. `resize` updates the session. If the socket buffer passes 256KB, the hub pauses the PTY. Keystroke audits store the user id and the byte count, not the text. Closing the task closes the PTY. Terminal output is also offered to the recording controller, which drops it while recording is paused. `/api/recording` and `/api/memory` implement pause, pause requests, the cast, org recording settings, and the memory review queue. Role is the `x-rakuen-role` header until better-auth. A viewer pause returns 403. Pending notes are omitted from `?as=agent`.

`packages/store-pg` and `packages/bus-pg` are the Postgres adapters for this process. Both classes extend the unimplemented bases in core and throw. Migrations do not exist yet. When they do, `docs/docs-map.json` points `**/migrations/**` at this page.

Related: [core ports](core.md), [deployment](deployment.md), ADR 0002.
