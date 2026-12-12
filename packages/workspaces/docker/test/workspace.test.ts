import { hostname } from "node:os";
import { NotImplementedError, projectId, taskId, workspaceId } from "@rakuen/core";
import { describe, expect, it, vi } from "vitest";
import type { DockerCallOptions, DockerCallResult, DockerRunner } from "../src/docker-cli.ts";
import { createDockerRunner, DockerOutputLimitError } from "../src/docker-cli.ts";
import { assertNonRootUser, containerCommand } from "../src/docker-exec.ts";
import { DockerCommandError, DockerWorkspaceProvider } from "../src/index.ts";
import {
  assertImage,
  assertNoDockerSocket,
  type CreateArgsInput,
  createArgs,
  envFileContents,
  execArgs,
  parseRuntimes,
  readFileArgs,
  workspaceName,
  writeFileArgs,
} from "../src/workspace-args.ts";

interface Call {
  args: string[];
  options: DockerCallOptions | undefined;
}

const ok = (stdout = ""): DockerCallResult => ({
  exitCode: 0,
  stdout: Buffer.from(stdout),
  stderr: Buffer.alloc(0),
});
const fail = (stderr: string, exitCode = 1): DockerCallResult => ({
  exitCode,
  stdout: Buffer.alloc(0),
  stderr: Buffer.from(stderr),
});

const isIdCheck = (args: string[]) => args.at(-2) === "id" && args.at(-1) === "-u";

/** Scripted `docker` CLI. `reply` answers everything but `info` and the uid check. */
function fakeDocker(
  reply: (args: string[]) => DockerCallResult = () => ok(),
  runtimes = '{"runc":{"path":"runc"}}',
) {
  const calls: Call[] = [];
  const docker: DockerRunner = async (args, options) => {
    calls.push({ args: [...args], options });
    if (args[0] === "info") return ok(runtimes);
    if (args[0] === "exec" && isIdCheck([...args])) return ok("1000\n");
    return reply([...args]);
  };
  return { calls, docker };
}

const quiet = { log: () => {}, warn: () => {} };

const spec = {
  taskId: taskId("Task 42"),
  projectId: projectId("proj-1"),
  level: "container" as const,
};

const baseArgs: CreateArgsInput = {
  name: "rakuen-ws-t-1",
  image: "alpine:3.20",
  user: "yard",
  workdir: "/workspace",
  network: "none",
  pidsLimit: 512,
  labels: {},
  envFromStdin: false,
};

describe("docker workspace argv", () => {
  it("names containers with the rakuen prefix and Docker-safe characters", () => {
    expect(workspaceName("Task 42/build", "abcd1234")).toBe("rakuen-ws-task-42-build-abcd1234");
    expect(workspaceName("///", "abcd1234")).toBe("rakuen-ws-task-abcd1234");
  });

  it("builds a locked-down, socket-free run command that reads env from stdin", () => {
    const argv = createArgs({
      ...baseArgs,
      runtime: "runsc",
      memory: "2g",
      cpus: "1.5",
      labels: { "dev.rakuen.task": "t" },
      envFromStdin: true,
    });
    expect(argv).toEqual([
      "run",
      "-d",
      "--init",
      "--name",
      "rakuen-ws-t-1",
      "--pull",
      "never",
      "--runtime",
      "runsc",
      "--user",
      "yard",
      "--workdir",
      "/workspace",
      "--security-opt",
      "no-new-privileges",
      "--cap-drop",
      "ALL",
      "--cap-add",
      "CHOWN",
      "--network",
      "none",
      "--pids-limit",
      "512",
      "--memory",
      "2g",
      "--cpus",
      "1.5",
      "--label",
      "dev.rakuen.task=t",
      "--env-file",
      "/dev/stdin",
      "--entrypoint",
      "tail",
      "alpine:3.20",
      "-f",
      "/dev/null",
    ]);
    expect(argv.some((arg) => /docker\.sock|privileged/.test(arg))).toBe(false);
    expect(argv).not.toContain("-v");
    expect(argv).not.toContain("--mount");
    expect(createArgs(baseArgs)).not.toContain("--env-file");
  });

  it("refuses image strings that docker would read as flags", () => {
    for (const image of [
      "alpine",
      "alpine:3.20",
      "ghcr.io/trycua/linux:24.04",
      `localhost:5000/a/b@sha256:${"a".repeat(64)}`,
    ]) {
      expect(() => assertImage(image)).not.toThrow();
    }
    for (const image of ["--privileged", "-v/:/host", "", "Alpine", "a b", "alpine:"]) {
      expect(() => createArgs({ ...baseArgs, image })).toThrow(/invalid image/);
    }
  });

  it("refuses host networking, bad limits, root users, and relative workdirs", () => {
    expect(() => createArgs({ ...baseArgs, network: "host" })).toThrow(/network/);
    expect(() => createArgs({ ...baseArgs, network: "container:db" })).toThrow(/network/);
    expect(() => createArgs({ ...baseArgs, pidsLimit: 0 })).toThrow(/pidsLimit/);
    expect(() => createArgs({ ...baseArgs, memory: "--x" })).toThrow(/memory/);
    expect(() => createArgs({ ...baseArgs, cpus: "1; rm" })).toThrow(/cpus/);
    for (const user of [
      "root",
      "0",
      "00",
      "000:0",
      "0:0",
      "root:root",
      "yard:0",
      "1000:00",
      "yard:root",
      "",
      "a b",
      "1:2:3",
    ]) {
      expect(() => createArgs({ ...baseArgs, user })).toThrow(/root/);
    }
    expect(() => assertNonRootUser("1000:1000")).not.toThrow();
    expect(() => assertNonRootUser("yard")).not.toThrow();
    expect(() => createArgs({ ...baseArgs, workdir: "workspace" })).toThrow(/absolute/);
    expect(() => createArgs({ ...baseArgs, name: "postgres" })).toThrow(/not a Docker workspace/);
  });

  it("writes env as an env file and refuses DOCKER_*, outward tokens, and multi-line values", () => {
    expect(envFileContents({ A_B: "hello world", EMPTY: "", EQ: "x=y" }).toString()).toBe(
      "A_B=hello world\nEMPTY=\nEQ=x=y\n",
    );
    expect(envFileContents({ ANTHROPIC_API_KEY: "k" }).toString()).toBe("ANTHROPIC_API_KEY=k\n");
    expect(envFileContents({}).length).toBe(0);
    for (const name of ["DOCKER_HOST", "DOCKER_CONTEXT", "docker_config"]) {
      expect(() => envFileContents({ [name]: "x" })).toThrow(/DOCKER_\*/);
    }
    for (const name of ["GH_TOKEN", "GITHUB_TOKEN", "SLACK_BOT_TOKEN", "LINEAR_API_KEY"]) {
      expect(() => envFileContents({ [name]: "x" })).toThrow(/outward tokens/);
    }
    expect(() => envFileContents({ "A=B": "x" })).toThrow(/env name/);
    expect(() => envFileContents({ A: "one\ntwo" })).toThrow(/newline/);
    expect(() => envFileContents({ A: "one\rtwo" })).toThrow(/newline/);
  });

  it("refuses any argv that mounts the Docker socket or runs privileged", () => {
    const bad = [
      ["run", "-v", "/var/run/docker.sock:/var/run/docker.sock"],
      ["run", "-v/var/run/docker.sock:/s"],
      ["run", "--volume=/run/docker.sock:/s"],
      ["run", "--mount=type=bind,src=/run/docker.sock,dst=/d.sock"],
      ["run", "--mount", "type=bind,src=/var/run/docker.sock,dst=/s"],
      ["run", "--privileged"],
    ];
    for (const argv of bad) expect(() => assertNoDockerSocket(argv)).toThrow(/socket|privileged/);
    expect(() => assertNoDockerSocket(["run", "--label", "note=docker.sock"])).not.toThrow();
  });

  it("reads runtime names, and reports unreadable docker info as undefined", () => {
    expect(parseRuntimes('{"runc":{},"runsc":{"path":"/usr/bin/runsc"}}')).toEqual([
      "runc",
      "runsc",
    ]);
    expect(parseRuntimes("not json")).toBeUndefined();
    expect(parseRuntimes("[]")).toBeUndefined();
  });

  it("runs argv commands directly and strings under sh -c", () => {
    expect(execArgs("rakuen-ws-t-1", "yard", "/workspace", "git", ["status"])).toEqual([
      "exec",
      "-u",
      "yard",
      "-w",
      "/workspace",
      "rakuen-ws-t-1",
      "git",
      "status",
    ]);
    expect(execArgs("rakuen-ws-t-1", "yard", "/workspace", "echo hi && ls").slice(-3)).toEqual([
      "sh",
      "-c",
      "echo hi && ls",
    ]);
    expect(() => execArgs("rakuen-ws-t-1", "00", "/workspace", "id")).toThrow(/root/);
  });

  it("passes file paths as arguments, never inside the script", () => {
    const write = writeFileArgs("rakuen-ws-t-1", "yard", "/workspace", "a b/$(x).txt");
    expect(write.slice(0, 2)).toEqual(["exec", "-i"]);
    expect(write.at(-1)).toBe("a b/$(x).txt");
    expect(write.at(-3)).not.toContain("$(x)");
    expect(readFileArgs("rakuen-ws-t-1", "yard", "/workspace", "-n").slice(-3)).toEqual([
      "cat",
      "--",
      "-n",
    ]);
    expect(() => readFileArgs("rakuen-ws-t-1", "yard", "/workspace", "")).toThrow(/non-empty/);
  });

  it("starts the pty shell in the workdir", () => {
    expect(containerCommand("rakuen-ws-t-1", "1000", "/work")).toEqual(
      expect.arrayContaining(["-w", "/work", "-u", "1000"]),
    );
  });
});

describe("DockerWorkspaceProvider with a scripted docker CLI", () => {
  it("creates a container from the configured image and binds it for the pty", async () => {
    const { calls, docker } = fakeDocker();
    const logs: string[] = [];
    const warnings: string[] = [];
    const provider = new DockerWorkspaceProvider({
      docker,
      image: "alpine:3.20",
      user: "1000:1000",
      log: (message) => logs.push(message),
      warn: (message) => warnings.push(message),
      nameSuffix: () => "abcd1234",
    });
    const workspace = await provider.create({ ...spec, env: { TOKEN_NAME: "value-not-in-argv" } });
    expect(workspace).toEqual({
      id: "rakuen-ws-task-42-abcd1234",
      level: "container",
      cwd: "/workspace",
      taskId: spec.taskId,
    });
    expect(logs).toEqual([]);
    expect(warnings).toEqual([
      "workspace-docker: runtime default, without gVisor (runsc not installed)",
    ]);
    const run = calls.find((call) => call.args[0] === "run");
    expect(run?.args).toContain("alpine:3.20");
    expect(run?.args).not.toContain("--runtime");
    expect(run?.args).toEqual(expect.arrayContaining(["--network", "none", "--cap-drop", "ALL"]));
    expect(run?.args).toContain("dev.rakuen.task=Task 42");
    expect(run?.args).toContain("dev.rakuen.provider=docker");
    expect(run?.args.join(" ")).not.toContain("value-not-in-argv");
    expect(run?.args).toEqual(expect.arrayContaining(["--env-file", "/dev/stdin"]));
    expect(Buffer.from(run?.options?.input ?? []).toString()).toBe(
      "TOKEN_NAME=value-not-in-argv\n",
    );
    expect(Object.keys(run?.options ?? {}).sort()).toEqual(["input", "stdinPipe"]);
    const execs = calls.filter((call) => call.args[0] === "exec");
    expect(execs[0]?.args.slice(0, 4)).toEqual(["exec", "-u", "0", "rakuen-ws-task-42-abcd1234"]);
    expect(isIdCheck(execs[1]?.args ?? [])).toBe(true);

    const spawned: string[][] = [];
    const withSpy = new DockerWorkspaceProvider({
      docker,
      user: "1000:1000",
      spawn: (_file, args) => {
        spawned.push([...args]);
        throw new Error("stop");
      },
    });
    withSpy.bindContainer(spec.taskId, workspace.id);
    await expect(withSpy.openPty(spec.taskId, { cols: 80, rows: 24 })).rejects.toThrow("stop");
    expect(spawned[0]).toEqual(
      expect.arrayContaining(["rakuen-ws-task-42-abcd1234", "1000:1000", "-w", "/workspace"]),
    );
    expect(() => withSpy.bindContainer(spec.taskId, "postgres")).toThrow(/not a Docker workspace/);
  });

  it("defaults to yard-ws-headless and uses runsc when the daemon has it", async () => {
    const { calls, docker } = fakeDocker(() => ok(), '{"runc":{},"runsc":{}}');
    const logs: string[] = [];
    const provider = new DockerWorkspaceProvider({
      docker,
      log: (message) => logs.push(message),
      warn: () => {},
    });
    await provider.create(spec);
    await provider.create({ ...spec, taskId: taskId("other"), image: "custom:1" });
    const runs = calls.filter((call) => call.args[0] === "run").map((call) => call.args);
    expect(runs[0]).toContain("yard-ws-headless");
    expect(runs[0]).toEqual(expect.arrayContaining(["--runtime", "runsc"]));
    expect(runs[1]).toContain("custom:1");
    expect(calls.filter((call) => call.args[0] === "info")).toHaveLength(1);
    expect(logs).toEqual(["workspace-docker: runtime runsc (gVisor found)"]);
  });

  it("warns on unreadable runtimes, and require-runsc refuses to run without gVisor", async () => {
    const warnings: string[] = [];
    const unreadable = new DockerWorkspaceProvider({
      docker: fakeDocker(() => ok(), "garbage").docker,
      log: () => {},
      warn: (message) => warnings.push(message),
    });
    await unreadable.create(spec);
    expect(warnings).toEqual([
      "workspace-docker: runtime default, without gVisor (could not read docker info runtimes)",
    ]);

    for (const runtimes of ['{"runc":{}}', "garbage"]) {
      const { calls, docker } = fakeDocker(() => ok(), runtimes);
      const strict = new DockerWorkspaceProvider({ docker, runtime: "require-runsc", ...quiet });
      await expect(strict.create(spec)).rejects.toThrow(/runsc is required/);
      expect(calls.some((call) => call.args[0] === "run")).toBe(false);
    }
    const { calls, docker } = fakeDocker(() => ok(), '{"runsc":{}}');
    const strict = new DockerWorkspaceProvider({ docker, runtime: "require-runsc", ...quiet });
    await strict.create(spec);
    expect(calls.find((call) => call.args[0] === "run")?.args).toContain("runsc");
  });

  it("refuses a second workspace for the same task", async () => {
    const provider = new DockerWorkspaceProvider({ ...fakeDocker(), ...quiet });
    const first = await provider.create(spec);
    await expect(provider.create(spec)).rejects.toThrow(/already has workspace/);
    await provider.destroy(first.id);
    await expect(provider.create(spec)).resolves.toMatchObject({ taskId: spec.taskId });
  });

  it("refuses a concurrent second create for the same task", async () => {
    const { calls, docker } = fakeDocker();
    const provider = new DockerWorkspaceProvider({ docker, ...quiet });
    const results = await Promise.allSettled([provider.create(spec), provider.create(spec)]);
    expect(results.map((result) => result.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(
      (results.find((result) => result.status === "rejected") as PromiseRejectedResult).reason,
    ).toMatchObject({ message: expect.stringMatching(/being created/) });
    expect(calls.filter((call) => call.args[0] === "run")).toHaveLength(1);
    // The reservation is released whether create succeeds or fails.
    const failing = new DockerWorkspaceProvider({
      docker: fakeDocker((args) => (args[0] === "run" ? fail("boom") : ok())).docker,
      ...quiet,
    });
    await expect(failing.create(spec)).rejects.toThrow(/boom/);
    await expect(failing.create(spec)).rejects.toThrow(/boom/);
  });

  it("rejects desktop workspaces, repo clones, and bad images before calling docker", async () => {
    const { calls, docker } = fakeDocker();
    const provider = new DockerWorkspaceProvider({ docker, ...quiet });
    await expect(provider.create({ ...spec, level: "desktop" })).rejects.toThrow(/headless/);
    await expect(
      provider.create({ ...spec, repoUrl: "https://example.com/r.git" }),
    ).rejects.toThrow(/clone/);
    await expect(provider.create({ ...spec, image: "--privileged" })).rejects.toThrow(
      /invalid image/,
    );
    expect(calls).toHaveLength(0);
    expect(() => new DockerWorkspaceProvider({ image: "-v/:/host" })).toThrow(/invalid image/);
  });

  it("never puts workspace env in the docker client's environment", async () => {
    const { calls, docker } = fakeDocker();
    const provider = new DockerWorkspaceProvider({ docker, ...quiet });
    await expect(
      provider.create({ ...spec, env: { DOCKER_HOST: "tcp://evil:2375" } }),
    ).rejects.toThrow(/DOCKER_\*/);
    expect(calls.filter((call) => call.args[0] === "run")).toHaveLength(0);
    await provider.create({ ...spec, env: { HOME: "/tmp/x", PATH: "/evil" } });
    const run = calls.find((call) => call.args[0] === "run");
    expect(run?.options).not.toHaveProperty("env");
    expect(Buffer.from(run?.options?.input ?? []).toString()).toBe("HOME=/tmp/x\nPATH=/evil\n");
    for (const call of calls.filter((entry) => entry.args[0] !== "run")) {
      expect(call.options?.input).toBeUndefined();
    }
  });

  it("removes a container that docker run created but could not start", async () => {
    const { calls, docker } = fakeDocker((args) =>
      args[0] === "run"
        ? fail("Error response from daemon: unable to find user yard: no matching entries", 125)
        : ok(),
    );
    const provider = new DockerWorkspaceProvider({ docker, ...quiet, nameSuffix: () => "x2" });
    await expect(provider.create(spec)).rejects.toThrow(/unable to find user yard/);
    expect(calls.at(-1)?.args).toEqual(["rm", "-f", "-v", "rakuen-ws-task-42-x2"]);
  });

  it("leaves a container alone when docker run failed on a name conflict", async () => {
    const { calls, docker } = fakeDocker((args) =>
      args[0] === "run"
        ? fail('Conflict. The container name "/rakuen-ws-task-42-x3" is already in use', 125)
        : ok(),
    );
    const provider = new DockerWorkspaceProvider({ docker, ...quiet, nameSuffix: () => "x3" });
    await expect(provider.create(spec)).rejects.toThrow(/already in use/);
    expect(calls.some((call) => call.args[0] === "rm")).toBe(false);
  });

  it("removes the container when workdir setup fails", async () => {
    const { calls, docker } = fakeDocker((args) =>
      args[0] === "exec" ? fail("chown: unknown user yard") : ok(),
    );
    const provider = new DockerWorkspaceProvider({ docker, ...quiet, nameSuffix: () => "x1" });
    await expect(provider.create(spec)).rejects.toThrow(/unknown user yard/);
    expect(calls.at(-1)?.args).toEqual(["rm", "-f", "-v", "rakuen-ws-task-42-x1"]);
  });

  it("removes the container when the user turns out to be uid 0 in the image", async () => {
    const calls: string[][] = [];
    const docker: DockerRunner = async (args) => {
      calls.push([...args]);
      if (args[0] === "info") return ok("{}");
      if (isIdCheck([...args])) return ok("0\n");
      return ok();
    };
    const provider = new DockerWorkspaceProvider({ docker, ...quiet, nameSuffix: () => "x4" });
    await expect(provider.create(spec)).rejects.toThrow(/uid 0/);
    expect(calls.at(-1)).toEqual(["rm", "-f", "-v", "rakuen-ws-task-42-x4"]);
  });

  it("surfaces docker errors with the CLI's message", async () => {
    const { docker } = fakeDocker((args) =>
      args[0] === "run" ? fail("No such image: yard-ws-headless:latest", 125) : ok(),
    );
    const provider = new DockerWorkspaceProvider({ docker, ...quiet });
    const error = await provider.create(spec).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(DockerCommandError);
    expect((error as DockerCommandError).exitCode).toBe(125);
    expect((error as Error).message).toMatch(/No such image/);
  });

  it("execs, writes, reads, and destroys through docker exec as the workspace user", async () => {
    const { calls, docker } = fakeDocker((args) => {
      if (args.includes("cat")) return ok("hello\n");
      if (args.includes("false")) return { ...fail("", 1), stdout: Buffer.from("partial") };
      return ok();
    });
    const provider = new DockerWorkspaceProvider({ docker, ...quiet, nameSuffix: () => "x" });
    const { id } = await provider.create(spec);

    await expect(provider.exec(id, "false", [])).resolves.toEqual({
      exitCode: 1,
      stdout: "partial",
      stderr: "",
    });
    expect(calls.at(-1)?.options?.maxOutputBytes).toBe(16 * 1024 * 1024);

    const bytes = new Uint8Array([0, 1, 2, 255]);
    await provider.writeFile(id, "out/data.bin", bytes);
    const write = calls.at(-1);
    expect(write?.options?.input).toBe(bytes);
    expect(write?.args).toEqual(expect.arrayContaining(["-u", "yard", "out/data.bin"]));

    expect(Buffer.from(await provider.readFile(id, "notes.txt")).toString()).toBe("hello\n");

    await provider.destroy(id);
    expect(calls.at(-1)?.args).toEqual(["rm", "-f", "-v", "rakuen-ws-task-42-x"]);
    await expect(provider.exec(id, "id")).rejects.toThrow(/unknown workspace/);
  });

  it("acts only on workspaces it created or adopted", async () => {
    const { calls, docker } = fakeDocker((args) => {
      if (args[0] !== "inspect") return ok();
      if (args.at(-1) === "rakuen-ws-mine-1") {
        return ok(
          JSON.stringify({
            "dev.rakuen.provider": "docker",
            "dev.rakuen.task": "mine",
            "dev.rakuen.project": "proj-1",
          }),
        );
      }
      return ok("null");
    });
    const provider = new DockerWorkspaceProvider({ docker, ...quiet });
    const stranger = workspaceId("rakuen-ws-someone-else");
    await expect(provider.exec(stranger, "id")).rejects.toThrow(/unknown workspace/);
    await expect(provider.readFile(stranger, "a")).rejects.toThrow(/unknown workspace/);
    await expect(provider.writeFile(stranger, "a", new Uint8Array())).rejects.toThrow(
      /unknown workspace/,
    );
    await provider.destroy(stranger);
    expect(calls.some((call) => call.args[0] === "rm")).toBe(false);
    await expect(provider.exec(workspaceId("postgres"), "id")).rejects.toThrow(
      /not a Docker workspace/,
    );

    const project = projectId("proj-1");
    await expect(provider.adopt(stranger, project)).rejects.toThrow(
      /not a Docker workspace made by/,
    );
    await expect(
      provider.adopt(workspaceId("rakuen-ws-mine-1"), projectId("proj-2")),
    ).rejects.toThrow(/belongs to project proj-1/);
    const adopted = await provider.adopt(workspaceId("rakuen-ws-mine-1"), project);
    expect(adopted.taskId).toBe("mine");
    await expect(provider.exec(adopted.id, "id")).resolves.toMatchObject({ exitCode: 0 });
    await expect(
      provider.adopt(workspaceId("rakuen-ws-mine-1"), projectId("proj-2")),
    ).rejects.toThrow(/belongs to project proj-1/);
  });

  it("does not let adopt replace a task's live workspace", async () => {
    const { docker } = fakeDocker((args) =>
      args[0] === "inspect"
        ? ok(
            JSON.stringify({
              "dev.rakuen.provider": "docker",
              "dev.rakuen.task": "Task 42",
              "dev.rakuen.project": "proj-1",
            }),
          )
        : ok(),
    );
    const provider = new DockerWorkspaceProvider({ docker, ...quiet, nameSuffix: () => "live" });
    const live = await provider.create(spec);
    await expect(
      provider.adopt(workspaceId("rakuen-ws-task-42-old"), spec.projectId),
    ).rejects.toThrow(/already has a workspace/);
    await provider.destroy(live.id);
    await expect(
      provider.adopt(workspaceId("rakuen-ws-task-42-old"), spec.projectId),
    ).resolves.toMatchObject({ taskId: "Task 42" });
  });

  it("treats a container that is already gone as destroyed", async () => {
    const { docker } = fakeDocker((args) =>
      args[0] === "rm" ? fail("Error response from daemon: No such container: x") : ok(),
    );
    const provider = new DockerWorkspaceProvider({ docker, ...quiet });
    const { id } = await provider.create(spec);
    await expect(provider.destroy(id)).resolves.toBeUndefined();
  });

  it("throws a read error instead of returning empty bytes", async () => {
    const { docker } = fakeDocker((args) =>
      args.includes("cat")
        ? fail("cat: can't open 'missing.txt': No such file or directory")
        : ok(),
    );
    const provider = new DockerWorkspaceProvider({ docker, ...quiet });
    const { id } = await provider.create(spec);
    await expect(provider.readFile(id, "missing.txt")).rejects.toThrow(/No such file/);
  });

  it("leaves snapshot, screenshot, and record unimplemented", async () => {
    const provider = new DockerWorkspaceProvider({ ...fakeDocker(), ...quiet });
    const id = workspaceId("rakuen-ws-t-1");
    await expect(provider.screenshot(id, "home")).rejects.toBeInstanceOf(NotImplementedError);
    await expect(provider.record(id, "start", "flow")).rejects.toBeInstanceOf(NotImplementedError);
    await expect(provider.snapshot(id)).rejects.toBeInstanceOf(NotImplementedError);
  });

  it("refuses a root workspace user at construction", () => {
    for (const user of ["root", "0:0", "00"]) {
      expect(() => new DockerWorkspaceProvider({ user })).toThrow(/root/);
    }
  });
});

describe("createDockerRunner", () => {
  it("stops a call whose output passes the cap", async () => {
    // `sh` stands in for `docker`: the runner only spawns a binary with argv.
    const run = createDockerRunner("sh");
    await expect(
      run(["-c", "head -c 100000 /dev/zero"], { maxOutputBytes: 1024 }),
    ).rejects.toBeInstanceOf(DockerOutputLimitError);
    const small = await run(["-c", "printf hi"], { maxOutputBytes: 1024 });
    expect(small.stdout.toString()).toBe("hi");
  });

  it("gives the binary a real pipe when asked, so /dev/stdin can be opened", async () => {
    const run = createDockerRunner("sh");
    const result = await run(["-c", "cat /dev/stdin"], {
      input: Buffer.from("A=1\n"),
      stdinPipe: true,
    });
    expect(result.stdout.toString()).toBe("A=1\n");
  });

  it("runs each call in its own process group, so a terminal Ctrl-C does not reach it", async () => {
    // The shell leads its own group when spawned detached: its pid is its pgid.
    const run = createDockerRunner("sh");
    const result = await run(["-c", 'echo "$$ $(ps -o pgid= -p $$)"']);
    const [pid, group] = result.stdout.toString().trim().split(/\s+/).map(Number);
    expect(pid).toBeGreaterThan(0);
    expect(group).toBe(pid);
  });
});

describe("DockerWorkspaceProvider owner label and forced cleanup", () => {
  it("labels each container with its owner, host:pid by default", async () => {
    const { calls, docker } = fakeDocker();
    await new DockerWorkspaceProvider({ docker, ...quiet }).create(spec);
    const run = calls.find((call) => call.args[0] === "run");
    expect(run?.args.join(" ")).toMatch(/--label dev\.rakuen\.owner=[^ ]+:\d+/);
    expect(run?.args).toContain(`dev.rakuen.owner=${hostname()}:${process.pid}`);

    const named = fakeDocker();
    await new DockerWorkspaceProvider({ docker: named.docker, owner: "box:7", ...quiet }).create(
      spec,
    );
    expect(named.calls.find((call) => call.args[0] === "run")?.args).toContain(
      "dev.rakuen.owner=box:7",
    );
  });

  it("forceCleanupSync removes a container whose create is still in flight", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { docker } = fakeDocker();
    const removed: string[][] = [];
    const provider = new DockerWorkspaceProvider({
      docker: async (args, options) => {
        if (args[0] === "run") await gate;
        return docker(args, options);
      },
      dockerSync: (args) => removed.push([...args]),
      nameSuffix: () => "abcd1234",
      ...quiet,
    });
    const creating = provider.create(spec);
    await vi.waitFor(() => expect(provider.liveWorkspaceNames()).toHaveLength(1));
    const [name] = provider.liveWorkspaceNames();
    expect(provider.forceCleanupSync(1_000)).toEqual([name]);
    expect(removed).toEqual([["rm", "-f", "-v", name]]);
    release();
    await creating.catch(() => undefined);
  });

  it("forceCleanupSync is a no-op once everything is removed, and never throws", async () => {
    const { docker } = fakeDocker();
    const provider = new DockerWorkspaceProvider({
      docker,
      dockerSync: () => {
        throw new Error("daemon gone");
      },
      ...quiet,
    });
    const ws = await provider.create(spec);
    expect(provider.forceCleanupSync()).toEqual([ws.id]);
    expect(provider.forceCleanupSync()).toEqual([]);
    await provider.destroy(ws.id);
  });
});
