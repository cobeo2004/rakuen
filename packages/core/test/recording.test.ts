import { describe, expect, it } from "vitest";
import { RecordingController } from "../src/recording.ts";

const owner = { role: "owner" as const, userId: "simon" };
const admin = { role: "admin" as const, userId: "ada" };
const member = { role: "member" as const, userId: "mai", startedBy: "mai" };
const viewer = { role: "viewer" as const, userId: "guest", startedBy: "mai" };

function clockAt(start = 0) {
  const clock = { t: start, now: () => clock.t };
  return clock;
}

describe("recording", () => {
  it("lets owners and admins pause any tree and leaves a gap", () => {
    const clock = clockAt();
    const recording = new RecordingController(clock);
    recording.start("task-1");
    recording.recordChunk("task-1", "terminal", "echo hi");
    recording.pause("task-1", owner);
    clock.t = 5_000;
    expect(recording.recordChunk("task-1", "terminal", "echo secret").stored).toBe(false);
    expect(recording.recordChunk("task-1", "desktop", "frame").stored).toBe(false);
    expect(recording.recordChunk("task-1", "chat", "still here").stored).toBe(true);
    clock.t = 8_000;
    recording.resume("task-1", admin);
    const gap = recording.snapshot("task-1").gaps[0];
    expect(gap?.ms).toBe(8_000);
    expect(gap?.by).toBe("simon");
    expect(recording.cast("task-1").map((chunk) => chunk.stream)).toEqual(["terminal", "chat"]);
    expect(recording.taskEvents.map((entry) => entry.type)).toEqual([
      "recording.paused",
      "recording.resumed",
    ]);
    expect(recording.audit.map((entry) => entry.type)).toEqual(
      recording.taskEvents.map((entry) => entry.type),
    );
  });

  it("redacts tokens inside a stored chunk", () => {
    const recording = new RecordingController(clockAt());
    recording.recordChunk("task-1", "terminal", "echo ghp_abcdefghijklmnopqrstuvwxyz");
    expect(recording.cast("task-1")[0]?.text).toContain("ghp_•••••••••");
    expect(recording.cast("task-1")[0]?.text).not.toContain("abcdefghijklmnopqrstuvwxyz");
  });

  it("approves the first pause request and expires the rest", () => {
    const clock = clockAt();
    const recording = new RecordingController(clock);
    const requested = recording.requestPause("task-1", member, "about to paste");
    const id = String(requested.fields.request_id);
    expect(() => recording.pause("task-1", viewer)).toThrow(/owner or admin/);
    recording.decide("task-1", owner, id, "approve");
    expect(() => recording.decide("task-1", admin, id, "decline")).toThrow(/already decided/);
    expect(recording.snapshot("task-1").paused).toBe(true);
    expect(recording.snapshot("task-1").requestedBy).toBe("mai");
    const other = new RecordingController(clock);
    const again = other.requestPause("task-2", member);
    clock.t = 2 * 60_000;
    const expired = other.tick("task-2");
    expect(expired.map((entry) => entry.type)).toContain("recording.pause_request_expired");
    expect(other.snapshot("task-2").request?.status).toBe("expired");
    expect(again.fields.request_id).toBeTruthy();
  });

  it("reminds, alerts, counts down, and auto-resumes", () => {
    const clock = clockAt();
    const recording = new RecordingController(clock);
    recording.pause("task-1", owner);
    clock.t = 5 * 60_000;
    expect(recording.tick("task-1").map((entry) => entry.fields.notified)).toEqual(["pauser"]);
    clock.t = 15 * 60_000;
    expect(recording.tick("task-1").map((entry) => entry.fields.notified)).toEqual([
      "owners_admins",
    ]);
    clock.t = 30 * 60_000;
    recording.tick("task-1");
    expect(recording.snapshot("task-1").countdownMsRemaining).toBeLessThanOrEqual(60_000);
    expect(recording.snapshot("task-1").paused).toBe(true);
    clock.t = 31 * 60_000;
    expect(recording.tick("task-1").map((entry) => entry.type)).toContain("recording.auto_resumed");
    expect(recording.snapshot("task-1").paused).toBe(false);
  });

  it("extends a pause by 15 minutes and can turn auto-resume off", () => {
    const clock = clockAt();
    const recording = new RecordingController(clock);
    recording.pause("task-1", admin);
    clock.t = 30 * 60_000;
    recording.extend("task-1", owner);
    expect(recording.taskEvents.at(-1)?.type).toBe("recording.pause_extended");
    clock.t = 31 * 60_000;
    expect(recording.tick("task-1").map((entry) => entry.type)).not.toContain(
      "recording.auto_resumed",
    );
    const updated = recording.updateSettings(owner, { autoResumeEnabled: false });
    expect(updated.type).toBe("settings.recording_memory.updated");
    expect(recording.taskEvents.some((entry) => entry.type === updated.type)).toBe(false);
    expect(recording.audit.some((entry) => entry.type === updated.type)).toBe(true);
    expect(recording.getSettings().review.triggers.secret).toBe(true);
    expect(() => recording.updateSettings(member, { autoResumeEnabled: true })).toThrow(
      /owner or admin/,
    );
  });
});
