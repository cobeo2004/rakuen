import { type ChildProcess, spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ClaudeCodeAdapter } from "@rakuen/adapter-claude";
import { fixtureSpawner } from "@rakuen/adapter-cli-base";
import { FakeHarness } from "@rakuen/adapter-fake";
import {
  type DockerCallOptions,
  type DockerCallResult,
  type DockerRunner,
  type DockerWorkspaceOptions,
  DockerWorkspaceProvider,
} from "@rakuen/workspace-docker";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EXIT, parseRunArgs, runYard, UsageError, type YardRunDeps } from "../src/yard-run.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const claudeFixture = path.join(
  here,
  "../../../packages/adapters/claude/test/fixtures/success.jsonl",
);

const ok = (stdout = ""): DockerCallResult => ({
  exitCode: 0,
  stdout: Buffer.from(stdout),
  stderr: Buffer.alloc(0),
});

const RUNSC = '{"runc":{"path":"runc"},"runsc":{"path":"/usr/bin/runsc"}}';
const RUNC_ONLY = '{"runc":{"path":"runc"}}';

/** Scripted `docker` CLI: answers `info`, the uid check, and everything else with exit 0. */
function fakeDocker(runtimes = RUNSC) {
  const calls: { args: string[]; options: DockerCallOptions | undefined }[] = [];
  const docker: DockerRunner = async (args, options) => {
    calls.push({ args: [...args], options });
    if (args[0] === "info") return ok(runtimes);
    if (args[0] === "exec" && args.at(-2) === "id" && args.at(-1) === "-u") return ok("1000\n");
    return ok();
  };
  return { calls, docker };
}

interface Harnessed {
  code: number;
  out: string[];
  err: string[];
  calls: { args: string[]; options: DockerCallOptions | undefined }[];
  providerOptions: DockerWorkspaceOptions[];
}

async function yard(
  argv: string[],
  extra: Partial<YardRunDeps> & {
    runtimes?: string;
    execSpawn?: DockerWorkspaceOptions["execSpawn"];
  } = {},
): Promise<Harnessed> {
  const { runtimes, execSpawn, ...deps } = extra;
  const out: string[] = [];
  const err: string[] = [];
  const { calls, docker } = fakeDocker(runtimes);
  const providerOptions: DockerWorkspaceOptions[] = [];
  const code = await runYard(argv, {
    out: (line) => out.push(line),
    err: (line) => err.push(line),
    createProvider: (options) => {
      providerOptions.push(options);
      return new DockerWorkspaceProvider({
        ...options,
        docker,
        nameSuffix: () => "abcd1234",
        ...(execSpawn ? { execSpawn } : {}),
      });
    },
    newTaskId: () => "yard-run-test",
    ...deps,
  });
  return { code, out, err, calls, providerOptions };
}

const events = (lines: string[]) =>
  lines.map((line) => JSON.parse(line) as { type: string; payload: Record<string, unknown> });

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("yard run --harness fake", () => {
  it("exits 0 and prints a turn.completed event", async () => {
    const run = await yard(["run", "--harness", "fake", "say hello"]);
    expect(run.code).toBe(EXIT.ok);
    const types = events(run.out).map((event) => event.type);
    expect(types).toEqual(["turn.started", "turn.delta", "turn.completed"]);
    expect(events(run.out)[1]?.payload.text).toBe("say hello");
    expect(run.err.at(-1)).toBe("yard run: task yard-run-test succeeded");
  });

  it("is the default harness", async () => {
    const run = await yard(["run", "hello"]);
    expect(run.code).toBe(EXIT.ok);
    expect(events(run.out).at(-1)?.type).toBe("turn.completed");
  });

  it("creates a locked-down workspace on gVisor and removes it afterwards", async () => {
    const run = await yard(["run", "hello"]);
    const create = run.calls.find((call) => call.args[0] === "run");
    expect(create?.args).toEqual(
      expect.arrayContaining(["--runtime", "runsc", "--network", "none", "--user", "yard"]),
    );
    expect(create?.args).toContain("dev.rakuen.task=yard-run-test");
    expect(run.calls.at(-1)?.args).toEqual(["rm", "-f", "-v", "rakuen-ws-yard-run-test-abcd1234"]);
    expect(run.err).toContain("workspace-docker: runtime runsc (gVisor found)");
  });

  it("passes require-runsc by default and refuses a host without gVisor", async () => {
    const run = await yard(["run", "hello"], { runtimes: RUNC_ONLY });
    expect(run.providerOptions[0]?.runtime).toBe("require-runsc");
    expect(run.code).toBe(EXIT.failed);
    expect(run.out).toEqual([]);
    expect(run.calls.some((call) => call.args[0] === "run")).toBe(false);
    expect(run.err.at(-1)).toMatch(/failed \(workspace: .*runsc is required but unavailable/);
  });

  it("falls back to the default runtime with a warning under --runtime auto", async () => {
    const run = await yard(["run", "--runtime", "auto", "hello"], { runtimes: RUNC_ONLY });
    expect(run.code).toBe(EXIT.ok);
    const create = run.calls.find((call) => call.args[0] === "run");
    expect(create?.args).not.toContain("--runtime");
    expect(run.err).toContain(
      "workspace-docker: runtime default, without gVisor (runsc not installed)",
    );
  });

  it("passes the image, network, and user through to the workspace", async () => {
    const run = await yard([
      "run",
      "--image",
      "alpine:3.20",
      "--network",
      "rakuen-egress",
      "--user",
      "1000:1000",
      "hello",
    ]);
    const create = run.calls.find((call) => call.args[0] === "run");
    expect(create?.args).toEqual(
      expect.arrayContaining(["--network", "rakuen-egress", "--user", "1000:1000", "alpine:3.20"]),
    );
  });

  it("exits 1 and still removes the workspace when the turn fails", async () => {
    const run = await yard(["run", "hello"], {
      adapterFor: () => new FakeHarness({ fail: "exit" }),
    });
    expect(run.code).toBe(EXIT.failed);
    expect(events(run.out).at(-1)?.type).toBe("turn.failed");
    expect(run.err.at(-1)).toBe("yard run: task yard-run-test failed (exit)");
    expect(run.calls.at(-1)?.args[0]).toBe("rm");
  });

  it("interrupts the turn on abort and exits 130", async () => {
    const controller = new AbortController();
    const out: string[] = [];
    const run = await yard(["run", "hello"], {
      signal: controller.signal,
      out: (line) => {
        out.push(line);
        if (line.includes('"turn.started"')) controller.abort();
      },
    });
    expect(run.code).toBe(EXIT.interrupted);
    expect(events(out).map((event) => event.type)).toEqual(["turn.started", "turn.failed"]);
    expect(events(out).at(-1)?.payload.reason).toBe("interrupted");
    expect(run.calls.at(-1)?.args[0]).toBe("rm");
  });

  it("redacts secrets in printed events", async () => {
    const run = await yard(["run", "my key is sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789"]);
    expect(run.out.join("\n")).not.toContain("sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789");
  });
});

describe("yard run --harness claude-code", () => {
  it("reaches ClaudeCodeAdapter with no host env", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "sk-ant-not-for-the-container");
    vi.stubEnv("CLAUDE_CONFIG_DIR", "/host/.claude");
    const spawner = fixtureSpawner({ file: claudeFixture });
    const run = await yard(["run", "--harness", "claude-code", "Summarise the readme"], {
      spawnerFor: () => spawner,
    });
    expect(run.code).toBe(EXIT.ok);
    expect(spawner.calls).toHaveLength(1);
    const call = spawner.calls[0];
    expect(call?.cmd).toBe("claude");
    expect(call?.args.at(-1)).toBe("Summarise the readme");
    expect(call?.opts.cwd).toBe("/workspace");
    expect(call?.opts.env).toEqual({});
    const started = events(run.out)[0];
    expect(started?.type).toBe("turn.started");
    expect(String(started?.payload.runId)).toMatch(/^claude-code:/);
    expect(events(run.out).at(-1)?.type).toBe("turn.completed");
  });

  it("builds a ClaudeCodeAdapter bound to the task's workspace", async () => {
    const built: string[] = [];
    const spawner = fixtureSpawner({ file: claudeFixture });
    const spy = vi.spyOn(ClaudeCodeAdapter.prototype, "startTurn");
    await yard(["run", "--harness", "claude-code", "hi"], {
      spawnerFor: (provider, ws) => {
        built.push(`${provider.id}:${ws.id}`);
        return spawner;
      },
    });
    expect(built).toEqual(["docker:rakuen-ws-yard-run-test-abcd1234"]);
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockRestore();
  });

  it("runs claude through docker exec in the workspace by default", async () => {
    const launched: { file: string; args: readonly string[] }[] = [];
    const execSpawn = (file: string, args: readonly string[]): ChildProcess => {
      launched.push({ file, args });
      // Stand-in for `docker exec … claude …`: replay a recorded stream.
      return spawn("cat", [claudeFixture], { stdio: ["pipe", "pipe", "pipe"] });
    };
    const run = await yard(["run", "--harness", "claude-code", "--", "-not a flag"], {
      execSpawn,
    });
    expect(run.code).toBe(EXIT.ok);
    expect(launched).toHaveLength(1);
    const [first] = launched;
    expect(first?.file).toBe("docker");
    expect(first?.args.slice(0, 7)).toEqual([
      "exec",
      "-u",
      "yard",
      "-w",
      "/workspace",
      "rakuen-ws-yard-run-test-abcd1234",
      "claude",
    ]);
    expect(first?.args).not.toContain("--env-file");
    expect(first?.args.at(-1)).toBe("-not a flag");
    expect(events(run.out).at(-1)?.type).toBe("turn.completed");
  });
});

describe("yard run arguments", () => {
  it("joins the prompt words and keeps defaults", () => {
    expect(parseRunArgs(["fix", "the", "build"])).toEqual({
      harness: "fake",
      prompt: "fix the build",
      runtime: "require-runsc",
      network: "none",
      project: "local",
    });
  });

  it("refuses a harness that is not wired yet", () => {
    expect(() => parseRunArgs(["--harness", "codex", "hi"])).toThrow(UsageError);
  });

  it("refuses an empty prompt and an unknown flag", () => {
    expect(() => parseRunArgs([])).toThrow(/prompt is required/);
    expect(() => parseRunArgs(["--nope", "hi"])).toThrow(UsageError);
  });

  it("exits 2 on bad usage without touching Docker", async () => {
    for (const argv of [["run"], ["run", "--harness", "gemini", "hi"], ["deploy"], []]) {
      const run = await yard(argv);
      expect(run.code).toBe(EXIT.usage);
      expect(run.calls).toEqual([]);
    }
  });

  it("refuses a root workspace user", async () => {
    const run = await yard(["run", "--user", "root", "hi"]);
    expect(run.code).toBe(EXIT.usage);
    expect(run.err[0]).toMatch(/must not be root/);
  });

  it("prints help and exits 0", async () => {
    const run = await yard(["run", "--help"]);
    expect(run.code).toBe(EXIT.ok);
    expect(run.out[0]).toMatch(/^Usage: yard run/);
  });
});
