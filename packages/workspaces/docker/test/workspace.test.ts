import { NotImplementedError, projectId, taskId, workspaceId } from "@rakuen/core";
import { describe, expect, it } from "vitest";
import type { DockerCallOptions, DockerCallResult, DockerRunner } from "../src/docker-cli.ts";
import { DockerCommandError, DockerWorkspaceProvider } from "../src/index.ts";
import {
  assertNoDockerSocket,
  createArgs,
  execArgs,
  pickRuntime,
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

/** Scripted `docker` CLI. `reply` picks the answer from the subcommand. */
function fakeDocker(reply: (args: string[]) => DockerCallResult = () => ok()) {
  const calls: Call[] = [];
  const docker: DockerRunner = async (args, options) => {
    calls.push({ args: [...args], options });
    if (args[0] === "info") return ok('{"runc":{"path":"runc"}}');
    return reply([...args]);
  };
  return { calls, docker };
}

const spec = {
  taskId: taskId("Task 42"),
  projectId: projectId("proj-1"),
  level: "container" as const,
};

describe("docker workspace argv", () => {
  it("names containers with the rakuen prefix and Docker-safe characters", () => {
    expect(workspaceName("Task 42/build", "abcd1234")).toBe("rakuen-ws-task-42-build-abcd1234");
    expect(workspaceName("///", "abcd1234")).toBe("rakuen-ws-task-abcd1234");
  });

  it("builds a non-root, socket-free run command with env names only", () => {
    const argv = createArgs({
      name: "rakuen-ws-t-1",
      image: "alpine:3.20",
      user: "yard",
      workdir: "/workspace",
      runtime: "runsc",
      labels: { "dev.rakuen.task": "t" },
      envNames: ["ANTHROPIC_API_KEY"],
    });
    expect(argv).toEqual([
      "run",
      "-d",
      "--init",
      "--name",
      "rakuen-ws-t-1",
      "--runtime",
      "runsc",
      "--user",
      "yard",
      "--workdir",
      "/workspace",
      "--security-opt",
      "no-new-privileges",
      "--label",
      "dev.rakuen.task=t",
      "-e",
      "ANTHROPIC_API_KEY",
      "alpine:3.20",
      "tail",
      "-f",
      "/dev/null",
    ]);
    expect(argv.some((arg) => /docker\.sock/.test(arg))).toBe(false);
    expect(argv).not.toContain("-v");
    expect(argv).not.toContain("--mount");
  });

  it("rejects root users, bad env names, and relative workdirs", () => {
    const base = {
      name: "rakuen-ws-t-1",
      image: "alpine",
      user: "yard",
      workdir: "/workspace",
      labels: {},
      envNames: [],
    };
    for (const user of ["root", "0", "0:0", "root:root", ""]) {
      expect(() => createArgs({ ...base, user })).toThrow(/root/);
    }
    expect(() => createArgs({ ...base, envNames: ["A=B"] })).toThrow(/env name/);
    expect(() => createArgs({ ...base, workdir: "workspace" })).toThrow(/absolute/);
    expect(() => createArgs({ ...base, name: "postgres" })).toThrow(/not a Docker workspace/);
  });

  it("refuses any argv that mounts the Docker socket", () => {
    expect(() =>
      assertNoDockerSocket(["run", "-v", "/var/run/docker.sock:/var/run/docker.sock"]),
    ).toThrow(/Docker socket/);
    expect(() =>
      assertNoDockerSocket(["run", "--mount=type=bind,src=/run/docker.sock,dst=/d.sock"]),
    ).toThrow(/Docker socket/);
    expect(() => assertNoDockerSocket(["run", "--label", "note=docker.sock"])).not.toThrow();
  });

  it("picks runsc only when the daemon lists it", () => {
    expect(pickRuntime('{"runc":{},"runsc":{"path":"/usr/bin/runsc"}}')).toBe("runsc");
    expect(pickRuntime('{"runc":{},"io.containerd.runc.v2":{}}')).toBeUndefined();
    expect(pickRuntime("not json")).toBeUndefined();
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
    expect(execArgs("rakuen-ws-t-1", "yard", "/workspace", "echo hi && ls")).toEqual([
      "exec",
      "-u",
      "yard",
      "-w",
      "/workspace",
      "rakuen-ws-t-1",
      "sh",
      "-c",
      "echo hi && ls",
    ]);
    expect(() => execArgs("rakuen-ws-t-1", "root", "/workspace", "id")).toThrow(/root/);
  });

  it("passes file paths as arguments, never inside the script", () => {
    const write = writeFileArgs("rakuen-ws-t-1", "yard", "/workspace", "a b/$(x).txt");
    expect(write.slice(0, 2)).toEqual(["exec", "-i"]);
    expect(write.at(-1)).toBe("a b/$(x).txt");
    expect(write.at(-3)).not.toContain("$(x)");
    expect(readFileArgs("rakuen-ws-t-1", "yard", "/workspace", "-n")).toEqual([
      "exec",
      "-u",
      "yard",
      "-w",
      "/workspace",
      "rakuen-ws-t-1",
      "cat",
      "--",
      "-n",
    ]);
    expect(() => readFileArgs("rakuen-ws-t-1", "yard", "/workspace", "")).toThrow(/non-empty/);
  });
});

describe("DockerWorkspaceProvider with a scripted docker CLI", () => {
  it("creates a container from the configured image and binds it for the pty", async () => {
    const { calls, docker } = fakeDocker();
    const logs: string[] = [];
    const provider = new DockerWorkspaceProvider({
      docker,
      image: "alpine:3.20",
      user: "1000:1000",
      log: (message) => logs.push(message),
      nameSuffix: () => "abcd1234",
    });
    const workspace = await provider.create({ ...spec, env: { TOKEN_NAME: "value-not-in-argv" } });
    expect(workspace).toEqual({
      id: "rakuen-ws-task-42-abcd1234",
      level: "container",
      cwd: "/workspace",
      taskId: spec.taskId,
    });
    expect(logs).toEqual(["workspace-docker: runtime default (runsc not installed)"]);
    const run = calls.find((call) => call.args[0] === "run");
    expect(run?.args).toContain("alpine:3.20");
    expect(run?.args).not.toContain("--runtime");
    expect(run?.args).toContain("dev.rakuen.task=Task 42");
    expect(run?.args.join(" ")).not.toContain("value-not-in-argv");
    expect(run?.options?.env).toEqual({ TOKEN_NAME: "value-not-in-argv" });
    const prepare = calls.find((call) => call.args[0] === "exec");
    expect(prepare?.args.slice(0, 4)).toEqual(["exec", "-u", "0", "rakuen-ws-task-42-abcd1234"]);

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
    expect(spawned[0]).toContain("rakuen-ws-task-42-abcd1234");
    expect(spawned[0]).toContain("1000:1000");
  });

  it("defaults to yard-ws-headless and uses runsc when the daemon has it", async () => {
    const calls: string[][] = [];
    const logs: string[] = [];
    const provider = new DockerWorkspaceProvider({
      log: (message) => logs.push(message),
      docker: async (args) => {
        calls.push([...args]);
        return args[0] === "info" ? ok('{"runc":{},"runsc":{}}') : ok();
      },
    });
    await provider.create(spec);
    await provider.create({ ...spec, image: "custom:1" });
    const runs = calls.filter((args) => args[0] === "run");
    expect(runs[0]).toContain("yard-ws-headless");
    expect(runs[0]).toEqual(expect.arrayContaining(["--runtime", "runsc"]));
    expect(runs[1]).toContain("custom:1");
    expect(calls.filter((args) => args[0] === "info")).toHaveLength(1);
    expect(logs).toEqual(["workspace-docker: runtime runsc (gVisor found)"]);
  });

  it("rejects desktop workspaces and repo clones, which this provider does not do", async () => {
    const provider = new DockerWorkspaceProvider(fakeDocker());
    await expect(provider.create({ ...spec, level: "desktop" })).rejects.toThrow(/headless/);
    await expect(
      provider.create({ ...spec, repoUrl: "https://example.com/r.git" }),
    ).rejects.toThrow(/clone/);
  });

  it("removes the container when workdir setup fails", async () => {
    const { calls, docker } = fakeDocker((args) =>
      args[0] === "exec" ? fail("chown: unknown user yard") : ok(),
    );
    const provider = new DockerWorkspaceProvider({ docker, log: () => {}, nameSuffix: () => "x1" });
    await expect(provider.create(spec)).rejects.toThrow(/unknown user yard/);
    expect(calls.at(-1)?.args).toEqual(["rm", "-f", "-v", "rakuen-ws-task-42-x1"]);
  });

  it("surfaces docker errors with the CLI's message", async () => {
    const { docker } = fakeDocker((args) =>
      args[0] === "run"
        ? fail("Unable to find image 'yard-ws-headless:latest' locally", 125)
        : ok(),
    );
    const provider = new DockerWorkspaceProvider({ docker, log: () => {} });
    const error = await provider.create(spec).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(DockerCommandError);
    expect((error as DockerCommandError).exitCode).toBe(125);
    expect((error as Error).message).toMatch(/Unable to find image/);
  });

  it("execs, writes, reads, and destroys through docker exec as the workspace user", async () => {
    const { calls, docker } = fakeDocker((args) => {
      if (args.includes("cat")) return ok("hello\n");
      if (args.includes("false")) return { ...fail("", 1), stdout: Buffer.from("partial") };
      return ok();
    });
    const provider = new DockerWorkspaceProvider({ docker });
    const id = workspaceId("rakuen-ws-task-1-x");

    await expect(provider.exec(id, "false", [])).resolves.toEqual({
      exitCode: 1,
      stdout: "partial",
      stderr: "",
    });

    const bytes = new Uint8Array([0, 1, 2, 255]);
    await provider.writeFile(id, "out/data.bin", bytes);
    const write = calls.at(-1);
    expect(write?.options?.input).toBe(bytes);
    expect(write?.args).toEqual(expect.arrayContaining(["-u", "yard", "out/data.bin"]));

    expect(Buffer.from(await provider.readFile(id, "notes.txt")).toString()).toBe("hello\n");

    await provider.destroy(id);
    expect(calls.at(-1)?.args).toEqual(["rm", "-f", "-v", "rakuen-ws-task-1-x"]);
  });

  it("treats an already-removed container as destroyed and refuses other containers", async () => {
    const provider = new DockerWorkspaceProvider(
      fakeDocker(() => fail("Error response from daemon: No such container: rakuen-ws-gone")),
    );
    await expect(provider.destroy(workspaceId("rakuen-ws-gone"))).resolves.toBeUndefined();
    await expect(provider.exec(workspaceId("postgres"), "id")).rejects.toThrow(
      /not a Docker workspace/,
    );
    await expect(provider.destroy(workspaceId("yard-postgres-1"))).rejects.toThrow(
      /not a Docker workspace/,
    );
  });

  it("throws a read error instead of returning empty bytes", async () => {
    const provider = new DockerWorkspaceProvider(
      fakeDocker(() => fail("cat: can't open 'missing.txt': No such file or directory")),
    );
    await expect(provider.readFile(workspaceId("rakuen-ws-t-1"), "missing.txt")).rejects.toThrow(
      /No such file/,
    );
  });

  it("leaves snapshot, screenshot, and record unimplemented", async () => {
    const provider = new DockerWorkspaceProvider(fakeDocker());
    const id = workspaceId("rakuen-ws-t-1");
    await expect(provider.screenshot(id, "home")).rejects.toBeInstanceOf(NotImplementedError);
    await expect(provider.record(id, "start", "flow")).rejects.toBeInstanceOf(NotImplementedError);
    await expect(provider.snapshot(id)).rejects.toBeInstanceOf(NotImplementedError);
  });

  it("refuses a root workspace user at construction", () => {
    expect(() => new DockerWorkspaceProvider({ user: "root" })).toThrow(/root/);
    expect(() => new DockerWorkspaceProvider({ user: "0:0" })).toThrow(/root/);
  });
});
