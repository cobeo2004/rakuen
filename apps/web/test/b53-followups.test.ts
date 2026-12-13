import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { isNoAccess, NoAccessError, noAccessTo, retryUnlessNoAccess } from "../src/data/errors.ts";
import { fakeDashboardData } from "../src/data/fake.ts";
import { nextAfterDelete } from "../src/data/lists.ts";
import { MEMBER_PROJECTS } from "../src/fixtures/lists.ts";
import { backStepFor } from "../src/shell/PhoneChrome.tsx";
import { orgRoleFor, roleName } from "../src/shell/principal.ts";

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
  const acme = { slug: "acme-labs", role: "owner" as const };
  const side = { slug: "side-studio", role: "member" as const };

  it("follows the dev role on every org once ?role= is set", () => {
    expect(orgRoleFor(acme, "acme-labs", "?role=member")).toBe("member");
    expect(orgRoleFor(side, "acme-labs", "role=viewer")).toBe("viewer");
    expect(orgRoleFor(acme, "acme-labs", "?role=admin&theme=dark")).toBe("admin");
  });

  it("without ?role=, shows the principal's role on the org on show and the list's elsewhere", () => {
    expect(orgRoleFor(acme, "acme-labs", "")).toBe("owner");
    expect(orgRoleFor(side, "side-studio", "")).toBe("owner");
    expect(orgRoleFor(side, "acme-labs", "")).toBe("member");
  });

  it("reads as a caption", () => {
    expect(roleName("owner")).toBe("Owner");
    expect(roleName("viewer")).toBe("Viewer");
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

  it("the Example data tag keeps its size beside long crumbs", () => {
    const tag = dashboard.slice(
      dashboard.indexOf(".example-tag {"),
      dashboard.indexOf("}", dashboard.indexOf(".example-tag {")),
    );
    expect(tag).toContain("flex: none");
    expect(tag).toContain("white-space: nowrap");
  });
});
