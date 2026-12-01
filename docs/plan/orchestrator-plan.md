# Multi-harness Captain → Worker orchestrator: research and plan

*Prepared for Simon, Tue 1 Dec 2026 (AEDT). **Revised 11:30 AEDT with Simon's decisions (§0.1), sandbox choice (§9), harnesses (§10), portability (§11), auth (§12) and Cloudflare (§13). Superseded parts of §4–§6 remain for context; where they conflict, §0.1 and §7–§14 win.** Previous version: orchestrator-plan.v1.md. Sources were read this session: box-yard cloned at commit `0b8ec16` (committed 30 Nov 2026 13:46 −05:00, which is 1 Dec 05:46 AEDT) and trycua/cua cloned the same day. Star counts and licences come from the GitHub API on 1 Dec 2026.*

---

## 0. TL;DR

- **box-yard already covers more of what you want than you might expect.** It runs four harnesses (Claude Code, Codex, Cursor CLI, OpenCode), lets workers spawn sub-workers recursively (default depth 3, configurable 1–6, and each sub-task can pick its own harness), and gives every project a curated, shared "project notes" memory. It has **no code graph**, **no desktop or VM computer-use or evidence capture**, **no Gemini CLI**, and Linear/Slack only appear as MCP connectors passed into sessions, not as places tasks come from.
- **trycua/cua fits the "computer per workspace" piece well.** It is MIT for the SDK, CLI, Driver and Lume. Its sandboxes come as gVisor containers, QEMU or Lume VMs (Linux, Windows, macOS images) or run in your own AWS/GCP/Modal account. It can take screenshots and record the screen. Through the Agent Client Protocol it can run **Claude Code, Codex, Gemini CLI, OpenCode, Goose and others inside the sandbox**, with MCP servers you pass in. Cua's hosted cloud ended on 18 Oct 2026, so you run sandboxes yourself.
- **Recommendation: build a fresh, slim core in TypeScript and borrow box-yard's proven patterns (it's MIT).** Make a "context plane" MCP server the centre of the design. It serves orchestration tools, shared memory and the code graph, and every harness at every depth connects to it. Use cua as the workspace/computer provider and git worktrees as the cheap default.
- **MVP:** a Captain plus 2 harness adapters (Claude Code and Codex). Each worker gets its own git worktree, workers can spawn sub-workers to depth 2, and everyone shares one MCP context plane (memory plus a code graph from an existing tool). Work goes out as GitHub PRs. Evidence desktops (cua), Linear/Slack and more harnesses come in Phase 2.

---

## 0.1 Decisions (made by Simon, 1 Dec 2026)

These replace any SQLite, "pick 2 harnesses", fork-vs-fresh or Mac-specific options mentioned in sections 1–6.

| # | Decision | What it means |
|---|---|---|
| D1 | **Build fresh in TypeScript**, borrowing box-yard patterns (MIT) | Copy the ideas (read-only Captain, wake rules, curated notes, `spawn_subtasks` semantics, seq-numbered event log, WIP-ref pushes, fake harnesses) and lift code where useful, keeping the MIT notice. |
| D2 | **TypeScript + Postgres + Docker from day one** (no SQLite phase) | `docker-compose.yml` brings up `postgres` (with pgvector), `yardd` (API, scheduler and the context-plane MCP) and `web`. Workers are Docker containers started by `yardd`. Migrations use Drizzle or Kysely (both also speak D1; see §11). |
| D3 | **All five harnesses in the MVP:** Claude Code, Codex, Cursor CLI, Gemini CLI, OpenCode | Order and adapters are in §10. Cursor isn't in cua's ACP harness list, so it gets a direct-CLI adapter. Gemini wasn't in box-yard, so there's no prior code to borrow (its README documents `gemini -p … --output-format stream-json`). |
| D4 | **Runs on Simon's own machine, which is not a Mac** | No Lume, no Cua Spaces app, no macOS VMs. Use Linux containers (Docker + gVisor) and, where KVM exists, QEMU Linux/Windows VMs. The assumptions are listed in §9.3. |
| D5 | **Sandbox: cua's local runtime (Docker + gVisor, `ghcr.io/trycua/linux:24.04` desktop image) behind our own `WorkspaceProvider`**. Runner-up: **E2B Embed** (self-hosted Firecracker). | Reasoning in §9. |
| D6 | **Auth with better-auth** | 2FA/TOTP, passkeys, organizations with RBAC, API keys, and Postgres or D1. See §12. |
| D7 | **Two deployment targets:** self-hosted docker-compose, and Cloudflare (Workers + Durable Objects + Containers) | Plus a hybrid of a CF control plane with self-hosted runners for desktops. See §13. |

## 1. How box-yard works (what I actually read)

Repo: https://github.com/agentsystemlabs/box-yard (MIT, © 2026 Cody Seibert). The README opens with a warning: it is *"built for one person's workflow… Expect breaking changes… fork or clone it and bend it into what you need it to be."*

### Roles (three tiers, not two)
| Role | What it is | Tools |
|---|---|---|
| **Coordinator** | The top-level chat. Each message runs `claude -p --resume <session>`, so it keeps context across messages and restarts. | Box Yard MCP at `/mcp`: `create_project`, `send_to_captain`, `ask_captain`, `wait_for_captain`, schedules, hooks, connectors… |
| **Captain** (one per project) | A persistent Claude Code or Codex session, created lazily, with no process while idle. It owns its project's notes, task history and compaction history. | `create_task`, `create_tasks` (up to 100 in one call, with a shared `common_prompt`), `send_to_task`, `wait_for_tasks`, `list_tasks` (with a query), model/effort routing, notes curation. It gets a **read-only** partial clone of the repo (`repo_clone`, plus Read/Grep/Glob only) and **cannot edit or run anything**. |
| **Task / worker** | A headless Claude Code, Codex, Cursor or OpenCode agent with its own folder. Each turn is one headless run (Claude: `claude -p --session-id` the first time, `--resume` after). | Worker MCP tools served by `runner/box-runner.mjs`: `ask_user`, `message_agent`, `list_agents`, `message_parent`, `message_captain`, `suggest_note`, `read_notes`, `publish_artifact`, `report_preview`, `spawn_subtasks`, `wait_for_subtasks`, `cancel_subtasks`, `compaction_history`… |

Only Claude Code and Codex can be Coordinator or Captain (`MANAGER_CLIS`). Cursor and OpenCode are task-only (`shared/agentCli.ts`).

### Dispatch and routing
- Routing: follow-ups go back to the same task's session (`send_to_task`). Mid-turn messages queue, or can **steer** a running Claude Code or Codex turn. New work gets `create_task`. A new repo gets `create_project` plus a new Captain. Multi-repo work fans out to several Captains.
- Wake-up rules: task events wake the project's Captain first. The Captain decides whether to report upward, and an "FYI" marker avoids waking the Coordinator. Questions, failures and fan-out replies always wake it (`server/captainWake.ts`).
- Model and effort routing comes from `routing.yaml` rules, with priority queues (high/normal).

### Recursive sub-workers (already there)
- `spawn_subtasks` takes `tasks[]`, each with `title`, `prompt`, `runs_on` (`same|box|local|docker|gpu|ssh`), `agent` (`claude|codex|cursor|opencode`), `model` and `effort`. *"Sub-tasks can start their own, down to the depth limit."* `SUBTASK_MAX_DEPTH = { default: 3, min: 1, max: 6 }`. There is also a per-task fan-out limit (`server/subtasks.ts`).
- Descendants have to stay in the **same physical environment type** as the root task (Docker stays Docker, and so on). RunPod and Vast GPU boxes can't spawn sub-tasks at all (`docs/subtask-environments.md`).

### Isolation and where work runs
- Default: unsandboxed local folders `~/boxyard-workspaces/<task_id>`, running as your user.
- Providers (`server/providers/`): local, **Upstash Box** (cloud sandboxes that keep running when the laptop is closed), Docker, SSH machines (your old laptops or a Mac mini, picked by label), Daytona, RunPod, Vast.ai.
- These are separate clones per task, not git worktrees. Each box keeps a bare mirror per repo, task clones use `git clone --reference`, and each task gets its own branch.
- Pool and placement: tasks stay with their project's box, then an empty box, then a new box, then a shared least-loaded box. There are slot limits, auto-sizing and disk cleanup.
- Durability: after every turn it pushes the branch plus uncommitted work to a hidden ref `refs/boxyard/wip/<task>`. It archives the CLI session and event log, restores onto any box, and turns survive server restarts because they run detached.

### Communication and state
- Workers never call the server. The runner appends events to `events.jsonl` in the task folder, and optionally to a Redis stream (Upstash). The server polls these with sequence-number dedupe (`server/bus.ts`).
- Agent-to-agent messages go through the server and are rate-limited.
- All state is in **SQLite (WAL)**: transcripts, questions, PRs, previews, notes, artifacts, a usage and cost ledger, and turn records. Redis is "only the message bus".

### Shared "memory" today
- **Project notes:** a small curated set of lasting rules (default 25 notes, about 4k tokens) that every agent starts with. Agents can only *suggest* notes. The Captain runs a "notes retro" after a task finishes or its PR merges and accepts, merges or rejects each suggestion.
- Compaction-history summaries per task, and `related_tasks` / `list_tasks query` to find earlier work.
- **No code graph or semantic code index.** I searched the repo for tree-sitter, SCIP, embeddings and code graph and found nothing like that. Captains just Read and Grep a read-only clone.

### Other pieces
- Web app (React and TanStack Query, over REST and SSE).
- GitHub: PRs, live PR state on resume, polling for new PR comments, a merge hook template, multiple GitHub identities.
- Hooks on task events (`task.finished`, `task.pr_ready`, `pr.merged`…), cron schedules, connectors (external MCP servers such as Gmail, Notion, Linear and Slack, passed into chosen sessions with OAuth), previews via public URLs, `publish_artifact`, and spoken replies.

### Tech stack
Node ≥22.12, TypeScript, Express 5, better-sqlite3, `@modelcontextprotocol/sdk`, `@upstash/box`, ws, zod, React 19 with Vite and Tailwind, and Vitest. It has fake harness CLIs for tests (`scripts/fake-claude.mjs`, `fake-codex.mjs`, `fake-cursor.mjs`, `fake-opencode.mjs`). `docs/harness-integration.md` is a 15-surface checklist for adding a new harness, which shows how much each adapter touches. Size: `server/mcp.ts` is about 3.7k lines and `runner/box-runner.mjs` about 3.5k lines.

---

## 2. trycua/cua: the computer for each workspace

Repo: https://github.com/trycua/cua (about 33k stars, last push 30 Nov 2026). Docs: https://cua.ai/docs

| Piece | What it gives you | Licence |
|---|---|---|
| **cua SDK + `cua` CLI** (Rust core; Python `pip install cua`, TS `@trycua/cua`, Rust `cua-sdk`) | Sandboxes: `cua sb create ubuntu --name dev` (a **gVisor container**), `cua sb exec`, `cua sb screenshot`. Local runtimes through `cua-vmm`: **Lume** (macOS and Linux VMs on Apple Silicon), **QEMU**, and OCI containers with Docker/Podman plus gVisor. Images: `ghcr.io/trycua/linux:24.04`, `windows:2022`, `macos:26`. You can run them in **your own AWS / GCP / Modal** account (`on="aws"`…). It also has sandbox services and sidecars, public share URLs and port forwarding. | MIT |
| **`sandbox.agents()`** | Runs a coding-agent harness **inside** the sandbox over the **Agent Client Protocol**. Harness ids: `claude-code`, `openai-codex`, `gemini-cli`, `google-antigravity`, `opencode`, `goose`, `pi`, `hermes`, `openclaw`. **Cursor isn't in the list.** It streams normalised events with a cursor, supports follow-ups (same session, queued mid-turn) and interrupts, and passes **`mcp_servers`** (URL or command) to the harness. Runs survive the caller exiting and can be reattached. Keys are passed per run, stored at mode 0600 and redacted. | MIT |
| **Cua Driver** | Background computer-use for macOS, Windows and Linux: inspecting and operating native apps and browsers. It runs as **an MCP server over stdio (`cua-driver mcp`)**, plus a CLI and SDKs, and has documented setup for Claude Code, Codex, Cursor and others. | MIT |
| **cua-spacesd** (inside the sandbox, port 3211) | Processes, files, screenshots, input, low-latency video and audio streaming, and **`record_screen()` → `ScreenRecording` → `Recorded`**, which gives you recordings to use as evidence. | FSL-1.1-MIT (free to use and self-host; no competing hosted service; each release becomes MIT after 2 years) |
| **Cua Spaces** (desktop app) | Full desktops ("Spaces") on your Mac, other machines you own or your own cloud. Includes multiplayer cursors, and "teleport" to move a signed-in app such as Chrome or Claude Code into a Space after you approve. It needs **macOS 26+** for the app. Free for individuals; Pro is $18 a month. | FSL-1.1-MIT |
| **Lume** | Local macOS and Linux VMs on Apple Silicon through Virtualization.framework. | MIT |
| **cua-bench** | Computer-use tasks and evals, with trajectories (`trajectory.json` plus screenshots). | MIT (Driver Bench is FSL) |
| CI | A GitHub Action, `trycua/cua/.github/actions/cua-sandbox@main`, creates a sandbox, runs tests, uploads logs and a screenshot, and always deletes the sandbox. | MIT |

Watch-outs:
- **Cua Cloud and Fleets ended on 18 Oct 2026.** `on="cloud"` now fails, so you run sandboxes locally or in your own cloud account.
- `cuabot` and several older Python packages (`cua-computer`, `cua-agent`…) are deprecated. `cuabot` has known security issues, so don't use it.
- The optional `cua-perception` extension contains AGPL artifacts. Leave it out.

**Why it matters for you:** cua can do two jobs at once. It is the **workspace runtime** (a container or VM per workspace, with a desktop) and also a **second harness launcher**, because its ACP runner already covers Claude Code, Codex, Gemini CLI and OpenCode with MCP pass-through. That lets you skip writing several adapters yourself.

---

## 3. Building blocks for shared memory and the code graph (all verified to exist)

**MCP is the common interface.** Claude Code, Codex, Cursor CLI, Gemini CLI and OpenCode all accept MCP servers, and cua's ACP runner passes `mcp_servers` through. If memory and the code graph are exposed as MCP servers, every harness at every depth reads and writes the same context.

### Code graph / code intelligence
| Project | What it is | Licence / stars (1 Dec 2026) |
|---|---|---|
| [oraios/serena](https://github.com/oraios/serena) | An MCP toolkit for semantic code retrieval and editing built on language servers (LSP): find symbols, references, symbol-level edits. | licence "NOASSERTION" in the API (check it) / ~31.9k |
| [colbymchenry/codegraph](https://github.com/colbymchenry/codegraph) | "Pre-indexed code knowledge graph, auto syncs on code changes, for Claude Code, Codex, Gemini, Cursor, OpenCode". | MIT / ~79k |
| [DeusData/codebase-memory-mcp](https://github.com/DeusData/codebase-memory-mcp) | Local code intelligence: code, docs and infra in a persistent graph, served over MCP. | MIT / ~49k |
| [abhigyanpatwari/GitNexus](https://github.com/abhigyanpatwari/GitNexus) | "Zero-server code intelligence engine". | NOASSERTION (check it) / ~49k |
| [CodeGraphContext/CodeGraphContext](https://github.com/CodeGraphContext/CodeGraphContext) | An MCP server and CLI that indexes local code into a graph DB. | MIT / ~4.5k |
| [vitali87/code-graph-rag](https://github.com/vitali87/code-graph-rag) | Graph RAG over multi-language monorepos. | MIT / ~5.5k |
| [johnhuang316/code-index-mcp](https://github.com/johnhuang316/code-index-mcp) | An MCP server for indexing and searching code. | MIT / ~1k |
| [tree-sitter/tree-sitter](https://github.com/tree-sitter/tree-sitter) | An incremental parser. It's the base layer for a symbol and call graph you build yourself. | MIT / ~27.6k |
| [scip-code/scip](https://github.com/scip-code/scip) (moved from sourcegraph/scip) + [sourcegraph/scip-typescript](https://github.com/sourcegraph/scip-typescript) | A precise, compiler-grade code-intelligence index format (definitions and references across files). | Apache-2.0 |
| Aider's repo-map idea ([Aider-AI/aider](https://github.com/Aider-AI/aider)) | A ranked tree-sitter symbol map that fits in a prompt budget. | Apache-2.0 |

Note: Kùzu ([kuzudb/kuzu](https://github.com/kuzudb/kuzu)), an embedded graph DB that several code-graph tools used, is **archived**. Don't build on it.

### Memory
| Project | What it is | Licence / stars |
|---|---|---|
| [modelcontextprotocol/servers](https://github.com/modelcontextprotocol/servers) (`memory`) | The reference knowledge-graph memory MCP server (entities, relations, observations). | ~92k |
| [getzep/graphiti](https://github.com/getzep/graphiti) | Real-time, temporal knowledge graphs for agents. It has an MCP server. | Apache-2.0 / ~33k |
| [mem0ai/mem0](https://github.com/mem0ai/mem0) | A memory layer for agents (OpenMemory MCP). | Apache-2.0 / ~70k |
| [topoteretes/cognee](https://github.com/topoteretes/cognee) | Agent memory platform (graph plus vector). | Apache-2.0 / ~34k |
| [letta-ai/letta](https://github.com/letta-ai/letta) | Stateful agents with self-editing memory. | Apache-2.0 / ~25.6k |
| [basicmachines-co/basic-memory](https://github.com/basicmachines-co/basic-memory) | Markdown-file memory over MCP. | **AGPL-3.0** (avoid embedding it) |

### Harness runners and protocols
- [agentclientprotocol/agent-client-protocol](https://github.com/agentclientprotocol/agent-client-protocol) (ACP, Apache-2.0): "connecting any editor to any agent". Cua uses it to drive harnesses.
- Harness CLIs: [openai/codex](https://github.com/openai/codex), [google-gemini/gemini-cli](https://github.com/google-gemini/gemini-cli), [anomalyco/opencode](https://github.com/anomalyco/opencode) (moved from sst/opencode), Claude Code plus [claude-agent-sdk-typescript](https://github.com/anthropics/claude-agent-sdk-typescript), and the Cursor CLI `cursor-agent` (https://cursor.com/docs/cli/overview).
- Isolation alternatives: [dagger/container-use](https://github.com/dagger/container-use) (a container plus git branch per agent), [e2b-dev/E2B](https://github.com/e2b-dev/E2B), [daytonaio/daytona](https://github.com/daytonaio/daytona), and plain `git worktree`.
- Bus and observability: [nats-io/nats-server](https://github.com/nats-io/nats-server) (JetStream), Redis Streams, Postgres LISTEN/NOTIFY; [langfuse/langfuse](https://github.com/langfuse/langfuse) and OpenTelemetry.

### Integrations
- GitHub: a GitHub App (webhooks and scoped installation tokens) and [github/github-mcp-server](https://github.com/github/github-mcp-server) (MIT).
- Linear: official MCP (https://linear.app/docs/mcp), webhooks (https://linear.app/developers/webhooks) and an Agents API for assigning issues to an agent (https://linear.app/developers/agents).
- Slack: [slackapi/bolt-js](https://github.com/slackapi/bolt-js) (MIT) for a Slack app (mentions, slash commands, buttons). [korotovsky/slack-mcp-server](https://github.com/korotovsky/slack-mcp-server) is a community MCP. Slack also documents an MCP server at docs.slack.dev.

---

## 4. Proposed architecture

```
 Simon ─┬─ Grok Bot (紬凛太郎, your "CEO / chief of staff")  ← talks to the yard via its API/MCP
        ├─ Slack app  ─┐
        ├─ Linear      ├─► Intake adapters ──► Intent
        └─ Web UI     ─┘                        │
                                                ▼
┌──────────────────────── CONTROL PLANE (yardd, TypeScript) ──────────────────────────┐
│ Coordinator ▸ Captain (one per project) ▸ Worker ▸ Sub-worker … (a task tree)       │
│ Scheduler/queue · budgets (tokens, $, depth, fan-out) · task tree in Postgres/SQLite│
│ Event log (append-only, seq-numbered) · Notifier (GitHub / Linear / Slack out)      │
└───────▲───────────────────────────────┬──────────────────────────────────▲──────────┘
        │ events                        │ start/resume/steer/stop          │ MCP (scoped token per task)
        │                               ▼                                  │
┌───────┴──────────── WORKER RUNTIME (one per task) ─────────────┐  ┌──────┴───────────── CONTEXT PLANE ─────────────────┐
│ Workspace provider: git worktree │ Docker/gVisor │ cua VM/desktop│  │ yard-mcp (one endpoint, three tool groups):        │
│ Harness adapter: Claude Code │ Codex │ Cursor │ Gemini │ OpenCode│  │  • orchestration: spawn_subtasks, message_parent,  │
│   (ACP via cua where possible, headless CLI otherwise)          │  │    ask_user, report_status, report_evidence        │
│ Local runner: events.jsonl, evidence capture, git push of wip   │  │  • memory: notes, decisions, facts, task recaps    │
│ cua-driver MCP (desktop control) inside the sandbox             │  │  • codegraph: symbols, refs, callers, impact, map  │
└─────────────────────────────────────────────────────────────────┘  │ Memory store (Postgres+pgvector → later Graphiti)  │
                                                                     │ Code graph service (indexer per repo@commit)       │
                                                                     │ Artifact/evidence store (S3/disk + signed URLs)    │
                                                                     └────────────────────────────────────────────────────┘
```

### Components
1. **Control plane (`yardd`)**. It keeps the task tree (`parent_id`, `depth`, `root_id`), turns, queue, placement and budgets. It runs the Coordinator and Captain sessions the way box-yard does: persistent harness sessions with read-only tools. A Captain is just a task node with a "manager" policy: read-only workspace, orchestration tools, and no write or exec. **Grok Bot plugs in above it as the Coordinator**, calling the yard's API/MCP (create project, send to captain, status).
2. **Harness adapter interface** (one small TypeScript interface):
   ```ts
   interface HarnessAdapter {
     id: 'claude-code'|'codex'|'cursor'|'gemini'|'opencode'|string
     capabilities: { steer: boolean; resume: boolean; mcp: boolean; manager: boolean }
     startTurn(ws: Workspace, req: { sessionId?: string; prompt: string; mcp: McpServerSpec[]; model?: string; effort?: string; env: Record<string,string> }): AsyncIterable<NormalizedEvent>
     steer?(runId: string, msg: string): Promise<void>
     interrupt(runId: string): Promise<void>
     usage(run: RunResult): Usage   // tokens/cost normalised
   }
   ```
   There are two implementation families:
   - **(a) ACP through cua `sandbox.agents()`**, which covers Claude Code, Codex, Gemini CLI, OpenCode and Goose.
   - **(b) Direct headless CLI**, which covers Cursor (`cursor-agent`) and anything cua doesn't support, plus fast local runs without a sandbox.
   
   Every adapter gets a **fake harness** for tests (box-yard's pattern). Use box-yard's `docs/harness-integration.md` as the checklist.
3. **Workspace provider interface** (`create/exec/files/snapshot/destroy/screenshot/record`). Levels:
   - `worktree`: a local `git worktree add` per task. Cheapest, and the MVP default.
   - `container`: a cua gVisor sandbox or Docker.
   - `desktop`: a cua Linux VM or container image with cua-spacesd, or a macOS VM through Lume on Apple Silicon.
   
   Sub-workers inherit the parent's level by default (box-yard's rule) but may "downgrade" to a worktree inside the same container.
4. **Task and message bus.** The worker appends seq-numbered events to `events.jsonl`. The control plane tails them (locally, or through cua's event cursor), and Postgres LISTEN/NOTIFY wakes things up. Add NATS JetStream or Redis Streams only when workers run on remote machines. Message types: `turn.*`, `tool.*`, `subtask.spawned/finished`, `question`, `evidence`, `pr.*`, `status`. Parents wake on child events, as in box-yard's Captain wake rules.
5. **Shared memory service** (behind `yard-mcp`), in three layers:
   - **Project notes**: curated rules every agent starts with. Workers *suggest* notes and the Captain curates them (box-yard's retro pattern works well and prevents memory rot).
   - **Decision and fact log**: append-only, scoped to project, task subtree or global, with provenance (who, when, which commit). Searchable with FTS plus vectors.
   - **Task recaps**: a compact summary written at the end of each turn, so siblings and parents can read "what my sibling learned" without whole transcripts.
   
   Later, put Graphiti (temporal KG) or mem0 behind the same tools. The tool names stay stable and the backend can change.
6. **Code graph service**. It indexes each repo at a base commit: a tree-sitter symbol and call graph to start, SCIP for precise refs later. Each worktree gets a cheap **branch overlay** (re-index only the files that changed), so a worker sees its own edits while everyone shares the base. Tools: `cg.search_symbol`, `cg.refs`, `cg.callers`, `cg.impact(files)`, `cg.repo_map(budget)`, `cg.owners`. It re-indexes on push or merge (GitHub webhook). For the MVP, wrap an existing MCP (codegraph or codebase-memory-mcp, or Serena for LSP precision) behind the `cg.*` names.
7. **Recursive sub-workers.** `spawn_subtasks` takes harness, model, workspace level, budget and scope. Limits: max depth (default 3), fan-out per node, and a **budget that the parent hands down** (a child's budget comes out of the parent's). Every node gets the same `yard-mcp`, scoped by a per-task token, so sub-workers automatically share memory and the code graph. A parent can be a "mini-captain" for its subtree.
8. **Evidence pipeline (cua)**, covered in §5.
9. **Integrations**, covered in §6.
10. **Observability.** Every task tree is one OpenTelemetry trace (span per turn, per tool call, per sub-task). There is a cost and usage ledger per node that rolls up the tree, and a web UI tree view with live transcripts, evidence galleries and budgets. Langfuse is optional.

### Fork box-yard or build fresh?
| | Fork box-yard | Build fresh (borrow patterns and code; it's MIT) |
|---|---|---|
| Time to first working yard | Fastest. It works today, with 4 harnesses, recursive sub-tasks, notes, GitHub, many runners and a UI. | Slower (weeks) |
| Your differentiators (code graph, rich shared memory, desktops and evidence, Linear/Slack intake, Gemini) | All of them are new and cross-cutting: changes in `mcp.ts` (3.7k lines), `box-runner.mjs` (3.5k), prompts and the UI. | Designed in from day one around the context plane |
| Upstream | The author warns of breaking changes and fast churn, so a fork drifts quickly. | No upstream to track |
| Coupling | Built around Claude-session semantics, Upstash Box and SQLite, and one person's workflow. Managers are limited to Claude and Codex. | You choose. Make "manager" a policy any capable harness can run. |

**Recommendation: build fresh, but start by *using* box-yard for a few days.** Run `./yard demo` and then `./yard local` on a real repo to see the experience firsthand. Then copy its best ideas:
- the Coordinator/Captain/worker split with read-only Captains
- the wake rules
- curated notes with retros
- `spawn_subtasks` semantics and environment inheritance
- the seq-numbered event log and detached turns that survive restarts
- the hidden-ref WIP push
- fake-harness tests and the harness-integration checklist

Lift code directly where it fits; MIT only asks that you keep the copyright notice. If you'd rather have something working this month than own the architecture, fork it instead. That's decision D1.

---

## 5. A computer per workspace, and evidence

**Goal:** every workspace (one per project, or one per task tree) can get a real desktop to run the app, click through it, and produce evidence that ends up on the Captain's desk and in the PR.

Design:
1. **Provisioning.** `WorkspaceProvider = cua`. On the first task that needs a GUI (or when the project sets `computer: desktop`), the control plane calls the cua SDK (TypeScript `@trycua/cua`):
   - Create a sandbox from `ghcr.io/trycua/linux:24.04` (which ships cua-spacesd), or a project image built from it with the repo toolchain.
   - Run it `on="local"` (gVisor or QEMU) or `on="aws"/"gcp"/"modal"`.
   - Optionally use a macOS VM through Lume when Simon's host is Apple Silicon and the app is iOS or macOS.
   - Keep one sandbox per **workspace**. Workers in the same tree get **separate git worktrees inside it** (cheap), while sibling trees get separate sandboxes. Sandboxes are pooled and reaped when idle (`cua sb pool` exists locally).
2. **Running the harness there.** Either run the worker *inside* the sandbox through `sandbox.agents().run(harness, prompt, {mcp_servers:[yard-mcp…], env…})`, which brings cua-driver's screen, input and window tools for free, or run the harness outside and give it `cua-driver mcp` / sandbox exec as tools. Inside is the default: one boundary, and the agent can run and click its own build.
3. **Evidence capture.** These are yard-mcp tools, and the runner also captures some automatically:
   - `evidence.screenshot(label)` → cua `sb screenshot` / spacesd Screenshot
   - `evidence.record_start/stop(label)` → spacesd `record_screen()` → `Recorded` (video)
   - `evidence.attach(path, kind: test-log|coverage|trace|har)`
   - Automatic: test command exit code plus log tail, a final screenshot at turn end when a dev server is running, and Playwright traces when present.
   
   Each item becomes an `Evidence` row (`task_id`, `commit_sha`, `kind`, `label`, `uri`, `sha256`, `created_by`, `claims[]`), with the blob in the artifact store (disk or S3, served with signed URLs).
4. **Flow upward.** A `evidence` event goes to the parent. A worker's completion report has to cite evidence ids for each acceptance criterion it claims ("login works → rec_12, test-log_7"). The Captain's **verification gate** reviews the evidence before it reports "done": missing or failed evidence sends the task back, or spawns a verifier sub-worker on a *different* harness that re-runs the checks in a fresh sandbox.
5. **Into the PR.** The PR body gets an auto-generated "Evidence" section: a table of criteria → screenshots (inline images from signed or public URLs), recording links, the test summary, and the commit SHA the evidence was captured on. Later pushes add a comment with fresh evidence. Optionally, a GitHub Check Run ("yard/evidence") is green only when every criterion has passing evidence on the head SHA. In CI, the official `cua-sandbox` GitHub Action can re-run the same scenario independently.
6. **Up to Simon.** Slack and Linear get a summary card with the hero screenshot and links, and Grok Bot can relay it.

Caveats: cua-spacesd (needed for streaming and recording) is FSL-1.1-MIT. That's fine for your own use and self-hosting, but you can't sell it as a competing hosted service. The Cua Spaces app needs macOS 26+. Cua Cloud is gone, so remote desktops run in your own AWS, GCP or Modal account, or on a spare machine you own.

---

## 6. GitHub, Linear and Slack

Every integration follows one pattern: **intake adapters** turn external events into `Intent { source, project, text, links, requester, priority }` for the Coordinator or Captain, and **notifiers** subscribe to task-tree events and post outward. Agents never get the Slack or Linear tokens. They use yard-mcp tools (`report_status`, `ask_user`), and the control plane decides what goes where.

| | In (tasks arrive) | Out (status and results) |
|---|---|---|
| **GitHub** (GitHub App) | Issues labelled `yard`, `@yard` mentions in issues or PRs, and PR review comments, which wake the task that owns the PR (box-yard polls; webhooks are better). Push and merge events re-index the code graph and run the notes retro. | Branch per task, draft then ready PR, evidence section and check run, replies to review threads. Workers get **installation tokens scoped to one repo** and use `gh`. |
| **Linear** | Webhooks or the Agents API: an issue assigned or delegated to the yard agent → an Intent to that project's Captain. The issue is the root of the task tree. | Status sync (In Progress → In Review when the PR opens → Done on merge), progress comments, PR link, evidence links. The agent's questions show in the issue thread. |
| **Slack** (Bolt app) | `@yard` mentions, a `/yard` slash command, and DMs → the Coordinator (or Grok Bot). | One thread per task tree with status updates, question prompts with buttons ("approve plan", "pick option B") that become `ask_user` answers, and digest posts. |

Rules:
- Outward posts come from the control plane's notifier, with per-channel throttling and quiet hours.
- Anything irreversible (merge, deploy, closing someone else's issue) needs an explicit approval button or a configured hook.

---

## 7. Phased plan (revised for D1–D7)

### Phase 0: setup (2–3 days)
- Monorepo layout:
  - `apps/yardd` (Node/Hono API, scheduler, Captain loop)
  - `apps/web`
  - `packages/core` (types, ports)
  - `packages/adapters/{claude,codex,cursor,gemini,opencode,fake}`
  - `packages/workspaces/{docker,cua,cf-container,e2b}`
  - `packages/yard-mcp`, `packages/memory`, `packages/codegraph`, `packages/auth`
  - `packages/store-{pg,d1}`, `packages/bus-{pg,cf}`
- `docker-compose.yml` with Postgres 17 + pgvector, `yardd` and `web`. GitHub Actions CI on Linux.
- Build a **workspace image** `yard-ws` FROM `ghcr.io/trycua/linux:24.04` (desktop + cua-spacesd) and add git, gh, node, python, ffmpeg and all 5 harness CLIs. A slim `yard-ws-headless` variant has no desktop.
- Spikes (half a day each):
  - box-yard `./yard demo`
  - `cua sb create linux` + `cua sb screenshot` on Simon's machine
  - one headless turn of each of the 5 CLIs inside `yard-ws`
- ADRs for D1–D7.

### Phase 1: MVP (about 4–5 weeks part-time; was 2–3, now longer for 5 harnesses, Postgres + Docker and auth)
In order:
1. **Core plus Claude Code** (week 1):
   - Postgres schema: `org`, `project`, `task` tree, `turn`, `event`, `evidence`, `note`, `api_key`.
   - `yardd` scheduler and the DockerWorkspace provider (plain dockerode on `yard-ws-headless`, gVisor `runsc` when present).
   - Claude Code adapter (`claude -p --session-id/--resume`, stream-json) with a fake harness.
   - A CLI: `yard run`.
2. **yard-mcp v0 + Captain** (week 2):
   - `spawn_subtasks` (depth ≤ 2, budgets), `message_parent`, `ask_user`, `report_status`, `memory.*` (notes + decision log, Postgres FTS + pgvector) and `cg.*` (wrap an existing code-graph MCP).
   - Read-only Captain on Claude Code.
   - GitHub PR out.
3. **Codex + Gemini + OpenCode** (week 3): add a generic "stream-json CLI" adapter base. Codex uses `codex exec` (JSON), Gemini `gemini -p --output-format stream-json`, and OpenCode its `run`/server mode. Optionally try the cua ACP path (`sandbox.agents()`), which already covers these three and Claude.
4. **Cursor CLI** (week 3–4): `cursor-agent -p --output-format stream-json --resume`, borrowing box-yard's `server/cursor.ts` and runner code. It needs `CURSOR_API_KEY` inside containers. Cursor can't steer, so follow-ups go to the next turn.
5. **Auth** (week 4): better-auth with email + GitHub OAuth, TOTP 2FA, passkeys, an organization with roles, and API keys for agents (§12). Per-task scoped tokens for yard-mcp.
6. **Evidence v0** (week 5):
   - The cua desktop workspace (`yard-ws` with desktop) for tasks flagged `needs_gui`.
   - `evidence.screenshot` (cua SDK `screenshot`), `evidence.record` (ffmpeg `x11grab` on the sandbox display as the portable path; cua-spacesd `record_screen` where available), and test-log capture.
   - An Evidence section in the PR.

**MVP done when:** Simon (or Grok Bot) submits an issue → the Captain splits it → workers on **at least 3 different harnesses** (with all 5 passing the adapter conformance suite) run in Docker workspaces sharing memory and the code graph → one worker spawns a sub-worker → a GUI task attaches a screenshot and recording → a PR opens with evidence. All of it behind login + 2FA, on docker-compose.

### Phase 2: integrations and Cloudflare
- GitHub App webhooks, Linear (Agents API + status sync), Slack (Bolt).
- **The Cloudflare target**: `apps/yard-cf` (Workers API + Durable Objects + CF Containers for headless workers) using the same ports (§13). Hybrid mode, where CF dispatches GUI tasks to a self-hosted runner.
- Verifier sub-workers on a different harness, and the evidence check-run.

### Phase 3: a smarter shared context
- Our own code-graph service (tree-sitter → SCIP, per-branch overlays, impact), and knowledge-graph memory (Graphiti or mem0) behind the same `memory.*` tools.
- QEMU/KVM VM workspaces (Windows or full-Linux GUI) where the host has KVM.

### Phase 4: harden and scale
- E2B Embed as a second hard-isolation provider, remote runners on a Linux VPS, budgets and approvals UI, OTel/Langfuse, captain-routing evals.

### First steps (revised)
1. **Confirm the host** (see the §14 questions), then on it: `docker run hello-world`, install gVisor (`runsc`) and check `docker run --runtime=runsc`, check `/dev/kvm`, then `cua runtime doctor` and `cua sb create linux --name t && cua sb screenshot t`.
2. **Scaffold the monorepo + docker-compose (Postgres + yardd + web)** and write the core ports (`Store`, `Bus`, `WorkspaceProvider`, `HarnessAdapter`, `ArtifactStore`, `AuthPolicy`) and ADRs D1–D7.
3. **Build the `yard-ws` image with all 5 CLIs** and a conformance script that runs one scripted headless turn per harness (plus a fake harness), recording its JSON event shape.
4. **Ship Claude Code end to end** (Docker workspace → events → Postgres → CLI), then yard-mcp `spawn_subtasks` + `memory.*`, then the other four adapters against the conformance suite.
5. **Add better-auth (org, 2FA, API keys) and the evidence tools.** Demo the MVP scenario, then start the Cloudflare port.

## 8. Agent team to build it (3–5 Grok Bots)

| Role | Bot | Brief |
|---|---|---|
| **Engineering Lead (captain)** | Marketplace **Engineering Lead** | Owns the ADRs, the backlog and the interfaces in `packages/core`. Splits each phase into issues, reviews and merges PRs, and keeps this plan current. Reports to Simon through Grok Bot. |
| **SWE: platform** | Marketplace **SWE** | Control plane: Postgres schema and migrations, scheduler and task tree, yard-mcp, better-auth integration, and the Cloudflare port (Workers, DOs, Hyperdrive). |
| **SWE: runtime** | Marketplace **SWE** | Harness adapters (all 5 + fake), the `yard-ws` image, the Docker/cua workspace providers, and evidence capture. |
| **QA / evidence** | Marketplace **QA bot** | Adapter conformance suite, e2e scenario tests in Docker, the evidence-in-PR check, and the cross-platform matrix (Linux native, WSL2, CF Containers). Files repro issues. |
| *(optional)* **Researcher** | Marketplace **Researchy** | Watches harness CLI flag and format changes, cua/better-auth/Cloudflare releases, and code-graph and memory tools, and writes short update notes for the Lead. Use it in bursts, not always on. |

Not needed yet: Prototype Builder (the MVP is the prototype), Bug Reproduction (QA covers it until there are users), Cloud Agent Orchestrator (this project *is* the orchestrator, and Grok Bot already coordinates).

## 9. Sandbox choice: replacing Upstash Box

### 9.1 What Upstash Box gives box-yard (from `server/providers/upstash.ts` and `types.ts`)
box-yard's `BoxProvider` interface, implemented on `@upstash/box` 0.7.x:
- **Create:** `Box.create({runtime:"node", size: small|medium|large, labels, env})` or `Box.fromSnapshot(id)`, then a worker setup script. It comes up in about 5 s with Claude Code and `gh` preinstalled (README smoke test).
- **Lifecycle:** `getStatus` (running/paused/deleted/error), `resume` (wake a paused box), `delete`, `Box.list({label})` to sweep orphans, and keep-alive on paid plans. The disk persists across pauses. Each box is its own cgroup, so CPU and cost metering is per box (`total_cpu_ns`, `total_compute_cost_usd`).
- **Exec:** `exec.command` and `exec.stream`, used for turns. A detached turn keeps running if the connection drops.
- **Files:** `files.write/read/stat` (chunked base64) and `files.upload`, with a **100 MB per-file limit**.
- **Networking:** `getPublicURL(port)` for previews.
- **Snapshots:** `box.snapshot`, `Box.deleteSnapshots`, used for project warm images and archives.
- The server polls each worker's `events.jsonl` (or a Redis stream); workers never call the server.

So a replacement must provide create-from-image or snapshot, exec plus streaming, file I/O, detached long-running processes, port exposure / public URL, snapshots, list by label, health and wake, and metering. That's box-yard's `BoxProvider`, which is a good template for our `WorkspaceProvider`. box-yard's own **Docker provider** already does most of this locally: one container plus a named volume per project, a credentials tmpfs, commands passed over stdin, published loopback ports, and no Docker socket mounted. Its docs say it uses the default bridge network and has **no egress firewall**.

### 9.2 The options (GitHub API, 1 Dec 2026)
| Option | Isolation | Desktop/GUI evidence | Startup | Linux host | Windows/WSL2 | Licence | TS control | Status |
|---|---|---|---|---|---|---|---|---|
| **cua local runtime** ([trycua/cua](https://github.com/trycua/cua), `@trycua/cua` 0.31.7 with native linux-x64/arm64 and win32 builds) | gVisor container (`runsc`) on Docker/Podman, else runc. QEMU VMs with KVM. Firecracker microVMs (`kind=microvm`, Linux + KVM). | **Yes**: `ghcr.io/trycua/linux` image with cua-spacesd, SDK `screenshot()`, spacesd `record_screen`, cua-driver MCP for GUI control, and ACP `sandbox.agents()` running Claude/Codex/Gemini/OpenCode | Seconds (container); VMs slower | Yes (best) | Its own WSL2 distro; **runc only, no gVisor** on Windows; QEMU via WHPX | MIT (SDK, CLI, driver); FSL-1.1-MIT for cua-spacesd | Native TS SDK | ~33k stars, pushed 30 Nov 2026; hosted cloud ended Oct 2026 |
| Plain **Docker + gVisor** ([gvisor/gvisor](https://github.com/gvisor/gvisor)) or **Sysbox** ([nestybox/sysbox](https://github.com/nestybox/sysbox)), driven by [dockerode](https://github.com/apocas/dockerode) | gVisor user-space kernel (strong). Sysbox gives rootless system containers (Docker-in-Docker without `--privileged`). | DIY: Xvfb + window manager + ffmpeg x11grab, noVNC/KasmVNC for viewing | ~1 s | Yes | Docker Desktop or Docker in WSL2; gVisor inside WSL2 is unverified | Apache-2.0 | dockerode (Apache-2.0) | gVisor ~20k, Sysbox ~4k, both pushed Nov 2026 |
| **E2B Embed** ([e2b-dev/runtime](https://github.com/e2b-dev/runtime) `embed/`) + [E2B SDK](https://github.com/e2b-dev/E2B) + [e2b-dev/desktop](https://github.com/e2b-dev/desktop) | **Firecracker microVM** per sandbox, own cgroup and netns, nftables egress firewall with domain allow/deny lists | Yes: E2B Desktop (screenshots, streaming, `@e2b/desktop`) | Fast (resume from snapshot); pause/resume | Yes: "needs a Linux machine with hardware virtualization", runs via docker compose | Only if WSL2 exposes `/dev/kvm` (nested virtualization) | Apache-2.0 | `e2b` npm 2.67.1 | ~1.9k (runtime) / 15k (SDK), pushed Nov 2026 |
| **microsandbox** ([superradcompany/microsandbox](https://github.com/superradcompany/microsandbox), formerly zerocore-ai) | microVM (hardware isolation), OCI images, fork/snapshot, secrets that never enter the VM | No desktop built in | <100 ms (claimed) | Yes, needs KVM | **Native Windows via WHP** | Apache-2.0 | `microsandbox` npm 0.8.3, in-process | ~9.3k, pushed 30 Nov 2026 |
| Firecracker raw ([firecracker-microvm/firecracker](https://github.com/firecracker-microvm/firecracker)) / Kata ([kata-containers](https://github.com/kata-containers/kata-containers)) | microVM / VM-backed containers | DIY | Fast | Yes, KVM | Poor | Apache-2.0 | No first-class TS | Active; lots of plumbing |
| **Cloudflare Containers / Sandbox SDK** ([cloudflare/sandbox-sdk](https://github.com/cloudflare/sandbox-sdk), `@cloudflare/sandbox` 1.0.3) | microVM per instance (own kernel), egress control | Xvfb-in-container is possible (software rendering, ≤4 vCPU / 12 GiB); no KVM, so no VMs | 1–3 s cold start | n/a (cloud) | n/a | Apache-2.0 (packages/sandbox/LICENSE) | Native (Workers) | GA since 13 Apr 2026; see §13 |
| [dagger/container-use](https://github.com/dagger/container-use) | Container + git branch per agent | No | Seconds | Yes | Docker | Apache-2.0 | MCP/CLI, not a library | ~4.1k, pushed 14 Nov 2026 |
| Daytona OSS ([daytonaio/daytona](https://github.com/daytonaio/daytona)) | Sandboxes | Some | Fast | — | — | AGPL-3.0 (LICENSE at v0.190.0) | TS SDK | **Archived: "no longer maintained… moved to a private codebase" (June 2026)**. Avoid self-hosting it. |
| [coder/coder](https://github.com/coder/coder) | Whatever its Terraform template provisions | Through templates | Slow (provisioning) | Yes | Yes | **AGPL-3.0** | REST | Active, but a heavy dev-environment platform; wrong fit |
| [devcontainers/cli](https://github.com/devcontainers/cli) | None of its own (Docker) | No | — | Yes | Yes | MIT | CLI | Useful as the *spec* for per-project toolchains inside `yard-ws` |
| [KasmVNC](https://github.com/kasmtech/KasmVNC) / [linuxserver/docker-webtop](https://github.com/linuxserver/docker-webtop) | Container | Web-viewable desktop | Seconds | Yes | Yes | GPL-2.0 / GPL-3.0 | — | Active. Only as a *viewer* layer if cua's streaming isn't wanted. |

### 9.3 Non-Mac assumptions that matter
- **Native Linux (Ubuntu 24.04-class, x86_64) is the best host.** gVisor `runsc` works with Docker, `/dev/kvm` is available for QEMU, Firecracker, E2B Embed and microsandbox, and cua's local runtime is fully supported.
- **Windows + WSL2:** run *everything* (Docker Engine, `yardd`, CLIs) inside a WSL2 Ubuntu distro, not on native Windows.
  - cua's own docs say its Windows Linux runtime runs under **runc (no gVisor)**, and its WSL2 network policy is limited (no nftables bridge family).
  - KVM inside WSL2 needs nested virtualization (Windows 11, enabled in `.wslconfig`). Without it there are **no QEMU/Firecracker/E2B Embed** options; you're limited to containers.
  - Isolation drops to runc + user namespaces / Sysbox, so treat the box as "trusted agents only".
- **Arch:** the cua TS SDK ships linux-x64/arm64 and win32 binaries. CF Containers must be `linux/amd64`, so build `yard-ws` for amd64 (and arm64 if the host is ARM).
- **Desktops are Linux (Xvfb/XFCE) inside containers.** macOS-only app testing is out of scope without a Mac. A Windows guest needs QEMU + KVM (`ghcr.io/trycua/windows:2022`).
- **Laptop closed?** A home Linux box keeps working. For "runs when my PC is off", move the same docker-compose to a Linux VPS, or use the Cloudflare target (§13).

### 9.4 Recommendation
- **Primary: cua's local runtime on Docker + gVisor, behind our own `WorkspaceProvider`.**
  - Same image for headless and GUI tasks (`yard-ws` FROM `ghcr.io/trycua/linux:24.04`).
  - Native TS SDK, built-in screenshots/desktop/GUI driver (evidence), ACP runner for 4 of the 5 harnesses, and a path up to QEMU or Firecracker VMs when KVM exists. MIT for everything we'd link against.
  - Because cua's container runtime *is* Docker/Podman + gVisor, a plain-dockerode provider on the same image is a free fallback if the cua SDK churns or breaks. That's important, since cua is young, fast-moving and its hosted cloud already shut down.
- **Runner-up: E2B Embed.** It's the closest open-source match to Upstash Box semantics (Firecracker hardware isolation, egress allow-lists, pause/resume from snapshots, E2B Desktop for GUI, mature TS SDK, Apache-2.0). We'd add it as a second provider for untrusted or long-lived work when the host is native Linux with KVM. It's heavier to operate (a whole Go stack via docker compose) and won't run without KVM.
- Also good: **microsandbox** for very fast hardware-isolated *headless* runs, and the only microVM option that runs natively on Windows (WHP). **Cloudflare Containers** for the cloud target.

## 10. Harness adapters: all five

| Harness | Adapter path | Notes |
|---|---|---|
| Claude Code | Direct CLI: `claude -p --session-id` / `--resume`, stream-json (box-yard pattern) | Also available via cua ACP (`claude-code`). Captain/manager-capable. |
| Codex | Direct `codex exec` (JSON); box-yard also has an app-server path for steering | cua ACP `openai-codex`. Manager-capable. |
| Gemini CLI | Direct `gemini -p "…" --output-format stream-json` (from its README) | cua ACP `gemini-cli` (needs a paid API key per cua's table). New: box-yard has no Gemini code. |
| OpenCode | Direct (`run`/server) or cua ACP `opencode` | box-yard supports API-key logins only, not OAuth. |
| Cursor CLI | **Direct only:** `cursor-agent -p --output-format stream-json`, `--resume` | **Not in cua's ACP list.** Needs `CURSOR_API_KEY` in containers. No steering (next turn only). box-yard keeps Cursor task-only because `cursor-agent` can't switch its built-in tools off. |

One `HarnessAdapter` interface. A shared "stream-json CLI" base class handles 4 of the 5, and cua ACP is an optional second path. Each adapter must pass a **conformance suite**:
- start, resume, MCP tools visible, spawn_subtasks round-trip
- usage reported, error/empty-output fails cleanly
- interrupt
- runs inside `yard-ws`

Manager roles (Captain) are limited to Claude Code and Codex at first, as in box-yard; Gemini can be considered later.

## 11. Portability layer (self-hosted ⇄ Cloudflare)

Ports live in `packages/core`, and adapters are chosen per deployment:

| Port | Self-hosted adapter | Cloudflare adapter | Notes |
|---|---|---|---|
| `Store` (relational) | Postgres (Drizzle/Kysely, `pg`) | **Postgres via Hyperdrive** (recommended: one SQL dialect), or D1 as an option | Postgres everywhere keeps one schema. D1 is SQLite (no interactive transactions, size caps). Keep the D1 adapter as a later option only. |
| `HotState` (per task/workspace) | Postgres rows + in-process cache | **Durable Object** per task tree / workspace (DO SQLite storage + alarms) | The DO is the single writer for a task's turn state, queue and wake timers. |
| `Bus` / event stream | Postgres `LISTEN/NOTIFY` + `events` table; SSE to web | DO WebSockets/SSE fan-out + **Cloudflare Queues** for cross-object work | Seq-numbered events (box-yard pattern) make both idempotent. |
| `WorkspaceProvider` | `docker` (dockerode), `cua` (gVisor/QEMU), `e2b` | `cf-container` (DO `ctx.container`, `@cloudflare/sandbox` Files/backup) and `remote-runner` (hybrid) | Same `yard-ws` image (amd64). |
| `ArtifactStore` (evidence, archives) | Local disk or S3/MinIO | **R2** (S3-compatible) | Signed URLs for PR embeds. |
| `Scheduler/Cron` | node-cron in yardd | Cron Triggers + DO alarms | |
| `Secrets` | env / sops | Workers secrets; Sandbox SDK credential injection (credentials stay outside the sandbox) | |
| `Auth` | better-auth (Postgres) | better-auth on Workers (`nodejs_compat`; Hyperdrive Postgres or D1) | Same plugins. |
| `CodeGraph` / `Memory` | Postgres + pgvector; indexer in a container | Same Postgres via Hyperdrive; indexer runs in a CF Container | The tool API stays identical. |

## 12. Auth layer (better-auth)

[better-auth/better-auth](https://github.com/better-auth/better-auth): MIT, ~31k stars, pushed 30 Nov 2026. These were read in the repo:
- **Authentication:**
  - Email/password, social OAuth (GitHub, Google…), and `generic-oauth` for any OIDC provider.
  - **`two-factor` plugin** (TOTP, OTP, backup codes, with lockout and attempt-cap tests in the repo).
  - **`@better-auth/passkey`** (WebAuthn via SimpleWebAuthn).
  - Magic links and email OTP.
  - `@better-auth/sso` and `@better-auth/scim` for later enterprise use.
- **Authorization:**
  - **`organization` plugin**: orgs, members, invitations, **teams**, roles, `createAccessControl` permission statements, `dynamicAccessControl` (custom roles at runtime) and a `has-permission` check.
  - `admin` plugin for platform admins.
- **Machine auth:**
  - **`@better-auth/api-key`** (v1.7.29): prefixes, expiry, rate limits, metadata, multiple key configs, and **organization-owned keys** (`references`).
  - `bearer` and `jwt` plugins.
  - **`@better-auth/mcp`** and `oauth-provider` (OAuth 2.1 provider for MCP clients).
  - A new **`agent-auth`** plugin (agent registration, capability-scoped short-lived JWTs, MCP adapter). It's **marked unstable**, so watch it but don't depend on it yet.
- **Databases and runtimes:**
  - Postgres (Kysely/Drizzle/Prisma adapters).
  - **Native Cloudflare D1 support since v1.5**: pass the D1 binding. Note that D1 has no interactive transactions.
  - Official Cloudflare Workers guide (needs `nodejs_compat`; pass the client IP for rate limiting).

Proposed model:
- **Org** (Simon's workspace) → **Projects** (repos) → task trees.
- Org roles: `owner`, `admin`, `member`, `viewer`. Project-level grants are a `project_member(role)` table checked with the access-control statements.
  - Resources: `project`, `task`, `evidence`, `settings`, `secrets`.
  - Actions: `read`, `run`, `approve`, `merge`, `admin`.
- **Humans:** GitHub OAuth (it doubles as the GitHub identity), TOTP 2FA required for owners and admins, passkeys optional.
- **Agents / harness adapters:** never get a human session.
  - Every task turn gets a **short-lived, task-scoped token** (a JWT signed by yardd: `task_id`, `project_id`, allowed tool groups, depth, budget, expiry ≈ turn length). yard-mcp checks it on every call. Sub-workers get a *narrower* token derived from the parent's.
  - **Org-owned API keys** (`@better-auth/api-key`) are for long-lived integrations: Grok Bot as Coordinator, CI, the remote runner in hybrid mode, and the Slack/Linear webhooks' outbound calls.
- Approval actions (merge, deploy, secrets) require `approve` permission and can require a fresh 2FA step-up.

## 13. Cloudflare deployment target

**What Cloudflare provides (docs read 1 Dec 2026):**
- **Containers + Sandbox SDK are GA (13 Apr 2026).** The `durable_object` scheduling policy (pick the image and size per DO at runtime), filesystem **snapshots** and inbound TCP/gRPC are still **public beta**.
- **Runtime:** each instance is a **microVM with its own kernel**, running a `linux/amd64` image. Cold start is typically 1–3 s. A Container is reachable *only through its Durable Object*.
- **Limits** (defaults, can be raised):
  - Instance types run from lite (1/16 vCPU, 256 MiB, 2 GB) to standard-4 (**4 vCPU, 12 GiB, 20 GB disk**); custom types are allowed.
  - Image size up to the instance disk; 50 GB image storage per account.
  - Env vars up to 16 KB each / 640 KB total.
  - 100 MiB outbound request body.
  - Snapshots up to 20 GB, kept 30 days.
- **Disk is ephemeral.** It's fresh from the image on every start unless you use snapshots, Sandbox `DirectoryBackup` to R2, or FUSE to R2.
- **Lifecycle:** instances stop on the inactivity timeout, `destroy()`, rollouts, or host maintenance (SIGTERM first). The limits page lists no hard maximum run time, but design for interruption (box-yard's WIP-ref push plus archive pattern fits well).
- **Pricing:**
  - Workers Paid ($5/month) includes 25 GiB-h memory, 375 vCPU-min and 200 GB-h disk.
  - After that: $0.0000025/GiB-s memory, $0.000020/vCPU-s (**active CPU only**), $0.00000007/GB-s disk.
  - Egress costs $0.025/GB in NA/EU (1 TB included) and $0.05/GB in Oceania.
  - Snapshots are free during beta.
  - DOs and Workers are billed separately.
- **Sandbox SDK** (`@cloudflare/sandbox` 1.0): files, background processes, PTY terminals, preview URLs on their own hostnames, egress allow/deny, R2 mounts, directory backup/restore, credential injection, and a "coding agents" guide.

**How the yard maps onto Cloudflare:**
- **Worker** = API + auth (better-auth) + web.
- **Durable Objects:**
  - `ProjectDO`: the Captain's state and queue.
  - `TaskDO`, one per task: turn state, event log, WebSocket fan-out to the UI and parents, alarms for timeouts and wakes. It owns its Container.
  - `WorkspaceDO`, when several tasks share a workspace.
- **Containers** run the `yard-ws-headless` image with the harness CLIs. The TaskDO starts the container, runs the turn with `exec`, streams events back, and before stopping pushes the WIP ref and backs up the workspace to R2.
- **Postgres via Hyperdrive** (Neon/Supabase/self-hosted) for the relational store, code graph and memory. **R2** for evidence and archives. **Queues** for webhooks (GitHub/Linear/Slack intake) and cross-DO fan-out. Cron Triggers for schedules.

**What doesn't work, or is a poor fit, on Cloudflare:**
- **Full desktop VMs** (QEMU/KVM, Windows guests, macOS). There's no `/dev/kvm` in Containers, and cua's VM runtimes and Firecracker can't nest.
- **gVisor/Docker-in-container.** Unneeded, since each instance is already a microVM, and generally not possible there.
- **Heavy GUI work.** A software-rendered Xvfb desktop inside a standard-3/4 container is *feasible* for screenshots and ffmpeg recordings of web apps. It's CPU-bound, though, with a 4 vCPU / 12 GiB ceiling, no GPU, and disk lost on sleep.
- **Long-lived resident workspaces.** Possible, but you pay for memory and disk while running, and you must snapshot or back up to R2 before sleep.
- **Local-only resources:** Simon's LAN, local GPU and the self-hosted Postgres without a tunnel or Hyperdrive.

**Fallback: the hybrid mode.**
- The CF control plane (Workers + DOs + Hyperdrive Postgres + R2) stays as is.
- Simon's Linux machine (or a VPS) runs a **`yard-runner` agent** that dials *out* to Cloudflare over an authenticated WebSocket (org API key). It needs no inbound ports; a Cloudflare Tunnel is optional.
- The runner advertises capabilities: `gui`, `kvm`, `gpu`, `harnesses[]`.
- The TaskDO places each task:
  - headless → a CF Container
  - `needs_gui` / VM / GPU / LAN → the self-hosted runner, using the cua provider
- Evidence is uploaded to R2 either way, and the same `WorkspaceProvider` and `HarnessAdapter` code runs in both places.

## 14. Open questions for Simon
1. **Which host exactly?** Native Linux (which distro, x86_64 or ARM?) or Windows 11 + WSL2? This decides whether gVisor and KVM (QEMU, Firecracker, E2B Embed) are available, and so how strong isolation is.
2. **Is the machine always on?** If not, should we plan a Linux VPS runner or the Cloudflare target earlier than Phase 2?
3. **Managed Postgres for the Cloudflare target** (Neon/Supabase via Hyperdrive), or expose the self-hosted Postgres through a Cloudflare Tunnel? D1 is supported by better-auth but would mean a second SQL dialect, so I recommend against it.
4. **Accounts and keys:** Do you have a Cursor API key (needed in containers), a paid Gemini API key, OpenCode provider keys, and Claude/Codex subscription vs API keys? This affects per-harness cost and the login-rotation design.
5. **Who else uses it?** Is it only you, or a team/clients soon? That decides whether multi-org + SSO/SCIM matter now, or just a single org with 2FA.
