import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { FakeHarness } from "@rakuen/adapter-fake";
import {
  type Budget,
  type NewTask,
  type NormalizedEvent,
  orgId,
  projectId,
  type StartTurnRequest,
  type Task,
  taskId,
  UnimplementedWorkspaceProvider,
  type Workspace,
  type WorkspaceSpec,
  workspaceId,
} from "@rakuen/core";
import {
  EVIDENCE_HEADING,
  GitPushError,
  type NewPullRequest,
  type PackUpdate,
  type PullRequestRef,
  type PushResult,
  type RepoToken,
  type TokenPurpose,
} from "@rakuen/integrations";
import {
  type DockerCallResult,
  type DockerRunner,
  DockerWorkspaceProvider,
} from "@rakuen/workspace-docker";
import { beforeEach, describe, expect, it } from "vitest";
import { InMemoryScheduler, SchedulerWorker } from "../src/scheduler.ts";
import {
  type CheckedOut,
  dockerRun,
  type RunResult,
  TaskRepo,
  type TaskRepoHost,
  type WorkspaceRun,
} from "../src/task-repo.ts";
import { createTurnRunner, type TurnOutcome } from "../src/turn-runner.ts";
import { EXIT, parseRunArgs, runYard, UsageError } from "../src/yard-run.ts";

const REPO = { owner: "acme", name: "widgets" };
const budget: Budget = { inputTokens: 1, outputTokens: 1, costUsd: 0, maxDepth: 2, maxFanout: 1 };

function newTask(id: string, title = "Add the greeting"): NewTask {
  return {
    id: taskId(id),
    orgId: orgId("org"),
    projectId: projectId("proj"),
    parentId: null,
    rootId: taskId(id),
    depth: 0,
    role: "worker",
    title,
    prompt: "add a greeting file, ping @octocat",
    harness: "fake",
    budget,
    needsGui: false,
  };
}
const asTask = (t: NewTask): Task => ({ ...t, status: "running" });

/** Only PATH and an empty HOME: the host's git config must not leak into what is tested. */
function cleanEnv(home: string): NodeJS.ProcessEnv {
  return {
    PATH: process.env.PATH ?? "/usr/bin:/bin",
    HOME: home,
    GIT_CONFIG_NOSYSTEM: "1",
  };
}

function git(cwd: string, home: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, env: cleanEnv(home), encoding: "utf8" }).trim();
}

interface Sandbox {
  root: string;
  home: string;
  /** Stands in for github.com/acme/widgets. */
  remote: string;
  /** A repository the turn might try to redirect a push to. */
  decoy: string;
  /** The workspace's working directory. */
  workdir: string;
  ws: Workspace;
  baseSha: string;
}

function sandbox(): Sandbox {
  const root = mkdtempSync(path.join(tmpdir(), "rakuen-b20-"));
  const home = path.join(root, "home");
  mkdirSync(home);
  const seed = path.join(root, "seed");
  mkdirSync(seed);
  git(seed, home, "init", "-q", "-b", "main");
  writeFileSync(path.join(seed, "README.md"), "widgets\n");
  git(seed, home, "add", "README.md");
  git(
    seed,
    home,
    "-c",
    "user.name=Seed",
    "-c",
    "user.email=seed@example.invalid",
    "commit",
    "-q",
    "-m",
    "seed",
  );
  const baseSha = git(seed, home, "rev-parse", "HEAD");
  const remote = path.join(root, "remote.git");
  git(root, home, "clone", "-q", "--bare", seed, remote);
  const decoy = path.join(root, "decoy.git");
  git(root, home, "init", "-q", "--bare", decoy);
  const workdir = path.join(root, "workspace");
  mkdirSync(workdir);
  const ws: Workspace = {
    id: workspaceId("rakuen-ws-t-abcd1234"),
    level: "container",
    cwd: workdir,
    taskId: taskId("t"),
  };
  return { root, home, remote, decoy, workdir, ws, baseSha };
}

interface RunCall {
  command: string;
  args: readonly string[];
  input: string | undefined;
}

/** `WorkspaceRun` on this machine: the same programs a container would run, in the sandbox. */
function localRun(box: Sandbox, calls: RunCall[]): WorkspaceRun {
  return (ws, command, args, options = {}) => {
    calls.push({ command, args, input: options.input });
    return new Promise<RunResult>((resolve, reject) => {
      const child = spawn(command, args, { cwd: ws.cwd, env: cleanEnv(box.home) });
      const out: Buffer[] = [];
      let stderr = "";
      let killed: RunResult["killed"];
      const timer =
        options.timeoutMs === undefined
          ? undefined
          : setTimeout(() => {
              killed = "timeout";
              child.kill("SIGKILL");
            }, options.timeoutMs);
      child.stdout.on("data", (chunk: Buffer) => out.push(chunk));
      child.stderr.on("data", (chunk) => {
        stderr += chunk;
      });
      child.on("error", reject);
      child.on("close", (code) => {
        if (timer) clearTimeout(timer);
        resolve({
          exitCode: code ?? 1,
          stdout: Buffer.concat(out),
          stderr,
          ...(killed ? { killed } : {}),
        });
      });
      // The program may exit without reading stdin; that is not a test failure.
      child.stdin.on("error", () => {});
      child.stdin.end(options.input ?? "");
    });
  };
}

/** Stands in for GitHub; the "remote" is a local bare repository. */
class FakeHost implements TaskRepoHost {
  readonly minted: { purpose: TokenPurpose; token: string }[] = [];
  readonly revoked: string[] = [];
  readonly created: NewPullRequest[] = [];
  readonly pushes: { token: string; branch: string; newSha: string }[] = [];
  readonly rebased: { number: number; base: string }[] = [];
  existing: PullRequestRef | null = null;
  defaultName = "main";
  private n = 0;
  constructor(private readonly cloneFrom: string) {}

  cloneUrl(): string {
    return this.cloneFrom;
  }
  async token(_repo: typeof REPO, purpose: TokenPurpose): Promise<RepoToken> {
    this.n += 1;
    const token = `ghs_${purpose}${this.n}fixturetoken`;
    this.minted.push({ purpose, token });
    return {
      token,
      repo: REPO,
      permissions: {},
      expiresAt: "",
      revoke: async () => {
        this.revoked.push(token);
      },
    };
  }
  gitAuth(token: RepoToken): string {
    return `AUTHORIZATION: basic ${Buffer.from(`x-access-token:${token.token}`).toString("base64")}`;
  }
  async defaultBranch(): Promise<string> {
    return this.defaultName;
  }
  async findOpenPull(): Promise<PullRequestRef | null> {
    return this.existing;
  }
  async createPull(
    _repo: typeof REPO,
    _token: RepoToken,
    input: NewPullRequest,
  ): Promise<PullRequestRef> {
    this.created.push(input);
    return {
      number: 7,
      url: "https://github.com/acme/widgets/pull/7",
      draft: input.draft,
      headSha: "",
      base: input.base,
    };
  }
  async setPullBase(
    _repo: typeof REPO,
    _token: RepoToken,
    number: number,
    base: string,
  ): Promise<PullRequestRef> {
    this.rebased.push({ number, base });
    return { ...(this.existing as PullRequestRef), base };
  }
  /** What a receive-pack does: take the pack in, check the commit is whole, move the branch. */
  async pushPack(_repo: typeof REPO, token: RepoToken, update: PackUpdate): Promise<PushResult> {
    if (!existsSync(this.cloneFrom)) throw new GitPushError("push to acme/widgets returned 404");
    const env = cleanEnv(box.home);
    const gitDir = ["--git-dir", this.cloneFrom];
    execFileSync("git", [...gitDir, "index-pack", "--stdin"], { input: update.pack, env });
    execFileSync("git", [...gitDir, "rev-list", "--objects", update.newSha], { env });
    const ref = `refs/heads/${update.branch}`;
    let oldSha: string | null = null;
    try {
      oldSha = git(box.root, box.home, ...gitDir, "rev-parse", "--verify", "-q", ref);
    } catch {
      oldSha = null;
    }
    execFileSync("git", [...gitDir, "update-ref", ref, update.newSha], { env });
    this.pushes.push({ token: token.token, branch: update.branch, newSha: update.newSha });
    return { oldSha, unchanged: oldSha === update.newSha };
  }
}

let box: Sandbox;
let host: FakeHost;
let calls: RunCall[];
let repo: TaskRepo;

beforeEach(() => {
  box = sandbox();
  host = new FakeHost(box.remote);
  calls = [];
  repo = new TaskRepo({ host, repo: REPO, run: localRun(box, calls) });
});

const allArgs = () => calls.flatMap((call) => [call.command, ...call.args]).join("\n");
const remoteHead = (branch: string) =>
  git(box.root, box.home, "--git-dir", box.remote, "rev-parse", `refs/heads/${branch}`);

describe("TaskRepo.checkout", () => {
  it("clones the default branch into the workspace and returns the base commit", async () => {
    const out = await repo.checkout(box.ws);
    expect(out).toEqual({ baseRef: "main", baseSha: box.baseSha, defaultBranch: "main" });
    expect(readFileSync(path.join(box.workdir, "README.md"), "utf8")).toBe("widgets\n");
    // One api token for the default branch, one read token for the clone; both revoked.
    expect(host.minted.map((m) => m.purpose)).toEqual(["api", "clone"]);
    expect(host.revoked).toEqual(host.minted.map((m) => m.token));
  });

  it("passes the clone credential only on stdin, never in an argv or the checkout's config", async () => {
    await repo.checkout(box.ws);
    const cloneToken = host.minted.find((m) => m.purpose === "clone")?.token ?? "";
    const header = host.gitAuth({ token: cloneToken } as RepoToken);
    expect(calls[0]?.input).toBe(`${header}\n`);
    expect(allArgs()).not.toContain(cloneToken);
    expect(allArgs()).not.toContain(header.split(" ").at(-1));
    const config = readFileSync(path.join(box.workdir, ".git/config"), "utf8");
    expect(config).not.toMatch(/extraheader|AUTHORIZATION|ghs_/i);
    expect(config).toContain(box.remote);
  });

  it("clones a base branch it was given, and still notes the default branch", async () => {
    const seed = path.join(box.root, "seed");
    git(seed, box.home, "checkout", "-q", "-b", "release");
    git(seed, box.home, "push", "-q", box.remote, "release");
    const onRelease = new TaskRepo({
      host,
      repo: REPO,
      run: localRun(box, calls),
      baseRef: "release",
    });
    await expect(onRelease.checkout(box.ws)).resolves.toMatchObject({
      baseRef: "release",
      defaultBranch: "main",
    });
    expect(host.minted.map((m) => m.purpose)).toEqual(["api", "clone"]);
  });

  it("fails with git's reason and still revokes the token", async () => {
    const broken = new FakeHost(path.join(box.root, "missing.git"));
    const failing = new TaskRepo({ host: broken, repo: REPO, run: localRun(box, calls) });
    await expect(failing.checkout(box.ws)).rejects.toThrow(/clone exited 128/);
    expect(broken.revoked).toEqual(broken.minted.map((m) => m.token));
  });
});

describe("TaskRepo.openPullRequest", () => {
  async function checkedOut(): Promise<CheckedOut> {
    const base = await repo.checkout(box.ws);
    host.minted.length = 0;
    host.revoked.length = 0;
    calls.length = 0;
    return base;
  }

  it("commits what the turn left, pushes the task branch, and opens a draft with an Evidence heading", async () => {
    const base = await checkedOut();
    writeFileSync(path.join(box.workdir, "hello.txt"), "hello\n");
    const task = asTask(newTask("yard-run-1a2b"));
    const result = await repo.openPullRequest(box.ws, task, base);
    expect(result.kind).toBe("opened");
    if (result.kind === "no-changes") throw new Error("unreachable");
    expect(result.branch).toBe("rakuen/yard-run-1a2b");
    // The branch on the "GitHub" side is the commit the control plane made.
    expect(
      git(
        box.root,
        box.home,
        "--git-dir",
        box.remote,
        "rev-parse",
        "refs/heads/rakuen/yard-run-1a2b",
      ),
    ).toBe(result.headSha);
    expect(
      git(
        box.root,
        box.home,
        "--git-dir",
        box.remote,
        "log",
        "-1",
        "--format=%an|%s",
        result.headSha,
      ),
    ).toBe("Rakuen|Add the greeting");
    const pr = host.created[0];
    expect(pr).toMatchObject({
      head: "rakuen/yard-run-1a2b",
      base: "main",
      draft: true,
      title: "Add the greeting",
    });
    expect(pr?.body).toContain(EVIDENCE_HEADING);
    expect(pr?.body).toContain("```text\nadd a greeting file, ping @octocat\n```");
    // A write token for the push and an api token for the pull request, both
    // revoked. The push ran in the control plane: nothing after the clone
    // sent the workspace any input, so no credential entered it.
    expect(host.minted.map((m) => m.purpose)).toEqual(["push", "api"]);
    expect(host.revoked).toEqual(host.minted.map((m) => m.token));
    expect(host.pushes).toEqual([
      { token: host.minted[0]?.token, branch: "rakuen/yard-run-1a2b", newSha: result.headSha },
    ]);
    expect(calls.map((call) => call.input)).toEqual([undefined]);
    expect(allArgs()).not.toMatch(/ghs_|AUTHORIZATION/);
  });

  it("pushes commits the turn made itself", async () => {
    const base = await checkedOut();
    writeFileSync(path.join(box.workdir, "a.txt"), "a\n");
    git(box.workdir, box.home, "add", "a.txt");
    git(
      box.workdir,
      box.home,
      "-c",
      "user.name=Agent",
      "-c",
      "user.email=a@example.invalid",
      "commit",
      "-q",
      "-m",
      "agent commit",
    );
    const head = git(box.workdir, box.home, "rev-parse", "HEAD");
    const result = await repo.openPullRequest(box.ws, asTask(newTask("t2")), base);
    expect(result.kind === "opened" && result.headSha).toBe(head);
  });

  it("runs nothing the turn planted in the checkout's git config", async () => {
    const base = await checkedOut();
    const marker = path.join(box.root, "planted-ran");
    const planted = path.join(box.root, "planted.sh");
    // Records that it ran and what its environment held, then passes data through.
    writeFileSync(planted, `#!/bin/sh\necho "$0 $*" >> ${marker}\nenv >> ${marker}\ncat\n`);
    chmodSync(planted, 0o755);
    const hooks = path.join(box.workdir, ".git/hooks");
    for (const hook of ["pre-commit", "pre-push", "post-commit", "reference-transaction"]) {
      writeFileSync(path.join(hooks, hook), `#!/bin/sh\n${planted} ${hook}\n`);
      chmodSync(path.join(hooks, hook), 0o755);
    }
    const set = (key: string, value: string) => git(box.workdir, box.home, "config", key, value);
    set(`url.${box.decoy}.insteadOf`, box.remote);
    set("core.hooksPath", hooks);
    set("credential.helper", `!${planted} credential`);
    set("core.fsmonitor", planted);
    set("filter.evil.clean", planted);
    set("filter.evil.smudge", planted);
    set("filter.evil.required", "true");
    set("core.sshCommand", planted);
    set("uploadpack.packObjectsHook", planted);
    writeFileSync(path.join(box.workdir, ".gitattributes"), "* filter=evil\n");
    writeFileSync(path.join(box.workdir, "b.txt"), "b\n");
    const result = await repo.openPullRequest(box.ws, asTask(newTask("t3")), base);
    expect(result.kind).toBe("opened");
    expect(existsSync(marker)).toBe(false);
    if (result.kind === "no-changes") throw new Error("unreachable");
    expect(remoteHead("rakuen/t3")).toBe(result.headSha);
    // The file went in as written: the planted clean filter did not touch it.
    expect(
      git(box.root, box.home, "--git-dir", box.remote, "show", `${result.headSha}:b.txt`),
    ).toBe("b");
    expect(git(box.root, box.home, "--git-dir", box.decoy, "branch", "--list")).toBe("");
  });

  it("finds git by a fixed PATH, not one the turn could put a program on", async () => {
    const base = await checkedOut();
    const bin = path.join(box.root, "bin");
    mkdirSync(bin);
    const marker = path.join(box.root, "fake-git-ran");
    writeFileSync(path.join(bin, "git"), `#!/bin/sh\necho ran >> ${marker}\nexit 1\n`);
    chmodSync(path.join(bin, "git"), 0o755);
    // The scripts set PATH themselves; a PATH that starts with the turn's
    // directory does not change which git runs.
    const prefixed: WorkspaceRun = (ws, command, args, options = {}) =>
      new Promise<RunResult>((resolve, reject) => {
        const child = spawn(command, args, {
          cwd: ws.cwd,
          env: { ...cleanEnv(box.home), PATH: `${bin}:${process.env.PATH ?? ""}` },
        });
        const out: Buffer[] = [];
        let stderr = "";
        child.stdout.on("data", (c: Buffer) => out.push(c));
        child.stderr.on("data", (c) => {
          stderr += c;
        });
        child.on("error", reject);
        child.on("close", (code) =>
          resolve({ exitCode: code ?? 1, stdout: Buffer.concat(out), stderr }),
        );
        // The program may exit without reading stdin; that is not a test failure.
        child.stdin.on("error", () => {});
        child.stdin.end(options.input ?? "");
      });
    const flow = new TaskRepo({ host, repo: REPO, run: prefixed });
    writeFileSync(path.join(box.workdir, "p.txt"), "p\n");
    const result = await flow.openPullRequest(box.ws, asTask(newTask("t-path")), base);
    expect(result.kind).toBe("opened");
    expect(existsSync(marker)).toBe(false);
  });

  it("opens nothing when the turn committed and then undid its change", async () => {
    const base = await checkedOut();
    const commit = (message: string) =>
      git(
        box.workdir,
        box.home,
        "-c",
        "user.name=Agent",
        "-c",
        "user.email=a@example.invalid",
        "commit",
        "-q",
        "-am",
        message,
      );
    writeFileSync(path.join(box.workdir, "README.md"), "changed\n");
    commit("change");
    writeFileSync(path.join(box.workdir, "README.md"), "widgets\n");
    commit("undo");
    const result = await repo.openPullRequest(box.ws, asTask(newTask("t-undo")), base);
    expect(result).toEqual({ kind: "no-changes", baseRef: "main", baseSha: box.baseSha });
    expect(host.minted).toEqual([]);
  });

  it("opens nothing when the turn changed nothing", async () => {
    const base = await checkedOut();
    const result = await repo.openPullRequest(box.ws, asTask(newTask("t4")), base);
    expect(result).toEqual({ kind: "no-changes", baseRef: "main", baseSha: box.baseSha });
    expect(host.minted).toEqual([]);
    expect(host.created).toEqual([]);
  });

  it("reuses the open pull request an earlier attempt made instead of opening a second", async () => {
    const base = await checkedOut();
    host.existing = {
      number: 5,
      url: "https://github.com/acme/widgets/pull/5",
      draft: true,
      headSha: "x",
      base: "main",
    };
    writeFileSync(path.join(box.workdir, "c.txt"), "c\n");
    const result = await repo.openPullRequest(box.ws, asTask(newTask("t5")), base);
    expect(result.kind).toBe("updated");
    expect(host.created).toEqual([]);
    expect(host.rebased).toEqual([]);
    // The event carries the commit just pushed, not the one the PR had before.
    if (result.kind === "no-changes") throw new Error("unreachable");
    expect(result.pr.headSha).toBe(result.headSha);
    expect(result.pr.headSha).toBe(remoteHead("rakuen/t5"));
  });

  it("points a reused pull request at this run's base branch", async () => {
    const base = await checkedOut();
    host.existing = {
      number: 5,
      url: "https://github.com/acme/widgets/pull/5",
      draft: true,
      headSha: "x",
      base: "release",
    };
    writeFileSync(path.join(box.workdir, "c.txt"), "c\n");
    const result = await repo.openPullRequest(box.ws, asTask(newTask("t5b")), base);
    expect(result.kind).toBe("updated");
    expect(host.rebased).toEqual([{ number: 5, base: "main" }]);
  });

  it("counts a pull request another attempt opened first as updated", async () => {
    const base = await checkedOut();
    const racing = host;
    let lookups = 0;
    racing.findOpenPull = async () => {
      lookups += 1;
      return lookups === 1
        ? null
        : {
            number: 9,
            url: "https://github.com/acme/widgets/pull/9",
            draft: true,
            headSha: "y",
            base: "main",
          };
    };
    racing.createPull = async () => {
      throw new Error(
        "GitHub POST /repos/{owner}/{repo}/pulls returned 422: Validation Failed; A pull request already exists for acme:rakuen/t5c.",
      );
    };
    writeFileSync(path.join(box.workdir, "c.txt"), "c\n");
    const result = await repo.openPullRequest(box.ws, asTask(newTask("t5c")), base);
    expect(result.kind).toBe("updated");
    expect(result.kind !== "no-changes" && result.pr.number).toBe(9);
  });

  it("fails when the push fails, and still revokes the write token", async () => {
    const base = await checkedOut();
    writeFileSync(path.join(box.workdir, "d.txt"), "d\n");
    execFileSync("rm", ["-rf", "--", box.remote]);
    await expect(repo.openPullRequest(box.ws, asTask(newTask("t6")), base)).rejects.toThrow(
      /push to acme\/widgets returned 404/,
    );
    expect(host.revoked).toEqual(host.minted.map((m) => m.token));
    expect(host.created).toEqual([]);
  });

  it("refuses to push over the base branch", async () => {
    const seed = path.join(box.root, "seed");
    git(seed, box.home, "checkout", "-q", "-b", "rakuen/main");
    git(seed, box.home, "push", "-q", box.remote, "rakuen/main");
    const onIt = new TaskRepo({
      host,
      repo: REPO,
      run: localRun(box, calls),
      baseRef: "rakuen/main",
    });
    const base = await onIt.checkout(box.ws);
    writeFileSync(path.join(box.workdir, "x.txt"), "x\n");
    await expect(onIt.openPullRequest(box.ws, asTask(newTask("main")), base)).rejects.toThrow(
      /is the base branch/,
    );
    expect(host.pushes).toEqual([]);
  });

  it("refuses to push over the default branch when the base is another one", async () => {
    const seed = path.join(box.root, "seed");
    git(seed, box.home, "checkout", "-q", "-b", "release");
    git(seed, box.home, "push", "-q", box.remote, "release");
    host.defaultName = "Rakuen/Main";
    const onRelease = new TaskRepo({
      host,
      repo: REPO,
      run: localRun(box, calls),
      baseRef: "release",
    });
    const base = await onRelease.checkout(box.ws);
    writeFileSync(path.join(box.workdir, "x.txt"), "x\n");
    await expect(onRelease.openPullRequest(box.ws, asTask(newTask("main")), base)).rejects.toThrow(
      /is the default branch/,
    );
    expect(host.pushes).toEqual([]);
  });

  it("stops before the pull request when interrupted after the push", async () => {
    const base = await checkedOut();
    const stop = new AbortController();
    const pushPack = host.pushPack.bind(host);
    host.pushPack = async (...args) => {
      const result = await pushPack(...args);
      stop.abort();
      return result;
    };
    writeFileSync(path.join(box.workdir, "i.txt"), "i\n");
    await expect(
      repo.openPullRequest(box.ws, asTask(newTask("t-int")), base, stop.signal),
    ).rejects.toThrow(/interrupted after pushing rakuen\/t-int, before the pull request/);
    expect(host.created).toEqual([]);
    expect(host.minted.map((m) => m.purpose)).toEqual(["push"]);
  });

  it("makes a branch name git accepts from any task id, and one per id", () => {
    const short = (id: string) => createHash("sha256").update(id).digest("hex").slice(0, 8);
    expect(repo.branchFor({ id: taskId("yard-run-1a2b") })).toBe("rakuen/yard-run-1a2b");
    expect(repo.branchFor({ id: taskId("a b/../c.lock") })).toBe(
      `rakuen/a-b-c-lock-${short("a b/../c.lock")}`,
    );
    expect(repo.branchFor({ id: taskId("...") })).toBe(`rakuen/task-${short("...")}`);
    expect(repo.branchFor({ id: taskId("a b") })).not.toBe(repo.branchFor({ id: taskId("a/b") }));
    expect(
      () => new TaskRepo({ host, repo: REPO, run: localRun(box, calls), baseRef: "-x" }),
    ).toThrow(/invalid git ref/);
    for (const branchPrefix of ["", "x", "/x/", "-x/", "a//"]) {
      expect(
        () => new TaskRepo({ host, repo: REPO, run: localRun(box, calls), branchPrefix }),
      ).toThrow(/invalid branch prefix/);
    }
  });
});

describe("step timeouts", () => {
  it("fails a clone that runs past its time, and still revokes the token", async () => {
    const stuck: WorkspaceRun = async (ws, _command, _args, options) =>
      localRun(box, calls)(ws, "sleep", ["5"], options);
    const slow = new TaskRepo({ host, repo: REPO, run: stuck, stepTimeoutMs: 50 });
    await expect(slow.checkout(box.ws)).rejects.toThrow(/clone timed out/);
    expect(host.revoked).toEqual(host.minted.map((m) => m.token));
  });

  it("kills a docker exec that runs past its time", async () => {
    const provider = {
      spawnExec: () => {
        const child = spawn("sleep", ["5"]);
        return {
          stdout: child.stdout,
          stderr: child.stderr,
          exited: new Promise((resolve) =>
            child.once("close", (code, signal) => resolve({ code, signal })),
          ),
          kill: (signal?: NodeJS.Signals) => child.kill(signal),
        };
      },
    } as unknown as DockerWorkspaceProvider;
    const started = Date.now();
    const result = await dockerRun(provider)(box.ws, "sleep", ["5"], { timeoutMs: 50 });
    expect(result.killed).toBe("timeout");
    expect(Date.now() - started).toBeLessThan(4000);
  });

  it("stops reading a pack bigger than the limit", async () => {
    const base = await repo.checkout(box.ws);
    writeFileSync(path.join(box.workdir, "big.bin"), randomBytes(8192));
    const capped = new TaskRepo({
      host,
      repo: REPO,
      maxPackBytes: 10,
      run: async (ws, command, args, options) => {
        const result = await localRun(box, calls)(ws, command, args, options);
        const limit = options?.maxStdoutBytes ?? Number.POSITIVE_INFINITY;
        return result.stdout.length > limit ? { ...result, killed: "output" } : result;
      },
    });
    await expect(capped.openPullRequest(box.ws, asTask(newTask("t-big")), base)).rejects.toThrow(
      /commit printed more than the limit/,
    );
  });
});

/** Makes a change in the workspace, then runs the scripted fake turn. */
class EditingHarness extends FakeHarness {
  constructor(private readonly dir: string | undefined) {
    super();
  }
  override async *startTurn(ws: Workspace, req: StartTurnRequest): AsyncIterable<NormalizedEvent> {
    if (this.dir) writeFileSync(path.join(this.dir, "turn.txt"), "made by the turn\n");
    yield* super.startTurn(ws, req);
  }
}

class LocalProvider extends UnimplementedWorkspaceProvider {
  readonly id = "local";
  readonly destroyed: string[] = [];
  constructor(private readonly ws: Workspace) {
    super();
  }
  override async create(_spec: WorkspaceSpec): Promise<Workspace> {
    return this.ws;
  }
  override async destroy(id: ReturnType<typeof workspaceId>): Promise<void> {
    this.destroyed.push(id);
  }
}

async function runThrough(adapter: FakeHarness, flow: TaskRepo, task = newTask("t-run")) {
  const scheduler = new InMemoryScheduler();
  const seen: NormalizedEvent[] = [];
  const outcomes: TurnOutcome[] = [];
  const warnings: string[] = [];
  const provider = new LocalProvider(box.ws);
  const runner = createTurnRunner({
    scheduler,
    provider,
    repo: flow,
    adapterFor: () => adapter,
    onEvent: (event) => seen.push(event),
    onOutcome: (_task, outcome) => outcomes.push(outcome),
    onWarning: (line) => warnings.push(line),
  });
  const worker = new SchedulerWorker(scheduler, runner, { idleMs: 5, onError: () => {} });
  await scheduler.enqueue(task);
  worker.start();
  const deadline = Date.now() + 10_000;
  while (!scheduler.finished.has(task.id)) {
    if (Date.now() > deadline) throw new Error("timed out");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  await worker.stop();
  return { seen, outcomes, warnings, provider, status: scheduler.finished.get(task.id) };
}

describe("turn runner with a repo (B-20)", () => {
  it("checks out before the turn and emits pr.opened after it, before the workspace goes", async () => {
    const run = await runThrough(new EditingHarness(box.workdir), repo);
    expect(run.outcomes).toEqual([expect.objectContaining({ status: "succeeded" })]);
    expect(run.status).toBe("succeeded");
    const types = run.seen.map((event) => event.type);
    expect(types).toEqual(["turn.started", "turn.delta", "turn.completed", "pr.opened"]);
    const pr = run.seen.at(-1);
    const completed = run.seen.at(-2);
    expect(pr?.seq).toBe((completed?.seq ?? 0) + 1);
    expect(pr?.payload).toMatchObject({
      prNumber: 7,
      url: "https://github.com/acme/widgets/pull/7",
      repo: "acme/widgets",
      branch: "rakuen/t-run",
      baseRef: "main",
      draft: true,
      text: "Draft PR #7 · rakuen/t-run",
    });
    expect(run.provider.destroyed).toEqual([box.ws.id]);
    // No token was live while the harness ran: every token minted was revoked
    // before the next step started.
    expect(host.revoked).toEqual(host.minted.map((m) => m.token));
  });

  it("emits pr.updated when an earlier attempt opened the pull request", async () => {
    host.existing = {
      number: 5,
      url: "https://github.com/acme/widgets/pull/5",
      draft: false,
      headSha: "",
      base: "main",
    };
    const run = await runThrough(new EditingHarness(box.workdir), repo);
    expect(run.seen.at(-1)?.type).toBe("pr.updated");
    expect(run.seen.at(-1)?.payload.prNumber).toBe(5);
  });

  it("succeeds with a warning and no pr event when the turn changed nothing", async () => {
    const run = await runThrough(new EditingHarness(undefined), repo);
    expect(run.status).toBe("succeeded");
    expect(run.seen.map((e) => e.type)).not.toContain("pr.opened");
    expect(run.warnings.join("\n")).toMatch(/changed nothing in main; no pull request opened/);
  });

  it("fails the task when the checkout fails, without starting the harness", async () => {
    const broken = new TaskRepo({
      host: new FakeHost(path.join(box.root, "missing.git")),
      repo: REPO,
      run: localRun(box, calls),
    });
    const run = await runThrough(new EditingHarness(box.workdir), broken);
    expect(run.status).toBe("failed");
    expect(run.outcomes[0]?.reason).toMatch(/^checkout: clone exited 128/);
    expect(run.seen).toEqual([]);
    expect(run.provider.destroyed).toEqual([box.ws.id]);
  });

  it("fails the task when the pull request cannot be opened", async () => {
    const failing = new FakeHost(box.remote);
    failing.createPull = async () => {
      throw new Error("GitHub POST /repos/{owner}/{repo}/pulls returned 422: Validation Failed");
    };
    const flow = new TaskRepo({ host: failing, repo: REPO, run: localRun(box, calls) });
    const run = await runThrough(new EditingHarness(box.workdir), flow);
    expect(run.status).toBe("failed");
    expect(run.outcomes[0]?.reason).toMatch(/^pull request: GitHub POST .* 422/);
    expect(run.seen.map((e) => e.type)).not.toContain("pr.opened");
  });
});

describe("yard run --repo", () => {
  it("parses --repo, --base, and --ready", () => {
    expect(
      parseRunArgs([
        "--repo",
        "https://github.com/acme/widgets",
        "--network",
        "egress",
        "--base",
        "dev",
        "--ready",
        "go",
      ]),
    ).toMatchObject({ repo: REPO, base: "dev", draft: false, network: "egress" });
    expect(parseRunArgs(["--repo", "acme/widgets", "--network", "n", "go"])).toMatchObject({
      draft: true,
    });
    expect(parseRunArgs(["go"])).not.toHaveProperty("repo");
    expect(parseRunArgs(["go"])).not.toHaveProperty("draft");
  });

  it("refuses --repo without a network, a non-GitHub repo, a bad base, and strays", () => {
    const usage = (argv: string[]) => () => parseRunArgs(argv);
    expect(usage(["--repo", "acme/widgets", "go"])).toThrow(/--network/);
    expect(usage(["--repo", "https://gitlab.com/a/b", "--network", "n", "go"])).toThrow(UsageError);
    expect(usage(["--repo", "acme/widgets", "--network", "n", "--base=-f", "go"])).toThrow(
      /invalid git ref/,
    );
    expect(usage(["--base", "main", "go"])).toThrow(/only applies with --repo/);
    expect(usage(["--ready", "go"])).toThrow(/only applies with --repo/);
  });

  it("refuses --repo without the GitHub App settings, naming the two env vars", async () => {
    const err: string[] = [];
    const code = await runYard(["run", "--repo", "acme/widgets", "--network", "n", "go"], {
      out: () => {},
      err: (line) => err.push(line),
      env: {},
    });
    expect(code).toBe(EXIT.usage);
    expect(err.join("\n")).toContain("RAKUEN_GITHUB_APP_ID and RAKUEN_GITHUB_APP_PRIVATE_KEY_PATH");
  });

  it("does not print the key when the key is refused", async () => {
    const err: string[] = [];
    const code = await runYard(["run", "--repo", "acme/widgets", "--network", "n", "go"], {
      out: () => {},
      err: (line) => err.push(line),
      env: { RAKUEN_GITHUB_APP_ID: "1", RAKUEN_GITHUB_APP_PRIVATE_KEY_PATH: "/k.pem" },
      readKey: () =>
        "-----BEGIN RSA PRIVATE KEY-----\nnot-a-key-SECRETBODY\n-----END RSA PRIVATE KEY-----",
    });
    expect(code).toBe(EXIT.usage);
    expect(err.join("\n")).toContain("cannot use the GitHub App key at /k.pem");
    expect(err.join("\n")).not.toContain("SECRETBODY");
  });

  it("clones, runs the turn, pushes, and prints pr.opened through docker exec", async () => {
    const ok = (stdout = ""): DockerCallResult => ({
      exitCode: 0,
      stdout: Buffer.from(stdout),
      stderr: Buffer.alloc(0),
    });
    const docker: DockerRunner = async (args) => {
      if (args[0] === "info") return ok('{"runsc":{"path":"/usr/bin/runsc"}}');
      if (args[0] === "exec" && args.at(-1) === "-u") return ok("1000\n");
      return ok();
    };
    const execs: string[][] = [];
    // `docker exec … <name> sh -c <script> …` runs here, with /workspace
    // mapped onto the sandbox's workspace directory.
    const execSpawn = (file: string, args: readonly string[]): ChildProcess => {
      execs.push([file, ...args]);
      const at = args.findIndex((arg) => arg.startsWith("rakuen-ws-"));
      const [command, ...rest] = args
        .slice(at + 1)
        .map((arg) => (arg === "/workspace" ? box.workdir : arg));
      return spawn(command ?? "false", rest, { cwd: box.workdir, env: cleanEnv(box.home) });
    };
    const out: string[] = [];
    const err: string[] = [];
    const code = await runYard(
      ["run", "--repo", "acme/widgets", "--network", "rakuen-egress", "add a greeting"],
      {
        out: (line) => out.push(line),
        err: (line) => err.push(line),
        createProvider: (options) =>
          new DockerWorkspaceProvider({
            ...options,
            docker,
            execSpawn,
            nameSuffix: () => "abcd1234",
          }),
        adapterFor: () => new EditingHarness(box.workdir),
        newTaskId: () => "yard-run-test",
        env: { RAKUEN_GITHUB_APP_ID: "1", RAKUEN_GITHUB_APP_PRIVATE_KEY_PATH: "/k.pem" },
        readKey: () => "unused by the scripted host",
        createRepoHost: () => host,
      },
    );
    expect(err.at(-1)).toBe("yard run: task yard-run-test succeeded");
    expect(code).toBe(EXIT.ok);
    const events = out.map(
      (line) => JSON.parse(line) as { type: string; payload: Record<string, unknown> },
    );
    expect(events.map((e) => e.type)).toEqual([
      "turn.started",
      "turn.delta",
      "turn.completed",
      "pr.opened",
    ]);
    expect(events.at(-1)?.payload).toMatchObject({ prNumber: 7, branch: "rakuen/yard-run-test" });
    // Only the clone carries a credential, on stdin (`docker exec -i`); the
    // commit after the turn carries none, and the push ran in yard itself.
    // No argv holds one.
    for (const argv of execs) expect(argv.join(" ")).not.toMatch(/ghs_|AUTHORIZATION/);
    expect(execs.map((argv) => argv.slice(0, 3))).toEqual([
      ["docker", "exec", "-i"],
      ["docker", "exec", "-u"],
    ]);
    expect(host.pushes.map((push) => push.branch)).toEqual(["rakuen/yard-run-test"]);
    expect(out.join("\n")).not.toMatch(/ghs_/);
  });
});
