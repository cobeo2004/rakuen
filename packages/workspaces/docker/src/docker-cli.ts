import { spawn } from "node:child_process";

export interface DockerCallOptions {
  /** Bytes written to the command's stdin, then stdin is closed. */
  input?: Uint8Array;
  /**
   * Extra environment for the `docker` client process. `docker run -e NAME`
   * reads the value from here, so values never appear in the argv.
   */
  env?: Readonly<Record<string, string>>;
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

/** Default runner: spawns the `docker` binary on PATH. */
export function createDockerRunner(binary = "docker"): DockerRunner {
  return (args, options = {}) =>
    new Promise((resolve, reject) => {
      const child = spawn(binary, [...args], {
        env: options.env ? { ...process.env, ...options.env } : process.env,
        stdio: ["pipe", "pipe", "pipe"],
      });
      const stdout: Buffer[] = [];
      const stderr: Buffer[] = [];
      child.stdout.on("data", (chunk: Buffer) => stdout.push(chunk));
      child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk));
      child.on("error", reject);
      child.on("close", (code) => {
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
