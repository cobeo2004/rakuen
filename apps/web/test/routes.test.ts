import { describe, expect, it } from "vitest";
import {
  navKeyFor,
  parseGlobalQuery,
  parseRoute,
  pathFor,
  type Route,
  withSticky,
} from "../src/router/routes.ts";

const O = "acme-labs";
const P = "rakuen";

describe("parseRoute", () => {
  const table: [string, string, Route][] = [
    ["/", "", { name: "overview", org: O, project: null }],
    ["/signin", "", { name: "signin", step: null }],
    ["/sign-in", "?step=totp-error", { name: "signin", step: "totp-error" }],
    ["/sign-in", "?step=bogus", { name: "signin", step: null }],
    ["/o/acme-labs", "", { name: "overview", org: O, project: null }],
    ["/o/side-studio/", "", { name: "overview", org: "side-studio", project: null }],
    ["/o/acme-labs/p/rakuen", "", { name: "overview", org: O, project: P }],
    ["/orgs/acme-labs/projects/docs-site", "", { name: "overview", org: O, project: "docs-site" }],
    [
      "/o/acme-labs/p/rakuen/trees/LIN-142",
      "",
      { name: "tree", org: O, project: P, treeKey: "LIN-142", view: "tree" },
    ],
    [
      "/trees/LIN-142",
      "?view=timeline",
      { name: "tree", org: O, project: P, treeKey: "LIN-142", view: "timeline" },
    ],
    [
      "/tasks/task-web",
      "",
      { name: "task", org: O, project: P, taskId: "task-web", tab: "log", mode: "view" },
    ],
    [
      "/o/acme-labs/p/rakuen/tasks/task-web",
      "?tab=desktop&mode=control",
      { name: "task", org: O, project: P, taskId: "task-web", tab: "desktop", mode: "control" },
    ],
    [
      "/tasks/task-web/workspace",
      "",
      { name: "workspace", org: O, project: P, taskId: "task-web" },
    ],
    [
      "/orgs/acme-labs/projects/rakuen/tasks/task-api/workspace",
      "",
      { name: "workspace", org: O, project: P, taskId: "task-api" },
    ],
    [
      "/memory",
      "",
      {
        name: "memory",
        org: O,
        project: P,
        view: null,
        tab: "notes",
        filter: "all",
        symbol: null,
      },
    ],
    [
      "/o/acme-labs/p/rakuen/memory",
      "?view=graph&tab=recaps&filter=mine&symbol=verifyTotp",
      {
        name: "memory",
        org: O,
        project: P,
        view: "graph",
        tab: "recaps",
        filter: "mine",
        symbol: "verifyTotp",
      },
    ],
    ["/review", "", { name: "review", org: O, project: P, empty: false }],
    ["/memory/review", "?empty=1", { name: "review", org: O, project: P, empty: true }],
    [
      "/o/acme-labs/p/rakuen/memory/review",
      "",
      { name: "review", org: O, project: P, empty: false },
    ],
    ["/settings", "", { name: "settings", org: O, section: "recording-memory" }],
    ["/o/acme-labs/settings", "", { name: "settings", org: O, section: "recording-memory" }],
    [
      "/o/acme-labs/settings/recording-memory",
      "",
      { name: "settings", org: O, section: "recording-memory" },
    ],
    ["/nope", "", { name: "not-found", path: "/nope" }],
    ["/tasks", "", { name: "not-found", path: "/tasks" }],
    ["/tasks/a/b", "", { name: "not-found", path: "/tasks/a/b" }],
    ["/o/acme-labs/billing", "", { name: "not-found", path: "/o/acme-labs/billing" }],
    ["/settings/general", "", { name: "not-found", path: "/settings/general" }],
  ];

  it.each(table)("%s%s", (pathname, search, expected) => {
    expect(parseRoute(pathname, search)).toEqual(expected);
  });

  it("keeps every legacy ?pane= switch, on any path", () => {
    for (const pane of ["terminal", "workspace", "review", "settings", "save"] as const) {
      expect(parseRoute("/", `?pane=${pane}`)).toEqual({ name: "legacy-pane", pane });
      expect(parseRoute("/memory", `?pane=${pane}&theme=light`)).toEqual({
        name: "legacy-pane",
        pane,
      });
    }
    expect(parseRoute("/", "?pane=unknown").name).toBe("overview");
  });

  it("keeps legacy /?picker=1 opening the workspace", () => {
    expect(parseRoute("/", "?picker=1&role=member&startedBy=alex")).toEqual({
      name: "workspace",
      org: O,
      project: P,
      taskId: "task-web",
    });
    expect(parseRoute("/", "?picker=0")).toEqual({ name: "overview", org: O, project: null });
  });

  it("keeps legacy /?task= opening the workspace", () => {
    expect(parseRoute("/", "?task=task-api&role=viewer")).toEqual({
      name: "workspace",
      org: O,
      project: P,
      taskId: "task-api",
    });
  });

  it("round-trips canonical paths", () => {
    for (const [pathname, search] of table) {
      const route = parseRoute(pathname, search);
      if (route.name === "not-found" || route.name === "legacy-pane") continue;
      const again = parseRoute(pathFor(route), search);
      expect(again.name).toBe(route.name);
    }
  });

  it("maps routes to nav items", () => {
    expect(navKeyFor(parseRoute("/tasks/task-web", ""))).toBe("trees");
    expect(navKeyFor(parseRoute("/memory", "?view=graph"))).toBe("graph");
    expect(navKeyFor(parseRoute("/memory", "?view=split"))).toBe("memory");
    expect(navKeyFor(parseRoute("/review", ""))).toBe("memory");
    expect(navKeyFor(parseRoute("/nope", ""))).toBeNull();
  });
});

describe("global query switches", () => {
  it("reads the dev principal, theme, picker and fixture state", () => {
    expect(
      parseGlobalQuery(
        "?theme=light&role=viewer&userId=avery&startedBy=simon&name=Avery%20Q.&picker=1&state=waiting",
      ),
    ).toEqual({
      theme: "light",
      role: "viewer",
      userId: "avery",
      startedBy: "simon",
      name: "Avery Q.",
      picker: true,
      state: "waiting",
    });
  });

  it("defaults to the owner, no theme override and the running state", () => {
    expect(parseGlobalQuery("?role=root&theme=blue&state=weird")).toEqual({
      theme: null,
      role: "owner",
      userId: "simon",
      startedBy: null,
      name: null,
      picker: false,
      state: "running",
    });
  });

  it("carries sticky switches across links, and the target wins", () => {
    expect(withSticky("/memory", "?role=viewer&theme=light&tab=log")).toBe(
      "/memory?theme=light&role=viewer",
    );
    expect(withSticky("/memory?theme=dark#x", "?theme=light&state=pr")).toBe(
      "/memory?theme=dark&state=pr#x",
    );
    expect(withSticky("/o/acme-labs", "")).toBe("/o/acme-labs");
  });
});
