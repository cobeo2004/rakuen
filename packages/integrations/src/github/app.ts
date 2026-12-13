import { createPrivateKey, type KeyObject, sign } from "node:crypto";
import {
  DEFAULT_API_URL,
  type FetchLike,
  GitHubApiError,
  githubRequest,
  type HttpOptions,
  isRecord,
  seg,
} from "./http.js";
import { type GitHubRepo, repoSlug, sameRepo } from "./repo.js";

/** GitHub App permission levels, lowest first. */
export type PermissionLevel = "read" | "write" | "admin";
/** Installation permissions, for example `{ contents: "write" }`. */
export type Permissions = Readonly<Record<string, PermissionLevel>>;

const LEVEL: Record<PermissionLevel, number> = { read: 1, write: 2, admin: 3 };

/**
 * GitHub adds `metadata: read` to every installation token. It is the floor
 * of every token, so the scope check allows it without it being asked for.
 */
const IMPLICIT: Permissions = { metadata: "read" };

/** A token, or what came back with it, does not fit the one repo and permissions asked for. */
export class TokenScopeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TokenScopeError";
  }
}

/** A GitHub App installation token limited to one repository. */
export interface RepoToken {
  /** The `ghs_…` value. Never log it. */
  readonly token: string;
  readonly repo: GitHubRepo;
  /** What GitHub granted, after the scope check. */
  readonly permissions: Permissions;
  /** ISO time. GitHub installation tokens live for one hour. */
  readonly expiresAt: string;
  /** Ends the token now (`DELETE /installation/token`). A token already gone is not an error. */
  revoke(): Promise<void>;
}

export interface GitHubAppOptions {
  /** The App ID (a number) or its client ID. Goes into the JWT `iss`. */
  appId: string;
  /** PEM private key the App generated. Stays in the control plane. */
  privateKey: string | KeyObject;
  /** Default `https://api.github.com`. */
  apiUrl?: string;
  fetch?: FetchLike;
  /** Seconds since the epoch. Tests pin it. */
  now?: () => number;
}

/**
 * A GitHub App as the control plane uses it (B-20). The App's private key
 * signs a short JWT that only this process holds; everything outward uses an
 * installation token minted for exactly one repository, with only the
 * permissions the step needs. No user OAuth token is involved anywhere.
 */
export class GitHubApp {
  private readonly appId: string;
  private readonly key: KeyObject;
  private readonly http: HttpOptions;
  private readonly now: () => number;

  constructor(options: GitHubAppOptions) {
    if (!/^[A-Za-z0-9.]+$/.test(options.appId)) {
      throw new Error("GitHub App id must be its numeric id or client id");
    }
    this.appId = options.appId;
    this.key =
      typeof options.privateKey === "string"
        ? createPrivateKey(options.privateKey)
        : options.privateKey;
    if (this.key.asymmetricKeyType !== "rsa") {
      throw new Error("GitHub App private key must be an RSA key");
    }
    this.http = {
      apiUrl: options.apiUrl ?? DEFAULT_API_URL,
      fetch: options.fetch ?? ((url, init) => fetch(url, init)),
    };
    this.now = options.now ?? (() => Math.floor(Date.now() / 1000));
  }

  /**
   * The App's own JWT (RS256), valid for 9 minutes and back-dated a minute
   * for clock drift, as GitHub recommends. It can only mint installation
   * tokens and read installations; it never leaves this process.
   */
  appJwt(): string {
    const iat = this.now() - 60;
    const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
    const payload = b64url(JSON.stringify({ iat, exp: iat + 600, iss: this.appId }));
    const signature = sign("sha256", Buffer.from(`${header}.${payload}`), this.key);
    return `${header}.${payload}.${b64url(signature)}`;
  }

  /** The installation that covers `repo`. Throws `GitHubApiError` 404 when the App is not installed there. */
  async installationId(repo: GitHubRepo): Promise<number> {
    const body = await githubRequest(this.http, {
      method: "GET",
      path: `/repos/${seg(repo.owner)}/${seg(repo.name)}/installation`,
      route: "/repos/{owner}/{repo}/installation",
      bearer: this.appJwt(),
    });
    const id = isRecord(body) ? body.id : undefined;
    if (typeof id !== "number") throw new Error("GitHub returned no installation id");
    return id;
  }

  /**
   * Mints an installation token for `repo` alone, with exactly `permissions`.
   * The request names one repository, and the token is refused (and revoked)
   * unless GitHub confirms it twice: the mint response must list only that
   * repository with no wider permissions, and `GET /installation/repositories`
   * called with the new token must see only that repository.
   */
  async repoToken(repo: GitHubRepo, permissions: Permissions): Promise<RepoToken> {
    if (Object.keys(permissions).length === 0) {
      throw new Error("a repo token needs at least one permission");
    }
    const installation = await this.installationId(repo);
    const body = await githubRequest(this.http, {
      method: "POST",
      path: `/app/installations/${seg(installation)}/access_tokens`,
      route: "/app/installations/{id}/access_tokens",
      bearer: this.appJwt(),
      body: { repositories: [repo.name], permissions },
      ok: [201],
    });
    if (!isRecord(body) || typeof body.token !== "string" || body.token.length === 0) {
      throw new Error("GitHub returned no installation token");
    }
    const token = body.token;
    const revoke = () => this.revoke(token);
    try {
      const granted = checkMintResponse(repo, permissions, body);
      await this.checkTokenReach(repo, token);
      return {
        token,
        repo,
        permissions: granted,
        expiresAt: typeof body.expires_at === "string" ? body.expires_at : "",
        revoke,
      };
    } catch (error) {
      await revoke().catch(() => undefined);
      throw error;
    }
  }

  /** `DELETE /installation/token` with the token itself. A 401 means it is already gone. */
  async revoke(token: string): Promise<void> {
    try {
      await githubRequest(this.http, {
        method: "DELETE",
        path: "/installation/token",
        route: "/installation/token",
        bearer: token,
        ok: [204],
      });
    } catch (error) {
      if (error instanceof GitHubApiError && error.status === 401) return;
      throw error;
    }
  }

  /** Asks GitHub, as the new token, which repositories it reaches. Exactly one, and the right one. */
  private async checkTokenReach(repo: GitHubRepo, token: string): Promise<void> {
    const body = await githubRequest(this.http, {
      method: "GET",
      path: "/installation/repositories?per_page=2",
      route: "/installation/repositories",
      bearer: token,
    });
    const list = isRecord(body) && Array.isArray(body.repositories) ? body.repositories : [];
    const total = isRecord(body) ? body.total_count : undefined;
    const names = list.map((entry) => (isRecord(entry) ? entry.full_name : undefined));
    if (total !== 1 || names.length !== 1 || !matches(repo, names[0])) {
      throw new TokenScopeError(
        `installation token for ${repoSlug(repo)} reaches ${String(total)} repositories; expected only that one`,
      );
    }
  }
}

/**
 * The scope check on a mint response: `repository_selection` is `selected`,
 * `repositories` is exactly `repo`, and every permission granted was asked
 * for at that level or lower (`metadata: read` aside). Returns the grant.
 */
export function checkMintResponse(
  repo: GitHubRepo,
  asked: Permissions,
  body: Record<string, unknown>,
): Permissions {
  if (body.repository_selection !== "selected") {
    throw new TokenScopeError(
      `installation token is not limited to selected repositories (${String(body.repository_selection)})`,
    );
  }
  const repos = Array.isArray(body.repositories) ? body.repositories : [];
  const names = repos.map((entry) => (isRecord(entry) ? entry.full_name : undefined));
  if (names.length !== 1 || !matches(repo, names[0])) {
    throw new TokenScopeError(
      `installation token covers ${names.length} repositories; expected only ${repoSlug(repo)}`,
    );
  }
  const granted = isRecord(body.permissions) ? body.permissions : {};
  const out: Record<string, PermissionLevel> = {};
  for (const [name, level] of Object.entries(granted)) {
    const allowed = asked[name] ?? IMPLICIT[name];
    if (!isLevel(level) || allowed === undefined || LEVEL[level] > LEVEL[allowed]) {
      throw new TokenScopeError(
        `installation token was granted ${name}: ${String(level)}, which was not asked for`,
      );
    }
    out[name] = level;
  }
  return out;
}

/**
 * The `http.<url>.extraheader` value git sends with every request to
 * github.com: HTTP basic with the installation token. Pass it to git over a
 * pipe, never in an argv, a URL, or a config file.
 */
export function gitAuthHeader(token: string): string {
  return `AUTHORIZATION: basic ${Buffer.from(`x-access-token:${token}`).toString("base64")}`;
}

function matches(repo: GitHubRepo, fullName: unknown): boolean {
  if (typeof fullName !== "string") return false;
  const [owner, name, ...rest] = fullName.split("/");
  return rest.length === 0 && owner !== undefined && name !== undefined
    ? sameRepo(repo, { owner, name })
    : false;
}

function isLevel(value: unknown): value is PermissionLevel {
  return value === "read" || value === "write" || value === "admin";
}

function b64url(input: string | Buffer): string {
  return Buffer.from(input).toString("base64url");
}
