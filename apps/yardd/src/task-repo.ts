import { type ExecResult, redactSecrets, type Task, type Workspace } from "@rakuen/core";
import {
  type GitHubRepo,
  type NewPullRequest,
  type PullRequestRef,
  pullRequestBody,
  pullRequestTitle,
  type RepoToken,
  repoSlug,
  type TokenPurpose,
} from "@rakuen/github";
import type { DockerWorkspaceProvider } from "@rakuen/workspace-docker";

/**
 * What the B-20 flow needs from GitHub. `GitHubAppHost` from `@rakuen/github`
 * is the real one; tests script it. Every token is an installation token for
 * one repository; none is a user's OAuth token.
 */
export interface TaskRepoHost {
  cloneUrl(repo: GitHubRepo): string;
  token(repo: GitHubRepo, purpose: TokenPurpose): Promise<RepoToken>;
  /** The `http.extraheader` value git sends to github.com for this token. */
  gitAuth(token: RepoToken): string;
  defaultBranch(repo: GitHubRepo, token: RepoToken): Promise<string>;
  findOpenPull(repo: GitHubRepo, token: RepoToken, branch: string): Promise<PullRequestRef | null>;
  createPull(repo: GitHubRepo, token: RepoToken, input: NewPullRequest): Promise<PullRequestRef>;
}

/**
 * Runs a program in the workspace as the workspace user, with optional text
 * on stdin. Credentials only ever travel this way: never in the argv (which
 * `ps` shows), the container's env, a URL, or a file.
 */
export type WorkspaceRun = (
  ws: Workspace,
  command: string,
  args: readonly string[],
  input?: string,
) => Promise<ExecResult>;

export interface TaskRepoOptions {
  host: TaskRepoHost;
  repo: GitHubRepo;
  run: WorkspaceRun;
  /** Branch or tag to start from. Default: the repository's default branch. */
  baseRef?: string;
  /** Default `rakuen/`. The task branch is this plus the task id. */
  branchPrefix?: string;
  /** Who the control plane commits leftover changes as. */
  author?: { name: string; email: string };
  /** Open the pull request as a draft. Default true. */
  draft?: boolean;
  /** Problems that do not change the outcome, such as a token that would not revoke. */
  onWarning?(message: string): void;
}

/** Where the task's checkout started. */
export interface CheckedOut {
  baseRef: string;
  baseSha: string;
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
 * The clone. Reads the auth header from stdin into a shell variable, so it
 * is in no argv. User and system git config are ignored, and the header is
 * passed as command-scoped config (`GIT_CONFIG_*`), which git does not write
 * into the clone's `.git/config`. Prints the base commit.
 */
export const CLONE_SCRIPT = `set -eu
IFS= read -r auth
export GIT_TERMINAL_PROMPT=0 GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null
GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=http.https://github.com/.extraheader GIT_CONFIG_VALUE_0="$auth" \\
  git clone -q --no-tags --single-branch --branch "$2" -- "$1" "$3" </dev/null
auth=
git -C "$3" rev-parse HEAD`;

/**
 * Commits whatever the turn left uncommitted, as the control plane, with
 * hooks off. No credential is involved. Prints the head commit.
 */
export const COMMIT_SCRIPT = `set -eu
cd -- "$4"
export GIT_TERMINAL_PROMPT=0
git -c core.hooksPath=/dev/null add -A
if ! git diff --cached --quiet; then
  git -c core.hooksPath=/dev/null -c user.name="$1" -c user.email="$2" commit -q --no-verify -m "$3"
fi
git rev-parse HEAD`;

/**
 * The push. The turn could have changed anything in the checkout's
 * \`.git\` (config, hooks, url rewrites), so the push never runs there: it
 * fetches the head into a fresh bare repository the control plane made,
 * checks it is the commit it expects, and pushes from that, with user and
 * system config ignored and hooks off. The auth header comes from stdin into
 * an unexported shell variable, and only the push's environment carries it.
 */
export const PUSH_SCRIPT = `set -eu
IFS= read -r auth
export GIT_TERMINAL_PROMPT=0 GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null
d=$(mktemp -d)
trap 'rm -rf -- "$d"' EXIT
git init -q --bare "$d" </dev/null
git --git-dir="$d" fetch -q --no-tags -- "$1" HEAD </dev/null
test "$(git --git-dir="$d" rev-parse FETCH_HEAD)" = "$2" || { echo "the checkout's HEAD moved before the push" >&2; exit 3; }
GIT_CONFIG_COUNT=2 GIT_CONFIG_KEY_0=http.https://github.com/.extraheader GIT_CONFIG_VALUE_0="$auth" \\
  GIT_CONFIG_KEY_1=core.hooksPath GIT_CONFIG_VALUE_1=/dev/null \\
  git --git-dir="$d" push -q --force -- "$3" "$2:refs/heads/$4" </dev/null`;

const SHA = /^[0-9a-f]{40}([0-9a-f]{24})?$/;

/**
 * B-20: a task's repository, from checkout to pull request.
 *
 * `checkout` clones the project's repository into the workspace before the
 * turn. `openPullRequest` runs after a turn that succeeded: it commits what
 * the turn left, pushes the head to the task's own branch, and opens a pull
 * request (or finds the one an earlier attempt opened). Each step mints its
 * own one-repository installation token with the least permission it needs
 * and revokes it when the step ends. The two that are used inside the
 * workspace (`contents: read` for the clone, `contents: write` for the push)
 * exist only while no harness turn is running. The pull request itself is
 * opened by the control plane, with a token that never enters the workspace.
 */
export class TaskRepo {
  readonly repo: GitHubRepo;
  private readonly options: TaskRepoOptions;

  constructor(options: TaskRepoOptions) {
    this.options = options;
    this.repo = options.repo;
    const prefix = options.branchPrefix ?? "rakuen/";
    if (!/^[A-Za-z0-9._/-]*$/.test(prefix) || /\.\.|\/\/|^\/|^-/.test(prefix)) {
      throw new Error(`invalid branch prefix ${JSON.stringify(prefix)}`);
    }
    if (options.baseRef !== undefined) assertRef(options.baseRef);
  }

  /** `rakuen/<task id>`, with anything git would refuse turned into `-`. */
  branchFor(task: Pick<Task, "id">): string {
    const id = task.id
      .replace(/[^A-Za-z0-9._-]+/g, "-")
      .replace(/\.{2,}/g, "-")
      .replace(/-{2,}/g, "-")
      .replace(/^[-.]+|[-.]+$/g, "")
      .replace(/\.lock$/i, "-lock")
      .slice(0, 100);
    const branch = `${this.options.branchPrefix ?? "rakuen/"}${id || "task"}`;
    assertRef(branch);
    return branch;
  }

  /** Clones the repository at the base ref into the workspace's working directory. */
  async checkout(ws: Workspace): Promise<CheckedOut> {
    const { host, repo } = this.options;
    const baseRef =
      this.options.baseRef ?? (await this.withToken("api", (t) => host.defaultBranch(repo, t)));
    assertRef(baseRef);
    const result = await this.withToken("clone", (token) =>
      this.options.run(
        ws,
        "sh",
        ["-c", CLONE_SCRIPT, "sh", host.cloneUrl(repo), baseRef, ws.cwd],
        `${host.gitAuth(token)}\n`,
      ),
    );
    const baseSha = lastLine(checked("clone", result));
    if (!SHA.test(baseSha))
      throw new Error(`clone printed no commit (got ${JSON.stringify(baseSha)})`);
    return { baseRef, baseSha };
  }

  /**
   * Commits, pushes, and opens the pull request. A turn that changed
   * nothing gets `no-changes` and no branch. Safe to run again for the same
   * task (at-least-once delivery): the branch is force-pushed and an open
   * pull request from that branch is reused, not duplicated.
   */
  async openPullRequest(ws: Workspace, task: Task, base: CheckedOut): Promise<PullRequestOutcome> {
    const { host, repo } = this.options;
    const author = this.options.author ?? DEFAULT_AUTHOR;
    const title = pullRequestTitle(task.title, `Rakuen task ${task.id}`);
    const commit = await this.options.run(ws, "sh", [
      "-c",
      COMMIT_SCRIPT,
      "sh",
      author.name,
      author.email,
      title,
      ws.cwd,
    ]);
    const headSha = lastLine(checked("commit", commit));
    if (!SHA.test(headSha))
      throw new Error(`commit printed no commit (got ${JSON.stringify(headSha)})`);
    if (headSha === base.baseSha) {
      return { kind: "no-changes", baseRef: base.baseRef, baseSha: base.baseSha };
    }
    const branch = this.branchFor(task);
    const push = await this.withToken("push", (token) =>
      this.options.run(
        ws,
        "sh",
        ["-c", PUSH_SCRIPT, "sh", ws.cwd, headSha, host.cloneUrl(repo), branch],
        `${host.gitAuth(token)}\n`,
      ),
    );
    checked("push", push);
    return this.withToken("api", async (token) => {
      const existing = await host.findOpenPull(repo, token, branch);
      const pr =
        existing ??
        (await host.createPull(repo, token, {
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
        }));
      return {
        kind: existing ? "updated" : "opened",
        pr,
        branch,
        headSha,
        baseRef: base.baseRef,
        baseSha: base.baseSha,
      } as const;
    });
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

/** `WorkspaceRun` over the Docker provider's `spawnExec`: stdin goes over `docker exec -i`. */
export function dockerRun(provider: DockerWorkspaceProvider): WorkspaceRun {
  return async (ws, command, args, input) => {
    const stream = provider.spawnExec(ws.id, command, args, input === undefined ? {} : { input });
    const [stdout, stderr, exit] = await Promise.all([
      collect(stream.stdout),
      collect(stream.stderr),
      stream.exited,
    ]);
    if (exit.error) throw exit.error;
    return { exitCode: exit.code ?? 1, stdout, stderr };
  };
}

async function collect(chunks: AsyncIterable<Buffer>): Promise<string> {
  const parts: Buffer[] = [];
  for await (const chunk of chunks) parts.push(chunk);
  return Buffer.concat(parts).toString("utf8");
}

function checked(step: string, result: ExecResult): ExecResult {
  if (result.exitCode !== 0) {
    const detail = redactSecrets(result.stderr.trim().split("\n").slice(-3).join(" | "));
    throw new Error(`${step} exited ${result.exitCode}${detail ? `: ${detail}` : ""}`);
  }
  return result;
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

const lastLine = (result: ExecResult): string =>
  result.stdout.trim().split("\n").at(-1)?.trim() ?? "";

const message = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);
