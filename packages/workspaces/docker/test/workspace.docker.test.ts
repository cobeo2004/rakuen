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
  const provider = new DockerWorkspaceProvider({ image, user, log: (line) => logs.push(line) });
  let workspace: Workspace | undefined;

  afterAll(async () => {
    if (workspace) await provider.destroy(workspace.id);
  });

  it("creates a non-root container with no Docker socket and logs the runtime", async () => {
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
      "{{json .Mounts}} {{.HostConfig.Runtime}} {{.Config.User}}",
      workspace.id,
    ]);
    const [mounts, runtime, configuredUser] = inspect.stdout.toString().trim().split(" ");
    expect(mounts).not.toMatch(/docker\.sock/);
    expect(runtime).toBe(/runtime runsc /.test(logs[0] ?? "") ? "runsc" : "runc");
    expect(configuredUser).toBe(user);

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
