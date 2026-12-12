import { type ChildProcess, spawn } from "node:child_process";

export interface DockerCallOptions {
  /** Bytes written to the command's stdin, then stdin is closed. */
  input?: Uint8Array;
  /**
   * Give `docker` a real pipe on stdin instead of Node's socket. Needed when
   * the CLI opens stdin by path, as `--env-file /dev/stdin` does: opening a
   * socket through `/dev/stdin` fails with ENXIO on Linux. The runner then
   * runs `sh -c 'cat | exec docker ...'`.
   */
  stdinPipe?: boolean;
  /**
   * Stop the call once stdout and stderr together pass this many bytes. The
   * process is killed and the call rejects with `DockerOutputLimitError`.
   */
  maxOutputBytes?: number;
}

export interface DockerCallResult {
  exitCode: number;
  stdout: Buffer;
  stderr: Buffer;
}

/** Runs one `docker` CLI call. Injected in tests so they stay offline. */
export type DockerRunner = (
  args: readonly string[],
  options?: DockerCallOptions,
) => Promise<DockerCallResult>;

/** Output from a `docker` call passed `maxOutputBytes`. */
export class DockerOutputLimitError extends Error {
  constructor(readonly limit: number) {
    super(`docker output passed the ${limit}-byte limit; the call was stopped`);
    this.name = "DockerOutputLimitError";
  }
}

/** `docker` calls started by any default runner and not yet closed. */
const liveCalls = new Set<ChildProcess>();

/**
 * Signals every `docker` call still running from a default runner, with its
 * process group. Used before a forced exit: a detached `docker run` would
 * otherwise outlive this process and still start its container.
 */
export function killDockerCalls(signal: NodeJS.Signals = "SIGKILL"): number {
  const count = liveCalls.size;
  for (const child of liveCalls) killGroup(child, signal);
  liveCalls.clear();
  return count;
}

/**
 * Default runner: spawns the `docker` binary on PATH with this process's own
 * environment. Workspace env never reaches the client, so it cannot change
 * which daemon, context, config, proxy, or binary is used.
 */
export function createDockerRunner(binary = "docker"): DockerRunner {
  return (args, options = {}) =>
    new Promise((resolve, reject) => {
      // Each call gets its own process group (`detached`), so a terminal
      // Ctrl-C reaches this process and not a `docker rm` it is waiting on;
      // the caller decides how to stop and still cleans up (B-13).
      const child = options.stdinPipe
        ? spawn("sh", ["-c", 'cat | exec "$0" "$@"', binary, ...args], {
            stdio: ["pipe", "pipe", "pipe"],
            detached: true,
          })
        : spawn(binary, [...args], { stdio: ["pipe", "pipe", "pipe"], detached: true });
      liveCalls.add(child);
      child.once("close", () => liveCalls.delete(child));
      child.once("error", () => liveCalls.delete(child));
      const stdout: Buffer[] = [];
      const stderr: Buffer[] = [];
      const limit = options.maxOutputBytes;
      let seen = 0;
      let overLimit = false;
      const collect = (into: Buffer[]) => (chunk: Buffer) => {
        if (overLimit) return;
        seen += chunk.length;
        if (limit !== undefined && seen > limit) {
          overLimit = true;
          killGroup(child, "SIGKILL");
          return;
        }
        into.push(chunk);
      };
      child.stdout.on("data", collect(stdout));
      child.stderr.on("data", collect(stderr));
      child.on("error", reject);
      child.on("close", (code) => {
        if (overLimit && limit !== undefined) {
          reject(new DockerOutputLimitError(limit));
          return;
        }
        resolve({
          exitCode: code ?? 1,
          stdout: Buffer.concat(stdout),
          stderr: Buffer.concat(stderr),
        });
      });
      // A command that exits before reading stdin makes the write fail with
      // EPIPE. The exit code already says what happened.
      child.stdin.on("error", () => {});
      if (options.input) child.stdin.end(options.input);
      else child.stdin.end();
    });
}

/** Signals the child's whole process group (`sh`, `cat`, and `docker`), falling back to the child. */
export function killGroup(child: ChildProcess, signal: NodeJS.Signals): void {
  if (child.pid !== undefined) {
    try {
      process.kill(-child.pid, signal);
      return;
    } catch {
      // the group is gone or was never made; try the child itself
    }
  }
  child.kill(signal);
}

/** A failed `docker` call. The message carries the CLI's stderr, trimmed. */
export class DockerCommandError extends Error {
  constructor(
    readonly step: string,
    readonly exitCode: number,
    readonly stderr: string,
  ) {
    super(`docker ${step} failed (exit ${exitCode})${stderr ? `: ${stderr}` : ""}`);
    this.name = "DockerCommandError";
  }
}

export function assertOk(step: string, result: DockerCallResult): DockerCallResult {
  if (result.exitCode !== 0) {
    throw new DockerCommandError(step, result.exitCode, result.stderr.toString("utf8").trim());
  }
  return result;
}
