import { describe, expect, it } from "vitest";
import { ptySocketUrl, reconnectDelayMs } from "../src/terminal/protocol";

describe("terminal protocol", () => {
  it("builds a yardd pty url and backs off reconnects", () => {
    const url = new URL(
      ptySocketUrl({
        taskId: "task-1",
        endpoint: "ws://127.0.0.1:8787",
        role: "viewer",
        userId: "guest",
        startedBy: "mai",
        cols: 96,
        rows: 28,
      }),
    );
    expect(url.pathname).toBe("/pty");
    expect(url.searchParams.get("role")).toBe("viewer");
    expect(url.searchParams.get("startedBy")).toBe("mai");
    expect(url.searchParams.get("cols")).toBe("96");
    expect(reconnectDelayMs(0)).toBe(1000);
    expect(reconnectDelayMs(1)).toBe(2000);
    expect(reconnectDelayMs(8)).toBe(15_000);
  });
});
