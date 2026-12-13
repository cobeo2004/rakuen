import { describe, expect, it } from "vitest";
import { fakeDashboardData } from "../src/data/fake.ts";
import {
  applyEvidenceChanges,
  canCopyEvidenceLink,
  canDeleteEvidence,
  canRecapture,
  criteriaMet,
  duration,
  httpsUrl,
  nodeTotal,
  queryTrees,
  shortSha256,
  splitActive,
  treeGroupTotals,
  treeListQueries,
} from "../src/data/lists.ts";
import type { EvidenceQuery, TreeListQuery } from "../src/data/types.ts";
import {
  fixtureEvidence,
  fixtureTreeList,
  MEMBER_PROJECTS,
  visibleProjects,
} from "../src/fixtures/lists.ts";
import type { DemoState, Role } from "../src/router/routes.ts";

const ORG = "acme-labs";
const owner = { role: "owner" as Role, userId: "simon" };

function treesQuery(over: Partial<TreeListQuery> = {}): TreeListQuery {
  return {
    project: null,
    status: "all",
    needs: false,
    startedBy: null,
    q: null,
    sort: "activity",
    cursor: null,
    viewer: owner,
    ...over,
  };
}

function evidenceQuery(over: Partial<EvidenceQuery> = {}): EvidenceQuery {
  return {
    project: null,
    kind: "all",
    pr: null,
    task: null,
    unmet: false,
    stale: false,
    q: null,
    cursor: null,
    viewer: owner,
    ...over,
  };
}

const data = (state: DemoState = "running") => fakeDashboardData(state);

describe("trees list (B-52)", () => {
  it("counts the example org the way the handoff draws it", async () => {
    const list = await data().trees(ORG, treesQuery());
    expect(list.counts).toEqual({ all: 31, active: 7, finished: 24, needsYou: 1 });
    expect(list.total).toBe(31);
    expect(list.summary).toMatchObject({ running: 7, runningProjects: 4, needsYou: 1 });
    const split = splitActive(list.items);
    expect(split.needsYou).toHaveLength(1);
    expect(split.needsYou[0]?.treeKey).toBe("GH-212");
  });

  it("puts a second tree under Needs you in the waiting state", async () => {
    const list = await data("waiting").trees(ORG, treesQuery());
    expect(list.counts.needsYou).toBe(2);
  });

  it("filters by state, Needs you, project and text", async () => {
    const d = data();
    expect((await d.trees(ORG, treesQuery({ status: "active" }))).total).toBe(7);
    expect((await d.trees(ORG, treesQuery({ status: "finished" }))).total).toBe(24);
    const needs = await d.trees(ORG, treesQuery({ needs: true }));
    expect(needs.items.map((item) => item.treeKey)).toEqual(["GH-212"]);
    const project = await d.trees(ORG, treesQuery({ project: "docs-site" }));
    expect(project.items.every((item) => item.project === "docs-site")).toBe(true);
    expect((await d.trees(ORG, treesQuery({ q: "no tree is called this" }))).total).toBe(0);
  });

  it("shows members and viewers only the projects they are granted", async () => {
    const list = await data().trees(ORG, treesQuery({ viewer: { role: "viewer", userId: "v" } }));
    expect(list.projects).toEqual([...MEMBER_PROJECTS].sort());
    expect(list.items.every((item) => MEMBER_PROJECTS.includes(item.project))).toBe(true);
    expect(visibleProjects("owner")).toBeNull();
    expect(visibleProjects("admin")).toBeNull();
  });

  it("pages active trees apart from finished ones, so a long history hides none", () => {
    const now = Date.now();
    const base = fixtureTreeList("running", now);
    const finishedRow = base.find((tree) => tree.status === "succeeded");
    if (!finishedRow) throw new Error("fixture moved");
    const many = [
      ...base,
      ...Array.from({ length: 80 }, (_, index) => ({
        ...finishedRow,
        treeKey: `OLD-${index}`,
        rootTaskId: `old-${index}`,
      })),
    ];
    const active = queryTrees(many, treesQuery({ status: "active" }), null, now);
    expect(active.items).toHaveLength(7);
    expect(active.nextCursor).toBeNull();
    expect(active.counts).toMatchObject({ all: 111, active: 7, finished: 104 });
    const finished = queryTrees(many, treesQuery({ status: "finished" }), null, now);
    expect(finished.items).toHaveLength(50);
    expect(finished.nextCursor).not.toBeNull();
  });

  it("splits the default view into an active list and a finished list", () => {
    const { cursor: _cursor, ...base } = treesQuery();
    const plan = treeListQueries(base);
    expect(plan.grouped).toBe(true);
    expect(plan.main.status).toBe("active");
    expect(plan.finished?.status).toBe("finished");
    expect({ ...plan.main, status: "all" }).toEqual(base);
    for (const over of [
      { status: "finished" as const },
      { status: "active" as const },
      { sort: "usage" as const },
    ]) {
      const single = treeListQueries({ ...base, ...over });
      expect(single.grouped, JSON.stringify(over)).toBe(false);
      expect(single.main).toEqual({ ...base, ...over });
      expect(single.finished).toBeNull();
    }
  });

  it("sizes the groups from the server's totals, not the loaded rows", () => {
    const counts = { all: 111, active: 7, finished: 104, needsYou: 2 };
    expect(treeGroupTotals(counts, false)).toEqual({ needsYou: 2, inProgress: 5, finished: 104 });
    expect(treeGroupTotals(counts, true)).toEqual({ needsYou: 2, inProgress: 0, finished: 0 });
  });

  it("is empty for the empty example org whatever the state filter", async () => {
    const list = await data("empty").trees(ORG, treesQuery({ status: "finished" }));
    expect(list.items).toEqual([]);
    expect(list.counts.finished).toBe(0);
  });

  it("is empty for an empty org", async () => {
    const list = await data("empty").trees(ORG, treesQuery());
    expect(list.counts).toEqual({ all: 0, active: 0, finished: 0, needsYou: 0 });
    expect(list.items).toEqual([]);
  });

  it("opens every row as a tree", async () => {
    const d = data();
    const list = await d.trees(ORG, treesQuery());
    for (const item of list.items) {
      const tree = await d.tree("rakuen", item.treeKey);
      expect(tree, item.treeKey).not.toBeNull();
      expect(nodeTotal(item)).toBeGreaterThan(0);
    }
  });
});

describe("evidence index (B-52)", () => {
  it("counts kinds, unmet groups and stale items", async () => {
    const index = await data().evidence(ORG, evidenceQuery());
    expect(index.counts).toEqual({
      all: 13,
      screenshot: 4,
      recording: 2,
      testLog: 5,
      other: 2,
      unmetGroups: 2,
      stale: 1,
    });
    expect(index.groups.map((group) => group.pr?.number ?? null)).toEqual([49, 45, 48, null]);
  });

  it("filters by kind, PR, task, unmet and stale", async () => {
    const d = data();
    const logs = await d.evidence(ORG, evidenceQuery({ kind: "test-log" }));
    expect(logs.groups.flatMap((g) => g.items).every((i) => i.kind === "test-log")).toBe(true);
    const pr = await d.evidence(ORG, evidenceQuery({ pr: "49" }));
    expect(pr.groups.map((group) => group.pr?.number)).toEqual([49]);
    const stale = await d.evidence(ORG, evidenceQuery({ stale: true }));
    expect(stale.groups.flatMap((g) => g.items).map((i) => i.id)).toEqual(["log_8"]);
    const unmet = await d.evidence(ORG, evidenceQuery({ unmet: true }));
    expect(unmet.groups.every((group) => criteriaMet(group) < group.criteria.length)).toBe(true);
  });

  it("hides evidence from projects the reader can't see", async () => {
    const d = data();
    const viewer = { role: "viewer" as Role, userId: "v" };
    const index = await d.evidence(ORG, evidenceQuery({ viewer }));
    expect(index.counts.all).toBe(11);
    expect(index.groups.every((group) => MEMBER_PROJECTS.includes(group.project))).toBe(true);
    expect(await d.evidenceItem(ORG, "rec_9", viewer)).toBeNull();
    expect(await d.evidenceItem(ORG, "rec_9", owner)).not.toBeNull();
  });

  it("is empty for an empty org", async () => {
    expect((await data("empty").evidence(ORG, evidenceQuery())).counts.all).toBe(0);
  });
});

describe("evidence actions (Simon's decisions, 12 Dec)", () => {
  it("lets everyone copy a signed link, members re-capture, and owners and admins delete", () => {
    for (const role of ["owner", "admin", "member", "viewer"] as Role[]) {
      expect(canCopyEvidenceLink(role), role).toBe(true);
    }
    expect(canRecapture("member")).toBe(true);
    expect(canRecapture("viewer")).toBe(false);
    expect(canDeleteEvidence("owner")).toBe(true);
    expect(canDeleteEvidence("admin")).toBe(true);
    expect(canDeleteEvidence("member")).toBe(false);
    expect(canDeleteEvidence("viewer")).toBe(false);
  });

  it("requests a re-capture once, only for stale evidence, never as a viewer", async () => {
    const d = data();
    const member = { role: "member" as Role, userId: "dana" };
    await expect(d.recaptureEvidence("log_8", { role: "viewer", userId: "v" })).rejects.toThrow();
    await expect(d.recaptureEvidence("log_9", member)).rejects.toThrow(/pull request head/);
    const request = await d.recaptureEvidence("log_8", member);
    expect(request.requestedBy).toBe("dana");
    expect(request.requestedByName).toBe("A teammate");
    await expect(d.recaptureEvidence("log_8", member)).rejects.toThrow(/already pending/);
    const item = await d.evidenceItem(ORG, "log_8", member);
    expect(item?.items[0]?.recapture?.requestedBy).toBe("dana");
  });

  it("deletes for owners and admins, and the criterion it proved goes unproven", async () => {
    const d = data();
    await expect(
      d.deleteEvidence("shot_31", null, { role: "member", userId: "dana" }),
    ).rejects.toThrow(/owners and admins/);
    const before = await d.evidence(ORG, evidenceQuery({ pr: "49" }));
    await d.deleteEvidence("shot_31", "shows a secret", { role: "admin", userId: "ana" });
    const after = await d.evidence(ORG, evidenceQuery({ pr: "49" }));
    expect(after.counts.all).toBe(before.counts.all - 1);
    expect(await d.evidenceItem(ORG, "shot_31", owner)).toBeNull();
    // Another example source starts again from the fixtures.
    expect(await data().evidenceItem(ORG, "shot_31", owner)).not.toBeNull();
  });

  it("marks a criterion unproven when its only proof is deleted", () => {
    const groups = fixtureEvidence("running", Date.now());
    const group = groups.find((g) => g.items.some((i) => i.id === "shot_31"));
    if (!group) throw new Error("fixture moved");
    const ids = group.items
      .filter((i) => i.id === "shot_31")
      .flatMap((i) => i.claims.map((c) => c.id));
    const only = ids.filter(
      (id) => group.items.filter((i) => i.claims.some((c) => c.id === id)).length === 1,
    );
    const changed = applyEvidenceChanges(groups, new Set(["shot_31"]), new Map());
    const next = changed.find((g) => g.pr?.number === group.pr?.number);
    for (const id of only) {
      expect(next?.criteria.find((c) => c.id === id)?.met, id).toBe(false);
    }
  });

  it("an example link resolves to nothing", async () => {
    expect(await data().evidenceLink("shot_31")).toBeNull();
  });
});

describe("links", () => {
  it("only lets https URLs through", () => {
    expect(httpsUrl("https://github.com/acme/rakuen/pull/49")).toBe(
      "https://github.com/acme/rakuen/pull/49",
    );
    expect(httpsUrl("HTTPS://GitHub.com/acme/rakuen/pull/49")).toBe(
      "https://github.com/acme/rakuen/pull/49",
    );
    for (const bad of [
      "javascript:alert(1)",
      "http://example.com",
      "data:text/html,x",
      "/relative",
      "",
      null,
    ]) {
      expect(httpsUrl(bad), String(bad)).toBeNull();
    }
  });
});

describe("evidence formatting", () => {
  it("formats durations and short hashes", () => {
    expect(duration(83)).toBe("1:23");
    expect(duration(5)).toBe("0:05");
    expect(shortSha256("a".repeat(64)).length).toBeLessThan(64);
  });
});
