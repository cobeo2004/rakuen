import { createMemoryHistory } from "@tanstack/react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { describeMatches, type ParentLookup, parentPath } from "../src/router/describe.ts";
import {
  closeStepsBack,
  currentLocation,
  forgetPushedView,
  goBack,
  rememberPushedView,
  sameSearchExcept,
  searchHas,
  setQueries,
  setQuery,
  stepBackFromPushedView,
} from "../src/router/Router.tsx";
import { createAppRouter } from "../src/router/router.ts";
import {
  legacyPaneOf,
  navKeyFor,
  parseGlobalQuery,
  pathFor,
  type Route,
  STICKY_PARAMS,
  withSticky,
} from "../src/router/routes.ts";
import { parseSearch, stringifySearch } from "../src/router/search.ts";
import { closeEvidenceItem, openEvidenceItem } from "../src/screens/evidenceNav.ts";
import { bottomKeyFor, labelFor, showsBack } from "../src/shell/back.ts";

// The screens pull in xterm, which needs a browser. These tests check which
// screen a URL selects, not how it draws, so the route components are stubbed.
vi.mock("../src/App.tsx", () => ({
  RootLayout: () => null,
  RouteScreen: () => null,
  NotFoundRoute: () => null,
}));

const O = "acme-labs";
const P = "rakuen";

/** Load a URL into the real TanStack router, in memory, and describe what matched. */
async function open(href: string) {
  const router = createAppRouter({
    history: createMemoryHistory({ initialEntries: [href] }),
    isServer: false,
    origin: "http://localhost",
  });
  await router.load();
  const { matches, location } = router.state;
  return { router, route: describeMatches(matches, location.pathname), location };
}

const trees = (over: Partial<Extract<Route, { name: "trees" }>> = {}): Route => ({
  name: "trees",
  org: O,
  project: null,
  status: "all",
  needs: false,
  projectFilter: null,
  by: null,
  q: null,
  sort: "activity",
  ...over,
});

const evidence = (over: Partial<Extract<Route, { name: "evidence" }>> = {}): Route => ({
  name: "evidence",
  org: O,
  project: null,
  kind: "all",
  projectFilter: null,
  pr: null,
  task: null,
  unmet: false,
  stale: false,
  q: null,
  item: null,
  ...over,
});

async function routeAt(pathname: string, search = ""): Promise<Route> {
  return (await open(`${pathname}${search}`)).route;
}

describe("route table against TanStack Router", () => {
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
    ["/review", "", { name: "review", org: O, project: P, empty: false, note: null }],
    ["/memory/review", "?empty=1", { name: "review", org: O, project: P, empty: true, note: null }],
    [
      "/o/acme-labs/p/rakuen/memory/review",
      "",
      { name: "review", org: O, project: P, empty: false, note: null },
    ],
    [
      "/o/acme-labs/p/rakuen/memory/review",
      "?note=n2",
      { name: "review", org: O, project: P, empty: false, note: "n2" },
    ],
    ["/settings", "", { name: "settings", org: O, section: "recording-memory" }],
    ["/o/acme-labs/settings", "", { name: "settings", org: O, section: "recording-memory" }],
    [
      "/o/acme-labs/settings/recording-memory",
      "",
      { name: "settings", org: O, section: "recording-memory" },
    ],
    ["/o/acme-labs/trees", "", trees()],
    [
      "/o/acme-labs/trees",
      "?status=finished&needs=1&project=docs-site&by=me&q=otp&sort=usage",
      trees({
        status: "finished",
        needs: true,
        projectFilter: "docs-site",
        by: "me",
        q: "otp",
        sort: "usage",
      }),
    ],
    ["/o/acme-labs/trees", "?status=bogus&sort=bogus&by=you", trees()],
    ["/o/acme-labs/trees", "?state=empty&status=finished", trees({ status: "finished" })],
    ["/o/acme-labs/p/rakuen/trees", "?project=docs-site", trees({ project: P })],
    ["/trees", "", trees()],
    ["/o/acme-labs/evidence", "", evidence()],
    [
      "/o/acme-labs/evidence",
      "?kind=test-log&project=rakuen&pr=49&task=task-web&unmet=1&stale=1&q=otp&item=log_12",
      evidence({
        kind: "test-log",
        projectFilter: P,
        pr: "49",
        task: "task-web",
        unmet: true,
        stale: true,
        q: "otp",
        item: "log_12",
      }),
    ],
    ["/o/acme-labs/evidence", "?kind=bogus&unmet=yes", evidence()],
    ["/o/acme-labs/p/rakuen/evidence", "?project=docs-site", evidence({ project: P })],
    ["/evidence", "", evidence()],
    ["/nope", "", { name: "not-found", path: "/nope" }],
    ["/tasks", "", { name: "not-found", path: "/tasks" }],
    ["/tasks/a/b", "", { name: "not-found", path: "/tasks/a/b" }],
    ["/o/acme-labs/billing", "", { name: "not-found", path: "/o/acme-labs/billing" }],
    ["/settings/general", "", { name: "not-found", path: "/settings/general" }],
  ];

  it.each(table)("%s%s", async (pathname, search, expected) => {
    expect(await routeAt(pathname, search)).toEqual(expected);
  });

  it("keeps the example-data ?state= apart from the trees list's ?status=", async () => {
    const { route, location } = await open("/o/acme-labs/trees?state=empty&status=finished");
    expect(route).toEqual(trees({ status: "finished" }));
    expect(parseGlobalQuery(location.searchStr).state).toBe("empty");
  });

  it("keeps the routes that were never there not found", async () => {
    for (const path of [
      "/o/acme-labs/p",
      "/o/acme-labs/p/rakuen/evidence/x",
      "/o/acme-labs/trees/LIN-142",
      "/o/acme-labs/p/rakuen/review",
      "/o/acme-labs/p/rakuen/trees/LIN-142/x",
      "/o/acme-labs/p/rakuen/memory/review/x",
      "/orgs/acme-labs/settings",
      "/orgs/acme-labs/projects",
      "/memory/x",
      "/review/x",
      "/settings/recording-memory/x",
      "/signin/x",
    ]) {
      expect(await routeAt(path), path).toEqual({ name: "not-found", path });
    }
  });

  it("keeps trailing slashes and decodes segments", async () => {
    expect(await routeAt("/tasks/task-web/")).toMatchObject({ name: "task", taskId: "task-web" });
    expect(await routeAt("/signin/")).toEqual({ name: "signin", step: null });
    expect(await routeAt("/o/acme-labs/p/rakuen/memory/")).toMatchObject({ name: "memory" });
    expect(await routeAt("/tasks/task%20web")).toMatchObject({ name: "task", taskId: "task web" });
    expect(await routeAt("/trees/LIN%2F142")).toMatchObject({ name: "tree", treeKey: "LIN/142" });
  });

  it("serves every alias with the same screen as its canonical path", async () => {
    const pairs: [string, string][] = [
      ["/orgs/acme-labs", "/o/acme-labs"],
      ["/orgs/acme-labs/projects/rakuen", "/o/acme-labs/p/rakuen"],
      ["/orgs/acme-labs/projects/rakuen/trees/LIN-142", "/o/acme-labs/p/rakuen/trees/LIN-142"],
      ["/orgs/acme-labs/projects/rakuen/tasks/task-api", "/o/acme-labs/p/rakuen/tasks/task-api"],
      ["/orgs/acme-labs/projects/rakuen/memory", "/o/acme-labs/p/rakuen/memory"],
      ["/orgs/acme-labs/projects/rakuen/memory/review", "/o/acme-labs/p/rakuen/memory/review"],
      ["/tasks/task-api", "/o/acme-labs/p/rakuen/tasks/task-api"],
      ["/tasks/task-api/workspace", "/o/acme-labs/p/rakuen/tasks/task-api/workspace"],
      ["/trees/LIN-142", "/o/acme-labs/p/rakuen/trees/LIN-142"],
      ["/memory", "/o/acme-labs/p/rakuen/memory"],
      ["/memory/review", "/o/acme-labs/p/rakuen/memory/review"],
      ["/review", "/o/acme-labs/p/rakuen/memory/review"],
      ["/settings", "/o/acme-labs/settings/recording-memory"],
      ["/settings/recording-memory", "/o/acme-labs/settings/recording-memory"],
    ];
    for (const [alias, canonical] of pairs) {
      const opened = await open(`${alias}?tab=tools&view=graph`);
      // An alias renders in place: the address bar keeps the alias.
      expect(opened.location.pathname, alias).toBe(alias);
      expect(opened.route, alias).toEqual(await routeAt(canonical, "?tab=tools&view=graph"));
    }
  });

  it("keeps every legacy ?pane= switch, on any path", () => {
    for (const pane of ["terminal", "workspace", "review", "settings", "save"] as const) {
      expect(legacyPaneOf(`?pane=${pane}`)).toBe(pane);
      expect(legacyPaneOf(`?pane=${pane}&theme=light`)).toBe(pane);
    }
    expect(legacyPaneOf("?pane=unknown")).toBeNull();
    expect(legacyPaneOf("")).toBeNull();
  });

  it("keeps legacy /?picker=1 opening the workspace", async () => {
    expect(await routeAt("/", "?picker=1&role=member&startedBy=alex")).toEqual({
      name: "workspace",
      org: O,
      project: P,
      taskId: "task-web",
    });
    expect(await routeAt("/", "?picker=0")).toEqual({ name: "overview", org: O, project: null });
  });

  it("keeps legacy /?task= opening the workspace", async () => {
    expect(await routeAt("/", "?task=task-api&role=viewer")).toEqual({
      name: "workspace",
      org: O,
      project: P,
      taskId: "task-api",
    });
  });

  it("round-trips canonical paths", async () => {
    for (const [pathname, search] of table) {
      const route = await routeAt(pathname, search);
      if (route.name === "not-found" || route.name === "legacy-pane") continue;
      const again = await routeAt(pathFor(route), search);
      expect(again.name).toBe(route.name);
    }
  });

  it("maps routes to nav items", async () => {
    expect(navKeyFor(await routeAt("/tasks/task-web"))).toBe("trees");
    expect(navKeyFor(await routeAt("/memory", "?view=graph"))).toBe("graph");
    expect(navKeyFor(await routeAt("/memory", "?view=split"))).toBe("memory");
    expect(navKeyFor(await routeAt("/review"))).toBe("memory");
    expect(navKeyFor(await routeAt("/o/acme-labs/trees"))).toBe("trees");
    expect(navKeyFor(await routeAt("/o/acme-labs/p/rakuen/evidence"))).toBe("evidence");
    expect(navKeyFor(await routeAt("/nope"))).toBeNull();
  });
});

describe("address bar", () => {
  async function hrefAfterMount(href: string): Promise<string> {
    const { router } = await open(href);
    // What the Transitioner does on mount: rebuild the location in its validated form.
    const next = router.buildLocation({
      to: router.state.location.pathname,
      search: true,
      params: true,
      hash: true,
      _includeValidateSearch: true,
    } as Parameters<typeof router.buildLocation>[0]);
    return next.href;
  }

  it("leaves valid URLs exactly as they were", async () => {
    for (const href of [
      "/",
      "/o/acme-labs/p/rakuen/tasks/task-web?tab=desktop&mode=control",
      "/memory?view=graph&tab=recaps&filter=mine&symbol=123",
      "/memory/review?empty=1&role=viewer&theme=light",
      "/?picker=1&role=member&startedBy=alex&name=Avery+Q.",
      "/?task=task-api&userId=avery&state=pr&endpoint=ws%3A%2F%2F127.0.0.1%3A8787",
      "/trees/LIN-142?view=timeline#task-ui",
      "/tasks/task-web?foo=bar&tab=tools",
    ]) {
      expect(await hrefAfterMount(href)).toBe(href);
    }
  });

  it("drops an invalid value, and the screen shows its default as before", async () => {
    expect(await hrefAfterMount("/tasks/task-web?tab=bogus&mode=control")).toBe(
      "/tasks/task-web?mode=control",
    );
    expect(await routeAt("/tasks/task-web", "?tab=bogus")).toMatchObject({ tab: "log" });
    expect(await hrefAfterMount("/memory?role=root&theme=blue")).toBe("/memory");
  });

  it("keeps a trailing slash as typed, and adds none", async () => {
    for (const href of [
      "/o/side-studio/",
      "/tasks/task-web/",
      "/memory/?view=graph",
      "/o/acme-labs",
    ]) {
      expect(await hrefAfterMount(href)).toBe(href);
    }
    expect(await routeAt("/o/side-studio/")).toEqual(await routeAt("/o/side-studio"));
    expect(await routeAt("/memory/")).toEqual(await routeAt("/memory"));
  });

  it("matches paths case-sensitively, as before", async () => {
    for (const path of ["/SIGNIN", "/Tasks/task-web", "/O/acme-labs", "/o/acme-labs/P/rakuen"]) {
      expect(await routeAt(path)).toEqual({ name: "not-found", path });
    }
    // Param values keep their case.
    expect(await routeAt("/o/Acme")).toEqual({ name: "overview", org: "Acme", project: null });
  });

  it("collapses doubled slashes in the bar, and the page is the same", async () => {
    // The old router kept `/tasks//task-web` in the bar; TanStack rewrites it on load.
    expect(await hrefAfterMount("/tasks//task-web")).toBe("/tasks/task-web");
    expect(await routeAt("/tasks/task-web")).toMatchObject({ name: "task", taskId: "task-web" });
    expect(await hrefAfterMount("/o//acme-labs?role=viewer")).toBe("/o/acme-labs?role=viewer");
  });

  it("shows not-found for a malformed escape", async () => {
    // The old router opened a task called "%ZZ", which no data has.
    expect(await routeAt("/tasks/%ZZ")).toEqual({ name: "not-found", path: "/tasks/%ZZ" });
  });

  it("writes plain search params, never JSON", () => {
    expect(parseSearch("?symbol=123&empty=1&tab=a&tab=b")).toEqual({
      symbol: "123",
      empty: "1",
      tab: "a",
    });
    expect(stringifySearch({ symbol: "123", empty: "1", gone: undefined })).toBe(
      "?symbol=123&empty=1",
    );
    expect(stringifySearch({})).toBe("");
  });
});

describe("sticky switches", () => {
  it("carry across a navigation by href, and the target wins", async () => {
    const { router } = await open("/memory?role=viewer&theme=light&tab=recaps&picker=1");
    await router.navigate({ href: "/tasks/task-web?theme=dark" });
    const search = new URLSearchParams(router.state.location.searchStr);
    expect(search.get("theme")).toBe("dark");
    expect(search.get("role")).toBe("viewer");
    // Page switches and picker stay behind, as before.
    expect(search.has("tab")).toBe(false);
    expect(search.has("picker")).toBe(false);
  });

  it("carry across a typed navigation", async () => {
    const { router } = await open(
      "/o/acme-labs?role=member&userId=avery&startedBy=simon&name=Avery&state=pr&endpoint=ws%3A%2F%2Fx",
    );
    await router.navigate({
      to: "/o/$org/p/$project/memory",
      params: { org: "acme-labs", project: "rakuen" },
      search: { view: "graph" },
    });
    expect(router.state.location.pathname).toBe("/o/acme-labs/p/rakuen/memory");
    const search = Object.fromEntries(new URLSearchParams(router.state.location.searchStr));
    expect(search).toEqual({
      view: "graph",
      role: "member",
      userId: "avery",
      startedBy: "simon",
      name: "Avery",
      state: "pr",
      endpoint: "ws://x",
    });
    expect(Object.keys(search).filter((key) => key !== "view")).toEqual(
      STICKY_PARAMS.filter((key) => key !== "theme"),
    );
  });

  it("survive a page switch replace, like setQuery", async () => {
    const { router } = await open("/tasks/task-web?role=viewer");
    await router.navigate({ href: "/tasks/task-web?role=viewer&tab=files", replace: true });
    expect(router.state.location.searchStr).toBe("?role=viewer&tab=files");
  });

  it("setQuery sees an earlier setQuery in the same handler", async () => {
    const { router } = await open("/tasks/task-web?role=viewer");
    setQuery("tab", "files");
    setQuery("mode", "control");
    await router.latestLoadPromise;
    expect(router.state.location.searchStr).toBe("?role=viewer&tab=files&mode=control");
    expect(router.state.location.pathname).toBe("/tasks/task-web");
  });

  it("setQuery clears a page switch and a sticky switch", async () => {
    const { router } = await open("/memory?role=viewer&theme=light&view=graph#notes");
    setQuery("view", null);
    setQuery("role", null);
    await router.latestLoadPromise;
    expect(router.state.location.searchStr).toBe("?theme=light");
    // A later navigation carries what is left, not the cleared role.
    await router.navigate({ href: "/review" });
    expect(router.state.location.searchStr).toBe("?theme=light");
  });

  it("setQuery keeps an encoded path as it is", async () => {
    const { router } = await open("/tasks/a%2Fb");
    setQuery("tab", "files");
    await router.latestLoadPromise;
    expect(router.state.location.href).toBe("/tasks/a%2Fb?tab=files");
  });

  it("setQueries can push, so Back closes an evidence item (B-52, phone)", async () => {
    const { router } = await open(`/o/${O}/evidence?kind=screenshot&role=member`);
    const from = currentLocation();
    setQueries({ item: "shot_32" }, { push: true });
    await router.latestLoadPromise;
    expect(router.state.location.searchStr).toBe("?kind=screenshot&role=member&item=shot_32");
    // Moving to another item replaces that entry, it doesn't add one.
    setQuery("item", "shot_31");
    await router.latestLoadPromise;
    expect(sameSearchExcept(from.search, currentLocation().search, "item")).toBe(true);
    // The history steps back; the router itself follows once React mounts it.
    goBack();
    expect(router.history.location.search).toBe("?kind=screenshot&role=member");
  });

  it("close an evidence item: step back only to the gallery this page pushed from", () => {
    const at = (search: string, pathname = `/o/${O}/evidence`) => ({ pathname, search });
    const gallery = at("?kind=screenshot");
    // Opened from the gallery, nothing else changed: Back.
    expect(closeStepsBack(gallery, at("?kind=screenshot&item=shot_31"), "item")).toBe(true);
    // Loaded straight onto ?item= (a shared link): clear in place, stay on Evidence.
    expect(closeStepsBack(null, at("?item=shot_31"), "item")).toBe(false);
    // A filter changed while the item was open: clear in place, keep the filter.
    expect(closeStepsBack(gallery, at("?kind=test-log&item=log_8"), "item")).toBe(false);
    // Another page (project-level evidence): clear in place.
    expect(
      closeStepsBack(
        gallery,
        at("?kind=screenshot&item=shot_31", `/o/${O}/p/${P}/evidence`),
        "item",
      ),
    ).toBe(false);
  });

  it("a second click before React re-renders sees the item already in the URL", async () => {
    const { router } = await open(`/o/${O}/evidence`);
    const before = router.history.length;
    // What openItem does on each click: two different thumbnails, fast. Without
    // the check the second click pushes a second entry.
    for (const id of ["shot_32", "shot_31"]) {
      if (searchHas(currentLocation().search, "item")) setQuery("item", id);
      else setQueries({ item: id }, { push: true });
    }
    await router.latestLoadPromise;
    expect(router.history.length).toBe(before + 1);
    expect(router.history.location.search).toBe("?item=shot_31");
    expect(searchHas("?a=1&item=x", "item")).toBe(true);
    expect(searchHas("a=1", "item")).toBe(false);
  });

  it("top-bar Back from a pushed evidence item steps history back, not forward", async () => {
    const { router } = await open(`/o/${O}/evidence?kind=test-log`);
    const gallery = `/o/${O}/evidence`;
    rememberPushedView("item", currentLocation());
    setQueries({ item: "log_8" }, { push: true });
    await router.latestLoadPromise;
    const pushed = router.history.length;
    // The phone top bar passes the path its Back link goes to.
    expect(stepBackFromPushedView({ targetPath: gallery })).toBe(true);
    expect(router.history.location.search).toBe("?kind=test-log");
    // History stepped back: no new entry that the back gesture would undo.
    expect(router.history.length).toBe(pushed);
    // Only once: the view is forgotten after it closes.
    expect(stepBackFromPushedView({ targetPath: gallery })).toBe(false);
  });

  it("top-bar Back navigates as usual when it can't step back to the gallery", async () => {
    const { router } = await open(`/o/${O}/evidence?item=log_8`);
    // Loaded straight onto the item: nothing pushed.
    expect(stepBackFromPushedView({ targetPath: `/o/${O}/evidence` })).toBe(false);
    // A filter changed after the push.
    rememberPushedView("item", { pathname: `/o/${O}/evidence`, search: "?kind=screenshot" });
    expect(stepBackFromPushedView({ targetPath: `/o/${O}/evidence` })).toBe(false);
    // Back would land on another path.
    rememberPushedView("item", { pathname: `/o/${O}/evidence`, search: "" });
    expect(stepBackFromPushedView({ targetPath: `/o/${O}` })).toBe(false);
    // Another view's key, and a view the screen forgot (closed or left).
    rememberPushedView("item", { pathname: `/o/${O}/evidence`, search: "" });
    expect(stepBackFromPushedView({ key: "note" })).toBe(false);
    forgetPushedView("item");
    expect(stepBackFromPushedView()).toBe(false);
    expect(router.history.location.search).toBe("?item=log_8");
  });

  it("top-bar Back steps back from an item opened on the short /evidence alias (B-53)", async () => {
    const { router } = await open("/evidence?kind=test-log");
    const none: ParentLookup = { treeKeyOf: () => undefined };
    // What openItem stores: where it was pushed from, and the gallery's canonical path.
    rememberPushedView("item", currentLocation(), `/o/${O}/evidence`);
    setQueries({ item: "log_8" }, { push: true });
    await router.latestLoadPromise;
    const pushed = router.history.length;
    // The top bar's Back names the canonical gallery, not the alias it is on.
    const href = parentPath(router, "/evidence", "?kind=test-log&item=log_8", none);
    expect(href).toBe(`/o/${O}/evidence?kind=test-log`);
    expect(stepBackFromPushedView({ targetPath: `/o/${O}/evidence` })).toBe(true);
    expect(router.history.location.pathname).toBe("/evidence");
    expect(router.history.location.search).toBe("?kind=test-log");
    expect(router.history.length).toBe(pushed);
  });

  it("without the canonical path, Back from the alias navigates instead (the #75 gap)", async () => {
    await open("/evidence?item=log_8");
    rememberPushedView("item", { pathname: "/evidence", search: "" });
    expect(stepBackFromPushedView({ targetPath: `/o/${O}/evidence` })).toBe(false);
    // An unrelated path still doesn't match.
    rememberPushedView("item", { pathname: "/evidence", search: "" }, `/o/${O}/evidence`);
    expect(stepBackFromPushedView({ targetPath: `/o/${O}` })).toBe(false);
  });

  it("Back naming the alias path itself still steps back from a pushed item", async () => {
    const { router } = await open("/evidence");
    rememberPushedView("item", currentLocation(), `/o/${O}/evidence`);
    setQueries({ item: "log_8" }, { push: true });
    await router.latestLoadPromise;
    expect(stepBackFromPushedView({ targetPath: "/evidence" })).toBe(true);
    expect(router.history.location.search).toBe("");
  });

  it("the screen's openItem remembers the full gallery path, org or project (B-53)", async () => {
    for (const [href, gallery] of [
      ["/evidence?kind=test-log", { org: O, project: null }],
      [`/o/${O}/p/${P}/evidence?stale=1`, { org: O, project: P }],
    ] as const) {
      const { router } = await open(href);
      const before = router.history.length;
      openEvidenceItem("log_8", gallery);
      await router.latestLoadPromise;
      expect(router.history.length).toBe(before + 1);
      // A second open before re-render replaces the item, no second entry.
      openEvidenceItem("shot_31", gallery);
      await router.latestLoadPromise;
      expect(router.history.length).toBe(before + 1);
      // The top bar's Back names the canonical gallery; it steps back to the entry.
      const target = gallery.project ? `/o/${O}/p/${P}/evidence` : `/o/${O}/evidence`;
      expect(stepBackFromPushedView({ targetPath: target })).toBe(true);
      expect(`${router.history.location.pathname}${router.history.location.search}`).toBe(href);
    }
  });

  it("the screen's closeItem steps back when it pushed, and clears item in place otherwise", async () => {
    const pushed = await open(`/o/${O}/evidence?kind=screenshot`);
    openEvidenceItem("shot_31", { org: O, project: null });
    await pushed.router.latestLoadPromise;
    const length = pushed.router.history.length;
    closeEvidenceItem();
    await pushed.router.latestLoadPromise;
    expect(pushed.router.history.location.search).toBe("?kind=screenshot");
    expect(pushed.router.history.length).toBe(length);
    // It stepped back: the item is still the entry ahead. Clearing in place would have replaced it.
    pushed.router.history.forward();
    await pushed.router.latestLoadPromise;
    expect(pushed.router.history.location.search).toContain("item=shot_31");
    const direct = await open(`/o/${O}/evidence?item=shot_31`);
    closeEvidenceItem();
    await direct.router.latestLoadPromise;
    expect(direct.router.history.location.pathname).toBe(`/o/${O}/evidence`);
    expect(direct.router.history.location.search).toBe("");
  });

  it("compare search strings without one key", () => {
    expect(sameSearchExcept("?a=1&b=2", "?b=2&a=1&item=x", "item")).toBe(true);
    expect(sameSearchExcept("a=1", "?a=1", "item")).toBe(true);
    expect(sameSearchExcept("?a=1&item=y", "?a=2&item=y", "item")).toBe(false);
    expect(sameSearchExcept("", "?q=bar", "item")).toBe(false);
  });

  it("read the dev principal, theme, picker and fixture state", () => {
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

  it("default to the owner, no theme override and the running state", () => {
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

  it("join an href with withSticky, and the target wins", () => {
    expect(withSticky("/memory", "?role=viewer&theme=light&tab=log")).toBe(
      "/memory?theme=light&role=viewer",
    );
    expect(withSticky("/memory?theme=dark#x", "?theme=light&state=pr")).toBe(
      "/memory?theme=dark&state=pr#x",
    );
    expect(withSticky("/o/acme-labs", "")).toBe("/o/acme-labs");
  });
});

describe("parent for Back (B-51)", () => {
  // The tree each task belongs to (TaskDetail.treeKey). LIN-142 is the root task.
  const trees: Record<string, string | null> = {
    "task-web": "LIN-142",
    "task-api": "LIN-142",
    "LIN-142": "LIN-142",
    "task-loose": null,
  };
  const data: ParentLookup = { treeKeyOf: (taskId) => trees[taskId] ?? null };
  const loading: ParentLookup = { treeKeyOf: () => undefined };

  async function parentOf(href: string, lookup: ParentLookup = data) {
    const [pathname = "", search = ""] = href.split("?");
    const { router } = await open(href);
    return parentPath(router, pathname, search ? `?${search}` : "", lookup);
  }

  it("sends task detail to its own tree", async () => {
    expect(await parentOf("/o/acme-labs/p/rakuen/tasks/task-web?tab=files")).toBe(
      "/o/acme-labs/p/rakuen/trees/LIN-142",
    );
    expect(await parentOf("/orgs/side/projects/docs/tasks/task-api")).toBe(
      "/o/side/p/docs/trees/LIN-142",
    );
    expect(await parentOf("/tasks/task-web")).toBe("/o/acme-labs/p/rakuen/trees/LIN-142");
  });

  it("sends a root task to its own tree, like every other task", async () => {
    expect(await parentOf("/tasks/LIN-142")).toBe("/o/acme-labs/p/rakuen/trees/LIN-142");
    expect(await parentOf("/o/acme-labs/p/rakuen/tasks/LIN-142")).toBe(
      "/o/acme-labs/p/rakuen/trees/LIN-142",
    );
  });

  it("sends a task with no tree to the project overview", async () => {
    expect(await parentOf("/o/acme-labs/p/rakuen/tasks/task-loose")).toBe("/o/acme-labs/p/rakuen");
    expect(await parentOf("/o/acme-labs/p/rakuen/tasks/nope")).toBe("/o/acme-labs/p/rakuen");
  });

  it("falls back to the project overview while the task is loading", async () => {
    expect(await parentOf("/o/acme-labs/p/rakuen/tasks/task-web", loading)).toBe(
      "/o/acme-labs/p/rakuen",
    );
    expect(await parentOf("/tasks/task-web", loading)).toBe("/o/acme-labs/p/rakuen");
  });

  it("sends the live tree to its project's list of trees (B-52)", async () => {
    expect(await parentOf("/o/acme-labs/p/rakuen/trees/LIN-142?view=timeline")).toBe(
      "/o/acme-labs/p/rakuen/trees",
    );
    expect(await parentOf("/trees/LIN-142")).toBe("/o/acme-labs/p/rakuen/trees");
  });

  it("sends the lists to the overview they belong to", async () => {
    expect(await parentOf("/o/acme-labs/p/rakuen/trees?status=active")).toBe(
      "/o/acme-labs/p/rakuen",
    );
    expect(await parentOf("/o/acme-labs/p/rakuen/evidence")).toBe("/o/acme-labs/p/rakuen");
    expect(await parentOf("/o/acme-labs/trees")).toBe("/o/acme-labs");
    expect(await parentOf("/o/acme-labs/evidence?kind=test-log")).toBe("/o/acme-labs");
  });

  it("uses the file-tree parent everywhere else", async () => {
    expect(await parentOf("/o/acme-labs/p/rakuen/tasks/task-web/workspace")).toBe(
      "/o/acme-labs/p/rakuen/tasks/task-web",
    );
    expect(await parentOf("/o/acme-labs/p/rakuen/memory/review")).toBe(
      "/o/acme-labs/p/rakuen/memory",
    );
    expect(await parentOf("/o/acme-labs/settings/recording-memory")).toBe("/o/acme-labs");
    expect(await parentOf("/o/acme-labs/p/rakuen/memory")).toBe("/o/acme-labs/p/rakuen");
    expect(await parentOf("/o/acme-labs/p/rakuen")).toBe("/o/acme-labs");
    expect(await parentOf("/o/acme-labs")).toBeNull();
    expect(await parentOf("/")).toBeNull();
    expect(await parentOf("/sign-in")).toBeNull();
  });

  it("sends a held note opened as its own page back to the review queue", async () => {
    expect(await parentOf("/o/acme-labs/p/rakuen/memory/review?note=n2")).toBe(
      "/o/acme-labs/p/rakuen/memory/review",
    );
    expect(await parentOf("/review?note=n2&empty=1")).toBe(
      "/o/acme-labs/p/rakuen/memory/review?empty=1",
    );
    expect(await parentOf("/o/acme-labs/p/rakuen/memory/review?note=")).toBe(
      "/o/acme-labs/p/rakuen/memory",
    );
  });

  it("sends an evidence item opened as its own view back to the gallery, filters kept", async () => {
    expect(await parentOf("/o/acme-labs/evidence?item=log_8")).toBe("/o/acme-labs/evidence");
    expect(
      await parentOf("/o/acme-labs/evidence?kind=test-log&stale=1&q=api&project=rakuen&item=log_8"),
    ).toBe("/o/acme-labs/evidence?kind=test-log&project=rakuen&stale=1&q=api");
    expect(await parentOf("/o/acme-labs/p/rakuen/evidence?pr=48&item=shot_32")).toBe(
      "/o/acme-labs/p/rakuen/evidence?pr=48",
    );
    // The gallery itself goes to its overview.
    expect(await parentOf("/o/acme-labs/evidence")).toBe("/o/acme-labs");
    expect(await parentOf("/o/acme-labs/p/rakuen/evidence")).toBe("/o/acme-labs/p/rakuen");
  });

  it("walks the canonical path, so short and /orgs aliases get the same Back", async () => {
    expect(await parentOf("/memory")).toBe("/o/acme-labs/p/rakuen");
    expect(await parentOf("/memory/review")).toBe("/o/acme-labs/p/rakuen/memory");
    expect(await parentOf("/review")).toBe("/o/acme-labs/p/rakuen/memory");
    expect(await parentOf("/settings")).toBe("/o/acme-labs");
    expect(await parentOf("/tasks/task-web/workspace")).toBe(
      "/o/acme-labs/p/rakuen/tasks/task-web",
    );
    expect(await parentOf("/orgs/acme-labs/projects/rakuen/memory")).toBe("/o/acme-labs/p/rakuen");
    expect(await parentOf("/orgs/acme-labs")).toBeNull();
  });

  it("reads the page from validated search", async () => {
    // `/?task=` opens the workspace, whose parent is the task.
    expect(await parentOf("/?task=task-api")).toBe("/o/acme-labs/p/rakuen/tasks/task-api");
    expect(await parentOf("/?picker=1")).toBe("/o/acme-labs/p/rakuen/tasks/task-web");
    expect(await parentOf("/?picker=0")).toBeNull();
  });
});

describe("scrolling on back and forward", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("removes exactly TanStack's one scroll listener, without a warning", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await open("/o/acme-labs");
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it("is left to the browser, as before: rendering a location scrolls nothing", async () => {
    const { router } = await open("/o/acme-labs/settings");
    const scrollTo = vi.fn();
    const scrollIntoView = vi.fn();
    vi.stubGlobal("scrollTo", scrollTo);
    vi.stubGlobal("document", { getElementById: () => ({ scrollIntoView }) });
    await router.navigate({ href: "/o/acme-labs#needs-you" });
    await router.navigate({ href: "/o/acme-labs" });
    // Back, as the browser's button does; the Transitioner would call load.
    router.history.back();
    await router.load();
    expect(router.state.location.hash).toBe("needs-you");
    // What the router emits once a history step has rendered.
    const toLocation = router.state.location;
    router.emit({
      type: "onRendered",
      fromLocation: undefined,
      toLocation,
      pathChanged: true,
      hrefChanged: true,
      hashChanged: true,
    });
    expect(scrollIntoView).not.toHaveBeenCalled();
    expect(scrollTo).not.toHaveBeenCalled();
    expect([...router.subscribers].some((l) => l.eventType === "onRendered")).toBe(false);
  });
});

describe("phone top bar and bottom nav (B-51)", () => {
  it("names the Back target after the page it opens", async () => {
    const { router } = await open("/");
    expect(labelFor(router, "/o/acme-labs/p/rakuen/trees/LIN-142")).toBe("task tree");
    expect(labelFor(router, "/o/acme-labs/p/rakuen/tasks/task-web")).toBe("task");
    expect(labelFor(router, "/o/acme-labs/p/rakuen/memory/review?empty=1")).toBe("review queue");
    expect(labelFor(router, "/o/acme-labs/p/rakuen/memory")).toBe("Memory");
    expect(labelFor(router, "/o/acme-labs/p/rakuen")).toBe("Overview");
    expect(labelFor(router, "/o/acme-labs")).toBe("Overview");
    expect(labelFor(router, "/o/acme-labs/p/rakuen/trees")).toBe("Task trees");
    expect(labelFor(router, "/o/acme-labs/evidence?kind=test-log")).toBe("Evidence");
  });

  it("shows Back below a list and the brand on top-level pages", async () => {
    expect(showsBack(await routeAt("/o/acme-labs/p/rakuen"))).toBe(false);
    expect(showsBack(await routeAt("/o/acme-labs/p/rakuen/memory"))).toBe(false);
    expect(showsBack(await routeAt("/sign-in"))).toBe(false);
    expect(showsBack(await routeAt("/o/acme-labs/p/rakuen/tasks/task-web"))).toBe(true);
    expect(showsBack(await routeAt("/o/acme-labs/p/rakuen/trees/LIN-142"))).toBe(true);
    expect(showsBack(await routeAt("/o/acme-labs/p/rakuen/memory/review"))).toBe(true);
    expect(showsBack(await routeAt("/o/acme-labs/settings/recording-memory"))).toBe(true);
    // B-52: the trees list is the bottom nav's Trees; Evidence opens from More.
    expect(showsBack(await routeAt("/o/acme-labs/trees"))).toBe(false);
    expect(showsBack(await routeAt("/o/acme-labs/p/rakuen/trees"))).toBe(false);
    expect(showsBack(await routeAt("/o/acme-labs/evidence"))).toBe(true);
  });

  it("lights the bottom-nav item for the page, and Needs you for its anchor", async () => {
    const overview = await routeAt("/o/acme-labs/p/rakuen");
    expect(bottomKeyFor(overview, "")).toBe("overview");
    expect(bottomKeyFor(overview, "#needs-you")).toBe("needs-you");
    expect(bottomKeyFor(await routeAt("/o/acme-labs/p/rakuen/trees/LIN-142"), "")).toBe("trees");
    expect(bottomKeyFor(await routeAt("/o/acme-labs/p/rakuen/memory/review"), "")).toBe("memory");
    expect(bottomKeyFor(await routeAt("/o/acme-labs/p/rakuen/memory", "?view=graph"), "")).toBe(
      null,
    );
  });
});
