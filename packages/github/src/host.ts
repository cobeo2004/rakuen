import {
  GitHubApp,
  type GitHubAppOptions,
  gitAuthHeader,
  type Permissions,
  type RepoToken,
} from "./app.js";
import { GitHubPulls, type NewPullRequest, type PullRequestRef } from "./pulls.js";
import { type GitHubRepo, repoCloneUrl } from "./repo.js";

/**
 * Why a token is minted. Each purpose gets the least it needs, on one repo:
 * - `clone`: `contents: read`, used once inside the workspace before the turn.
 * - `push`: `contents: write`, used once inside the workspace after the turn.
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
export class GitHubAppHost {
  private readonly app: GitHubApp;
  private readonly pulls: GitHubPulls;

  constructor(options: GitHubAppOptions) {
    this.app = new GitHubApp(options);
    this.pulls = new GitHubPulls({
      ...(options.apiUrl === undefined ? {} : { apiUrl: options.apiUrl }),
      ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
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
}
