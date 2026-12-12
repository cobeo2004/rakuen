import { spawn as spawnChild } from "node:child_process";
import { readFileSync } from "node:fs";

export type Chunk = string | Uint8Array;

export interface ChildExit {
  code: number | null;
  signal: string | null;
  /** Set when the process could not be started (for example ENOENT). */
  error?: Error;
}

/** A running CLI process, as the stream-json base sees it. */
export interface ChildHandle {
  readonly stdout: AsyncIterable<Chunk>;
  readonly stderr: AsyncIterable<Chunk>;
  readonly exited: Promise<ChildExit>;
  kill(signal?: NodeJS.Signals): void;
}

export interface SpawnOptions {
  cwd: string;
  /** The complete child environment. Nothing is inherited from the parent process. */
  env: Readonly<Record<string, string>>;
  /**
   * Text written to the child's stdin, which is then closed. Used to keep the
   * prompt off the host argv, where `ps` shows it. Unset: stdin is empty.
   */
  stdin?: string;
}

/**
 * The seam between an adapter and the place its CLI runs. Today that is a
 * local process (`nodeSpawner`) or a replayed fixture (`fixtureSpawner`).
 * yardd adapts `DockerWorkspaceProvider.spawnExec` into one for `yard run` (B-13).
 */
export interface Spawner {
  spawn(cmd: string, args: readonly string[], opts: SpawnOptions): ChildHandle;
}

/** Runs the CLI as a local child process with exactly the env it was given. */
export const nodeSpawner: Spawner = {
  spawn(cmd, args, opts) {
    const child = spawnChild(cmd, [...args], {
      cwd: opts.cwd,
      env: { ...opts.env },
      stdio: ["pipe", "pipe", "pipe"],
    });
    // Stdin is a pipe either way: closed at once (empty) or after the input.
    // A CLI that exits without reading stdin makes the write fail with EPIPE.
    child.stdin.on("error", () => {});
    child.stdin.end(opts.stdin);
    const exited = new Promise<ChildExit>((resolve) => {
      let settled = false;
      child.once("error", (error) => {
        if (settled) return;
        settled = true;
        resolve({ code: null, signal: null, error });
      });
      child.once("close", (code, signal) => {
        if (settled) return;
        settled = true;
        resolve({ code, signal });
      });
    });
    return {
      stdout: child.stdout,
      stderr: child.stderr,
      exited,
      kill(signal = "SIGTERM") {
        if (child.exitCode === null && child.signalCode === null) child.kill(signal);
      },
    };
  },
};

export type FixtureSource =
  /** One JSON line per entry. A newline is appended to each. */
  | { lines: readonly string[] }
  /** A recorded JSONL file, replayed line by line. */
  | { file: string }
  /** Raw stdout chunks, emitted exactly as given (use this to split a line). */
  | { chunks: readonly string[] };

export interface FixtureOptions {
  /** Exit code once the replay finishes. Default 0. */
  exitCode?: number;
  /** Delay before each chunk, in milliseconds. Default 0. */
  delayMs?: number;
  /** Re-cut the replay into chunks of this many characters, so lines cross chunk boundaries. */
  chunkSize?: number;
  /** Lines written to stderr. */
  stderr?: readonly string[];
  /** After the last chunk, stay running until `kill` is called. */
  holdOpen?: boolean;
}

export interface FixtureSpawnCall {
  cmd: string;
  args: readonly string[];
  opts: SpawnOptions;
}

export interface FixtureChild extends ChildHandle {
  /** Signals passed to `kill`, in order. */
  readonly kills: readonly string[];
}

export interface FixtureSpawner extends Spawner {
  readonly calls: readonly FixtureSpawnCall[];
  readonly children: readonly FixtureChild[];
  spawn(cmd: string, args: readonly string[], opts: SpawnOptions): FixtureChild;
}

/** Exit code a shell reports for SIGTERM (128 + 15). */
export const SIGTERM_EXIT_CODE = 143;

function fixtureChunks(source: FixtureSource, chunkSize: number | undefined): string[] {
  let chunks: string[];
  if ("chunks" in source) {
    chunks = [...source.chunks];
  } else {
    const lines = "lines" in source ? source.lines : readFileSync(source.file, "utf8").split("\n");
    chunks = lines
      .filter((line, i, all) => !(i === all.length - 1 && line === ""))
      .map((line) => `${line}\n`);
  }
  if (chunkSize === undefined || chunkSize <= 0) return chunks;
  const joined = chunks.join("");
  const cut: string[] = [];
  for (let i = 0; i < joined.length; i += chunkSize) cut.push(joined.slice(i, i + chunkSize));
  return cut;
}

/**
 * Replays a recorded stream as if a CLI had printed it. Exported so every
 * adapter can test its mapping offline. Never spawns a process.
 */
export function fixtureSpawner(
  source: FixtureSource,
  options: FixtureOptions = {},
): FixtureSpawner {
  const calls: FixtureSpawnCall[] = [];
  const children: FixtureChild[] = [];

  return {
    calls,
    children,
    spawn(cmd, args, opts) {
      calls.push({
        cmd,
        args: [...args],
        opts: {
          cwd: opts.cwd,
          env: { ...opts.env },
          ...(opts.stdin === undefined ? {} : { stdin: opts.stdin }),
        },
      });
      const chunks = fixtureChunks(source, options.chunkSize);
      const kills: string[] = [];
      let killed = false;
      let onKill: () => void = () => {};
      const killedSignal = new Promise<void>((resolve) => {
        onKill = resolve;
      });
      let finishReplay: (exit: ChildExit) => void = () => {};
      const exited = new Promise<ChildExit>((resolve) => {
        finishReplay = resolve;
      });

      const pause = async (ms: number): Promise<void> => {
        if (ms <= 0) {
          await Promise.resolve();
          return;
        }
        let timer: NodeJS.Timeout | undefined;
        await Promise.race([
          new Promise<void>((resolve) => {
            timer = setTimeout(resolve, ms);
          }),
          killedSignal,
        ]);
        if (timer !== undefined) clearTimeout(timer);
      };

      async function* stdout(): AsyncGenerator<string> {
        for (const chunk of chunks) {
          await pause(options.delayMs ?? 0);
          if (killed) return;
          yield chunk;
        }
        if (options.holdOpen === true && !killed) await killedSignal;
        if (!killed) finishReplay({ code: options.exitCode ?? 0, signal: null });
      }

      async function* stderr(): AsyncGenerator<string> {
        for (const line of options.stderr ?? []) yield `${line}\n`;
      }

      const child: FixtureChild = {
        stdout: stdout(),
        stderr: stderr(),
        exited,
        kills,
        kill(signal = "SIGTERM") {
          kills.push(signal);
          if (killed) return;
          killed = true;
          onKill();
          finishReplay({ code: SIGTERM_EXIT_CODE, signal: "SIGTERM" });
        },
      };
      children.push(child);
      return child;
    },
  };
}

export interface FixtureStep {
  source: FixtureSource;
  options?: FixtureOptions;
}

/**
 * One fixture per spawn, in order: the first turn replays the first step, the
 * second turn the second, and so on. Used for multi-turn cases such as resume.
 * A spawn past the last step throws, which the base reports as `spawn`.
 */
export function fixtureSequence(steps: readonly FixtureStep[]): FixtureSpawner {
  const calls: FixtureSpawnCall[] = [];
  const children: FixtureChild[] = [];
  const spawners = steps.map((step) => fixtureSpawner(step.source, step.options));
  return {
    calls,
    children,
    spawn(cmd, args, opts) {
      const next = spawners[calls.length];
      if (next === undefined) {
        throw new Error(
          `fixture sequence has ${steps.length} step(s); spawn ${calls.length + 1} has none`,
        );
      }
      const child = next.spawn(cmd, args, opts);
      const call = next.calls.at(-1);
      if (call !== undefined) calls.push(call);
      children.push(child);
      return child;
    },
  };
}
