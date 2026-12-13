import { generateKeyPairSync, verify } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  checkMintResponse,
  EVIDENCE_END,
  EVIDENCE_HEADING,
  EVIDENCE_START,
  type FetchLike,
  GitHubApiError,
  GitHubApp,
  GitHubAppHost,
  GitHubPulls,
  gitAuthHeader,
  isAlreadyExists,
  PURPOSE_PERMISSIONS,
  parseGitHubRepo,
  pullRef,
  pullRequestBody,
  pullRequestTitle,
  repoCloneUrl,
  TokenScopeError,
} from "../../src/index.js";

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const REPO = { owner: "acme", name: "widgets" };
const TOKEN = "ghs_examplefixturetoken0000000000000000";

interface Call {
  method: string;
  url: string;
  auth: string;
  body: unknown;
}

/** A scripted GitHub: one handler per `METHOD path`, everything recorded. */
function scripted(routes: Record<string, (call: Call) => { status: number; body?: unknown }>): {
  fetch: FetchLike;
  calls: Call[];
} {
  const calls: Call[] = [];
  const fetch: FetchLike = async (url, init) => {
    const headers = init.headers as Record<string, string>;
    const call: Call = {
      method: String(init.method),
      url,
      auth: headers.authorization ?? "",
      body: typeof init.body === "string" ? JSON.parse(init.body) : undefined,
    };
    calls.push(call);
    const path = new URL(url).pathname;
    const handler = routes[`${call.method} ${path}`];
    if (!handler) return new Response(JSON.stringify({ message: "Not Found" }), { status: 404 });
    const { status, body } = handler(call);
    return new Response(body === undefined ? null : JSON.stringify(body), { status });
  };
  return { fetch, calls };
}

/** The routes of a well-behaved GitHub for an App installed on acme/widgets. */
function goodGitHub(
  overrides: Partial<Record<string, (call: Call) => { status: number; body?: unknown }>> = {},
) {
  return scripted({
    "GET /repos/acme/widgets/installation": () => ({ status: 200, body: { id: 77 } }),
    "POST /app/installations/77/access_tokens": (call) => {
      const asked = (call.body as { permissions: Record<string, string> }).permissions;
      return {
        status: 201,
        body: {
          token: TOKEN,
          expires_at: "2026-12-13T09:00:00Z",
          permissions: { ...asked, metadata: "read" },
          repository_selection: "selected",
          repositories: [{ full_name: "acme/widgets" }],
        },
      };
    },
    "GET /installation/repositories": () => ({
      status: 200,
      body: { total_count: 1, repositories: [{ full_name: "acme/widgets" }] },
    }),
    "DELETE /installation/token": () => ({ status: 204 }),
    ...overrides,
  } as Record<string, (call: Call) => { status: number; body?: unknown }>);
}

describe("parseGitHubRepo", () => {
  it("reads owner/name and github.com https URLs", () => {
    expect(parseGitHubRepo("acme/widgets")).toEqual(REPO);
    expect(parseGitHubRepo("https://github.com/acme/widgets")).toEqual(REPO);
    expect(parseGitHubRepo("https://github.com/acme/widgets.git")).toEqual(REPO);
    expect(parseGitHubRepo("https://GitHub.com/acme/widgets/")).toEqual(REPO);
    expect(repoCloneUrl(REPO)).toBe("https://github.com/acme/widgets.git");
  });

  it("refuses other hosts, schemes, credentials, and odd names", () => {
    for (const bad of [
      "http://github.com/acme/widgets",
      "https://gitlab.com/acme/widgets",
      "https://x:y@github.com/acme/widgets",
      "https://github.com/acme/widgets?x=1",
      "git@github.com:acme/widgets.git",
      "acme",
      "acme/widgets/extra",
      "acme/..",
      "-acme/widgets",
      "acme/wid gets",
    ]) {
      expect(() => parseGitHubRepo(bad), bad).toThrow();
    }
  });
});

describe("GitHubApp", () => {
  it("signs an RS256 app JWT that a public key verifies", () => {
    const app = new GitHubApp({ appId: "12345", privateKey: pem, now: () => 1_000_000 });
    const [header, payload, signature] = app.appJwt().split(".");
    expect(JSON.parse(Buffer.from(header ?? "", "base64url").toString())).toEqual({
      alg: "RS256",
      typ: "JWT",
    });
    expect(JSON.parse(Buffer.from(payload ?? "", "base64url").toString())).toEqual({
      iat: 999_940,
      exp: 1_000_540,
      iss: "12345",
    });
    const ok = verify(
      "sha256",
      Buffer.from(`${header}.${payload}`),
      publicKey,
      Buffer.from(signature ?? "", "base64url"),
    );
    expect(ok).toBe(true);
  });

  it("refuses a non-RSA key and an odd app id", () => {
    const ec = generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey;
    expect(() => new GitHubApp({ appId: "1", privateKey: ec })).toThrow(/RSA/);
    expect(() => new GitHubApp({ appId: "1; rm", privateKey: pem })).toThrow(/id/);
  });

  it("mints a token for one repository with only the asked permissions", async () => {
    const gh = goodGitHub();
    const app = new GitHubApp({ appId: "12345", privateKey: pem, fetch: gh.fetch });
    const token = await app.repoToken(REPO, { contents: "write" });
    expect(token.token).toBe(TOKEN);
    expect(token.permissions).toEqual({ contents: "write", metadata: "read" });
    const mint = gh.calls.find((c) => c.url.endsWith("/access_tokens"));
    expect(mint?.body).toEqual({ repositories: ["widgets"], permissions: { contents: "write" } });
    // The mint and the installation lookup use the app JWT, never a user token.
    expect(mint?.auth).toMatch(/^Bearer eyJ/);
    // The reach check runs as the new token.
    const reach = gh.calls.find((c) => c.url.includes("/installation/repositories"));
    expect(reach?.auth).toBe(`Bearer ${TOKEN}`);
    await token.revoke();
    expect(gh.calls.at(-1)).toMatchObject({ method: "DELETE", auth: `Bearer ${TOKEN}` });
  });

  it("refuses and revokes a token GitHub widened to every repository", async () => {
    const gh = goodGitHub({
      "POST /app/installations/77/access_tokens": () => ({
        status: 201,
        body: {
          token: TOKEN,
          permissions: { contents: "write" },
          repository_selection: "all",
        },
      }),
    });
    const app = new GitHubApp({ appId: "1", privateKey: pem, fetch: gh.fetch });
    await expect(app.repoToken(REPO, { contents: "write" })).rejects.toThrow(TokenScopeError);
    expect(gh.calls.at(-1)?.method).toBe("DELETE");
  });

  it("refuses and revokes a token that reaches a second repository", async () => {
    const gh = goodGitHub({
      "GET /installation/repositories": () => ({
        status: 200,
        body: {
          total_count: 2,
          repositories: [{ full_name: "acme/widgets" }, { full_name: "acme/secrets" }],
        },
      }),
    });
    const app = new GitHubApp({ appId: "1", privateKey: pem, fetch: gh.fetch });
    await expect(app.repoToken(REPO, { contents: "read" })).rejects.toThrow(/reaches 2/);
    expect(gh.calls.at(-1)?.method).toBe("DELETE");
  });

  it("checkMintResponse refuses extra repos, wider levels, and unasked permissions", () => {
    const base = {
      repository_selection: "selected",
      repositories: [{ full_name: "acme/widgets" }],
    };
    expect(
      checkMintResponse(
        REPO,
        { contents: "read" },
        {
          ...base,
          permissions: { contents: "read", metadata: "read" },
        },
      ),
    ).toEqual({ contents: "read", metadata: "read" });
    expect(() =>
      checkMintResponse(
        REPO,
        { contents: "read" },
        {
          ...base,
          repositories: [{ full_name: "acme/widgets" }, { full_name: "acme/other" }],
          permissions: {},
        },
      ),
    ).toThrow(/2 repositories/);
    expect(() =>
      checkMintResponse(
        REPO,
        { contents: "read" },
        { ...base, permissions: { contents: "write" } },
      ),
    ).toThrow(/contents: write/);
    expect(() =>
      checkMintResponse(
        REPO,
        { contents: "read" },
        {
          ...base,
          permissions: { contents: "read", administration: "write" },
        },
      ),
    ).toThrow(/administration/);
    expect(() =>
      checkMintResponse(
        REPO,
        { contents: "read" },
        {
          ...base,
          repositories: [{ full_name: "acme/widgets-fork" }],
          permissions: {},
        },
      ),
    ).toThrow(TokenScopeError);
  });

  it("reports an App that is not installed on the repo with the route, not a token", async () => {
    const gh = scripted({});
    const app = new GitHubApp({ appId: "1", privateKey: pem, fetch: gh.fetch });
    const error = await app.repoToken(REPO, { contents: "read" }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(GitHubApiError);
    expect(String(error)).toBe(
      "GitHubApiError: GitHub GET /repos/{owner}/{repo}/installation returned 404: Not Found",
    );
  });

  it("treats a 401 on revoke as already revoked", async () => {
    const gh = scripted({ "DELETE /installation/token": () => ({ status: 401 }) });
    const app = new GitHubApp({ appId: "1", privateKey: pem, fetch: gh.fetch });
    await expect(app.revoke(TOKEN)).resolves.toBeUndefined();
  });
});

describe("GitHubPulls", () => {
  const pr = {
    number: 9,
    html_url: "https://github.com/acme/widgets/pull/9",
    draft: true,
    head: { sha: "a".repeat(40) },
    base: { ref: "main" },
  };

  it("finds an open pull request by head branch", async () => {
    const gh = scripted({ "GET /repos/acme/widgets/pulls": () => ({ status: 200, body: [pr] }) });
    const pulls = new GitHubPulls({ fetch: gh.fetch });
    await expect(pulls.findOpen(REPO, TOKEN, "rakuen/task-1")).resolves.toEqual({
      number: 9,
      url: pr.html_url,
      draft: true,
      headSha: "a".repeat(40),
      base: "main",
    });
    expect(gh.calls[0]?.url).toContain("state=open");
    expect(gh.calls[0]?.url).toContain("head=acme%3Arakuen%2Ftask-1");
  });

  it("moves an open pull request to another base branch", async () => {
    const gh = scripted({
      "PATCH /repos/acme/widgets/pulls/9": (call) => ({
        status: 200,
        body: { ...pr, base: { ref: (call.body as { base: string }).base } },
      }),
    });
    const pulls = new GitHubPulls({ fetch: gh.fetch });
    await expect(pulls.setBase(REPO, TOKEN, 9, "release")).resolves.toMatchObject({
      base: "release",
    });
    expect(gh.calls[0]?.body).toEqual({ base: "release" });
  });

  it("tells a racing create apart from other validation errors", () => {
    expect(
      isAlreadyExists(
        new Error(
          "GitHub POST … returned 422: Validation Failed; A pull request already exists for acme:b.",
        ),
      ),
    ).toBe(true);
    expect(isAlreadyExists(new Error("returned 422: Validation Failed"))).toBe(false);
  });

  it("opens a draft, and opens it ready when the repo cannot take drafts", async () => {
    let first = true;
    const gh = scripted({
      "POST /repos/acme/widgets/pulls": (call) => {
        if (first) {
          first = false;
          return {
            status: 422,
            body: {
              message: "Validation Failed",
              errors: [{ message: "Draft pull requests are not supported in this repository." }],
            },
          };
        }
        return { status: 201, body: { ...pr, draft: (call.body as { draft: boolean }).draft } };
      },
    });
    const pulls = new GitHubPulls({ fetch: gh.fetch });
    const input = { title: "t", head: "rakuen/task-1", base: "main", body: "b", draft: true };
    const made = await pulls.create(REPO, TOKEN, input);
    expect(made.draft).toBe(false);
    expect(gh.calls.map((c) => (c.body as { draft: boolean }).draft)).toEqual([true, false]);
  });

  it("does not retry other validation errors", async () => {
    const gh = scripted({
      "POST /repos/acme/widgets/pulls": () => ({
        status: 422,
        body: { message: "Validation Failed" },
      }),
    });
    const pulls = new GitHubPulls({ fetch: gh.fetch });
    await expect(
      pulls.create(REPO, TOKEN, { title: "t", head: "h", base: "main", body: "", draft: true }),
    ).rejects.toThrow(/422/);
    expect(gh.calls).toHaveLength(1);
  });

  it("refuses a pull request URL that is not this repo's own page", () => {
    expect(() =>
      pullRef(REPO, { ...pr, html_url: "https://evil.example/acme/widgets/pull/9" }),
    ).toThrow(/unexpected/);
    expect(() =>
      pullRef(REPO, { ...pr, html_url: "https://github.com/acme/other/pull/9" }),
    ).toThrow();
    expect(() => pullRef(REPO, { ...pr, number: 10 })).toThrow();
  });
});

describe("GitHubAppHost", () => {
  it("gives each purpose the least permission, and none includes workflows", async () => {
    expect(PURPOSE_PERMISSIONS).toEqual({
      clone: { contents: "read" },
      push: { contents: "write" },
      api: { pull_requests: "write" },
    });
    const gh = goodGitHub();
    const host = new GitHubAppHost({ appId: "1", privateKey: pem, fetch: gh.fetch });
    await host.token(REPO, "push");
    const mint = gh.calls.find((c) => c.url.endsWith("/access_tokens"));
    expect(mint?.body).toEqual({ repositories: ["widgets"], permissions: { contents: "write" } });
    expect(host.cloneUrl(REPO)).toBe("https://github.com/acme/widgets.git");
  });

  it("builds the git basic-auth header without putting the token in a URL", () => {
    const header = gitAuthHeader(TOKEN);
    expect(header.startsWith("AUTHORIZATION: basic ")).toBe(true);
    const decoded = Buffer.from(header.slice("AUTHORIZATION: basic ".length), "base64").toString();
    expect(decoded).toBe(`x-access-token:${TOKEN}`);
  });
});

describe("pull request body", () => {
  it("has the Evidence heading and markers B-36 fills, empty for now", () => {
    const body = pullRequestBody({
      taskId: "t-1",
      prompt: "fix the login bug",
      baseRef: "main",
      baseSha: "b".repeat(40),
      headSha: "c".repeat(40),
    });
    const lines = body.split("\n");
    const heading = lines.indexOf(EVIDENCE_HEADING);
    expect(heading).toBeGreaterThan(0);
    expect(lines.indexOf(EVIDENCE_START)).toBeGreaterThan(heading);
    expect(lines.indexOf(EVIDENCE_END)).toBeGreaterThan(lines.indexOf(EVIDENCE_START));
    expect(body).toContain("task `t-1`");
    expect(body).toContain("bbbbbbbbbbbb");
  });

  it("fences the prompt so mentions and backticks stay inert", () => {
    const body = pullRequestBody({
      taskId: "t-1",
      prompt: "ping @octocat about #12 and ```code```",
      baseRef: "main",
      baseSha: "b",
      headSha: "c",
    });
    expect(body).toContain("````text\nping @octocat about #12 and ```code```\n````");
  });

  it("makes a one-line title with a fallback", () => {
    expect(pullRequestTitle("fix\nthe  bug", "x")).toBe("fix the bug");
    expect(pullRequestTitle("  ", "Rakuen task t-1")).toBe("Rakuen task t-1");
    expect(pullRequestTitle("a".repeat(300), "x")).toHaveLength(200);
  });
});
