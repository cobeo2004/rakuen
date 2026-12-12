#!/usr/bin/env node
import { runYard } from "./yard-run.js";

// First Ctrl-C interrupts the turn (the workspace is still removed); a
// second one exits at once.
const controller = new AbortController();
process.on("SIGINT", () => {
  if (controller.signal.aborted) process.exit(130);
  process.stderr.write("yard run: interrupting (Ctrl-C again to exit now)\n");
  controller.abort();
});

const code = await runYard(process.argv.slice(2), {
  out: (line) => process.stdout.write(`${line}\n`),
  err: (line) => process.stderr.write(`${line}\n`),
  signal: controller.signal,
});
process.exitCode = code;
