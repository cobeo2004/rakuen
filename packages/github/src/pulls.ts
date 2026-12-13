import {
  DEFAULT_API_URL,
  type FetchLike,
  githubRequest,
  type HttpOptions,
  isRecord,
  seg,
} from "./http.js";
import { type GitHubRepo, repoSlug } from "./repo.js";

/** What Rakuen keeps about a pull request. */
export interface PullRequestRef {
  number: number;
  /** `https://github.com/<owner>/<repo>/pull/<n>`, checked. */
  url: string;
  draft: boolean;
  headSha: string;
  /** The branch it merges into. */
  base: string;
}

export interface NewPullRequest {
  title: string;
  /** Branch in the same repository. */
  head: string;
  base: string;
  body: string;
  draft: boolean;
}

export interface PullsOptions {
  apiUrl?: string;
  fetch?: FetchLike;
}

/**
 * The few REST calls B-20 makes as the control plane, each with an
 * installation token for that one repository. Workspaces never call these.
 */
export class GitHubPulls {
  private readonly http: HttpOptions;

  constructor(options: PullsOptions = {}) {
    this.http = {
      apiUrl: options.apiUrl ?? DEFAULT_API_URL,
      fetch: options.fetch ?? ((url, init) => fetch(url, init)),
    };
  }

  async defaultBranch(repo: GitHubRepo, token: string): Promise<string> {
    const body = await githubRequest(this.http, {
      method: "GET",
      path: `/repos/${seg(repo.owner)}/${seg(repo.name)}`,
      route: "/repos/{owner}/{repo}",
      bearer: token,
    });
    const branch = isRecord(body) ? body.default_branch : undefined;
    if (typeof branch !== "string" || branch.length === 0) {
      throw new Error(`GitHub returned no default branch for ${repoSlug(repo)}`);
    }
    return branch;
  }

  /** The open pull request whose head is `branch` in `repo`, or null. */
  async findOpen(repo: GitHubRepo, token: string, branch: string): Promise<PullRequestRef | null> {
    const head = encodeURIComponent(`${repo.owner}:${branch}`);
    const body = await githubRequest(this.http, {
      method: "GET",
      path: `/repos/${seg(repo.owner)}/${seg(repo.name)}/pulls?state=open&per_page=1&head=${head}`,
      route: "/repos/{owner}/{repo}/pulls",
      bearer: token,
    });
    if (!Array.isArray(body) || body.length === 0) return null;
    return pullRef(repo, body[0]);
  }

  /**
   * Opens the pull request. When the repository cannot take drafts (free
   * private repositories), GitHub answers 422; the request is sent once more
   * as a ready pull request.
   */
  async create(repo: GitHubRepo, token: string, input: NewPullRequest): Promise<PullRequestRef> {
    const send = (draft: boolean) =>
      githubRequest(this.http, {
        method: "POST",
        path: `/repos/${seg(repo.owner)}/${seg(repo.name)}/pulls`,
        route: "/repos/{owner}/{repo}/pulls",
        bearer: token,
        body: { ...input, draft },
        ok: [201],
      });
    let body: unknown;
    try {
      body = await send(input.draft);
    } catch (error) {
      const draftRefused =
        input.draft &&
        error instanceof Error &&
        /draft pull requests? (is|are) not supported/i.test(error.message);
      if (!draftRefused) throw error;
      body = await send(false);
    }
    return pullRef(repo, body);
  }

  /** Points an open pull request at another base branch. */
  async setBase(
    repo: GitHubRepo,
    token: string,
    number: number,
    base: string,
  ): Promise<PullRequestRef> {
    const body = await githubRequest(this.http, {
      method: "PATCH",
      path: `/repos/${seg(repo.owner)}/${seg(repo.name)}/pulls/${seg(number)}`,
      route: "/repos/{owner}/{repo}/pulls/{number}",
      bearer: token,
      body: { base },
    });
    return pullRef(repo, body);
  }
}

/** True for GitHub's 422 when an open pull request from that branch already exists. */
export function isAlreadyExists(error: unknown): boolean {
  return error instanceof Error && /a pull request already exists/i.test(error.message);
}

/**
 * Reads a pull request object. The URL must be the pull request's own page
 * on github.com for this repository, so a link built from it never points
 * anywhere else.
 */
export function pullRef(repo: GitHubRepo, raw: unknown): PullRequestRef {
  if (!isRecord(raw) || typeof raw.number !== "number" || !Number.isInteger(raw.number)) {
    throw new Error("GitHub returned a pull request without a number");
  }
  const expected = `https://github.com/${repoSlug(repo)}/pull/${raw.number}`;
  if (typeof raw.html_url !== "string" || raw.html_url.toLowerCase() !== expected.toLowerCase()) {
    throw new Error(`GitHub returned an unexpected pull request URL for #${raw.number}`);
  }
  const head = isRecord(raw.head) ? raw.head.sha : undefined;
  const base = isRecord(raw.base) ? raw.base.ref : undefined;
  return {
    number: raw.number,
    url: raw.html_url,
    draft: raw.draft === true,
    headSha: typeof head === "string" ? head : "",
    base: typeof base === "string" ? base : "",
  };
}
