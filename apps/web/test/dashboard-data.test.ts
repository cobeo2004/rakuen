import { describe, expect, it } from "vitest";
import { applyTreeEvents, dedupeBySeq, initialLiveState } from "../src/data/events.ts";
import { scriptedEventSource } from "../src/data/fake.ts";
import {
  filterNotes,
  greeting,
  lockoutMinutes,
  projectTone,
  statusTone,
  treeSummary,
  visibleNotes,
} from "../src/data/status.ts";
import { buildTree, flattenTree, parentIndex } from "../src/data/tree.ts";
import type { FlatTask, TreeEvent } from "../src/data/types.ts";
import { formatTokens, formatUsd, sumUsage, usageParts } from "../src/data/usage.ts";
import {
  fixtureMemory,
  fixtureTasks,
  fixtureTree,
  ROOT_ID,
  scriptedEvents,
} from "../src/fixtures/acme.ts";

function flat(
  id: string,
  parentId: string | null,
  depth: number,
  extra: Partial<FlatTask> = {},
): FlatTask {
  return {
    id,
    parentId,
    rootId: "r",
    depth,
    title: id,
    harness: "claude",
    role: parentId ? "worker" : "captain",
    roleTag: null,
    status: "running",
    statusLabel: "Running",
    turn: 1,
    progress: 10,
    usage: { tokens: 1000, usd: 0.1, kind: "api" },
    prNumber: null,
    lastError: null,
    ...extra,
  };
}

function ev(
  seq: number,
  taskId: string,
  type: string,
  payload: Record<string, unknown> = {},
): TreeEvent {
  return {
    id: `e${seq}`,
    seq,
    type,
    ts: "2026-12-11T00:00:00.000Z",
    taskId,
    rootId: "r",
    projectId: "p",
    payload,
  };
}

describe("tree building", () => {
  const tasks = [
    flat("r", null, 0),
    flat("b", "r", 1),
    flat("a", "r", 1),
    flat("a1", "a", 2),
    flat("a2", "a", 2),
    flat("orphan", "missing", 3),
    { ...flat("other", null, 0), rootId: "x" },
  ];

  it("nests flat tasks by parentId under the root, in input order", () => {
    const root = buildTree(tasks, "r");
    expect(root?.task.id).toBe("r");
    expect(root?.children.map((child) => child.task.id)).toEqual(["b", "a", "orphan"]);
    expect(root?.children[1]?.children.map((child) => child.task.id)).toEqual(["a1", "a2"]);
  });

  it("recomputes depth from the nesting and drops other trees", () => {
    const rows = flattenTree(buildTree(tasks, "r"), new Set());
    expect(rows.map((row) => [row.task.id, row.depth])).toEqual([
      ["r", 0],
      ["b", 1],
      ["a", 1],
      ["a1", 2],
      ["a2", 2],
      ["orphan", 1],
    ]);
    expect(rows.find((row) => row.task.id === "orphan")?.task.depth).toBe(1);
  });

  it("returns null without the root", () => {
    expect(buildTree(tasks, "nope")).toBeNull();
    expect(flattenTree(null, new Set())).toEqual([]);
  });

  it("hides collapsed children and reports aria positions and guides", () => {
    const rows = flattenTree(buildTree(tasks, "r"), new Set(["a"]));
    expect(rows.map((row) => row.task.id)).toEqual(["r", "b", "a", "orphan"]);
    const a = rows.find((row) => row.task.id === "a");
    expect(a).toMatchObject({ hasChildren: true, expanded: false, posInSet: 2, setSize: 3 });
    const open = flattenTree(buildTree(tasks, "r"), new Set());
    expect(open.find((row) => row.task.id === "a1")?.guides).toEqual([true]);
    expect(parentIndex(open, 3)).toBe(2);
    expect(parentIndex(open, 0)).toBe(-1);
  });

  it("builds the fixture tree to the designed nine nodes, depth 2", () => {
    const rows = flattenTree(buildTree(fixtureTasks("running"), ROOT_ID), new Set());
    expect(rows).toHaveLength(9);
    expect(Math.max(...rows.map((row) => row.depth))).toBe(2);
    expect(flattenTree(buildTree(fixtureTasks("empty"), ROOT_ID), new Set())).toHaveLength(1);
  });
});

describe("usage formatting", () => {
  it("abbreviates tokens", () => {
    expect(formatTokens(0)).toBe("0");
    expect(formatTokens(950)).toBe("950");
    expect(formatTokens(1500)).toBe("1.5k");
    expect(formatTokens(41_000)).toBe("41k");
    expect(formatTokens(212_400)).toBe("212k");
    expect(formatTokens(1_420_000)).toBe("1.42M");
    expect(formatTokens(4_000_000)).toBe("4M");
    expect(formatTokens(4_820_000)).toBe("4.82M");
    expect(formatTokens(12_500_000)).toBe("12.5M");
  });

  it("marks notional spend with ≈$ and real spend with $", () => {
    expect(formatUsd(1.84, "notional")).toBe("≈$1.84");
    expect(formatUsd(0.29, "api")).toBe("$0.29");
    expect(usageParts({ tokens: 212_000, usd: 1.84, kind: "notional" })).toEqual({
      tokens: "212k",
      money: "≈$1.84",
      notional: true,
    });
    expect(usageParts({ tokens: 96_000, usd: 0.29, kind: "api" })).toEqual({
      tokens: "96k",
      money: "$0.29",
      notional: false,
    });
    expect(usageParts({ tokens: 0, usd: null, kind: "api" }).money).toBeNull();
  });

  it("sums api and notional spend separately", () => {
    expect(
      sumUsage([
        { tokens: 10, usd: 1.1, kind: "api" },
        { tokens: 5, usd: 0.2, kind: "notional" },
        { tokens: 1, usd: null, kind: "api" },
      ]),
    ).toEqual({ tokens: 16, api: 1.1, notional: 0.2 });
  });
});

describe("live tree reducer", () => {
  const base = initialLiveState(
    [flat("r", null, 0), flat("w", "r", 1)],
    [ev(2, "r", "x"), ev(1, "r", "x"), ev(2, "r", "x")],
  );

  it("starts from a deduped snapshot, newest first", () => {
    expect(base.events.map((event) => event.seq)).toEqual([2, 1]);
    expect(base.lastSeq).toBe(2);
  });

  it("applies events in seq order, whatever order they arrive in", () => {
    const next = applyTreeEvents(base, [
      ev(4, "w", "status", { progress: 80, statusLabel: "Running · turn 3" }),
      ev(3, "w", "status", { progress: 50 }),
    ]);
    expect(next.tasks.find((task) => task.id === "w")?.progress).toBe(80);
    expect(next.tasks.find((task) => task.id === "w")?.statusLabel).toBe("Running · turn 3");
    expect(next.events.map((event) => event.seq)).toEqual([4, 3, 2, 1]);
    expect(next.lastSeq).toBe(4);
  });

  it("drops replays at or below lastSeq and duplicates inside a batch", () => {
    const once = applyTreeEvents(base, [ev(3, "w", "status", { progress: 50 })]);
    const replay = applyTreeEvents(once, [ev(3, "w", "status", { progress: 99 }), ev(1, "r", "x")]);
    expect(replay.tasks).toBe(once.tasks);
    expect(replay.events).toBe(once.events);
    expect(replay.dropped).toBe(2);
    const batch = applyTreeEvents(base, [
      ev(5, "w", "status", { progress: 60 }),
      ev(5, "w", "status", { progress: 1 }),
    ]);
    expect(batch.events.filter((event) => event.seq === 5)).toHaveLength(1);
    expect(batch.tasks.find((task) => task.id === "w")?.progress).toBe(60);
  });

  it("handles questions, PRs, failures and spawned subtasks", () => {
    const next = applyTreeEvents(base, [
      ev(3, "w", "question", { text: "?" }),
      ev(4, "r", "pr.opened", { prNumber: 7 }),
      ev(5, "r", "subtask.spawned", { task: { id: "n", title: "New", harness: "gemini" } }),
      ev(6, "n", "turn.failed", { error: "boom" }),
    ]);
    expect(next.tasks.find((task) => task.id === "w")).toMatchObject({
      status: "waiting",
      statusLabel: "Needs input",
    });
    expect(next.tasks.find((task) => task.id === "r")?.prNumber).toBe(7);
    expect(next.tasks.find((task) => task.id === "n")).toMatchObject({
      parentId: "r",
      status: "failed",
      lastError: "boom",
    });
  });

  it("dedupeBySeq keeps the first of each seq", () => {
    expect(
      dedupeBySeq([ev(1, "a", "x"), ev(1, "b", "x"), ev(2, "a", "x")]).map((e) => e.taskId),
    ).toEqual(["a", "a"]);
  });

  it("the fake source plays the fixture script, and the replay never duplicates a seq", () => {
    let tick: (() => void) | null = null;
    const source = scriptedEventSource(scriptedEvents("running"), 10, {
      set: ((fn: () => void) => {
        tick = fn;
        return 1;
      }) as unknown as typeof setInterval,
      clear: (() => {
        tick = null;
      }) as typeof clearInterval,
    });
    const tree = fixtureTree("running");
    let state = initialLiveState(tree.tasks, tree.events);
    const stop = source.subscribe(ROOT_ID, (events) => {
      state = applyTreeEvents(state, events);
    });
    for (let i = 0; i < 10 && tick; i += 1) (tick as () => void)();
    stop();
    const seqs = state.events.map((event) => event.seq);
    expect(new Set(seqs).size).toBe(seqs.length);
    expect(state.dropped).toBe(1);
    expect(state.tasks.find((task) => task.id === "task-web")?.progress).toBe(81);
    expect(state.tasks.find((task) => task.id === "task-docs")?.status).toBe("running");
  });
});

describe("status selectors", () => {
  it("reads a running task with an open PR as review", () => {
    expect(statusTone({ status: "running", prNumber: 48 })).toBe("review");
    expect(statusTone({ status: "running", prNumber: null })).toBe("running");
    expect(statusTone({ status: "waiting", prNumber: null })).toBe("waiting");
  });

  it("summarises a tree", () => {
    const summary = treeSummary(fixtureTasks("waiting"));
    expect(summary).toMatchObject({ nodes: 9, needsYou: 1, done: 2, depth: 2 });
  });

  it("colours the project dot: failed, then waiting, then running, then idle", () => {
    expect(projectTone({ lastRunFailed: true, needsYou: 1, running: 1 })).toBe("failed");
    expect(projectTone({ lastRunFailed: false, needsYou: 1, running: 1 })).toBe("waiting");
    expect(projectTone({ lastRunFailed: false, needsYou: 0, running: 2 })).toBe("running");
    expect(projectTone({ lastRunFailed: false, needsYou: 0, running: 0 })).toBe("succeeded");
  });

  it("filters notes by role and by the segmented filter", () => {
    const notes = fixtureMemory("running").notes;
    expect(visibleNotes(notes, "owner")).toHaveLength(5);
    expect(
      visibleNotes(notes, "viewer").every(
        (note) => note.status === "approved" || note.status === "auto",
      ),
    ).toBe(true);
    expect(visibleNotes(notes, "member").some((note) => note.status === "rejected")).toBe(false);
    expect(filterNotes(notes, "review").map((note) => note.id)).toEqual(["n-1", "n-4"]);
    expect(filterNotes(notes, "mine").map((note) => note.id)).toEqual(["n-3"]);
    expect(filterNotes(notes, "live")).toHaveLength(2);
  });

  it("greets by local hour and rounds lockout up to minutes", () => {
    expect(greeting(9)).toBe("Good morning");
    expect(greeting(14)).toBe("Good afternoon");
    expect(greeting(19)).toBe("Good evening");
    expect(lockoutMinutes(720)).toBe(12);
    expect(lockoutMinutes(721)).toBe(13);
    expect(lockoutMinutes(0)).toBe(1);
  });
});
