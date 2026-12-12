import { readFileSync } from "node:fs";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterContextProvider,
} from "@tanstack/react-router";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { buildTree, flattenTree } from "../src/data/tree.ts";
import {
  ancestorsOf,
  expandAll,
  nextRowAnchor,
  type RowAnchor,
  rowAnchorId,
  showAnchoredRow,
  taskFromHash,
  treeRowHref,
  treeTaskIds,
} from "../src/data/treeAnchor.ts";
import type { FlatTask } from "../src/data/types.ts";
import { fixtureTasks, ROOT_ID } from "../src/fixtures/acme.ts";
import {
  historyKeyOf,
  reachedByHistoryStep,
  watchHistorySteps,
} from "../src/router/historySteps.ts";
import { TreeTable } from "../src/screens/TaskTree.tsx";

/** The live tree fixture: captain › api › db and tests, captain › web › enrol and evidence, … */
const tasks = fixtureTasks("running");
const root = buildTree(tasks, ROOT_ID);

describe("row ids and the link in (handoff §3b)", () => {
  it("gives each row the id task-<taskId>, escaped so any id is a valid fragment", () => {
    expect(rowAnchorId("task-api")).toBe("task-task-api");
    expect(rowAnchorId("0b5e2c1a-9a4f-4c2e-8f7e-1d2c3b4a5f60")).toBe(
      "task-0b5e2c1a-9a4f-4c2e-8f7e-1d2c3b4a5f60",
    );
    expect(rowAnchorId("a b#c/d")).toBe("task-a%20b%23c%2Fd");
  });

  it("links the task page to #task-<taskId> in its live tree", () => {
    expect(treeRowHref("/o/acme-labs/p/rakuen", "LIN-142", "task-verifier")).toBe(
      "/o/acme-labs/p/rakuen/trees/LIN-142#task-task-verifier",
    );
    const source = readFileSync(new URL("../src/screens/TaskDetail.tsx", import.meta.url), "utf8");
    expect(source).toContain("to={treeRowHref(base, detail.treeKey, task.id)}");
    expect(source).not.toMatch(/trees\/\$\{detail\.treeKey\}#/);
  });

  it("renders every tree row with its anchor id and the anchored row selected", () => {
    const router = createRouter({
      routeTree: createRootRoute(),
      history: createMemoryHistory({ initialEntries: ["/o/acme-labs/p/rakuen/trees/LIN-142"] }),
    });
    const anchor: RowAnchor = { navKey: "k", taskId: "task-db", expand: [], move: false };
    const table = createElement(TreeTable, {
      rows: flattenTree(root, new Set()),
      org: "acme-labs",
      project: "rakuen",
      onToggle: () => {},
      anchor,
      captainMessage: null,
    });
    // The provider's props type requires `children`, so they go in its props.
    const provider = { router, children: table };
    const html = renderToStaticMarkup(createElement(RouterContextProvider, provider));
    for (const task of tasks) expect(html).toContain(`id="${rowAnchorId(task.id)}"`);
    expect(html.match(/aria-selected="true"/g)).toHaveLength(1);
    expect(html).toMatch(/id="task-task-db"[^>]*aria-selected="true"/);
  });
});

describe("which row a hash names", () => {
  const ids = treeTaskIds(root);

  it("reads the new #task-<taskId> form", () => {
    expect(taskFromHash("#task-task-verifier", ids)).toBe("task-verifier");
    expect(taskFromHash("task-task-db", ids)).toBe("task-db");
  });

  it("still reads the bare #<taskId> form of links already shared", () => {
    expect(taskFromHash("#task-verifier", ids)).toBe("task-verifier");
    expect(taskFromHash("#task-captain", ids)).toBe("task-captain");
  });

  it("prefers the new form when both forms name a task", () => {
    expect(taskFromHash("#task-x", new Set(["x", "task-x"]))).toBe("x");
  });

  it("reads escaped ids, encoded or already decoded", () => {
    const odd = new Set(["a b#c/d", "0b5e2c1a-9a4f"]);
    expect(taskFromHash(`#${rowAnchorId("a b#c/d")}`, odd)).toBe("a b#c/d");
    expect(taskFromHash("#task-a b#c/d", odd)).toBe("a b#c/d");
    expect(taskFromHash("#task-0b5e2c1a-9a4f", odd)).toBe("0b5e2c1a-9a4f");
    expect(taskFromHash("#task-%E0%A4%A", odd)).toBeNull();
  });

  it("names nothing for an empty hash, an unknown id or a task in another tree", () => {
    expect(taskFromHash("", ids)).toBeNull();
    expect(taskFromHash("#", ids)).toBeNull();
    expect(taskFromHash("#task-nope", ids)).toBeNull();
    expect(taskFromHash("#needs-you", ids)).toBeNull();
    const other: FlatTask = { ...(tasks[1] as FlatTask), id: "task-other", rootId: "root-2" };
    const otherIds = treeTaskIds(buildTree([...tasks, other], ROOT_ID));
    expect(taskFromHash("#task-task-other", otherIds)).toBeNull();
  });
});

describe("expanding ancestors so the row renders", () => {
  it("finds a task's ancestors in the tree, root first", () => {
    expect(ancestorsOf(root, "task-db")).toEqual(["task-captain", "task-api"]);
    expect(ancestorsOf(root, "task-captain")).toEqual([]);
    expect(ancestorsOf(root, "task-nope")).toBeNull();
  });

  it("opens collapsed ancestors and leaves other branches as they are", () => {
    const collapsed = new Set(["task-captain", "task-api", "task-web"]);
    expect(flattenTree(root, collapsed).map((row) => row.task.id)).not.toContain("task-db");
    const opened = expandAll(collapsed, ancestorsOf(root, "task-db") ?? []);
    expect([...opened]).toEqual(["task-web"]);
    expect(flattenTree(root, opened).map((row) => row.task.id)).toContain("task-db");
    expect(flattenTree(root, opened).map((row) => row.task.id)).not.toContain("task-enrol");
  });

  it("keeps the same set when every ancestor is already open", () => {
    const collapsed = new Set(["task-web"]);
    expect(expandAll(collapsed, ["task-captain", "task-api"])).toBe(collapsed);
  });
});

describe("one anchor per navigation", () => {
  const nav = { navKey: "k1 /o/acme-labs/p/rakuen/trees/LIN-142#task-task-db", root };

  it("after a click or a load, selects, expands, scrolls and focuses the row", () => {
    expect(nextRowAnchor(null, { ...nav, hash: "#task-task-db", fromHistory: false })).toEqual({
      navKey: nav.navKey,
      taskId: "task-db",
      expand: ["task-captain", "task-api"],
      move: true,
    });
  });

  it("on back and forward, selects and expands but leaves scrolling to the browser", () => {
    const anchor = nextRowAnchor(null, { ...nav, hash: "#task-task-db", fromHistory: true });
    expect(anchor).toMatchObject({ taskId: "task-db", expand: ["task-captain", "task-api"] });
    expect(anchor?.move).toBe(false);
  });

  it("opens an unknown id at the top with nothing selected", () => {
    expect(nextRowAnchor(null, { ...nav, hash: "#task-nope", fromHistory: false })).toEqual({
      navKey: nav.navKey,
      taskId: null,
      expand: [],
      move: false,
    });
  });

  it("waits for the tree to load", () => {
    expect(
      nextRowAnchor(null, { ...nav, root: null, hash: "#task-task-db", fromHistory: false }),
    ).toBe(null);
  });

  it("does not move again when a row arrives later on the event stream", () => {
    const unknown = nextRowAnchor(null, { ...nav, hash: "#task-task-late", fromHistory: false });
    const late: FlatTask = { ...(tasks[1] as FlatTask), id: "task-late", parentId: ROOT_ID };
    const grown = buildTree([...tasks, late], ROOT_ID);
    const again = nextRowAnchor(unknown, {
      ...nav,
      root: grown,
      hash: "#task-task-late",
      fromHistory: false,
    });
    expect(again).toBe(unknown);
    expect(again?.taskId).toBeNull();
  });

  it("works the anchor out again on the next navigation", () => {
    const first = nextRowAnchor(null, { ...nav, hash: "#task-task-db", fromHistory: false });
    const second = nextRowAnchor(first, {
      ...nav,
      navKey: "k2 /o/acme-labs/p/rakuen/trees/LIN-142#task-task-enrol",
      hash: "#task-task-enrol",
      fromHistory: false,
    });
    expect(second?.taskId).toBe("task-enrol");
    expect(second?.expand).toEqual(["task-captain", "task-web"]);
  });
});

describe("showing the row", () => {
  it("scrolls it to the top of the view instantly, then focuses it without scrolling", () => {
    const calls: string[] = [];
    showAnchoredRow({
      scrollIntoView: (options) => calls.push(`scroll ${JSON.stringify(options)}`),
      focus: (options) => calls.push(`focus ${JSON.stringify(options)}`),
    });
    expect(calls).toEqual([
      'scroll {"block":"start","behavior":"instant"}',
      'focus {"preventScroll":true}',
    ]);
  });

  it("keeps the row clear of the sticky header with scroll-margin-top", () => {
    const css = readFileSync(new URL("../src/styles/dashboard.css", import.meta.url), "utf8");
    const rule = css.match(/\.tree-row \{[^}]*\}/)?.[0] ?? "";
    expect(rule).toContain(
      "scroll-margin-top: calc(var(--tree-sticky-top, 0px) + var(--space-4));",
    );
  });
});

describe("history steps", () => {
  it("tells an entry reached by back or forward from one reached by a click or a load", () => {
    const target = new EventTarget();
    const stop = watchHistorySteps(target);
    const pop = (state: unknown) =>
      target.dispatchEvent(Object.assign(new Event("popstate"), { state }));
    expect(reachedByHistoryStep("k-tree")).toBe(false);
    pop({ __TSR_key: "k-tree", __TSR_index: 1 });
    expect(reachedByHistoryStep("k-tree")).toBe(true);
    // A click after that pushes a new entry with a new key.
    expect(reachedByHistoryStep("k-new")).toBe(false);
    pop({ key: "k-task", __TSR_index: 0 });
    expect(reachedByHistoryStep("k-tree")).toBe(false);
    expect(reachedByHistoryStep("k-task")).toBe(true);
    pop(null);
    expect(reachedByHistoryStep("k-task")).toBe(false);
    expect(reachedByHistoryStep("")).toBe(false);
    stop();
    pop({ __TSR_key: "k-after-stop" });
    expect(reachedByHistoryStep("k-after-stop")).toBe(false);
  });

  it("reads the key TanStack stores with each entry", () => {
    expect(historyKeyOf({ __TSR_key: "a", key: "b" })).toBe("a");
    expect(historyKeyOf({ key: "b" })).toBe("b");
    expect(historyKeyOf({ __TSR_index: 0 })).toBeNull();
    expect(historyKeyOf("x")).toBeNull();
  });
});
