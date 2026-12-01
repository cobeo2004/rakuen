import { DEFAULT_RECORDING_SETTINGS } from "@rakuen/core";
import { describe, expect, it } from "vitest";
import { visibleToYardMcp } from "../../yard-mcp/src/index.ts";
import { MemoryService } from "../src/review.ts";

const member = {
  projectId: "proj",
  taskId: "task-1",
  source: "terminal" as const,
  author: "mai",
  authorRole: "member" as const,
  scope: "subtree" as const,
  confidence: 0.9,
  snippet: "echo ok",
};

describe("memory review", () => {
  it("auto-approves a plain member note and hides a secret-shaped one from yard-mcp", () => {
    const memory = new MemoryService();
    const plain = memory.save({ ...member, body: "Use the generic lockout copy." });
    expect(plain).toMatchObject({ status: "active" });
    const held = memory.save({
      ...member,
      body: "token Abcd1234Abcd1234Abcd kept for later",
    });
    expect(held).toMatchObject({ status: "pending_review" });
    const notes = memory.readForAgent("proj");
    expect(visibleToYardMcp(notes).map((note) => note.status)).toEqual(["active"]);
    expect(visibleToYardMcp(memory.notes).some((note) => note.status === "pending_review")).toBe(
      false,
    );
    expect(memory.readFor({ role: "member", userId: "mai" }, "proj")).toHaveLength(2);
  });

  it("flags pii, conflicts, org rules, security guidance, low confidence, and size", () => {
    const memory = new MemoryService();
    memory.save({ ...member, body: "Existing rule" });
    expect(memory.save({ ...member, body: "Existing rule" })).toMatchObject({
      status: "pending_review",
    });
    expect(memory.save({ ...member, body: "Mail ada@example.com" })).toMatchObject({
      status: "pending_review",
    });
    expect(memory.save({ ...member, body: "Always do this", scope: "project" })).toMatchObject({
      status: "pending_review",
    });
    expect(memory.save({ ...member, body: "Rotate the API key permission" })).toMatchObject({
      status: "pending_review",
    });
    expect(memory.save({ ...member, body: "Unsure note", confidence: 0.4 })).toMatchObject({
      status: "pending_review",
    });
    expect(memory.save({ ...member, body: "x".repeat(601) })).toMatchObject({
      status: "pending_review",
    });
  });

  it("asks an owner to confirm a secret and then lets them approve the queue", () => {
    const memory = new MemoryService();
    const preview = memory.save({
      ...member,
      author: "simon",
      authorRole: "owner",
      body: "keep Abcd1234Abcd1234Abcd",
    });
    expect(preview).toMatchObject({ status: "needs_confirm" });
    const saved = memory.save({
      ...member,
      author: "agent",
      authorRole: "member",
      source: "agent",
      body: "Mail ada@example.com",
    });
    if (!("id" in saved)) throw new Error("expected a note");
    expect(memory.readForAgent("proj")).toHaveLength(0);
    memory.approve({ role: "admin", userId: "ada" }, saved.id);
    expect(memory.readForAgent("proj")).toHaveLength(1);
    const rejected = memory.save({ ...member, body: "Unsure note", confidence: 0.2 });
    if (!("id" in rejected)) throw new Error("expected a note");
    memory.reject({ role: "owner", userId: "simon" }, rejected.id, "inaccurate");
    expect(memory.readForAgent("proj").some((note) => note.id === rejected.id)).toBe(false);
    expect(memory.audit.map((entry) => entry.type)).toContain("memory.note.rejected");
  });

  it("keeps the secret and pii checks on when other triggers are disabled", () => {
    const memory = new MemoryService();
    const review = structuredClone(DEFAULT_RECORDING_SETTINGS.review);
    review.triggers = { ...review.triggers, orgRule: false, security: false, conflict: false };
    memory.setReview(review);
    expect(memory.save({ ...member, body: "Always do this", scope: "project" })).toMatchObject({
      status: "active",
    });
    expect(memory.save({ ...member, body: "mail ada@example.com" })).toMatchObject({
      status: "pending_review",
    });
  });
});
