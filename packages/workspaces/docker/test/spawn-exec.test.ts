import { type ChildProcess, spawn } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { projectId, taskId, workspaceId } from "@rakuen/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DockerCallResult, DockerRunner } from "../src/docker-cli.ts";
import { DockerWorkspaceProvider, type ExecSpawnIo, type ExecStream } from "../src/index.ts";
import { streamExecArgs } from "../src/workspace-args.ts";

const ok = (stdout = ""): DockerCallResult => ({
  exitCode: 0,
  stdout: Buffer.from(stdout),
  stderr: Buffer.alloc(0),
});

const docker: DockerRunner = async (args) => {
  if (args[0] === "info") return ok('{"runc":{"path":"runc"}}');
  if (args[0] === "exec" && args.at(-2) === "id" && args.at(-1) === "-u") return ok("1000\n");
  return ok();
};

/** A provider with one live workspace, whose `docker exec` is replaced by a local program. */
async function withWorkspace(
  stand?: (file: string, args: readonly string[], io?: ExecSpawnIo) => ChildProcess,
  extra: { dockerSync?: (args: readonly string[], timeoutMs: number) => void } = {},
) {
  const launched: { file: string; args: readonly string[]; io?: ExecSpawnIo }[] = [];
  const provider = new DockerWorkspaceProvider({
    docker,
    log: () => {},
    warn: () => {},
    nameSuffix: () => "abcd1234",
    ...extra,
    ...(stand === undefined
      ? {}
      : {
          execSpawn: (file: string, args: readonly string[], io?: ExecSpawnIo) => {
            launched.push({ file, args, ...(io === undefined ? {} : { io }) });
            return stand(file, args, io);
          },
        }),
  });
  const ws = await provider.create({
    taskId: taskId("t1"),
    projectId: projectId("p1"),
    level: "container",
  });
  return { provider, ws, launched };
}

async function text(stream: AsyncIterable<Buffer>): Promise<string> {
  const parts: Buffer[] = [];
  for await (const chunk of stream) parts.push(chunk);
  return Buffer.concat(parts).toString("utf8");
}

async function drain(run: ExecStream) {
  const [stdout, stderr, exit] = await Promise.all([
    text(run.stdout),
    text(run.stderr),
    run.exited,
  ]);
  return { stdout, stderr, exit };
}

describe("streamExecArgs", () => {
  it("adds -i and an env file on another fd when asked", () => {
    expect(
      streamExecArgs("rakuen-ws-t-1", "yard", "/workspace", "claude", ["-p"], "/dev/fd/6", true),
    ).toEqual([
      "exec",
      "-i",
      "--env-file",
      "/dev/fd/6",
      "-u",
      "yard",
      "-w",
      "/workspace",
      "rakuen-ws-t-1",
      "claude",
      "-p",
    ]);
  });

  it("runs a program as the workspace user, with no shell and no stdin", () => {
    expect(
      streamExecArgs("rakuen-ws-t-1", "yard", "/workspace", "claude", ["-p", "--", "hi"], false),
    ).toEqual([
      "exec",
      "-u",
      "yard",
      "-w",
      "/workspace",
      "rakuen-ws-t-1",
      "claude",
      "-p",
      "--",
      "hi",
    ]);
  });

  it("reads env from stdin when asked", () => {
    const argv = streamExecArgs("rakuen-ws-t-1", "yard", "/workspace", "claude", [], true);
    expect(argv.slice(0, 3)).toEqual(["exec", "--env-file", "/dev/stdin"]);
    expect(argv).not.toContain("-i");
  });

  it("refuses root and a relative workdir", () => {
    expect(() => streamExecArgs("rakuen-ws-t", "root", "/workspace", "x", [], false)).toThrow(
      /root/,
    );
    expect(() => streamExecArgs("rakuen-ws-t", "yard", "workspace", "x", [], false)).toThrow(
      /absolute/,
    );
  });
});

describe("DockerWorkspaceProvider.spawnExec", () => {
  it("streams stdout and reports the program's exit code", async () => {
    const { provider, ws, launched } = await withWorkspace(() =>
      spawn("sh", ["-c", "printf 'one\\ntwo\\n'; echo oops >&2; exit 7"]),
    );
    const result = await drain(provider.spawnExec(ws.id, "claude", ["-p"]));
    expect(result.stdout).toBe("one\ntwo\n");
    expect(result.stderr).toBe("oops\n");
    expect(result.exit).toEqual({ code: 7, signal: null });
    expect(launched).toEqual([
      {
        file: "docker",
        args: ["exec", "-u", "yard", "-w", "/workspace", "rakuen-ws-t1-abcd1234", "claude", "-p"],
      },
    ]);
  });

  it("sends env as an env file over stdin, outside the argv", async () => {
    // `cat` echoes what `docker` would have read from stdin.
    const { provider, ws, launched } = await withWorkspace(() => spawn("cat"));
    const result = await drain(
      provider.spawnExec(ws.id, "claude", ["-p"], { env: { A: "1", B: "two words" } }),
    );
    expect(result.stdout).toBe("A=1\nB=two words\n");
    const [first] = launched;
    expect(first?.file).toBe("sh");
    expect(first?.args.slice(0, 6)).toEqual([
      "-c",
      'cat | exec "$0" "$@"',
      "docker",
      "exec",
      "--env-file",
      "/dev/stdin",
    ]);
    expect(first?.args.join(" ")).not.toContain("two words");
  });

  it("uses the requested cwd inside the container", async () => {
    const { provider, ws, launched } = await withWorkspace(() => spawn("true"));
    await drain(provider.spawnExec(ws.id, "ls", [], { cwd: "/workspace/repo" }));
    expect(launched[0]?.args.slice(0, 5)).toEqual(["exec", "-u", "yard", "-w", "/workspace/repo"]);
  });

  it("refuses an unknown workspace, a docker env name, and a relative cwd before starting anything", async () => {
    const { provider, ws, launched } = await withWorkspace(() => spawn("true"));
    expect(() => provider.spawnExec(workspaceId("rakuen-ws-other-1"), "ls", [])).toThrow(
      /unknown workspace/,
    );
    expect(() =>
      provider.spawnExec(ws.id, "ls", [], { env: { DOCKER_HOST: "tcp://x" } }),
    ).toThrow();
    expect(() => provider.spawnExec(ws.id, "ls", [], { env: { GH_TOKEN: "x" } })).toThrow();
    expect(() => provider.spawnExec(ws.id, "ls", [], { cwd: "repo" })).toThrow(/absolute/);
    expect(launched).toEqual([]);
  });

  it("kill stops the running exec", async () => {
    const { provider, ws } = await withWorkspace(() => spawn("sleep", ["30"]));
    const run = provider.spawnExec(ws.id, "sleep", ["30"]);
    run.kill();
    const result = await drain(run);
    expect(result.exit.signal).toBe("SIGTERM");
  });

  it("reports a program that could not start", async () => {
    const { provider, ws } = await withWorkspace(() => spawn("/nonexistent/docker-binary"));
    const result = await drain(provider.spawnExec(ws.id, "claude", []));
    expect(result.exit.code).toBeNull();
    expect(result.exit.error).toBeInstanceOf(Error);
  });

  it("forwards input with -i and keeps it out of the argv", async () => {
    // `cat` echoes what `docker exec -i` would have forwarded to the program.
    const { provider, ws, launched } = await withWorkspace(() => spawn("cat"));
    const result = await drain(provider.spawnExec(ws.id, "claude", ["-p"], { input: "fix it" }));
    expect(result.stdout).toBe("fix it");
    expect(launched[0]?.file).toBe("docker");
    expect(launched[0]?.args.slice(0, 2)).toEqual(["exec", "-i"]);
    expect(launched[0]?.args).not.toContain("fix it");
  });
});

/** A `docker` stand-in on PATH, so the real default spawn and shell plumbing run. */
function fakeDockerOnPath(script: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), "fake-docker-"));
  const file = path.join(dir, "docker");
  writeFileSync(file, `#!/bin/sh\n${script}\n`);
  chmodSync(file, 0o755);
  vi.stubEnv("PATH", `${dir}:${process.env.PATH ?? ""}`);
  return dir;
}

describe("DockerWorkspaceProvider.spawnExec default spawn", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("sends the env file on its own pipe when stdin carries input", async () => {
    // The stand-in prints the env file it was pointed at, then its stdin.
    fakeDockerOnPath('while [ "$1" != "--env-file" ]; do shift; done; cat "$2"; echo ---; cat');
    const { provider, ws } = await withWorkspace();
    const result = await drain(
      provider.spawnExec(ws.id, "claude", ["-p"], { env: { A: "1" }, input: "the prompt" }),
    );
    expect(result.exit).toEqual({ code: 0, signal: null });
    expect(result.stdout).toBe("A=1\n---\nthe prompt");
  });

  it("runs in its own process group, and kill stops the whole group", async () => {
    const dir = fakeDockerOnPath('sleep 30 & echo $! > "$(dirname "$0")/child"; wait');
    const { provider, ws } = await withWorkspace();
    const run = provider.spawnExec(ws.id, "sleep", ["30"]);
    const childFile = path.join(dir, "child");
    await vi.waitFor(() => expect(readFileSync(childFile, "utf8").trim()).not.toBe(""));
    const grandchild = Number(readFileSync(childFile, "utf8").trim());
    run.kill("SIGKILL");
    await drain(run);
    // The stand-in's own `sleep` was in the group too, so it is gone as well.
    await vi.waitFor(() => expect(alive(grandchild)).toBe(false));
  });

  it("forceCleanupSync kills running execs and removes the container", async () => {
    const dir = fakeDockerOnPath('sleep 30 & echo $! > "$(dirname "$0")/child"; wait');
    const removed: string[][] = [];
    const { provider, ws } = await withWorkspace(undefined, {
      dockerSync: (args) => removed.push([...args]),
    });
    const run = provider.spawnExec(ws.id, "sleep", ["30"]);
    const childFile = path.join(dir, "child");
    await vi.waitFor(() => expect(readFileSync(childFile, "utf8").trim()).not.toBe(""));
    const grandchild = Number(readFileSync(childFile, "utf8").trim());
    expect(provider.forceCleanupSync()).toEqual(["rakuen-ws-t1-abcd1234"]);
    expect(removed).toEqual([["rm", "-f", "-v", "rakuen-ws-t1-abcd1234"]]);
    expect((await drain(run)).exit.signal).toBe("SIGKILL");
    await vi.waitFor(() => expect(alive(grandchild)).toBe(false));
    expect(provider.liveWorkspaceNames()).toEqual([]);
  });
});

/** Running, not just unreaped: an orphan's zombie can linger where nothing reaps it. */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
  } catch {
    return false;
  }
  try {
    const state = readFileSync(`/proc/${pid}/stat`, "utf8").split(") ")[1]?.[0];
    return state !== "Z";
  } catch {
    return true; // no /proc (macOS): kill(0) is all there is
  }
}
