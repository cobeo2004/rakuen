import type { Budget, NewTask, TaskEvent } from "@rakuen/core";
import { orgId, projectId, taskId } from "@rakuen/core";
import { describe, expect, it } from "vitest";
import {
  assertEventTs,
  eventFromRow,
  eventToRow,
  evidenceFromRow,
  noteFromRow,
  orgFromRow,
  projectFromRow,
  taskFromRow,
  taskToRow,
} from "../src/mapping.js";

const budget: Budget = {
  inputTokens: 1000,
  outputTokens: 500,
  costUsd: 1.25,
  maxDepth: 2,
  maxFanout: 3,
};

describe("row mapping", () => {
  it("maps org and project rows to camelCase", () => {
    expect(orgFromRow({ id: "o1", name: "Acme", slug: "acme" })).toEqual({
      id: "o1",
      name: "Acme",
      slug: "acme",
    });
    expect(
      projectFromRow({ id: "p1", org_id: "o1", name: "web", repo_url: "https://example.test/r" }),
    ).toEqual({ id: "p1", orgId: "o1", name: "web", repoUrl: "https://example.test/r" });
  });

  it("writes a new task as queued with budget serialised once", () => {
    const input: NewTask = {
      id: taskId("t2"),
      orgId: orgId("o1"),
      projectId: projectId("p1"),
      parentId: taskId("t1"),
      rootId: taskId("t1"),
      depth: 1,
      role: "worker",
      title: "child",
      prompt: "do it",
      harness: "claude",
      budget,
      needsGui: true,
    };
    const row = taskToRow(input);
    expect(row.status).toBe("queued");
    expect(row.parent_id).toBe("t1");
    expect(row.needs_gui).toBe(true);
    expect(JSON.parse(row.budget)).toEqual(budget);
  });

  it("reads a task row back to the domain shape", () => {
    const task = taskFromRow({
      id: "t2",
      org_id: "o1",
      project_id: "p1",
      parent_id: null,
      root_id: "t2",
      depth: 0,
      role: "captain",
      harness: "codex",
      status: "running",
      budget,
      needs_gui: false,
      title: "root",
      prompt: "plan",
    });
    expect(task).toEqual({
      id: "t2",
      orgId: "o1",
      projectId: "p1",
      parentId: null,
      rootId: "t2",
      depth: 0,
      role: "captain",
      harness: "codex",
      status: "running",
      budget,
      needsGui: false,
      title: "root",
      prompt: "plan",
    });
  });

  it("parses bigint seq and timestamptz into the event shape", () => {
    const event = eventFromRow({
      id: "e1",
      task_id: "t1",
      root_id: "t1",
      project_id: "p1",
      seq: "42",
      type: "turn.delta",
      ts: new Date("2026-12-11T10:00:00.000Z"),
      payload: { text: "hi", nested: { n: 1 } },
    });
    expect(event).toEqual({
      id: "e1",
      taskId: "t1",
      rootId: "t1",
      projectId: "p1",
      seq: 42,
      type: "turn.delta",
      ts: "2026-12-11T10:00:00.000Z",
      payload: { text: "hi", nested: { n: 1 } },
    });
  });

  it("refuses a seq that does not fit a JS number", () => {
    expect(() =>
      eventFromRow({
        id: "e1",
        task_id: "t1",
        root_id: "t1",
        project_id: "p1",
        seq: "9223372036854775807",
        type: "status",
        ts: new Date(0),
        payload: {},
      }),
    ).toThrow(RangeError);
  });

  it("accepts ts with Z or an offset and rejects ts without one", () => {
    for (const ok of [
      "2026-12-11T10:00:00.000Z",
      "2026-12-11T10:00:00Z",
      "2026-12-11T10:00:00.123456+10:00",
      "2026-12-11T10:00:00-0530",
    ]) {
      expect(() => assertEventTs(ok)).not.toThrow();
    }
    for (const bad of ["2026-12-11T10:00:00", "2026-12-11 10:00:00", "yesterday", ""]) {
      expect(() => assertEventTs(bad)).toThrow(RangeError);
    }
    const event: TaskEvent = {
      id: "e1",
      taskId: taskId("t1"),
      rootId: taskId("t1"),
      projectId: projectId("p1"),
      seq: 1,
      type: "status",
      ts: "2026-12-11T10:00:00",
      payload: {},
    };
    expect(() => eventToRow(event)).toThrow(RangeError);
  });

  it("returns ts as millisecond UTC ISO", () => {
    const event = eventFromRow({
      id: "e1",
      task_id: "t1",
      root_id: "t1",
      project_id: "p1",
      seq: "1",
      type: "status",
      ts: new Date("2026-12-11T20:00:00.123+10:00"),
      payload: {},
    });
    expect(event.ts).toBe("2026-12-11T10:00:00.123Z");
  });

  it("writes an event payload as JSON", () => {
    const event: TaskEvent = {
      id: "e1",
      taskId: taskId("t1"),
      rootId: taskId("t1"),
      projectId: projectId("p1"),
      seq: 3,
      type: "status",
      ts: "2026-12-11T10:00:00.000Z",
      payload: { status: "running" },
    };
    const row = eventToRow(event);
    expect(row.task_id).toBe("t1");
    expect(JSON.parse(row.payload)).toEqual({ status: "running" });
  });

  it("maps evidence and note rows", () => {
    expect(
      evidenceFromRow({
        id: "ev1",
        task_id: "t1",
        commit_sha: "abc",
        kind: "test-log",
        label: "unit",
        uri: "r2://bucket/log.txt",
        sha256: "f".repeat(64),
        created_by: "qa",
        claims: ["tests pass"],
      }),
    ).toEqual({
      id: "ev1",
      taskId: "t1",
      commitSha: "abc",
      kind: "test-log",
      label: "unit",
      uri: "r2://bucket/log.txt",
      sha256: "f".repeat(64),
      createdBy: "qa",
      claims: ["tests pass"],
    });
    expect(
      noteFromRow({
        id: "n1",
        project_id: "p1",
        body: "use pnpm",
        status: "pending_review",
        author_task_id: null,
      }),
    ).toEqual({
      id: "n1",
      projectId: "p1",
      body: "use pnpm",
      status: "pending_review",
      authorTaskId: null,
    });
  });
});
