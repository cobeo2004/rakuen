import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createDockerRunner } from "@rakuen/workspace-docker";
import { describe, expect, it } from "vitest";
import { EXIT, runYard } from "../src/yard-run.ts";

/**
 * `yard run` against a real Docker daemon. Runs when `TEST_DOCKER_IMAGE`
 * names a pulled image (for example `alpine:3.20`), skipped otherwise, so CI
 * stays offline. Uses `--runtime auto` because CI-like hosts have no gVisor.
 */
const image = process.env.TEST_DOCKER_IMAGE;
const user = process.env.TEST_DOCKER_USER ?? "1000:1000";
const here = path.dirname(fileURLToPath(import.meta.url));
const fixtureLines = readFileSync(
  path.join(here, "../../../packages/adapters/claude/test/fixtures/success.jsonl"),
  "utf8",
)
  .split("\n")
  .filter((line) => line.length > 0);

async function leftover(task: string): Promise<string> {
  const ps = await createDockerRunner()([
    "ps",
    "-a",
    "--filter",
    `label=dev.rakuen.task=${task}`,
    "-q",
  ]);
  return ps.stdout.toString().trim();
}

describe.skipIf(!image)("yard run against a Docker daemon", () => {
  const base = ["run", "--runtime", "auto", "--image", image ?? "", "--user", user];

  it("runs the fake harness in a container, prints turn.completed, and removes it", async () => {
    const out: string[] = [];
    const err: string[] = [];
    const code = await runYard([...base, "--harness", "fake", "hello"], {
      out: (line) => out.push(line),
      err: (line) => err.push(line),
      newTaskId: () => "yard-run-docker-it",
    });
    expect(code).toBe(EXIT.ok);
    expect(out.map((line) => JSON.parse(line).type)).toContain("turn.completed");
    expect(await leftover("yard-run-docker-it")).toBe("");
  });

  it("streams a claude-code turn out of the container through docker exec", async () => {
    const out: string[] = [];
    const cmds: string[] = [];
    const code = await runYard([...base, "--harness", "claude-code", "Summarise the readme"], {
      out: (line) => out.push(line),
      err: () => {},
      newTaskId: () => "yard-run-docker-claude",
      // The image has no claude binary: run `sh` in the same container and
      // print a recorded stream-json turn in its place.
      spawnerFor: (provider, ws) => ({
        spawn(cmd, _args, opts) {
          cmds.push(cmd);
          return provider.spawnExec(
            ws.id,
            "sh",
            ["-c", 'printf "%s\\n" "$@"', "sh", ...fixtureLines],
            { cwd: opts.cwd, env: opts.env },
          );
        },
      }),
    });
    expect(code).toBe(EXIT.ok);
    expect(cmds).toEqual(["claude"]);
    const types = out.map((line) => JSON.parse(line).type);
    expect(types[0]).toBe("turn.started");
    expect(types.at(-1)).toBe("turn.completed");
    expect(await leftover("yard-run-docker-claude")).toBe("");
  });
});
