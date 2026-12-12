import { type ChildProcess, spawn } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

/**
 * Runs the built `yard` bin as its own process with a `docker` stand-in on
 * PATH, so the wiring in src/yard.ts is checked end to end: which signals it
 * handles, the `exit` hook, forced cleanup killing in-flight docker calls,
 * the blocking `docker rm` running outside yard's process group, and stdout
 * errors not crashing yard. CI builds before it tests; a checkout that has
 * not been built skips this file.
 */
const here = path.dirname(fileURLToPath(import.meta.url));
const bin = path.join(here, "../dist/yard.js");
const posix = process.platform !== "win32";

// The stand-in logs "<pid> <pgid> <args>" for every call. `docker run` hangs,
// so yard is stuck creating the workspace; `docker rm` takes a moment and
// logs when it finishes, so a test can tell whether it was cut short.
const FAKE_DOCKER = `#!/bin/sh
echo "$$ $(ps -o pgid= -p $$ | tr -d ' ') $*" >> "$FAKE_DOCKER_LOG"
case "$1" in
  info) echo '{"runc":{"path":"runc"}}' ;;
  run) exec sleep 30 ;;
  rm) sleep 0.5; echo "rm-done $*" >> "$FAKE_DOCKER_LOG" ;;
esac
exit 0
`;

interface Call {
  pid: number;
  pgid: number;
  args: string[];
}

interface Yard {
  child: ChildProcess;
  stderr: () => string;
  log: () => string;
  calls: () => Call[];
  exited: Promise<{ code: number | null; signal: NodeJS.Signals | null }>;
}

const dirs: string[] = [];
const children: ChildProcess[] = [];

afterEach(() => {
  for (const child of children.splice(0)) {
    if (child.exitCode === null && child.pid) {
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch {
        // already gone
      }
    }
  }
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function startYard(args: readonly string[], nodeArgs: readonly string[] = []): Yard {
  const dir = mkdtempSync(path.join(tmpdir(), "yard-bin-"));
  dirs.push(dir);
  const docker = path.join(dir, "docker");
  writeFileSync(docker, FAKE_DOCKER);
  chmodSync(docker, 0o755);
  const logFile = path.join(dir, "docker.log");
  writeFileSync(logFile, "");
  // detached: yard leads its own process group, as it would in a terminal.
  const child = spawn(process.execPath, [...nodeArgs, bin, ...args], {
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, PATH: `${dir}:${process.env.PATH ?? ""}`, FAKE_DOCKER_LOG: logFile },
  });
  children.push(child);
  let stderr = "";
  child.stderr?.on("data", (chunk: Buffer) => {
    stderr += chunk.toString("utf8");
  });
  child.stdout?.resume();
  const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) => {
    child.on("exit", (code, signal) => resolve({ code, signal }));
  });
  const log = () => readFileSync(logFile, "utf8");
  const calls = () =>
    log()
      .split("\n")
      .filter((line) => /^\d+ \d+ /.test(line))
      .map((line) => {
        const [pid, pgid, ...rest] = line.split(" ");
        return { pid: Number(pid), pgid: Number(pgid), args: rest };
      });
  return { child, stderr: () => stderr, log, calls, exited };
}

async function until(what: string, check: () => boolean, timeoutMs = 4_000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

/** True while `pid` runs; a zombie waiting for its parent counts as gone. */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
  } catch {
    return false;
  }
  try {
    return !/^\d+ \(.*\) Z/.test(readFileSync(`/proc/${pid}/stat`, "utf8"));
  } catch {
    return true;
  }
}

const runArgs = ["run", "--runtime", "auto", "--image", "alpine:3.20", "hello"];

function containerName(yard: Yard): string {
  const run = yard.calls().find((call) => call.args[0] === "run");
  const at = run?.args.indexOf("--name") ?? -1;
  const name = at >= 0 ? run?.args[at + 1] : undefined;
  if (!name) throw new Error(`no docker run with --name in:\n${yard.log()}`);
  return name;
}

describe.skipIf(!existsSync(bin) || !posix)("the built yard bin", () => {
  it.each([
    ["SIGINT", 130],
    ["SIGTERM", 143],
    ["SIGHUP", 129],
  ] as const)(
    "on %s twice during create, kills docker calls, removes the container and exits %i",
    async (signal, code) => {
      const yard = startYard(runArgs);
      await until("docker run", () => yard.calls().some((call) => call.args[0] === "run"));
      const name = containerName(yard);
      const create = yard.calls().find((call) => call.args[0] === "run");

      process.kill(yard.child.pid ?? 0, signal);
      await until("the interrupt notice", () => yard.stderr().includes("yard run: interrupting"));
      process.kill(yard.child.pid ?? 0, signal);

      expect(await yard.exited).toEqual({ code, signal: null });
      expect(yard.stderr()).toContain(`yard run: removed ${name} before exiting`);
      expect(yard.log()).toContain(`rm-done rm -f -v ${name}`);
      // killDockerCalls: the hung `docker run` is gone, not left behind.
      expect(alive(create?.pid ?? 0)).toBe(false);
    },
  );

  it("runs the blocking docker rm outside yard's process group, so another Ctrl-C cannot cut it short", async () => {
    const yard = startYard(runArgs);
    const group = yard.child.pid ?? 0;
    await until("docker run", () => yard.calls().some((call) => call.args[0] === "run"));
    const name = containerName(yard);

    // A terminal sends Ctrl-C to the whole foreground group.
    process.kill(-group, "SIGINT");
    await until("the interrupt notice", () => yard.stderr().includes("yard run: interrupting"));
    process.kill(-group, "SIGINT");
    await until("docker rm", () => yard.calls().some((call) => call.args[0] === "rm"));
    process.kill(-group, "SIGINT");

    expect((await yard.exited).code).toBe(130);
    const rm = yard.calls().find((call) => call.args[0] === "rm");
    expect(rm?.pgid).not.toBe(group);
    await until("docker rm to finish", () => yard.log().includes(`rm-done rm -f -v ${name}`));
  });

  it("removes the container from its exit hook when yard dies of an uncaught error", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "yard-preload-"));
    dirs.push(dir);
    const preload = path.join(dir, "boom.mjs");
    // Throws outside yard's own code once the container is being created.
    writeFileSync(
      preload,
      `import { readFileSync } from "node:fs";
const timer = setInterval(() => {
  let log = "";
  try { log = readFileSync(process.env.FAKE_DOCKER_LOG, "utf8"); } catch {}
  if (/^\\d+ \\d+ run /m.test(log)) { clearInterval(timer); throw new Error("boom from test"); }
}, 20);
`,
    );
    const yard = startYard(runArgs, ["--import", preload]);
    const { code } = await yard.exited;
    const name = containerName(yard);

    expect(code).not.toBe(0);
    expect(yard.stderr()).toContain("boom from test");
    expect(yard.stderr()).toContain(`yard run: removed ${name} on exit`);
    expect(yard.log()).toContain(`rm-done rm -f -v ${name}`);
  });

  it("does not crash when stdout is closed under it", async () => {
    const yard = startYard(["--help"]);
    yard.child.stdout?.destroy();
    expect(await yard.exited).toEqual({ code: 0, signal: null });
    expect(yard.stderr()).not.toContain("EPIPE");
  });
});
