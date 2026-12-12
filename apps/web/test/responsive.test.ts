import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { afterKey, applyMods, KEY_ROW, keyData, nextLatch } from "../src/terminal/keys.ts";
import { scrollTargetFor, viewportFor } from "../src/ui/responsive.tsx";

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

  it("latches a modifier for one key, locks it on a second tap, frees it on a third", () => {
    expect(nextLatch("off")).toBe("once");
    expect(nextLatch("once")).toBe("locked");
    expect(nextLatch("locked")).toBe("off");
    expect(afterKey("once")).toBe("off");
    expect(afterKey("locked")).toBe("locked");
    expect(afterKey("off")).toBe("off");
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
