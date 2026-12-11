import { taskId } from "@rakuen/core";
import { describe, expect, it } from "vitest";
import {
  DuplicateEventError,
  EVENT_TASK_SEQ_CONSTRAINT,
  mapAppendEventError,
  PG_UNIQUE_VIOLATION,
} from "../src/errors.js";

describe("mapAppendEventError", () => {
  const id = taskId("t1");

  it("maps the (task_id, seq) unique violation to DuplicateEventError", () => {
    const pgErr = Object.assign(new Error("duplicate key"), {
      code: PG_UNIQUE_VIOLATION,
      constraint: EVENT_TASK_SEQ_CONSTRAINT,
    });
    const mapped = mapAppendEventError(pgErr, id, 7);
    expect(mapped).toBeInstanceOf(DuplicateEventError);
    const dup = mapped as DuplicateEventError;
    expect(dup.taskId).toBe("t1");
    expect(dup.seq).toBe(7);
    expect(dup.cause).toBe(pgErr);
    expect(dup.name).toBe("DuplicateEventError");
  });

  it("leaves a unique violation on another constraint alone", () => {
    const pgErr = Object.assign(new Error("duplicate key"), {
      code: PG_UNIQUE_VIOLATION,
      constraint: "event_pkey",
    });
    expect(mapAppendEventError(pgErr, id, 1)).toBe(pgErr);
  });

  it("leaves other errors alone", () => {
    const fk = Object.assign(new Error("fk"), { code: "23503" });
    expect(mapAppendEventError(fk, id, 1)).toBe(fk);
    const plain = new Error("boom");
    expect(mapAppendEventError(plain, id, 1)).toBe(plain);
    expect(mapAppendEventError("text", id, 1)).toBe("text");
  });
});
