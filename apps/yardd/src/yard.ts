#!/usr/bin/env node
import type { DockerWorkspaceProvider } from "@rakuen/workspace-docker";
import { createSignalHandler, runYard, type YardSignal } from "./yard-run.js";

// A closed terminal (SIGHUP) makes stderr writes fail; never let that throw.
const err = (line: string): void => {
  try {
    process.stderr.write(`${line}\n`);
  } catch {
    // nowhere left to report
  }
};
process.stderr.on("error", () => {});

let provider: DockerWorkspaceProvider | undefined;
const cleanup = (): string[] => provider?.forceCleanupSync() ?? [];

// First signal interrupts the turn (the workspace is still removed); a
// second one cleans up synchronously and exits at once.
const controller = new AbortController();
const onSignal = createSignalHandler({
  controller,
  err,
  cleanup,
  exit: (code) => process.exit(code),
});
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const satisfies readonly YardSignal[]) {
  process.on(signal, () => onSignal(signal));
}
// Any other way out (an uncaught error, process.exit) still removes what
// this run made. After a normal run there is nothing left, so this is a no-op.
process.on("exit", () => {
  const removed = cleanup();
  if (removed.length > 0) err(`yard run: removed ${removed.join(", ")} on exit`);
});

const code = await runYard(process.argv.slice(2), {
  out: (line) => process.stdout.write(`${line}\n`),
  err,
  signal: controller.signal,
  onProvider: (created) => {
    provider = created;
  },
});
process.exitCode = code;
