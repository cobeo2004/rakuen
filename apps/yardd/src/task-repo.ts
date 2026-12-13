import { createHash } from "node:crypto";
import { redactSecrets, type Task, type Workspace } from "@rakuen/core";
import {
  type GitHubRepo,
  isAlreadyExists,
  type NewPullRequest,
  type PackUpdate,
  type PullRequestRef,
  type PushResult,
  pullRequestBody,
  pullRequestTitle,
  type RepoToken,
  repoSlug,
  type TokenPurpose,
} from "@rakuen/integrations";
import type { DockerWorkspaceProvider } from "@rakuen/workspace-docker";

/**
 * What the B-20 flow needs from GitHub. `GitHubAppHost` from `@rakuen/integrations`
 * is the real one; tests script it. Every token is an installation token for
 * one repository; none is a user's OAuth token.
 */
export interface TaskRepoHost {
  cloneUrl(repo: GitHubRepo): string;
  token(repo: GitHubRepo, purpose: TokenPurpose): Promise<RepoToken>;
  /** The `http.extraheader` value git sends to github.com for this token. Clone only. */
  gitAuth(token: RepoToken): string;
  defaultBranch(repo: GitHubRepo, token: RepoToken): Promise<string>;
  findOpenPull(repo: GitHubRepo, token: RepoToken, branch: string): Promise<PullRequestRef | null>;
  createPull(repo: GitHubRepo, token: RepoToken, input: NewPullRequest): Promise<PullRequestRef>;
  setPullBase(
    repo: GitHubRepo,
    token: RepoToken,
    number: number,
    base: string,
  ): Promise<PullRequestRef>;
  /** Force-pushes from the control plane. The token never enters the workspace. */
  pushPack(repo: GitHubRepo, token: RepoToken, update: PackUpdate): Promise<PushResult>;
}

export interface RunOptions {
  /** Text written to stdin, then closed. The only way a credential reaches the workspace. */
  input?: string;
  /** Kill the exec after this long. */
  timeoutMs?: number;
  /** Kill the exec once stdout passes this many bytes. */
  maxStdoutBytes?: number;
}

export interface RunResult {
  exitCode: number;
  stdout: Buffer;
  stderr: string;
  /** Set when the exec was killed: `timeout` or `output`. */
  killed?: "timeout" | "output";
}

/**
 * Runs a program in the workspace as the workspace user. Credentials only
 * ever travel on stdin: never in the argv (which `ps` shows), the
 * container's env, a URL, or a file.
 */
export type WorkspaceRun = (
  ws: Workspace,
  command: string,
  args: readonly string[],
  options?: RunOptions,
) => Promise<RunResult>;

export interface TaskRepoOptions {
  host: TaskRepoHost;
  repo: GitHubRepo;
  run: WorkspaceRun;
  /** Branch or tag to start from. Default: the repository's default branch. */
  baseRef?: string;
  /** Default `rakuen/`. Must end with `/`. The task branch is this plus the task id. */
  branchPrefix?: string;
  /** Who the control plane commits leftover changes as. */
  author?: { name: string; email: string };
  /** Open the pull request as a draft. Default true. */
  draft?: boolean;
  /** Problems that do not change the outcome, such as a token that would not revoke. */
  onWarning?(message: string): void;
  /** Per step in the workspace (clone, commit). Default 10 minutes. */
  stepTimeoutMs?: number;
  /** Largest pack the control plane takes from the workspace. Default 256 MiB. */
  maxPackBytes?: number;
}

/** Where the task's checkout started. */
export interface CheckedOut {
  baseRef: string;
  baseSha: string;
  /** The repository's default branch when the checkout ran. A task never pushes over it. */
  defaultBranch: string;
}

export type PullRequestOutcome =
  | {
      /** `opened` is new; `updated` found this task's open pull request from an earlier attempt. */
      kind: "opened" | "updated";
      pr: PullRequestRef;
      branch: string;
      headSha: string;
      baseRef: string;
      baseSha: string;
    }
  | { kind: "no-changes"; baseRef: string; baseSha: string };

export const DEFAULT_AUTHOR = { name: "Rakuen", email: "rakuen@noreply.invalid" } as const;

/**
 * Every script starts like this: a fixed PATH (so nothing the turn put in a
 * writable directory is run as `git`), no prompts, and no user or system
 * git config.
 */
const PRELUDE = `set -eu
export PATH=/usr/bin:/bin GIT_TERMINAL_PROMPT=0 GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null`;

/**
 * The clone, before any harness turn has run in the workspace. Reads the
 * auth header from stdin into a shell variable, so it is in no argv, and
 * passes it as command-scoped config (`GIT_CONFIG_*`), which git does not
 * write into the clone's `.git/config`. Prints the base commit. This is
 * the only credential that ever enters a workspace: `contents: read` on one
 * repository, revoked when the clone ends.
 */
export const CLONE_SCRIPT = `${PRELUDE}
IFS= read -r auth
GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=http.https://github.com/.extraheader GIT_CONFIG_VALUE_0="$auth" \\
  git clone -q --no-tags --single-branch --branch "$2" -- "$1" "$3" </dev/null
auth=
git -C "$3" rev-parse HEAD`;

/**
 * After the turn: commit what it left and print a pack, with no credential
 * anywhere in the workspace. The turn could have changed anything in the
 * checkout's `.git` (hooks, `core.fsmonitor`, filters, url rewrites), so
 * nothing runs with that config: the script makes a fresh git directory,
 * fetches the checkout's `HEAD` into it (that keeps the turn's own commits),
 * and stages the working tree with the fresh directory's empty config, its
 * own index, and hooks and fsmonitor off. If the tree differs from `HEAD`'s,
 * it commits as the control plane.
 *
 * Output: one line `<head> <head tree> <base tree or ->`, then, unless the
 * tree is the base's, a complete pack of everything reachable from the head
 * and not from the base. yardd pushes that pack itself (`GitPush`).
 * Args: name, email, message, checkout, base commit.
 */
export const COMMIT_SCRIPT = `${PRELUDE}
d=$(mktemp -d)
trap 'rm -rf -- "$d"' EXIT
export GIT_DIR="$d/git" GIT_INDEX_FILE="$d/index"
g() { git -c core.hooksPath=/dev/null -c core.fsmonitor=false -c core.untrackedCache=false "$@"; }
exec </dev/null
git init -q --bare "$GIT_DIR"
g fetch -q --no-tags -- "$4" HEAD
head=$(g rev-parse --verify "FETCH_HEAD^{commit}")
g --work-tree="$4" read-tree "$head"
g --work-tree="$4" add -A
tree=$(g write-tree)
if [ "$tree" != "$(g rev-parse "$head^{tree}")" ]; then
  head=$(g -c user.name="$1" -c user.email="$2" commit-tree "$tree" -p "$head" -m "$3")
fi
base=-
if g cat-file -e "$5^{commit}" 2>/dev/null; then base=$(g rev-parse "$5^{tree}"); fi
printf '%s %s %s\\n' "$head" "$tree" "$base"
[ "$tree" = "$base" ] && exit 0
if [ "$base" = - ]; then printf '%s\\n' "$head"; else printf '%s\\n^%s\\n' "$head" "$5"; fi |
  g pack-objects --revs --stdout -q`;

const SHA = /^[0-9a-f]{40}([0-9a-f]{24})?$/;

/**
 * B-20: a task's repository, from checkout to pull request.
 *
 * `checkout` clones the project's repository into the workspace before the
 * turn. `openPullRequest` runs after a turn that succeeded: it commits what
 * the turn left, pushes the head to the task's own branch, and opens a pull
 * request (or finds the one an earlier attempt opened). Each step mints its
 * own one-repository installation token with the least permission it needs
 * and revokes it when the step ends. Only the clone's token (`contents:
 * read`) enters the workspace, before any harness turn has run there. The
 * push (`contents: write`) and the pull request calls run in the control
 * plane: the workspace only hands over a pack.
 */
export class TaskRepo {
  readonly repo: GitHubRepo;
  private readonly options: TaskRepoOptions;

  constructor(options: TaskRepoOptions) {
    this.options = options;
    this.repo = options.repo;
    const prefix = options.branchPrefix ?? "rakuen/";
    // Non-empty and ending in `/`, so a task branch can never be `main` or
    // another branch outside the prefix.
    if (!/^[A-Za-z0-9_][A-Za-z0-9._/-]*\/$/.test(prefix) || /\.\.|\/\//.test(prefix)) {
      throw new Error(`invalid branch prefix ${JSON.stringify(prefix)}; it must end with /`);
    }
    if (options.baseRef !== undefined) assertRef(options.baseRef);
  }

  /**
   * `rakuen/<task id>`. When the id has characters git would refuse, they
   * become `-` and a short hash of the real id is added, so two ids never
   * share a branch.
   */
  branchFor(task: Pick<Task, "id">): string {
    const cleaned = task.id
      .replace(/[^A-Za-z0-9._-]+/g, "-")
      .replace(/\.{2,}/g, "-")
      .replace(/-{2,}/g, "-")
      .replace(/^[-.]+|[-.]+$/g, "")
      .replace(/\.lock$/i, "-lock")
      .slice(0, 100);
    const id =
      cleaned === task.id
        ? cleaned
        : `${cleaned || "task"}-${createHash("sha256").update(task.id).digest("hex").slice(0, 8)}`;
    const branch = `${this.options.branchPrefix ?? "rakuen/"}${id}`;
    assertRef(branch);
    return branch;
  }

  /** Clones the repository at the base ref into the workspace's working directory. */
  async checkout(ws: Workspace): Promise<CheckedOut> {
    const { host, repo } = this.options;
    const defaultBranch = await this.withToken("api", (t) => host.defaultBranch(repo, t));
    const baseRef = this.options.baseRef ?? defaultBranch;
    assertRef(baseRef);
    const result = await this.withToken("clone", (token) =>
      this.options.run(ws, "sh", ["-c", CLONE_SCRIPT, "sh", host.cloneUrl(repo), baseRef, ws.cwd], {
        input: `${host.gitAuth(token)}\n`,
        timeoutMs: this.stepTimeout(),
      }),
    );
    const baseSha = lastLine(checked("clone", result));
    if (!SHA.test(baseSha))
      throw new Error(`clone printed no commit (got ${JSON.stringify(baseSha)})`);
    return { baseRef, baseSha, defaultBranch };
  }

  /**
   * Commits, pushes, and opens the pull request. A turn that changed
   * nothing gets `no-changes` and no branch. Safe to run again for the same
   * task (at-least-once delivery): the branch is force-pushed and an open
   * pull request from that branch is reused, not duplicated.
   */
  async openPullRequest(
    ws: Workspace,
    task: Task,
    base: CheckedOut,
    signal?: AbortSignal,
  ): Promise<PullRequestOutcome> {
    const { host, repo } = this.options;
    const author = this.options.author ?? DEFAULT_AUTHOR;
    const title = pullRequestTitle(task.title, `Rakuen task ${task.id}`);
    const maxPackBytes = this.options.maxPackBytes ?? DEFAULT_MAX_PACK_BYTES;
    const commit = checked(
      "commit",
      await this.options.run(
        ws,
        "sh",
        ["-c", COMMIT_SCRIPT, "sh", author.name, author.email, title, ws.cwd, base.baseSha],
        { timeoutMs: this.stepTimeout(), maxStdoutBytes: maxPackBytes + 512 },
      ),
    );
    const { headSha, tree, baseTree, pack } = readCommitOutput(commit.stdout);
    if (tree === baseTree) {
      return { kind: "no-changes", baseRef: base.baseRef, baseSha: base.baseSha };
    }
    const branch = this.branchFor(task);
    for (const [name, other] of [
      ["base", base.baseRef],
      ["default", base.defaultBranch],
    ] as const) {
      // GitHub treats branch names that differ only in case as one on some systems.
      if (branch.toLowerCase() === other.toLowerCase()) {
        throw new Error(`task branch ${branch} is the ${name} branch; refusing to push over it`);
      }
    }
    interrupted(signal, "before the push");
    await this.withToken("push", (token) =>
      host.pushPack(repo, token, { branch, newSha: headSha, pack }),
    );
    interrupted(signal, `after pushing ${branch}, before the pull request`);
    return this.withToken("api", async (token) => {
      let existing = await host.findOpenPull(repo, token, branch);
      if (!existing) {
        try {
          const created = await host.createPull(repo, token, {
            title,
            head: branch,
            base: base.baseRef,
            body: pullRequestBody({
              taskId: task.id,
              prompt: task.prompt,
              baseRef: base.baseRef,
              baseSha: base.baseSha,
              headSha,
            }),
            draft: this.options.draft ?? true,
          });
          return this.outcome("opened", created, branch, headSha, base);
        } catch (error) {
          // Another attempt of this task opened it between the lookup and the create.
          if (!isAlreadyExists(error)) throw error;
          existing = await host.findOpenPull(repo, token, branch);
          if (!existing) throw error;
        }
      }
      const pr =
        existing.base && existing.base !== base.baseRef
          ? await host.setPullBase(repo, token, existing.number, base.baseRef)
          : existing;
      return this.outcome("updated", pr, branch, headSha, base);
    });
  }

  private outcome(
    kind: "opened" | "updated",
    pr: PullRequestRef,
    branch: string,
    headSha: string,
    base: CheckedOut,
  ): PullRequestOutcome {
    return {
      kind,
      pr: { ...pr, headSha },
      branch,
      headSha,
      baseRef: base.baseRef,
      baseSha: base.baseSha,
    };
  }

  private stepTimeout(): number {
    return this.options.stepTimeoutMs ?? DEFAULT_STEP_TIMEOUT_MS;
  }

  /** Mints a token for one step and revokes it when the step ends, however it ends. */
  private async withToken<T>(
    purpose: TokenPurpose,
    step: (token: RepoToken) => Promise<T>,
  ): Promise<T> {
    const token = await this.options.host.token(this.repo, purpose);
    try {
      return await step(token);
    } finally {
      await token.revoke().catch((error: unknown) => {
        this.options.onWarning?.(
          `could not revoke the ${purpose} token for ${repoSlug(this.repo)}: ${message(error)}; it lapses within an hour`,
        );
      });
    }
  }
}

/** The `pr.opened` or `pr.updated` payload. `prNumber` is what the dashboard reads. */
export function pullRequestPayload(
  repo: GitHubRepo,
  outcome: Extract<PullRequestOutcome, { pr: PullRequestRef }>,
): Record<string, unknown> {
  const kind = outcome.pr.draft ? "Draft PR" : "PR";
  return {
    prNumber: outcome.pr.number,
    url: outcome.pr.url,
    repo: repoSlug(repo),
    branch: outcome.branch,
    headSha: outcome.headSha,
    baseRef: outcome.baseRef,
    baseSha: outcome.baseSha,
    draft: outcome.pr.draft,
    text: `${kind} #${outcome.pr.number} · ${outcome.branch}`,
  };
}

/**
 * `WorkspaceRun` over the Docker provider's `spawnExec`: stdin goes over
 * `docker exec -i`. A timeout or too much output kills the exec client; the
 * caller then fails the task, and the turn runner removes the workspace,
 * which stops anything still running in it.
 */
export function dockerRun(provider: DockerWorkspaceProvider): WorkspaceRun {
  return async (ws, command, args, options = {}) => {
    const stream = provider.spawnExec(
      ws.id,
      command,
      args,
      options.input === undefined ? {} : { input: options.input },
    );
    let killed: RunResult["killed"];
    const kill = (why: NonNullable<RunResult["killed"]>) => {
      if (killed) return;
      killed = why;
      stream.kill("SIGKILL");
    };
    const timer =
      options.timeoutMs === undefined
        ? undefined
        : setTimeout(() => kill("timeout"), options.timeoutMs);
    try {
      const [stdout, stderr, exit] = await Promise.all([
        collect(stream.stdout, options.maxStdoutBytes, () => kill("output")),
        collect(stream.stderr, MAX_STDERR_BYTES),
        stream.exited,
      ]);
      if (exit.error) throw exit.error;
      return {
        exitCode: exit.code ?? 1,
        stdout,
        stderr: stderr.toString("utf8"),
        ...(killed ? { killed } : {}),
      };
    } finally {
      if (timer) clearTimeout(timer);
    }
  };
}

async function collect(
  chunks: AsyncIterable<Buffer>,
  limit = Number.POSITIVE_INFINITY,
  onOver?: () => void,
): Promise<Buffer> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const chunk of chunks) {
    if (size > limit) continue;
    size += chunk.length;
    if (size > limit) onOver?.();
    else parts.push(chunk);
  }
  return Buffer.concat(parts);
}

const DEFAULT_STEP_TIMEOUT_MS = 10 * 60_000;
const DEFAULT_MAX_PACK_BYTES = 256 * 1024 * 1024;

/** Thrown when a Ctrl-C lands between the steps after the turn. */
export class InterruptedError extends Error {
  constructor(when: string) {
    super(`interrupted ${when}`);
    this.name = "InterruptedError";
  }
}

function interrupted(signal: AbortSignal | undefined, when: string): void {
  if (signal?.aborted) throw new InterruptedError(when);
}
const MAX_STDERR_BYTES = 64 * 1024;

/**
 * Throws for an exec that failed. Keeps git's own error lines and any
 * `remote:` lines (GitHub's reason), redacted, not only the last few.
 */
function checked(step: string, result: RunResult): RunResult {
  if (result.killed === "timeout") throw new Error(`${step} timed out`);
  if (result.killed === "output") throw new Error(`${step} printed more than the limit`);
  if (result.exitCode !== 0) {
    const lines = result.stderr.trim().split("\n").filter(Boolean);
    const kept = lines.filter((line) => /^(remote:|fatal:|error:)/.test(line.trim()));
    const detail = redactSecrets((kept.length > 0 ? kept : lines.slice(-3)).slice(-8).join(" | "));
    throw new Error(`${step} exited ${result.exitCode}${detail ? `: ${detail}` : ""}`);
  }
  return result;
}

function readCommitOutput(stdout: Buffer): {
  headSha: string;
  tree: string;
  baseTree: string;
  pack: Uint8Array;
} {
  const newline = stdout.indexOf(0x0a);
  const header = stdout.subarray(0, newline < 0 ? stdout.length : newline).toString("utf8");
  const [headSha = "", tree = "", baseTree = ""] = header.trim().split(" ");
  if (!SHA.test(headSha) || !SHA.test(tree) || !(baseTree === "-" || SHA.test(baseTree))) {
    throw new Error(`commit printed no commit (got ${JSON.stringify(header.slice(0, 200))})`);
  }
  return { headSha, tree, baseTree, pack: stdout.subarray(newline + 1) };
}

/** Throws for a branch name git or this flow would refuse, or one that could read as an option. */
export function assertRef(ref: string): void {
  if (
    ref.length === 0 ||
    ref.length > 200 ||
    !/^[A-Za-z0-9._/-]+$/.test(ref) ||
    /\.\.|\/\/|@\{|^[-/.]|[/.]$|\.lock(\/|$)/.test(ref)
  ) {
    throw new Error(`invalid git ref ${JSON.stringify(ref)}`);
  }
}

const lastLine = (result: RunResult): string =>
  result.stdout.toString("utf8").trim().split("\n").at(-1)?.trim() ?? "";

const message = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);
