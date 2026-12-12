import { projectId } from "@rakuen/core";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.ts";
import { CaptainLoop } from "../src/captain.ts";

describe("yardd", () => {
  it("answers /health", async () => {
    const response = await createApp().request("/health");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, service: "yardd" });
  });

  it("does not wake the Captain yet", async () => {
    const loop = new CaptainLoop();
    await expect(loop.tick(projectId("proj-1"))).resolves.toEqual({
      projectId: "proj-1",
      woke: false,
    });
  });
});
