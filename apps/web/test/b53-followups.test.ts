import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { isNoAccess, NoAccessError, noAccessTo, retryUnlessNoAccess } from "../src/data/errors.ts";
import { fakeDashboardData } from "../src/data/fake.ts";
import { nextAfterDelete } from "../src/data/lists.ts";
import { MEMBER_PROJECTS } from "../src/fixtures/lists.ts";
import { afterDeleteLanding, focusThumb } from "../src/screens/evidenceNav.ts";
import { backStepFor } from "../src/shell/PhoneChrome.tsx";
import { principalFrom, roleName } from "../src/shell/principal.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const lists = readFileSync(path.join(here, "../src/styles/lists.css"), "utf8");
const dashboard = readFileSync(path.join(here, "../src/styles/dashboard.css"), "utf8");

const click = { button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false };

describe("PhoneChrome top-bar Back click (B-53)", () => {
  it("a plain left click asks to step back to the link's path, without query or hash", () => {
    expect(backStepFor(click, "/o/acme-labs/evidence?kind=test-log")).toEqual({
      targetPath: "/o/acme-labs/evidence",
    });
    expect(backStepFor(click, "/o/acme-labs/p/rakuen/trees#task-t1")).toEqual({
      targetPath: "/o/acme-labs/p/rakuen/trees",
    });
  });

  it("a modified or non-left click leaves the link alone (new tab, new window)", () => {
    for (const mod of ["metaKey", "ctrlKey", "shiftKey", "altKey"] as const) {
      expect(backStepFor({ ...click, [mod]: true }, "/o/acme-labs/evidence")).toBeNull();
    }
    expect(backStepFor({ ...click, button: 1 }, "/o/acme-labs/evidence")).toBeNull();
    expect(backStepFor({ ...click, button: 2 }, "/o/acme-labs/evidence")).toBeNull();
  });

  it("an href with no path asks for no particular target", () => {
    expect(backStepFor(click, "?item=x")).toEqual({});
  });
});

describe("org switcher role caption (B-53)", () => {
  it("is the dev principal's role, the one every screen checks, whichever org is on show", () => {
    // The menu and the caption both read it, so they agree before and after a switch.
    expect(principalFrom("").role).toBe("owner");
    expect(principalFrom("?role=member").role).toBe("member");
    expect(principalFrom("role=viewer&theme=dark").role).toBe("viewer");
  });

  it("reads as a caption", () => {
    expect(roleName("owner")).toBe("Owner");
    expect(roleName("member")).toBe("Member");
  });
});

describe("focus after deleting evidence (B-53)", () => {
  it("goes to the next item, else the one before, else the list", () => {
    expect(nextAfterDelete(["a", "b", "c"], "a")).toBe("b");
    expect(nextAfterDelete(["a", "b", "c"], "b")).toBe("c");
    expect(nextAfterDelete(["a", "b", "c"], "c")).toBe("b");
    expect(nextAfterDelete(["a"], "a")).toBeNull();
    expect(nextAfterDelete(["a", "b"], "zz")).toBeNull();
  });
});

/** A thumbnail with just what focusThumb touches; `grid` is its group. */
interface FakeThumb {
  tabIndex: number;
  focused: boolean;
  grid: FakeThumb[];
  focus(): void;
  closest(selector: string): { querySelectorAll(selector: string): FakeThumb[] } | null;
}

function gallery(...sizes: number[]): FakeThumb[][] {
  return sizes.map((size) => {
    const grid: FakeThumb[] = [];
    for (let at = 0; at < size; at++) {
      grid.push({
        tabIndex: at === 0 ? 0 : -1,
        focused: false,
        grid,
        focus() {
          this.focused = true;
        },
        closest(selector) {
          return selector === ".ev-grid" ? { querySelectorAll: () => this.grid } : null;
        },
      });
    }
    return grid;
  });
}

describe("focus landing after a delete (B-53)", () => {
  it("waits until the item is closed, the list refetched and the deleted item gone", () => {
    const pending = { deleted: "b", next: "c" };
    const ids = ["a", "c"];
    expect(afterDeleteLanding(pending, { itemOpen: true, fetching: false, ids })).toBe("wait");
    expect(afterDeleteLanding(pending, { itemOpen: false, fetching: true, ids })).toBe("wait");
    expect(
      afterDeleteLanding(pending, { itemOpen: false, fetching: false, ids: ["a", "b", "c"] }),
    ).toBe("wait");
    expect(afterDeleteLanding(pending, { itemOpen: false, fetching: false, ids })).toEqual({
      thumb: "c",
    });
  });

  it("lands on the list when nothing is left or the next item went too", () => {
    const idle = { itemOpen: false, fetching: false };
    expect(afterDeleteLanding({ deleted: "a", next: null }, { ...idle, ids: [] })).toBe("list");
    expect(afterDeleteLanding({ deleted: "a", next: "b" }, { ...idle, ids: ["c"] })).toBe("list");
  });

  it("moves the tab stop within the thumb's own group and leaves other groups theirs", () => {
    const [first = [], second = []] = gallery(3, 2);
    const target = first[2] as FakeThumb;
    focusThumb(target as unknown as HTMLElement);
    expect(target.focused).toBe(true);
    expect(first.map((thumb) => thumb.tabIndex)).toEqual([-1, -1, 0]);
    // The other group keeps its one tab stop, so Tab still reaches it.
    expect(second.map((thumb) => thumb.tabIndex)).toEqual([0, -1]);
  });
});

describe("no access to a project (B-53)", () => {
  const member = { role: "member" as const, userId: "mai" };
  const owner = { role: "owner" as const, userId: "simon" };
  const evidenceQuery = {
    kind: "all" as const,
    pr: null,
    task: null,
    unmet: false,
    stale: false,
    q: null,
    cursor: null,
  };
  const treesQuery = {
    status: "all" as const,
    needs: false,
    startedBy: null,
    q: null,
    sort: "activity" as const,
    cursor: null,
  };

  it("names a project only when the reader isn't granted it", () => {
    expect(noAccessTo(null, MEMBER_PROJECTS)).toBeNull();
    expect(noAccessTo("rakuen", MEMBER_PROJECTS)).toBeNull();
    expect(noAccessTo("billing", null)).toBeNull();
    const denied = noAccessTo("billing", MEMBER_PROJECTS);
    expect(denied).toBeInstanceOf(NoAccessError);
    expect(isNoAccess(denied)).toBe(true);
    expect(denied?.project).toBe("billing");
  });

  it("tells a no-access answer from other failures, and never retries it", () => {
    expect(isNoAccess(new Error("boom"))).toBe(false);
    expect(isNoAccess({ code: "no-access", project: "billing" })).toBe(true);
    expect(isNoAccess(null)).toBe(false);
    expect(retryUnlessNoAccess(0, new NoAccessError("billing"))).toBe(false);
    expect(retryUnlessNoAccess(0, new Error("network"))).toBe(true);
    expect(retryUnlessNoAccess(3, new Error("network"))).toBe(false);
  });

  it("example data answers a member's ungranted project with no access, not an empty list", async () => {
    const data = fakeDashboardData("running");
    await expect(
      data.evidence("acme-labs", { ...evidenceQuery, project: "billing", viewer: member }),
    ).rejects.toMatchObject({ code: "no-access", project: "billing" });
    await expect(
      data.trees("acme-labs", { ...treesQuery, project: "billing", viewer: member }),
    ).rejects.toMatchObject({ code: "no-access", project: "billing" });
    // Granted, or an owner: the list as before.
    await expect(
      data.evidence("acme-labs", { ...evidenceQuery, project: "rakuen", viewer: member }),
    ).resolves.toHaveProperty("groups");
    await expect(
      data.evidence("acme-labs", { ...evidenceQuery, project: "billing", viewer: owner }),
    ).resolves.toHaveProperty("groups");
  });
});

describe("narrow layout fixes (B-53)", () => {
  it("evidence labels wrap below 768 instead of cutting the name short", () => {
    const phone = lists.slice(lists.indexOf("@media (max-width: 767px)"));
    const name = phone.slice(
      phone.indexOf(".ev-lbl .name"),
      phone.indexOf("}", phone.indexOf(".ev-lbl .name")),
    );
    expect(name).toContain("white-space: normal");
    expect(name).toContain("-webkit-line-clamp: 2");
    expect(phone).toMatch(/\.ev-lbl \{[^}]*flex-wrap: wrap/);
    expect(phone).toMatch(/\.ev-lbl \.claims \{[^}]*flex-basis: 100%/);
  });

  it("the gallery shows a focus ring when focus lands on it after a delete", () => {
    expect(lists).toMatch(
      /\.lst-card\[data-landed\]:focus[^{]*\{[^}]*outline: 2px solid var\(--accent\)/,
    );
  });

  it("the Example data tag keeps its size beside long crumbs", () => {
    const tag = dashboard.slice(
      dashboard.indexOf(".example-tag {"),
      dashboard.indexOf("}", dashboard.indexOf(".example-tag {")),
    );
    expect(tag).toContain("flex: none");
    expect(tag).toContain("white-space: nowrap");
  });
});
