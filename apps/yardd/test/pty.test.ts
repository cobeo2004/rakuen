import type { AddressInfo } from "node:net";
import { serve } from "@hono/node-server";
import {
  type PtySession,
  type PtySize,
  type TaskId,
  UnimplementedWorkspaceProvider,
} from "@rakuen/core";
import { MemoryPty } from "@rakuen/workspace-docker";
import { afterEach, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import { createApp } from "../src/app.ts";
import { PtyHub } from "../src/pty-hub.ts";
import { attachPtyServer } from "../src/pty-server.ts";

class FakeWorkspace extends UnimplementedWorkspaceProvider {
  readonly id = "fake";
  session: MemoryPty | null = null;

  override async openPty(_taskId: TaskId, size: PtySize): Promise<PtySession> {
    this.session = new MemoryPty(size, 8);
    return this.session;
  }
}

function waitFor(socket: WebSocket, type: string): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timed out waiting for ${type}`)), 2000);
    const onMessage = (raw: unknown) => {
      const message = JSON.parse(String(raw)) as Record<string, unknown>;
      if (message.type === type) {
        clearTimeout(timer);
        socket.off("message", onMessage);
        resolve(message);
      }
    };
    socket.on("message", onMessage);
  });
}

describe("pty hub", () => {
  it("rejects viewer input and still streams output to them", async () => {
    const workspace = new FakeWorkspace();
    const hub = new PtyHub(workspace);
    const owner = await hub.attach(
      "task-1" as TaskId,
      { role: "owner", userId: "simon" },
      { cols: 80, rows: 24 },
    );
    const viewer = await hub.attach(
      "task-1" as TaskId,
      { role: "viewer", userId: "guest" },
      { cols: 80, rows: 24 },
    );
    const seen: string[] = [];
    viewer.subscribe((event) => {
      if (event.type === "output") seen.push(event.data);
    });
    expect(viewer.mode).toBe("read-only");
    expect(viewer.sendInput("rm -rf")).toEqual({ ok: false, reason: "read-only" });
    expect(owner.sendInput("echo hi")).toEqual({ ok: true, flowing: true });
    expect(seen.join("")).toContain("echo hi");
    expect(seen.join("")).not.toContain("rm -rf");
    expect(hub.audits.find((row) => row.userId === "guest")?.accepted).toBe(false);
    expect(hub.audits.find((row) => row.userId === "simon")).toMatchObject({
      accepted: true,
      bytes: "echo hi".length,
    });
  });

  it("redacts tokens, replays scrollback, resizes, and applies backpressure", async () => {
    const workspace = new FakeWorkspace();
    const hub = new PtyHub(workspace);
    const task = "task-1" as TaskId;
    const owner = await hub.attach(
      task,
      { role: "member", userId: "mai", startedBy: "mai" },
      { cols: 80, rows: 24 },
    );
    expect(owner.mode).toBe("read-write");
    expect(owner.sendInput("ghp_abcdefghijklmnopqrstuvwxyz")).toEqual({ ok: true, flowing: false });
    hub.applyBackpressure(task, false);
    const again = await hub.attach(task, { role: "admin", userId: "ada" }, { cols: 80, rows: 24 });
    expect(again.scrollback).toContain("ghp_•••••••••");
    expect(again.scrollback).not.toContain("abcdefghijklmnopqrstuvwxyz");
    again.resize({ cols: 120, rows: 40 });
    expect(workspace.session?.size).toEqual({ cols: 120, rows: 40 });
    const released: string[] = [];
    owner.subscribe((event) => {
      if (event.type === "output") released.push(event.data);
    });
    expect(owner.sendInput("01234567")).toEqual({ ok: true, flowing: false });
    expect(released).toEqual([]);
    hub.applyBackpressure(task, false);
    expect(released.join("")).toContain("01234567");
  });

  it("closes the pty when the task sandbox stops", async () => {
    const workspace = new FakeWorkspace();
    const hub = new PtyHub(workspace);
    let code: number | null = null;
    const owner = await hub.attach(
      "task-1" as TaskId,
      { role: "owner", userId: "simon" },
      { cols: 80, rows: 24 },
    );
    owner.subscribe((event) => {
      if (event.type === "exit") code = event.code;
    });
    await hub.closeTask("task-1" as TaskId);
    expect(code).toBe(0);
  });
});

describe("pty websocket", () => {
  const servers: { close: () => void }[] = [];

  afterEach(() => {
    for (const server of servers) server.close();
    servers.length = 0;
  });

  it("rejects viewer writes on the socket", async () => {
    const hub = new PtyHub(new FakeWorkspace());
    const server = serve({ fetch: createApp().fetch, port: 0 });
    attachPtyServer((handler) => {
      server.on("upgrade", handler);
    }, hub);
    servers.push(server);
    await new Promise<void>((resolve) => {
      if (server.listening) resolve();
      else server.once("listening", () => resolve());
    });
    const address = server.address() as AddressInfo;
    const viewer = new WebSocket(
      `ws://127.0.0.1:${address.port}/pty?taskId=task-1&role=viewer&userId=guest&cols=80&rows=24`,
    );
    const ready = waitFor(viewer, "ready");
    await new Promise((resolve) => viewer.once("open", resolve));
    expect((await ready).mode).toBe("read-only");
    const rejected = waitFor(viewer, "rejected");
    viewer.send(JSON.stringify({ type: "input", data: "secret-command" }));
    expect(await rejected).toMatchObject({ reason: "read-only" });
    viewer.close();
  });
});
