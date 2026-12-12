import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { taskId } from "@rakuen/core";
import { describe, expect, it } from "vitest";
import { assertNonRootUser, containerCommand, DOCKER_PTY_USER } from "../src/docker-exec.ts";
import { DockerWorkspaceProvider } from "../src/index.ts";
import { MemoryPty } from "../src/memory-pty.ts";
import { encodeInput, FrameDecoder } from "../src/pty-frames.ts";

const bridge = path.join(path.dirname(fileURLToPath(import.meta.url)), "../bin/pty-bridge.py");

describe("docker pty", () => {
  it("execs the shell as a non-root user", () => {
    expect(containerCommand("task-1")).toEqual([
      "docker",
      "exec",
      "-i",
      "-t",
      "-u",
      DOCKER_PTY_USER,
      "-w",
      "/workspace",
      "-e",
      "TERM=xterm-256color",
      "task-1",
      "sh",
    ]);
    expect(() => assertNonRootUser("root")).toThrow(/root/);
    expect(() => assertNonRootUser("0")).toThrow(/root/);
    expect(() => containerCommand("task-1", "root")).toThrow(/root/);
  });

  it("falls back to an in-process pty when no container is bound", async () => {
    const provider = new DockerWorkspaceProvider({ fallback: "memory" });
    const session = await provider.openPty(taskId("task-1"), { cols: 80, rows: 24 });
    expect(session).toBeInstanceOf(MemoryPty);
    const output: string[] = [];
    session.onData((chunk) => output.push(chunk));
    expect(session.write("pwd")).toBe(true);
    expect(output).toEqual(["pwd"]);
    session.resize({ cols: 100, rows: 40 });
    expect(session.size).toEqual({ cols: 100, rows: 40 });
    session.close();
  });

  it("holds output once the watermark is reached and releases it on resume", () => {
    const session = new MemoryPty({ cols: 80, rows: 24 }, 4);
    const output: string[] = [];
    session.onData((chunk) => output.push(chunk));
    expect(session.write("hello")).toBe(false);
    expect(output).toEqual([]);
    session.resume();
    expect(output).toEqual(["hello"]);
  });

  it("round-trips a command through the host pty bridge", async () => {
    const child = spawn("python3", [bridge, "cat"], { stdio: ["pipe", "pipe", "pipe"] });
    const decoder = new FrameDecoder();
    let received = "";
    child.stdout?.on("data", (chunk: Buffer) => {
      for (const text of decoder.push(chunk)) received += text;
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    child.stdin?.write(encodeInput("hello\n"));
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`no echo: ${received}`)), 2000);
      const poll = setInterval(() => {
        if (received.includes("hello")) {
          clearTimeout(timer);
          clearInterval(poll);
          resolve(undefined);
        }
      }, 20);
    });
    child.kill();
    expect(received).toContain("hello");
  });
});
