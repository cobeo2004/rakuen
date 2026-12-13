import { type FetchLike, isRecord } from "./http.js";
import { type GitHubRepo, repoSlug } from "./repo.js";

/** Where `git` talks to GitHub over smart HTTP. Tests point it at a local `git http-backend`. */
export const DEFAULT_GIT_URL = "https://github.com";

const ZERO = "0".repeat(40);
const SHA1 = /^[0-9a-f]{40}$/;

/** One branch update for {@link GitPush.push}. */
export interface PackUpdate {
  /** Branch name without `refs/heads/`. */
  branch: string;
  /** The commit the branch should point at. */
  newSha: string;
  /**
   * A complete (not thin) pack of every object reachable from `newSha`
   * that the repository may not have yet. Built in the workspace; it holds
   * no credential.
   */
  pack: Uint8Array;
}

export interface PushResult {
  /** What the branch pointed at before, or null when it did not exist. */
  oldSha: string | null;
  /** True when the branch already pointed at `newSha`, so nothing was sent. */
  unchanged: boolean;
}

export interface GitPushOptions {
  gitUrl?: string;
  fetch?: FetchLike;
  /** Per request. Default 5 minutes. */
  timeoutMs?: number;
}

/** A push GitHub refused or answered in a way this client does not accept. Never holds a token. */
export class GitPushError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GitPushError";
  }
}

/**
 * A minimal git smart-HTTP client for one thing: pointing one branch at a
 * commit, from the control plane. The workspace builds the pack and hands
 * it over as bytes; the credential (an installation token with
 * `contents: write` on this one repository) stays in this process and never
 * enters the workspace. Speaks protocol v0 `git-receive-pack` with
 * `report-status`, which is what `git push` over HTTPS does.
 */
export class GitPush {
  private readonly gitUrl: string;
  private readonly fetch: FetchLike;
  private readonly timeoutMs: number;

  constructor(options: GitPushOptions = {}) {
    this.gitUrl = (options.gitUrl ?? DEFAULT_GIT_URL).replace(/\/+$/, "");
    this.fetch = options.fetch ?? ((url, init) => fetch(url, init));
    this.timeoutMs = options.timeoutMs ?? 5 * 60_000;
  }

  /** The current commit of `refs/heads/<branch>`, or null. */
  async branchHead(repo: GitHubRepo, token: string, branch: string): Promise<string | null> {
    const refs = await this.advertisement(repo, token);
    return refs.refs.get(`refs/heads/${branch}`) ?? null;
  }

  /**
   * Points `refs/heads/<branch>` at `newSha`, replacing whatever it held
   * (a force push). Sends nothing when it is already there.
   */
  async push(repo: GitHubRepo, token: string, update: PackUpdate): Promise<PushResult> {
    if (!SHA1.test(update.newSha)) throw new GitPushError("push needs a full commit id");
    if (!/^[A-Za-z0-9._/-]+$/.test(update.branch)) throw new GitPushError("invalid branch name");
    if (!isPack(update.pack)) throw new GitPushError("the workspace did not produce a git pack");
    const ref = `refs/heads/${update.branch}`;
    const { refs, caps } = await this.advertisement(repo, token);
    const oldSha = refs.get(ref) ?? null;
    if (oldSha === update.newSha) return { oldSha, unchanged: true };
    if (!caps.has("report-status"))
      throw new GitPushError("the server does not report push status");
    const command = encoder.encode(
      `${oldSha ?? ZERO} ${update.newSha} ${ref}\0report-status agent=git/rakuen\n`,
    );
    const body = concat([pktLine(command), encoder.encode("0000"), update.pack]);
    const response = await this.fetch(this.url(repo, "git-receive-pack"), {
      method: "POST",
      headers: {
        ...this.headers(token),
        accept: "application/x-git-receive-pack-result",
        "content-type": "application/x-git-receive-pack-request",
      },
      body,
      redirect: "error",
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (response.status !== 200) {
      throw new GitPushError(`push to ${repoSlug(repo)} returned ${response.status}`);
    }
    const lines = readPktLines(bytes, 0).lines.map((line) => decoder.decode(line).trimEnd());
    const unpack = lines.find((line) => line.startsWith("unpack "));
    if (unpack !== "unpack ok") {
      throw new GitPushError(`push to ${repoSlug(repo)} failed: ${unpack ?? "no status"}`);
    }
    const status = lines.find((line) => line.startsWith("ok ") || line.startsWith("ng "));
    if (status !== `ok ${ref}`) {
      const reason = status?.startsWith("ng ") ? status.slice(3 + ref.length).trim() : "no status";
      throw new GitPushError(`push to ${repoSlug(repo)} was refused: ${reason.slice(0, 300)}`);
    }
    return { oldSha, unchanged: false };
  }

  private async advertisement(
    repo: GitHubRepo,
    token: string,
  ): Promise<{ refs: Map<string, string>; caps: Set<string> }> {
    const response = await this.fetch(`${this.url(repo, "info/refs")}?service=git-receive-pack`, {
      method: "GET",
      headers: { ...this.headers(token), accept: "*/*" },
      redirect: "error",
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    const bytes = new Uint8Array(await response.arrayBuffer());
    const type = response.headers.get("content-type") ?? "";
    if (response.status !== 200) {
      throw new GitPushError(`reading ${repoSlug(repo)}'s branches returned ${response.status}`);
    }
    if (!type.startsWith("application/x-git-receive-pack-advertisement")) {
      throw new GitPushError(`${repoSlug(repo)} did not answer as a smart git server`);
    }
    const first = readPktLines(bytes, 0);
    if (
      decoder.decode(first.lines[0] ?? new Uint8Array()).trimEnd() !== "# service=git-receive-pack"
    ) {
      throw new GitPushError(`${repoSlug(repo)} sent an unexpected ref advertisement`);
    }
    const refs = new Map<string, string>();
    let caps = new Set<string>();
    readPktLines(bytes, first.end).lines.forEach((raw, index) => {
      let line = decoder.decode(raw).replace(/\n$/, "");
      if (index === 0) {
        const nul = line.indexOf("\0");
        if (nul >= 0) {
          caps = new Set(
            line
              .slice(nul + 1)
              .split(" ")
              .filter(Boolean),
          );
          line = line.slice(0, nul);
        }
      }
      const [sha, name] = line.split(" ");
      if (sha && name && SHA1.test(sha) && sha !== ZERO) refs.set(name, sha);
    });
    for (const cap of caps) {
      if (cap.startsWith("object-format=") && cap !== "object-format=sha1") {
        throw new GitPushError(`${repoSlug(repo)} uses ${cap}, which this client does not speak`);
      }
    }
    return { refs, caps };
  }

  private url(repo: GitHubRepo, path: string): string {
    return `${this.gitUrl}/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}.git/${path}`;
  }

  private headers(token: string): Record<string, string> {
    return {
      authorization: `Basic ${Buffer.from(`x-access-token:${token}`).toString("base64")}`,
      // GitHub answers smart HTTP only to clients that say they are git.
      "user-agent": "git/rakuen",
    };
  }
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function isPack(pack: Uint8Array): boolean {
  return (
    pack.length >= 32 &&
    decoder.decode(pack.subarray(0, 4)) === "PACK" &&
    pack[4] === 0 &&
    pack[5] === 0 &&
    pack[6] === 0 &&
    (pack[7] === 2 || pack[7] === 3)
  );
}

function pktLine(data: Uint8Array): Uint8Array {
  const length = data.length + 4;
  if (length > 65520) throw new GitPushError("pkt-line too long");
  return concat([encoder.encode(length.toString(16).padStart(4, "0")), data]);
}

/** Reads pkt-lines from `start` up to and including the next flush. */
export function readPktLines(
  bytes: Uint8Array,
  start: number,
): { lines: Uint8Array[]; end: number } {
  const lines: Uint8Array[] = [];
  let at = start;
  while (at + 4 <= bytes.length) {
    const prefix = decoder.decode(bytes.subarray(at, at + 4));
    if (!/^[0-9a-f]{4}$/i.test(prefix)) throw new GitPushError("malformed pkt-line");
    const length = Number.parseInt(prefix, 16);
    if (length === 0) return { lines, end: at + 4 };
    if (length < 4 || at + length > bytes.length) throw new GitPushError("malformed pkt-line");
    lines.push(bytes.subarray(at + 4, at + length));
    at += length;
  }
  return { lines, end: at };
}

function concat(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, part) => n + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}
