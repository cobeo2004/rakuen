import { projectId, taskId, type Workspace } from "@rakuen/core";
import { afterAll, describe, expect, it } from "vitest";
import { createDockerRunner } from "../src/docker-cli.ts";
import { DockerWorkspaceProvider } from "../src/index.ts";

/**
 * Runs against a real Docker daemon when `TEST_DOCKER_IMAGE` names an image
 * that is already pulled (for example `alpine:3.20`). Skipped otherwise, so
 * CI stays offline. The image needs `sh`, `cat`, `mkdir`, `chown`, and `tail`.
 */
const image = process.env.TEST_DOCKER_IMAGE;
const user = process.env.TEST_DOCKER_USER ?? "1000:1000";

describe.skipIf(!image)("DockerWorkspaceProvider against a Docker daemon", () => {
  const docker = createDockerRunner();
  const logs: string[] = [];
  const provider = new DockerWorkspaceProvider({
    image,
    user,
    log: (line) => logs.push(line),
    warn: (line) => logs.push(line),
  });
  let workspace: Workspace | undefined;

  afterAll(async () => {
    if (workspace) await provider.destroy(workspace.id);
  });

  it("creates a locked-down, non-root container with no Docker socket", async () => {
    workspace = await provider.create({
      taskId: taskId("docker-it"),
      projectId: projectId("proj-it"),
      level: "container",
      env: { RAKUEN_IT: "from-env" },
    });
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatch(/^workspace-docker: runtime (runsc|default)/);

    const inspect = await docker([
      "inspect",
      "--format",
      "{{json .Mounts}} {{.HostConfig.Runtime}} {{.Config.User}} {{.HostConfig.NetworkMode}} {{json .HostConfig.CapDrop}} {{.HostConfig.PidsLimit}} {{.HostConfig.Privileged}}",
      workspace.id,
    ]);
    const [mounts, runtime, configuredUser, network, capDrop, pids, privileged] = inspect.stdout
      .toString()
      .trim()
      .split(" ");
    expect(mounts).toBe("[]");
    expect(runtime).toBe(/runtime runsc /.test(logs[0] ?? "") ? "runsc" : "runc");
    expect(configuredUser).toBe(user);
    expect(network).toBe("none");
    expect(capDrop).toBe('["ALL"]');
    expect(pids).toBe("512");
    expect(privileged).toBe("false");

    const socket = await provider.exec(workspace.id, "test -e /var/run/docker.sock");
    expect(socket.exitCode).not.toBe(0);

    const id = await provider.exec(workspace.id, "id", ["-u"]);
    expect(id.exitCode).toBe(0);
    expect(id.stdout.trim()).not.toBe("0");

    const env = await provider.exec(workspace.id, 'printf %s "$RAKUEN_IT"');
    expect(env.stdout).toBe("from-env");
  });

  it("execs a command and reports its exit code and output", async () => {
    if (!workspace) throw new Error("create failed");
    await expect(provider.exec(workspace.id, "pwd", [])).resolves.toEqual({
      exitCode: 0,
      stdout: "/workspace\n",
      stderr: "",
    });
    const failing = await provider.exec(workspace.id, "echo oops >&2; exit 3");
    expect(failing).toEqual({ exitCode: 3, stdout: "", stderr: "oops\n" });
  });

  it("writes and reads a file byte for byte", async () => {
    if (!workspace) throw new Error("create failed");
    const bytes = new Uint8Array(256).map((_, index) => index);
    await provider.writeFile(workspace.id, "nested/dir/data.bin", bytes);
    expect(Array.from(await provider.readFile(workspace.id, "nested/dir/data.bin"))).toEqual(
      Array.from(bytes),
    );
    const absolute = "/workspace/notes with spaces.txt";
    await provider.writeFile(workspace.id, absolute, new TextEncoder().encode("hello\n"));
    expect(new TextDecoder().decode(await provider.readFile(workspace.id, absolute))).toBe(
      "hello\n",
    );
    await expect(provider.readFile(workspace.id, "missing.txt")).rejects.toThrow(/missing\.txt/);
  });

  it("opens the task's pty in the created container as the workspace user", async () => {
    if (!workspace) throw new Error("create failed");
    const session = await provider.openPty(workspace.taskId, { cols: 80, rows: 24 });
    const output: string[] = [];
    session.onData((chunk) => output.push(chunk));
    session.write("id -u; echo pty-$((40 + 2))\r");
    await expect.poll(() => output.join(""), { timeout: 5000 }).toContain("pty-42");
    expect(output.join("")).not.toMatch(/^0\r?$/m);
    session.close();
  });

  it("leaves no container behind when the container cannot start", async () => {
    const broken = new DockerWorkspaceProvider({
      image,
      user: "rakuen-no-such-user",
      log: () => {},
      warn: () => {},
    });
    await expect(
      broken.create({
        taskId: taskId("docker-it-leak"),
        projectId: projectId("proj-it"),
        level: "container",
      }),
    ).rejects.toThrow(/rakuen-no-such-user/);
    const left = await docker([
      "ps",
      "-a",
      "--filter",
      "label=dev.rakuen.task=docker-it-leak",
      "-q",
    ]);
    expect(left.stdout.toString().trim()).toBe("");
  });

  it("keeps workspace env out of the docker client", async () => {
    const probe = new DockerWorkspaceProvider({ image, user, log: () => {}, warn: () => {} });
    const ws = await probe.create({
      taskId: taskId("docker-it-env"),
      projectId: projectId("proj-it"),
      level: "container",
      env: { HOME: "/nonexistent-client-home", SPACED: " lead and trail " },
    });
    try {
      const env = await probe.exec(ws.id, 'printf "[%s][%s]" "$HOME" "$SPACED"');
      expect(env.stdout).toBe("[/nonexistent-client-home][ lead and trail ]");
    } finally {
      await probe.destroy(ws.id);
    }
  });

  it("streams a program's output through spawnExec, with env over stdin", async () => {
    if (!workspace) throw new Error("create failed");
    const run = provider.spawnExec(
      workspace.id,
      "sh",
      ["-c", 'for i in 1 2 3; do echo "line $i $RAKUEN_STREAM"; done; id -u >&2; exit 5'],
      { env: { RAKUEN_STREAM: "with spaces" } },
    );
    const lines: string[] = [];
    for await (const chunk of run.stdout) lines.push(chunk.toString("utf8"));
    const stderr: string[] = [];
    for await (const chunk of run.stderr) stderr.push(chunk.toString("utf8"));
    expect(lines.join("")).toBe("line 1 with spaces\nline 2 with spaces\nline 3 with spaces\n");
    expect(stderr.join("").trim()).not.toBe("0");
    await expect(run.exited).resolves.toEqual({ code: 5, signal: null });
  });

  it("kill stops a long spawnExec", async () => {
    if (!workspace) throw new Error("create failed");
    const run = provider.spawnExec(workspace.id, "sleep", ["30"], { env: { A: "1" } });
    await new Promise((resolve) => setTimeout(resolve, 300));
    const started = Date.now();
    run.kill();
    const exit = await run.exited;
    expect(Date.now() - started).toBeLessThan(5000);
    expect(exit.code === null || exit.code !== 0).toBe(true);
  });

  it("destroys the container, and a second destroy is a no-op", async () => {
    if (!workspace) throw new Error("create failed");
    const { id } = workspace;
    await provider.destroy(id);
    workspace = undefined;
    const after = await docker(["inspect", id]);
    expect(after.exitCode).not.toBe(0);
    await expect(provider.destroy(id)).resolves.toBeUndefined();
  });
});
