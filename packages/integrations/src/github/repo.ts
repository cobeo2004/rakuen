/** One GitHub repository, as `owner/name`. */
export interface GitHubRepo {
  owner: string;
  name: string;
}

const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const NAME = /^[A-Za-z0-9._-]{1,100}$/;

/**
 * Reads `owner/name` or a `https://github.com/owner/name` URL (with or
 * without `.git` and a trailing slash). Anything else throws, including
 * another host, a userinfo part, and `.` or `..` as the name.
 */
export function parseGitHubRepo(input: string): GitHubRepo {
  const text = input.trim();
  let path = text;
  if (/^[a-z][a-z0-9+.-]*:/i.test(text)) {
    let url: URL;
    try {
      url = new URL(text);
    } catch {
      throw new Error(`not a GitHub repository: ${JSON.stringify(input)}`);
    }
    if (url.protocol !== "https:" || url.hostname.toLowerCase() !== "github.com") {
      throw new Error(`not a github.com https URL: ${JSON.stringify(input)}`);
    }
    if (url.username || url.password || url.port || url.search || url.hash) {
      throw new Error(`repository URL must not carry credentials, a port, a query or a fragment`);
    }
    path = url.pathname.replace(/^\/+/, "").replace(/\/+$/, "");
  }
  const parts = path.replace(/\.git$/, "").split("/");
  const [owner, name] = parts;
  if (
    parts.length !== 2 ||
    owner === undefined ||
    name === undefined ||
    !OWNER.test(owner) ||
    !NAME.test(name) ||
    name === "." ||
    name === ".."
  ) {
    throw new Error(`not a GitHub repository: ${JSON.stringify(input)}`);
  }
  return { owner, name };
}

/** `owner/name`. */
export function repoSlug(repo: GitHubRepo): string {
  return `${repo.owner}/${repo.name}`;
}

/** The https clone URL, with no credentials in it. */
export function repoCloneUrl(repo: GitHubRepo): string {
  return `https://github.com/${repoSlug(repo)}.git`;
}

/** GitHub compares owner and repo names without case. */
export function sameRepo(a: GitHubRepo, b: GitHubRepo): boolean {
  return repoSlug(a).toLowerCase() === repoSlug(b).toLowerCase();
}
