import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GitPush, GitPushError, readPktLines } from "../../src/index.js";

const REPO = { owner: "acme", name: "widgets" };
const TOKEN = "ghs_pushfixturetoken000000000000000000";
const BASIC = `Basic ${Buffer.from(`x-access-token:${TOKEN}`).toString("base64")}`;

function env(home: string): NodeJS.ProcessEnv {
  return { PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: home, GIT_CONFIG_NOSYSTEM: "1" };
}

/**
 * A real git smart-HTTP server: `git http-backend` behind a small HTTP
 * server that, like GitHub, lets a request through only with the expected
 * basic-auth header. Nothing here talks to github.com.
 */
function gitServer(root: string, home: string): Promise<{ server: Server; url: string }> {
  const server = createServer((req, res) => {
    if (req.headers.authorization !== BASIC) {
      res.writeHead(401, { "www-authenticate": 'Basic realm="test"' }).end();
      return;
    }
    const url = new URL(req.url ?? "/", "http://localhost");
    const cgi = spawn("git", ["http-backend"], {
      env: {
        ...env(home),
        GIT_PROJECT_ROOT: root,
        GIT_HTTP_EXPORT_ALL: "1",
        PATH_INFO: url.pathname,
        QUERY_STRING: url.search.slice(1),
        REQUEST_METHOD: req.method ?? "GET",
        CONTENT_TYPE: req.headers["content-type"] ?? "",
        REMOTE_USER: "x-access-token",
        REMOTE_ADDR: "127.0.0.1",
      },
    });
    cgi.stdin.on("error", () => {});
    req.pipe(cgi.stdin);
    const chunks: Buffer[] = [];
    cgi.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
    cgi.on("close", () => {
      const out = Buffer.concat(chunks);
      const split = out.indexOf("\r\n\r\n");
      const head = out.subarray(0, split).toString("utf8");
      const headers: Record<string, string> = {};
      let status = 200;
      for (const line of head.split("\r\n")) {
        const [name = "", ...rest] = line.split(":");
        const value = rest.join(":").trim();
        if (name.toLowerCase() === "status") status = Number.parseInt(value, 10);
        else headers[name.toLowerCase()] = value;
      }
      res.writeHead(status, headers).end(out.subarray(split + 4));
    });
  });
  return new Promise((resolve) =>
    server.listen(0, "127.0.0.1", () =>
      resolve({ server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` }),
    ),
  );
}

let root: string;
let home: string;
let work: string;
let remote: string;
let base: string;
let server: Server;
let push: GitPush;

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, { cwd, env: env(home), encoding: "utf8" }).trim();

/** A commit on top of `base` in `work`, and the pack the workspace would print for it. */
function commitAndPack(file: string, content: string): { sha: string; pack: Buffer } {
  writeFileSync(path.join(work, file), content);
  git(work, "add", file);
  git(work, "-c", "user.name=T", "-c", "user.email=t@example.invalid", "commit", "-q", "-m", file);
  const sha = git(work, "rev-parse", "HEAD");
  const pack = execFileSync("git", ["pack-objects", "--revs", "--stdout", "-q"], {
    cwd: work,
    env: env(home),
    input: `${sha}\n^${base}\n`,
  });
  return { sha, pack };
}

beforeEach(async () => {
  root = mkdtempSync(path.join(tmpdir(), "rakuen-push-"));
  home = path.join(root, "home");
  mkdirSync(home);
  work = path.join(root, "work");
  mkdirSync(work);
  git(work, "init", "-q", "-b", "main");
  writeFileSync(path.join(work, "README.md"), "widgets\n");
  git(work, "add", "README.md");
  git(
    work,
    "-c",
    "user.name=T",
    "-c",
    "user.email=t@example.invalid",
    "commit",
    "-q",
    "-m",
    "seed",
  );
  base = git(work, "rev-parse", "HEAD");
  mkdirSync(path.join(root, "acme"));
  remote = path.join(root, "acme", "widgets.git");
  git(root, "clone", "-q", "--bare", work, remote);
  const started = await gitServer(root, home);
  server = started.server;
  push = new GitPush({ gitUrl: started.url });
});

afterEach(() => new Promise<void>((resolve) => server.close(() => resolve())));

describe("GitPush against git http-backend", () => {
  it("creates the branch from a pack, and the server has the whole commit", async () => {
    const { sha, pack } = commitAndPack("a.txt", "a\n");
    const result = await push.push(REPO, TOKEN, { branch: "rakuen/t1", newSha: sha, pack });
    expect(result).toEqual({ oldSha: null, unchanged: false });
    expect(git(root, "--git-dir", remote, "rev-parse", "refs/heads/rakuen/t1")).toBe(sha);
    expect(git(root, "--git-dir", remote, "show", `${sha}:a.txt`)).toBe("a");
    git(root, "--git-dir", remote, "fsck", "--no-progress");
    expect(await push.branchHead(REPO, TOKEN, "rakuen/t1")).toBe(sha);
  });

  it("replaces what the branch held (a force push) and reports the old commit", async () => {
    const first = commitAndPack("a.txt", "a\n");
    await push.push(REPO, TOKEN, { branch: "rakuen/t2", newSha: first.sha, pack: first.pack });
    git(work, "reset", "-q", "--hard", base);
    const second = commitAndPack("b.txt", "b\n");
    const result = await push.push(REPO, TOKEN, {
      branch: "rakuen/t2",
      newSha: second.sha,
      pack: second.pack,
    });
    expect(result).toEqual({ oldSha: first.sha, unchanged: false });
    expect(git(root, "--git-dir", remote, "rev-parse", "refs/heads/rakuen/t2")).toBe(second.sha);
  });

  it("sends nothing when the branch already points at the commit", async () => {
    const { sha, pack } = commitAndPack("a.txt", "a\n");
    await push.push(REPO, TOKEN, { branch: "rakuen/t3", newSha: sha, pack });
    const again = await push.push(REPO, TOKEN, { branch: "rakuen/t3", newSha: sha, pack });
    expect(again).toEqual({ oldSha: sha, unchanged: true });
  });

  it("reports a pack that is missing objects as refused, and moves no branch", async () => {
    const { sha } = commitAndPack("a.txt", "a\n");
    // A pack of only the commit: its tree and blob are missing.
    const partial = execFileSync("git", ["pack-objects", "--stdout", "-q"], {
      cwd: work,
      env: env(home),
      input: `${sha}\n`,
    });
    await expect(
      push.push(REPO, TOKEN, { branch: "rakuen/t4", newSha: sha, pack: partial }),
    ).rejects.toThrow(GitPushError);
    expect(() =>
      git(root, "--git-dir", remote, "rev-parse", "--verify", "-q", "refs/heads/rakuen/t4"),
    ).toThrow();
  });

  it("names the status, not the token, when the credential is refused", async () => {
    const { sha, pack } = commitAndPack("a.txt", "a\n");
    const error = await push
      .push(REPO, "ghs_wrongtoken", { branch: "rakuen/t5", newSha: sha, pack })
      .catch((e: unknown) => e as Error);
    expect(error).toBeInstanceOf(GitPushError);
    expect(error.message).toBe("reading acme/widgets's branches returned 401");
    expect(error.message).not.toContain("ghs_");
  });

  it("refuses bytes that are not a pack before calling the server", async () => {
    const { sha } = commitAndPack("a.txt", "a\n");
    await expect(
      push.push(REPO, TOKEN, {
        branch: "rakuen/t6",
        newSha: sha,
        pack: Buffer.from("not a pack"),
      }),
    ).rejects.toThrow(/did not produce a git pack/);
  });

  it("never sends the token anywhere but the authorization header", async () => {
    const seen: { url: string; headers: Record<string, string> }[] = [];
    const recording = new GitPush({
      gitUrl: "https://github.com",
      fetch: async (url, init) => {
        seen.push({ url, headers: init.headers as Record<string, string> });
        return new Response("", { status: 404 });
      },
    });
    const { sha, pack } = commitAndPack("a.txt", "a\n");
    await expect(
      recording.push(REPO, TOKEN, { branch: "rakuen/t7", newSha: sha, pack }),
    ).rejects.toThrow(/returned 404/);
    expect(seen[0]?.url).toBe(
      "https://github.com/acme/widgets.git/info/refs?service=git-receive-pack",
    );
    expect(seen[0]?.url).not.toContain(TOKEN);
    expect(seen[0]?.headers.authorization).toBe(BASIC);
    expect(seen[0]?.headers["user-agent"]).toMatch(/^git\//);
  });

  it("refuses pkt-lines whose length is not four hex digits", () => {
    const bytes = new TextEncoder().encode("00zz0000");
    expect(() => readPktLines(bytes, 0)).toThrow(/malformed pkt-line/);
    expect(readPktLines(new TextEncoder().encode("0008abcd0000"), 0).lines).toHaveLength(1);
  });
});
