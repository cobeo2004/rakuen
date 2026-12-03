import { describe, expect, it } from "vitest";
import {
  breakpointFor,
  COLLAPSE_SLACK,
  collapsePane,
  DEFAULT_LAYOUT,
  expandPane,
  PANE_MIN,
  readLayout,
  resolvePanes,
  shouldSnapCollapsed,
  widthsFor,
  writeLayout,
} from "../src/workspace/layout.ts";

describe("workspace layout", () => {
  it("splits the viewport into wide, two-pane, and narrow", () => {
    expect(breakpointFor(1440)).toBe("wide");
    expect(breakpointFor(1280)).toBe("wide");
    expect(breakpointFor(1279)).toBe("two");
    expect(breakpointFor(1024)).toBe("two");
    expect(breakpointFor(1023)).toBe("narrow");
    expect(breakpointFor(960)).toBe("narrow");
  });

  it("keeps three panes open on a wide screen", () => {
    expect(resolvePanes(DEFAULT_LAYOUT, "wide").map((pane) => pane.mode)).toEqual([
      "open",
      "open",
      "open",
    ]);
  });

  it("pairs the terminal with the last companion at 1024–1279 and strips the other", () => {
    const chatBeside = resolvePanes(DEFAULT_LAYOUT, "two");
    expect(chatBeside).toEqual([
      { id: "terminal", mode: "open" },
      { id: "chat", mode: "open" },
      { id: "desktop", mode: "strip" },
    ]);
    const desktopBeside = resolvePanes({ ...DEFAULT_LAYOUT, lastCompanion: "desktop" }, "two");
    expect(desktopBeside).toEqual([
      { id: "terminal", mode: "open" },
      { id: "chat", mode: "strip" },
      { id: "desktop", mode: "open" },
    ]);
  });

  it("shows only the primary pane when the viewport is narrow", () => {
    expect(resolvePanes(DEFAULT_LAYOUT, "narrow")).toEqual([
      { id: "terminal", mode: "open" },
      { id: "chat", mode: "hidden" },
      { id: "desktop", mode: "hidden" },
    ]);
    const chat = expandPane(DEFAULT_LAYOUT, "chat", "narrow");
    expect(chat.narrowPrimary).toBe("chat");
    expect(resolvePanes(chat, "narrow").find((pane) => pane.mode === "open")?.id).toBe("chat");
  });

  it("refuses to collapse the last open pane and stops at two collapsed panes", () => {
    const one = collapsePane(DEFAULT_LAYOUT, "desktop", "wide");
    const two = collapsePane(one, "chat", "wide");
    expect(two.collapsed).toEqual(["desktop", "chat"]);
    expect(collapsePane(two, "terminal", "wide")).toBe(two);
    expect(
      resolvePanes(two, "wide")
        .filter((pane) => pane.mode === "open")
        .map((pane) => pane.id),
    ).toEqual(["terminal"]);
  });

  it("swaps the two-pane companion when that strip is opened", () => {
    const opened = expandPane(DEFAULT_LAYOUT, "desktop", "two");
    expect(opened.lastCompanion).toBe("desktop");
    expect(resolvePanes(opened, "two").find((pane) => pane.id === "chat")?.mode).toBe("strip");
  });

  it("gives the wide defaults about 500 and 340 pixels", () => {
    const widths = widthsFor(["terminal", "chat", "desktop"], DEFAULT_LAYOUT.fractions, 1336);
    expect(widths.terminal).toBe(500);
    expect(widths.chat).toBe(340);
    expect(widths.terminal + widths.chat + widths.desktop).toBe(1336);
  });

  it("snaps a drag released below the minimum minus 40", () => {
    expect(shouldSnapCollapsed(PANE_MIN.terminal - COLLAPSE_SLACK - 1, "terminal")).toBe(true);
    expect(shouldSnapCollapsed(PANE_MIN.terminal - COLLAPSE_SLACK, "terminal")).toBe(false);
  });

  it("round-trips a saved layout and falls back when the payload is unusable", () => {
    const saved = {
      ...DEFAULT_LAYOUT,
      lastCompanion: "desktop" as const,
      narrowPrimary: "chat" as const,
    };
    expect(readLayout(writeLayout(saved)).lastCompanion).toBe("desktop");
    expect(readLayout(writeLayout(saved)).narrowPrimary).toBe("chat");
    expect(readLayout("not json")).toEqual(DEFAULT_LAYOUT);
    expect(readLayout(JSON.stringify({ version: 2 }))).toEqual(DEFAULT_LAYOUT);
  });
});
