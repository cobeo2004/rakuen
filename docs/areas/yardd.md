# Control plane (`yardd`)

`apps/yardd` is a Hono process. It is the API, and later the scheduler and the Captain loop.

What runs today:

- `GET /health` returns `{ ok: true, service: "yardd" }`. `GET /ready` returns the same plus `ready: true`. Neither checks Postgres.
- `InMemoryScheduler` is a FIFO queue in the process. A restart drops it. The durable scheduler is B-10.
- `CaptainLoop.tick` checks that a project id was provided and returns `woke: false`. It does not start Claude.
- The image is `apps/yardd/Dockerfile`. It compiles with `tsc -b` and listens on `YARDD_PORT` (8787).

`packages/store-pg` and `packages/bus-pg` are the Postgres adapters for this process. Both classes extend the unimplemented bases in core and throw. Migrations do not exist yet. When they do, `docs/docs-map.json` points `**/migrations/**` at this page.

Related: [core ports](core.md), [deployment](deployment.md), ADR 0002.
