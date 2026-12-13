import {
  GitHubApp,
  type GitHubAppOptions,
  gitAuthHeader,
  type Permissions,
  type RepoToken,
} from "./app.js";
import { GitHubPulls, type NewPullRequest, type PullRequestRef } from "./pulls.js";
import { GitPush, type PackUpdate, type PushResult } from "./push.js";
import { type GitHubRepo, repoCloneUrl } from "./repo.js";

/**
 * Why a token is minted. Each purpose gets the least it needs, on one repo:
 * - `clone`: `contents: read`, used once inside the workspace before the turn.
 * - `push`: `contents: write`, used by the control plane only; it never
 *   enters the workspace (the workspace hands over a pack instead).
 * - `api`: `pull_requests: write`, used by the control plane only.
 *
 * None includes `workflows`, so a push that changes `.github/workflows` is
 * refused by GitHub.
 */
export type TokenPurpose = "clone" | "push" | "api";

export const PURPOSE_PERMISSIONS: Readonly<Record<TokenPurpose, Permissions>> = {
  clone: { contents: "read" },
  push: { contents: "write" },
  api: { pull_requests: "write" },
};

/**
 * Everything B-20's task flow asks of GitHub, backed by one GitHub App.
 * yardd's `TaskRepoHost` is this shape.
 */
export interface GitHubAppHostOptions extends GitHubAppOptions {
  /** Where git's smart HTTP lives. Default `https://github.com`. */
  gitUrl?: string;
}

export class GitHubAppHost {
  private readonly app: GitHubApp;
  private readonly pulls: GitHubPulls;
  private readonly git: GitPush;

  constructor(options: GitHubAppHostOptions) {
    this.app = new GitHubApp(options);
    const fetch = options.fetch === undefined ? {} : { fetch: options.fetch };
    this.pulls = new GitHubPulls({
      ...(options.apiUrl === undefined ? {} : { apiUrl: options.apiUrl }),
      ...fetch,
    });
    this.git = new GitPush({
      ...(options.gitUrl === undefined ? {} : { gitUrl: options.gitUrl }),
      ...fetch,
    });
  }

  cloneUrl(repo: GitHubRepo): string {
    return repoCloneUrl(repo);
  }

  token(repo: GitHubRepo, purpose: TokenPurpose): Promise<RepoToken> {
    return this.app.repoToken(repo, PURPOSE_PERMISSIONS[purpose]);
  }

  gitAuth(token: RepoToken): string {
    return gitAuthHeader(token.token);
  }

  defaultBranch(repo: GitHubRepo, token: RepoToken): Promise<string> {
    return this.pulls.defaultBranch(repo, token.token);
  }

  findOpenPull(repo: GitHubRepo, token: RepoToken, branch: string): Promise<PullRequestRef | null> {
    return this.pulls.findOpen(repo, token.token, branch);
  }

  createPull(repo: GitHubRepo, token: RepoToken, input: NewPullRequest): Promise<PullRequestRef> {
    return this.pulls.create(repo, token.token, input);
  }

  setPullBase(
    repo: GitHubRepo,
    token: RepoToken,
    number: number,
    base: string,
  ): Promise<PullRequestRef> {
    return this.pulls.setBase(repo, token.token, number, base);
  }

  /** Force-pushes `update` from this process, with a `push` token. */
  pushPack(repo: GitHubRepo, token: RepoToken, update: PackUpdate): Promise<PushResult> {
    return this.git.push(repo, token.token, update);
  }
}
