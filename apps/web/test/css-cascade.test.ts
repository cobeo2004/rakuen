import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { canFit, teardownTerminal } from "../src/terminal/keys.ts";
import { alignedScrollTarget } from "../src/ui/responsive.tsx";

const here = path.dirname(fileURLToPath(import.meta.url));
const stylesDir = path.join(here, "../src/styles");
const srcDir = path.join(here, "../src");

interface Rule {
  selector: string;
  body: string;
  /** Enclosing at-rules, outermost first, e.g. ["@layer components"]. */
  context: string[];
}

/** A small CSS walker: every style rule with the at-rules around it. */
function rulesOf(source: string): Rule[] {
  const text = source.replace(/\/\*[\s\S]*?\*\//g, "");
  const rules: Rule[] = [];
  const stack: string[] = [];
  let start = 0;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === "{") {
      const prelude = text.slice(start, index).trim();
      if (prelude.startsWith("@")) {
        stack.push(prelude);
        start = index + 1;
        continue;
      }
      const end = text.indexOf("}", index);
      rules.push({ selector: prelude, body: text.slice(index + 1, end), context: [...stack] });
      index = end;
      start = end + 1;
    } else if (char === "}") {
      stack.pop();
      start = index + 1;
    } else if (char === ";" && text.slice(start, index).trim().startsWith("@")) {
      start = index + 1;
    }
  }
  return rules;
}

const cssFiles = readdirSync(stylesDir).filter((name) => name.endsWith(".css"));
const allRules = cssFiles.flatMap((name) =>
  rulesOf(readFileSync(path.join(stylesDir, name), "utf8")).map((rule) => ({
    ...rule,
    file: name,
  })),
);

function tsxFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return tsxFiles(full);
    return entry.name.endsWith(".tsx") ? [full] : [];
  });
}

describe("component CSS and Tailwind hide utilities (QA, B-51)", () => {
  it("keeps the .btn and .ibtn base rules in the components layer", () => {
    const base = (selector: string) =>
      allRules.filter((rule) => rule.selector === selector && /\bdisplay\s*:/.test(rule.body));
    for (const selector of [".btn", ".ibtn"]) {
      const found = base(selector);
      expect(found.length).toBeGreaterThan(0);
      for (const rule of found) expect(rule.context).toContain("@layer components");
    }
  });

  // Limit: this reads literal className strings and template literals only. A
  // class name built elsewhere (a variable, a prop like OverflowMenu's
  // className, clsx-style joins) isn't seen, so check those by hand.
  it("lets no unlayered display rule beat a hide or show utility on the same element", () => {
    // Classes whose plain, unlayered rule (outside any @media) sets display.
    const unlayered = new Set(
      allRules
        .filter((rule) => rule.context.length === 0 && /\bdisplay\s*:/.test(rule.body))
        .flatMap((rule) => rule.selector.split(","))
        .map((part) => /^\.([\w-]+)$/.exec(part.trim())?.[1])
        .filter((name): name is string => Boolean(name)),
    );
    // The walker sees plain component rules (sanity check that this test can fail).
    expect(unlayered.has("chip")).toBe(true);
    expect(unlayered.has("btn")).toBe(false);
    const utility =
      /^(?:(?:max-)?(?:sm|md|lg|xl|2xl):)?(?:hidden|flex|inline-flex|grid|block|inline|inline-block)$/;
    const clashes: string[] = [];
    for (const file of tsxFiles(srcDir)) {
      const source = readFileSync(file, "utf8");
      for (const match of source.matchAll(/className=(?:"([^"]*)"|\{`([^`]*)`\})/g)) {
        const names = (match[1] ?? match[2] ?? "").split(/\s+/);
        const component = names.filter((name) => unlayered.has(name));
        const display = names.filter((name) => utility.test(name));
        if (component.length > 0 && display.length > 0) {
          clashes.push(`${path.relative(srcDir, file)}: ${[...component, ...display].join(" ")}`);
        }
      }
    }
    expect(clashes).toEqual([]);
  });

  it("keeps the wide button's flex layout although `block` is also a utility", () => {
    const wide = allRules.find((rule) => rule.selector === ".btn.block");
    expect(wide?.context).toEqual([]);
    expect(wide?.body).toMatch(/display:\s*flex/);
  });

  it("keeps usage values on one line only below 1024, so desktop wraps as on main", () => {
    const nowrap = allRules.filter((rule) => rule.selector === ".nowrap");
    expect(nowrap.length).toBeGreaterThan(0);
    for (const rule of nowrap) expect(rule.context).toEqual(["@media (max-width: 1023px)"]);
  });

  it("hides the usage cell in a phone tree row (two lines, tokens once)", () => {
    const usage = allRules.find(
      (rule) =>
        rule.selector === ".tree-table .tree-row > td.cell-usage" &&
        rule.context.includes("@media (max-width: 767px)"),
    );
    expect(usage?.body).toMatch(/display:\s*none/);
  });

  it("lets a tablet header's Request pause form shrink so More stays on screen", () => {
    const form = allRules.find(
      (rule) =>
        rule.selector === ".ws-head > form.row2" &&
        rule.context.includes("@media (min-width: 768px) and (max-width: 1023px)"),
    );
    expect(form?.body).toMatch(/flex:\s*0 1 auto/);
    expect(form?.body).toMatch(/min-width:\s*0/);
  });

  it("sets 16px text on inputs below 1024 so iOS doesn't zoom", () => {
    const inputs = allRules.find(
      (rule) =>
        rule.selector.startsWith("input:not(") &&
        rule.context.includes("@media (max-width: 1023px), (pointer: coarse)"),
    );
    expect(inputs?.selector).toContain("textarea");
    expect(inputs?.body).toMatch(/font-size:\s*16px/);
  });
});

describe("sideways rows start on a whole label (QA: tabs show half a label)", () => {
  // Six tabs, 16px padding: Log, Desktop, Tool calls, Messages, Errors, Files changed.
  const items = [
    { left: 16, width: 70 },
    { left: 106, width: 70 },
    { left: 196, width: 90 },
    { left: 306, width: 100 },
    { left: 426, width: 70 },
    { left: 516, width: 160 },
  ];
  const row = { clientWidth: 358, padding: 16, fade: 24, maxScroll: 692 - 358 };

  it("picks the furthest label start that still shows the active tab whole", () => {
    expect(alignedScrollTarget(row, items, 4)).toEqual({ left: 290, extra: 0 });
  });

  it("asks for end space when the last tab can only start a whole label past the end", () => {
    expect(alignedScrollTarget(row, items, 5)).toEqual({ left: 410, extra: 76 });
  });

  it("puts an earlier tab at the left edge, never below zero", () => {
    expect(alignedScrollTarget(row, items, 1)).toEqual({ left: 90, extra: 0 });
    expect(alignedScrollTarget(row, items, 0)).toEqual({ left: 0, extra: 0 });
  });

  it("returns nothing for a missing active item", () => {
    expect(alignedScrollTarget(row, items, -1)).toBeNull();
  });
});

describe("terminal fit guard (QA: xterm 'dimensions' error)", () => {
  it("fits only a laid-out host that is in the page", () => {
    expect(canFit({ isConnected: true, clientWidth: 358, clientHeight: 300 })).toBe(true);
    expect(canFit({ isConnected: true, clientWidth: 0, clientHeight: 300 })).toBe(false);
    expect(canFit({ isConnected: true, clientWidth: 358, clientHeight: 0 })).toBe(false);
    expect(canFit({ isConnected: false, clientWidth: 358, clientHeight: 300 })).toBe(false);
  });
});

describe("terminal teardown (QA: xterm 'dimensions' error)", () => {
  it("detaches at once and disposes after a timer xterm queued when it opened", () => {
    vi.useFakeTimers();
    try {
      const calls: string[] = [];
      let disposed = false;
      const term = {
        element: { remove: () => calls.push("remove") },
        dispose: () => {
          disposed = true;
          calls.push("dispose");
        },
      };
      // Like xterm's viewport: a sync queued at open that fails once disposed.
      setTimeout(() => {
        if (disposed)
          throw new TypeError("Cannot read properties of undefined (reading 'dimensions')");
        calls.push("sync");
      }, 0);
      teardownTerminal(term);
      expect(calls).toEqual(["remove"]);
      expect(() => vi.runAllTimers()).not.toThrow();
      expect(calls).toEqual(["remove", "sync", "dispose"]);
    } finally {
      vi.useRealTimers();
    }
  });
});
