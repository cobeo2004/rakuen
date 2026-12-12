import { projectId, type TaskEvent, taskId } from "@rakuen/core";
import { describe, expect, it } from "vitest";
import {
  decodeMessage,
  encodeMessage,
  eventFromRow,
  MAX_INLINE_PAYLOAD_BYTES,
  matchesFilter,
} from "../src/wire.js";

function event(payload: Record<string, unknown>): TaskEvent {
  return {
    id: "e1",
    taskId: taskId("t1"),
    rootId: taskId("root"),
    projectId: projectId("p1"),
    seq: 4,
    type: "turn.delta",
    ts: "2026-12-11T10:00:00.000Z",
    payload,
  };
}

describe("bus-pg wire format", () => {
  it("sends small events inline and decodes them intact", () => {
    const e = event({ text: "hi", nested: { a: [1, 2] } });
    const encoded = encodeMessage(e);
    expect(decodeMessage(encoded)).toEqual({ v: 1, kind: "event", event: e });
  });

  it("sends an event too big for NOTIFY as a pointer", () => {
    const e = event({ text: "x".repeat(MAX_INLINE_PAYLOAD_BYTES) });
    const encoded = encodeMessage(e);
    expect(Buffer.byteLength(encoded)).toBeLessThan(8000);
    expect(decodeMessage(encoded)).toEqual({
      v: 1,
      kind: "ref",
      id: "e1",
      taskId: "t1",
      rootId: "root",
    });
  });

  it("ignores payloads it did not write", () => {
    expect(decodeMessage(undefined)).toBeNull();
    expect(decodeMessage("not json")).toBeNull();
    expect(decodeMessage("{}")).toBeNull();
    expect(decodeMessage(JSON.stringify({ v: 2, kind: "event", event: {} }))).toBeNull();
    expect(
      decodeMessage(JSON.stringify({ v: 1, kind: "event", event: { taskId: "t" } })),
    ).toBeNull();
  });

  it("filters by taskId and rootId", () => {
    const ids = { taskId: taskId("t1"), rootId: taskId("root") };
    expect(matchesFilter({}, ids)).toBe(true);
    expect(matchesFilter({ taskId: taskId("t1") }, ids)).toBe(true);
    expect(matchesFilter({ taskId: taskId("t2") }, ids)).toBe(false);
    expect(matchesFilter({ rootId: taskId("root") }, ids)).toBe(true);
    expect(matchesFilter({ rootId: taskId("other") }, ids)).toBe(false);
    expect(matchesFilter({ taskId: taskId("t1"), rootId: taskId("other") }, ids)).toBe(false);
  });

  it("maps a fetched event row", () => {
    expect(
      eventFromRow({
        id: "e1",
        task_id: "t1",
        root_id: "root",
        project_id: "p1",
        seq: "4",
        type: "turn.delta",
        ts: new Date("2026-12-11T10:00:00.000Z"),
        payload: { text: "hi" },
      }),
    ).toEqual(event({ text: "hi" }));
  });
});
