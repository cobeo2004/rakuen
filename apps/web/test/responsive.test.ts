import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  afterKey,
  applyMods,
  isTypedKey,
  KEY_ROW,
  keyData,
  LOCK_WINDOW_MS,
  nextLatch,
  pinchFontSize,
} from "../src/terminal/keys.ts";
import { eventCap, keyboardOpen, scrollTargetFor, viewportFor } from "../src/ui/responsive.tsx";
import {
  RecordingBanner,
  RecordingControls,
  recordingChip,
  recordingSlots,
  recordingState,
} from "../src/workspace/RecordingControls.tsx";

const here = path.dirname(fileURLToPath(import.meta.url));
const css = readFileSync(path.join(here, "../src/styles/responsive.css"), "utf8");
const tokens = readFileSync(path.join(here, "../src/styles/tokens.css"), "utf8");

describe("viewport classes (handoff §2.1)", () => {
  it("splits phone, tablet and desktop at 768 and 1024", () => {
    expect(viewportFor(375)).toBe("phone");
    expect(viewportFor(767)).toBe("phone");
    expect(viewportFor(768)).toBe("tablet");
    expect(viewportFor(1023)).toBe("tablet");
    expect(viewportFor(1024)).toBe("desktop");
    expect(viewportFor(1440)).toBe("desktop");
  });
});

describe("phone and tablet limits (handoff §4 c, Workspace)", () => {
  it("shows four tree events on a phone, six on a tablet, all on desktop", () => {
    expect(eventCap("phone")).toBe(4);
    expect(eventCap("tablet")).toBe(6);
    expect(eventCap("desktop")).toBeNull();
  });

  it("counts the on-screen keyboard as open only when it takes real height", () => {
    // The hook passes visualViewport.height × scale, so page zoom alone never counts.
    expect(keyboardOpen(844, 422 * 2)).toBe(false);
    expect(keyboardOpen(844, 844)).toBe(false);
    expect(keyboardOpen(844, 780)).toBe(false);
    expect(keyboardOpen(844, 500)).toBe(true);
  });
});

describe("sideways scroll rows (handoff §2.4)", () => {
  const row = { scrollLeft: 0, clientWidth: 360, padding: 16, fade: 24 };

  it("leaves an item alone when it shows whole", () => {
    expect(scrollTargetFor(row, { left: 16, width: 80 })).toBeNull();
    expect(scrollTargetFor(row, { left: 200, width: 136 })).toBeNull();
  });

  it("scrolls an item under the right fade to its left edge, less the padding", () => {
    expect(scrollTargetFor(row, { left: 300, width: 80 })).toBe(284);
  });

  it("scrolls back to an item that sits left of the view, never below zero", () => {
    expect(scrollTargetFor({ ...row, scrollLeft: 400 }, { left: 120, width: 80 })).toBe(104);
    expect(scrollTargetFor({ ...row, scrollLeft: 400 }, { left: 0, width: 80 })).toBe(0);
  });
});

describe("terminal extra keys (handoff, Workspace)", () => {
  const none = { ctrl: false, alt: false };

  it("has every key the spec lists, in order", () => {
    expect(KEY_ROW.map((key) => key.id)).toEqual([
      "esc",
      "tab",
      "ctrl",
      "alt",
      "left",
      "up",
      "down",
      "right",
      "~",
      "|",
      "/",
      "-",
    ]);
  });

  it("sends the xterm sequences for plain keys", () => {
    expect(keyData("esc", none)).toBe("\x1b");
    expect(keyData("tab", none)).toBe("\t");
    expect(keyData("up", none)).toBe("\x1b[A");
    expect(keyData("left", none)).toBe("\x1b[D");
    expect(keyData("|", none)).toBe("|");
  });

  it("applies ctrl and alt to arrows and characters", () => {
    expect(keyData("right", { ctrl: true, alt: false })).toBe("\x1b[1;5C");
    expect(keyData("down", { ctrl: false, alt: true })).toBe("\x1b[1;3B");
    expect(keyData("up", { ctrl: true, alt: true })).toBe("\x1b[1;7A");
    expect(applyMods("c", { ctrl: true, alt: false })).toBe("\x03");
    expect(applyMods("C", { ctrl: true, alt: false })).toBe("\x03");
    expect(applyMods("b", { ctrl: false, alt: true })).toBe("\x1bb");
    expect(applyMods("hello", { ctrl: true, alt: false })).toBe("hello");
  });

  it("latches a modifier for one key, locks it on a quick second tap, frees it on a third", () => {
    expect(nextLatch("off", 5000)).toBe("once");
    expect(nextLatch("once", 120)).toBe("locked");
    expect(nextLatch("once", LOCK_WINDOW_MS)).toBe("locked");
    expect(nextLatch("locked", 120)).toBe("off");
    expect(nextLatch("locked", 5000)).toBe("off");
    expect(afterKey("once")).toBe("off");
    expect(afterKey("locked")).toBe("locked");
    expect(afterKey("off")).toBe("off");
  });

  it("cancels a latch on a slow second tap instead of locking it", () => {
    expect(nextLatch("once", LOCK_WINDOW_MS + 1)).toBe("off");
    expect(nextLatch("once", 2000)).toBe("off");
  });

  it("pinch-zooms the terminal text between 10 and 16px", () => {
    expect(pinchFontSize(12, 1)).toBe(12);
    expect(pinchFontSize(12, 1.25)).toBe(15);
    expect(pinchFontSize(12, 3)).toBe(16);
    expect(pinchFontSize(12, 0.5)).toBe(10);
    expect(pinchFontSize(12, Number.NaN)).toBe(12);
  });

  it("leaves terminal reports alone, so mouse and paste data never get ctrl or alt", () => {
    expect(isTypedKey("d")).toBe(true);
    expect(isTypedKey("é")).toBe(true);
    // A plain paste (bracketed paste off) is several characters: no alt escape on it.
    expect(isTypedKey("hello")).toBe(false);
    expect(isTypedKey("git status\r")).toBe(false);
    expect(isTypedKey("\x1b")).toBe(false);
    expect(isTypedKey("\x1b[M !!")).toBe(false);
    expect(isTypedKey("\x1b[<0;10;5M")).toBe(false);
    expect(isTypedKey("\x1b[I")).toBe(false);
    expect(isTypedKey("\x1b[200~text\x1b[201~")).toBe(false);
    expect(isTypedKey("")).toBe(false);
  });
});

describe("responsive tokens and touch sizing (handoff §2.2, §2.3)", () => {
  it("defines the new tokens", () => {
    expect(tokens).toMatch(/--hit-min:\s*44px/);
    expect(tokens).toMatch(/--bottomnav-h:\s*56px/);
    expect(tokens).toMatch(/--rail-w:\s*56px/);
  });

  it("applies touch sizing below 1024 and on any coarse pointer", () => {
    expect(css).toContain("@media (max-width: 1023px), (pointer: coarse)");
  });

  it("uses tokens, not raw colours", () => {
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(css).not.toMatch(/\brgba?\(/);
  });

  it("sizes the task activity card below 1280 so the log is never squeezed out", () => {
    expect(css).toMatch(
      /@media \(max-width: 1279px\) \{\s*\.task-activity \{\s*height: clamp\(420px, 68dvh, 720px\);/,
    );
  });
});

describe("recording state on phones (handoff, Workspace header)", () => {
  const base = { paused: false, elapsedMs: 0, countdownMsRemaining: null };
  it("reads recording, paused and pending from the snapshot", () => {
    expect(recordingState(null)).toBe("unknown");
    expect(recordingState(base)).toBe("recording");
    expect(recordingState({ ...base, paused: true, pausedBy: "simon" })).toBe("paused");
    expect(
      recordingState({
        ...base,
        request: { id: "r1", by: "avery", expiresInMs: 60_000, status: "pending" },
      }),
    ).toBe("pending");
    expect(
      recordingState({
        ...base,
        request: { id: "r1", by: "avery", expiresInMs: 0, status: "declined" },
      }),
    ).toBe("recording");
  });

  it("shows Paused on the Terminal tab chip while paused, REC otherwise", () => {
    expect(recordingChip("paused")).toEqual({ label: "Paused", paused: true });
    expect(recordingChip("recording")).toEqual({ label: "REC", paused: false });
    expect(recordingChip("pending")).toEqual({ label: "REC", paused: false });
    expect(recordingChip("unknown")).toEqual({ label: "REC", paused: false });
  });

  const recording = (snap: Parameters<typeof recordingState>[0]) => ({
    snap,
    error: "",
    post: async () => true,
  });
  const banner = (snap: Parameters<typeof recordingState>[0], canPause: boolean) =>
    renderToStaticMarkup(createElement(RecordingBanner, { recording: recording(snap), canPause }));

  it("keeps the paused or pending row outside the phone's overflow sheet", () => {
    // Phone: controls in the sheet without the row; the row is its own line in the page.
    expect(recordingSlots(390)).toEqual({
      sheet: true,
      header: false,
      headerBanners: false,
      pageRow: true,
    });
    // Tablet: controls in the header, the row under it, never squeezed into the header.
    expect(recordingSlots(768)).toEqual({
      sheet: false,
      header: true,
      headerBanners: false,
      pageRow: true,
    });
    // Desktop: as on main, the header's controls carry the row.
    expect(recordingSlots(1024)).toEqual({
      sheet: false,
      header: true,
      headerBanners: true,
      pageRow: false,
    });
  });

  it("keeps the tablet header short while paused: Paused, no Resume (the row has it)", () => {
    const paused = { ...base, paused: true, pausedBy: "simon", requestedBy: "mai" };
    const header = (compact: boolean) =>
      renderToStaticMarkup(
        createElement(RecordingControls, {
          recording: recording(paused),
          canPause: true,
          canRequest: true,
          banners: false,
          compact,
        }),
      );
    expect(header(true)).toContain("<b>Paused</b>");
    expect(header(true)).not.toContain("Resume recording");
    expect(header(true)).not.toContain("request");
    expect(header(false)).toContain("Recording paused");
    expect(header(false)).toContain("Resume recording");
    // The tablet header's title is the only part that gives way.
    expect(css).toMatch(/\.ws-head > :not\(\.h1\) \{\s*flex: none;/);
  });

  it("shows a recording error once below 1024: in the row, not the header", () => {
    const failed = { snap: base, error: "Couldn't pause the recording.", post: async () => true };
    const header = renderToStaticMarkup(
      createElement(RecordingControls, {
        recording: failed,
        canPause: true,
        canRequest: false,
        banners: false,
        compact: true,
      }),
    );
    expect(header).not.toContain("Couldn&#x27;t pause");
    const row = renderToStaticMarkup(
      createElement(RecordingBanner, { recording: failed, canPause: true }),
    );
    expect(row).toContain("Couldn&#x27;t pause");
  });

  it("shows nothing on the phone's first row while recording normally", () => {
    expect(banner(base, true)).toBe("");
    expect(banner(null, true)).toBe("");
  });

  it("shows a pending pause request with an owner's Approve pause and Decline", () => {
    const pending = {
      ...base,
      request: { id: "r1", by: "avery", expiresInMs: 60_000, status: "pending" },
    };
    const owner = banner(pending, true);
    expect(owner).toContain("Pause requested by avery");
    expect(owner).toContain("Approve pause");
    expect(owner).toContain("Decline");
    const member = banner(pending, false);
    expect(member).toContain("Pause requested by avery");
    expect(member).not.toContain("Approve pause");
  });

  it("shows a paused recording, with Resume for someone who can pause", () => {
    const paused = { ...base, paused: true, pausedBy: "simon" };
    expect(banner(paused, true)).toContain("Recording paused by simon");
    expect(banner(paused, true)).toContain("Resume recording");
    expect(banner(paused, false)).not.toContain("Resume recording");
  });
});
