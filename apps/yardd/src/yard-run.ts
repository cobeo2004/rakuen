import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { ClaudeCodeAdapter } from "@rakuen/adapter-claude";
import type { Spawner } from "@rakuen/adapter-cli-base";
import { FakeHarness } from "@rakuen/adapter-fake";
import {
  type Budget,
  type HarnessAdapter,
  MVP_MAX_DEPTH,
  type NewTask,
  orgId,
  projectId,
  redactSecrets,
  type Task,
  taskId,
  type Workspace,
} from "@rakuen/core";
import { GitHubAppHost, type GitHubRepo, parseGitHubRepo } from "@rakuen/integrations";
import { type DockerWorkspaceOptions, DockerWorkspaceProvider } from "@rakuen/workspace-docker";
import { InMemoryScheduler, LeftForSweepError, SchedulerWorker } from "./scheduler.js";
import { assertRef, dockerRun, TaskRepo, type TaskRepoHost } from "./task-repo.js";
import { createTurnRunner, TurnFailedError, type TurnOutcome } from "./turn-runner.js";

/** Harnesses `yard run` can start today. The other three CLIs are not wired yet. */
export const YARD_RUN_HARNESSES = ["fake", "claude-code"] as const;
export type YardRunHarness = (typeof YARD_RUN_HARNESSES)[number];

/** Exit codes: the turn completed, the turn failed, bad usage, interrupted. */
export const EXIT = { ok: 0, failed: 1, usage: 2, interrupted: 130 } as const;

/** One prompt's spend cap. Nothing enforces it until the budget work lands. */
const RUN_BUDGET: Budget = {
  inputTokens: 200_000,
  outputTokens: 40_000,
  costUsd: 8,
  maxDepth: MVP_MAX_DEPTH,
  maxFanout: 4,
};

export const YARD_RUN_USAGE = `Usage: yard run [options] [--] <prompt>

Runs one prompt as one harness turn in a fresh Docker workspace, prints each
event as one JSON line on stdout, then removes the workspace.

Options:
  --harness <id>   fake (default) or claude-code
  --image <ref>    workspace image (default yard-ws-headless; it is never pulled)
  --runtime <r>    require-runsc (default), auto, or a named Docker runtime.
                   require-runsc refuses to run without gVisor; auto falls back
                   to the daemon default with a warning (local dev only)
  --network <n>    Docker network for the workspace (default none)
  --user <u>       non-root workspace user (default yard)
  --project <id>   project id for the task (default local)
  --repo <r>       GitHub repo (owner/name or https URL) to clone before the
                   turn and open a pull request on after it. Needs --network
                   with egress to github.com and a GitHub App: set
                   RAKUEN_GITHUB_APP_ID and RAKUEN_GITHUB_APP_PRIVATE_KEY_PATH
  --base <branch>  branch to start from and target (default: the repo's default)
  --ready          open the pull request ready for review, not as a draft
  -h, --help       show this help

Exit status: 0 completed, 1 failed, 2 bad usage, 130 interrupted.
yard run does not read or forward any harness key or token from your shell.
With --repo, only yard itself reads the GitHub App key. The workspace gets a
one-repo read token for the clone only; yard pushes and opens the PR itself.`;

export interface YardRunOptions {
  harness: YardRunHarness;
  prompt: string;
  image?: string;
  runtime: string;
  network: string;
  user?: string;
  project: string;
  /** B-20: the repository to check out and open a pull request on. */
  repo?: GitHubRepo;
  base?: string;
  /** With `repo`: open the pull request as a draft (default) or ready (`--ready`). */
  draft?: boolean;
}

/** Env names `yard run --repo` reads for the GitHub App. Nothing else from the shell. */
export const GITHUB_APP_ENV = {
  appId: "RAKUEN_GITHUB_APP_ID",
  keyPath: "RAKUEN_GITHUB_APP_PRIVATE_KEY_PATH",
} as const;

export class UsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UsageError";
  }
}

/** Parses the arguments after `run`. Throws `UsageError` on anything it cannot use. */
export function parseRunArgs(argv: readonly string[]): YardRunOptions | "help" {
  let parsed: ReturnType<typeof parseRunArgsRaw>;
  try {
    parsed = parseRunArgsRaw(argv);
  } catch (error) {
    throw new UsageError(error instanceof Error ? error.message : String(error));
  }
  const { values, positionals } = parsed;
  if (values.help) return "help";
  const harness = values.harness ?? "fake";
  if (!(YARD_RUN_HARNESSES as readonly string[]).includes(harness)) {
    throw new UsageError(
      `harness ${JSON.stringify(harness)} is not wired into yard run yet (use ${YARD_RUN_HARNESSES.join(" or ")})`,
    );
  }
  const prompt = positionals.join(" ").trim();
  if (prompt.length === 0) throw new UsageError("a prompt is required");
  const out: YardRunOptions = {
    harness: harness as YardRunHarness,
    prompt,
    runtime: values.runtime ?? "require-runsc",
    network: values.network ?? "none",
    project: values.project ?? "local",
  };
  if (values.image !== undefined) out.image = values.image;
  if (values.user !== undefined) out.user = values.user;
  if (values.repo !== undefined) {
    try {
      out.repo = parseGitHubRepo(values.repo);
    } catch (error) {
      throw new UsageError(error instanceof Error ? error.message : String(error));
    }
    out.draft = !values.ready;
    if (out.network === "none") {
      throw new UsageError(
        "--repo needs --network with egress to github.com; the workspace clones over https",
      );
    }
  }
  if (values.base !== undefined) {
    if (out.repo === undefined) throw new UsageError("--base only applies with --repo");
    try {
      assertRef(values.base);
    } catch (error) {
      throw new UsageError(error instanceof Error ? error.message : String(error));
    }
    out.base = values.base;
  }
  if (values.ready && out.repo === undefined)
    throw new UsageError("--ready only applies with --repo");
  return out;
}

function parseRunArgsRaw(argv: readonly string[]) {
  return parseArgs({
    args: [...argv],
    allowPositionals: true,
    strict: true,
    options: {
      harness: { type: "string" },
      image: { type: "string" },
      runtime: { type: "string" },
      network: { type: "string" },
      user: { type: "string" },
      project: { type: "string" },
      repo: { type: "string" },
      base: { type: "string" },
      ready: { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  });
}

/** Runs a harness CLI inside the workspace container through `docker exec`. */
export function dockerSpawner(provider: DockerWorkspaceProvider, ws: Workspace): Spawner {
  return {
    spawn(cmd, args, opts) {
      return provider.spawnExec(ws.id, cmd, args, {
        cwd: opts.cwd,
        env: opts.env,
        ...(opts.stdin === undefined ? {} : { input: opts.stdin }),
      });
    },
  };
}

export interface YardRunDeps {
  /** One stdout line (an event). */
  out(line: string): void;
  /** One stderr line (status, warnings, errors). */
  err(line: string): void;
  /** Builds the workspace provider. Tests inject a scripted `docker`. */
  createProvider?(options: DockerWorkspaceOptions): DockerWorkspaceProvider;
  /** Where a CLI harness runs. Default: `docker exec` in the workspace. */
  spawnerFor?(provider: DockerWorkspaceProvider, ws: Workspace): Spawner;
  /** Replaces the harness adapter. Tests use it to script a failing fake turn. */
  adapterFor?(task: Task, ws: Workspace): HarnessAdapter;
  /** Aborting it interrupts the turn (Ctrl-C). */
  signal?: AbortSignal;
  /** Called with the provider once it exists, so a forced exit can clean up after it. */
  onProvider?(provider: DockerWorkspaceProvider): void;
  newTaskId?(): string;
  /** Where `--repo` reads the GitHub App settings. Default: none, so `--repo` is refused. */
  env?: Readonly<Record<string, string | undefined>>;
  /** Builds the GitHub side of `--repo`. Default: a `GitHubAppHost` from the App settings. */
  createRepoHost?(app: { appId: string; privateKey: string }): TaskRepoHost;
  /** Reads the App's private key file. Tests inject one. */
  readKey?(path: string): string;
}

/** `yard <command> …`. Resolves to the process exit code. */
export async function runYard(argv: readonly string[], deps: YardRunDeps): Promise<number> {
  const [command, ...rest] = argv;
  if (command === undefined || command === "-h" || command === "--help" || command === "help") {
    deps.out(YARD_RUN_USAGE);
    return command === undefined ? EXIT.usage : EXIT.ok;
  }
  if (command !== "run") {
    deps.err(`yard: unknown command ${JSON.stringify(command)}; only "run" exists today`);
    return EXIT.usage;
  }
  let options: YardRunOptions | "help";
  try {
    options = parseRunArgs(rest);
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    deps.err(`yard run: ${error.message}`);
    deps.err("Run yard run --help for the options.");
    return EXIT.usage;
  }
  if (options === "help") {
    deps.out(YARD_RUN_USAGE);
    return EXIT.ok;
  }
  return runOnce(options, deps);
}

async function runOnce(options: YardRunOptions, deps: YardRunDeps): Promise<number> {
  let repoHost: TaskRepoHost | undefined;
  if (options.repo !== undefined) {
    const env = deps.env ?? {};
    const appId = env[GITHUB_APP_ENV.appId]?.trim();
    const keyPath = env[GITHUB_APP_ENV.keyPath]?.trim();
    if (!appId || !keyPath) {
      deps.err(
        `yard run: --repo needs a GitHub App; set ${GITHUB_APP_ENV.appId} and ${GITHUB_APP_ENV.keyPath}`,
      );
      return EXIT.usage;
    }
    try {
      const privateKey = (deps.readKey ?? ((p) => readFileSync(p, "utf8")))(keyPath);
      repoHost = (deps.createRepoHost ?? ((app) => new GitHubAppHost(app)))({ appId, privateKey });
    } catch (error) {
      // Never print the key: only the reason the file or the key was refused.
      deps.err(
        `yard run: cannot use the GitHub App key at ${keyPath}: ${error instanceof Error ? error.message.split("\n")[0] : "unreadable"}`,
      );
      return EXIT.usage;
    }
  }
  let provider: DockerWorkspaceProvider;
  try {
    const providerOptions: DockerWorkspaceOptions = {
      fallback: "error",
      runtime: options.runtime,
      network: options.network,
      log: (line) => deps.err(line),
      warn: (line) => deps.err(line),
    };
    if (options.image !== undefined) providerOptions.image = options.image;
    if (options.user !== undefined) providerOptions.user = options.user;
    provider = (deps.createProvider ?? ((o) => new DockerWorkspaceProvider(o)))(providerOptions);
    deps.onProvider?.(provider);
  } catch (error) {
    deps.err(`yard run: ${error instanceof Error ? error.message : String(error)}`);
    return EXIT.usage;
  }

  const id = taskId(deps.newTaskId?.() ?? `yard-run-${randomUUID().slice(0, 8)}`);
  const task: NewTask = {
    id,
    orgId: orgId("local"),
    projectId: projectId(options.project),
    parentId: null,
    rootId: id,
    depth: 0,
    role: "worker",
    title: options.prompt.slice(0, 80),
    prompt: options.prompt,
    harness: options.harness,
    budget: RUN_BUDGET,
    needsGui: false,
  };

  const adapterFor =
    deps.adapterFor ??
    ((claimed: Task, ws: Workspace): HarnessAdapter => {
      if (claimed.harness === "claude-code") {
        const spawner = (deps.spawnerFor ?? dockerSpawner)(provider, ws);
        // `hostEnv: {}`: nothing from this shell (PATH, HOME, keys) reaches
        // the container. The image supplies its own PATH and HOME. The
        // prompt goes over stdin, not the argv that `ps` shows on the host.
        return new ClaudeCodeAdapter({ spawner, hostEnv: {}, promptVia: "stdin" });
      }
      return new FakeHarness();
    });

  // The same claim → run → finish path yardd's worker will use (B-10, B-50). The
  // queue is in-process: yard run runs its own prompt and nothing else.
  const scheduler = new InMemoryScheduler();
  let outcome: TurnOutcome | undefined;
  let settle: () => void = () => {};
  const done = new Promise<void>((resolve) => {
    settle = resolve;
  });
  const onWarning = (line: string) => deps.err(`yard run: ${redactSecrets(line)}`);
  const repo =
    options.repo && repoHost
      ? new TaskRepo({
          host: repoHost,
          repo: options.repo,
          run: dockerRun(provider),
          draft: options.draft ?? true,
          onWarning,
          ...(options.base === undefined ? {} : { baseRef: options.base }),
        })
      : undefined;
  const runner = createTurnRunner({
    scheduler,
    provider,
    ...(repo ? { repo } : {}),
    adapterFor,
    onEvent: (event) => deps.out(redactSecrets(JSON.stringify(event))),
    onOutcome: (_task, result) => {
      outcome = result;
      settle();
    },
    onWarning,
    ...(options.image === undefined ? {} : { image: options.image }),
    ...(deps.signal === undefined ? {} : { signal: deps.signal }),
  });
  const worker = new SchedulerWorker(
    scheduler,
    async (claimed, context) => {
      try {
        await runner(claimed, context);
      } finally {
        settle();
      }
    },
    {
      idleMs: 10,
      // A Ctrl-C stops the worker too, so it claims nothing after it.
      ...(deps.signal === undefined ? {} : { signal: deps.signal }),
      // A failed turn throws TurnFailedError so the worker records it; its
      // outcome line is printed below, so it is not an error line too. A
      // cancel that could not be recorded was already printed as a warning.
      onError: (error) => {
        if (error instanceof TurnFailedError || error instanceof LeftForSweepError) return;
        deps.err(
          `yard run: ${redactSecrets(error instanceof Error ? error.message : String(error))}`,
        );
      },
    },
  );

  await scheduler.enqueue(task);
  deps.err(`yard run: task ${id} queued on ${options.harness}`);
  // A Ctrl-C before the task was claimed stops the worker with nothing in
  // hand, so wait for either; stop() then waits for a turn in hand.
  let onInterrupt: (() => void) | undefined;
  const interrupted = new Promise<void>((resolve) => {
    if (deps.signal?.aborted) resolve();
    onInterrupt = () => resolve();
    deps.signal?.addEventListener("abort", onInterrupt, { once: true });
  });
  worker.start();
  await Promise.race([done, interrupted]);
  await worker.stop();
  if (onInterrupt) deps.signal?.removeEventListener("abort", onInterrupt);

  const result =
    outcome ??
    (deps.signal?.aborted
      ? { status: "cancelled" as const, reason: "interrupted" }
      : { status: "failed" as const, reason: "runner stopped" });
  const why = result.reason ? ` (${redactSecrets(result.reason)})` : "";
  deps.err(`yard run: task ${id} ${result.status}${why}`);
  if (result.status === "succeeded") return EXIT.ok;
  if (result.status === "cancelled") return EXIT.interrupted;
  return EXIT.failed;
}

/** Exit codes for a forced exit: 128 plus the signal number. */
export const SIGNAL_EXIT = { SIGINT: 130, SIGTERM: 143, SIGHUP: 129 } as const;
export type YardSignal = keyof typeof SIGNAL_EXIT;

export interface SignalHandlerDeps {
  /** Aborted by the first signal: the turn is interrupted and the workspace removed. */
  controller: AbortController;
  err(line: string): void;
  /** Blocking cleanup before a forced exit. Returns the containers it removed. */
  cleanup(): string[];
  exit(code: number): void;
}

/**
 * SIGINT, SIGTERM, and SIGHUP all ask for the same thing. The first one
 * interrupts the turn and lets `yard run` remove its workspace as usual. A
 * second one exits at once, but first kills the `docker exec` and in-flight
 * `docker` calls and force-removes every container this run made, so a
 * forced exit does not leave one behind.
 */
export function createSignalHandler(deps: SignalHandlerDeps): (signal: YardSignal) => void {
  return (signal) => {
    if (!deps.controller.signal.aborted) {
      deps.err(
        signal === "SIGINT"
          ? "yard run: interrupting (Ctrl-C again to exit now)"
          : `yard run: interrupting on ${signal} (send it again to exit now)`,
      );
      deps.controller.abort();
      return;
    }
    const removed = deps.cleanup();
    if (removed.length > 0) deps.err(`yard run: removed ${removed.join(", ")} before exiting`);
    deps.exit(SIGNAL_EXIT[signal]);
  };
}
