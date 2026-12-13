import { useQuery } from "@tanstack/react-query";
import { type AnyRouter, useRouter } from "@tanstack/react-router";
import { useDashboardData } from "../data/DashboardData";
import { type ParentLookup, parentPath, type ScreenName } from "../router/describe";
import { useLocationState } from "../router/Router";
import { type NavKey, navKeyFor, type Route } from "../router/routes";

/** What the phone top bar shows for a page: a back button, or the brand. */
export interface BackTarget {
  href: string;
  /** "Back to <label>", for the button's accessible name. */
  label: string;
}

const LABEL: Record<ScreenName, string> = {
  home: "Overview",
  signin: "sign-in",
  overview: "Overview",
  tree: "task tree",
  trees: "Task trees",
  evidence: "Evidence",
  task: "task",
  workspace: "task",
  memory: "Memory",
  review: "review queue",
  settings: "Settings",
};

/** The label for the page at `href`, from the leaf route it matches. */
export function labelFor(router: AnyRouter, href: string): string {
  const [pathname = "/", query = ""] = href.split("?", 2);
  const [, , leaf] = router.getMatchedRoutes(pathname);
  const screen = leaf?.options.staticData?.screen;
  if (screen === "review" && !new URLSearchParams(query).has("note")) return "review queue";
  if (screen === "evidence" && new URLSearchParams(query).has("item")) return "evidence item";
  return screen ? LABEL[screen] : "previous page";
}

/**
 * Top-level pages, reached from the bottom nav, show the brand. Everything
 * below a list shows Back (handoff §3.1). The live tree goes Back to the Trees
 * list (B-52), which the bottom nav opens. Evidence, opened from More, keeps
 * Back.
 */
export function showsBack(route: Route): boolean {
  if (route.name === "overview") return false;
  if (route.name === "trees") return false;
  if (route.name === "memory") return false;
  return route.name !== "signin" && route.name !== "not-found" && route.name !== "legacy-pane";
}

/**
 * Where the phone Back button goes: the route's parent page from the router
 * (`staticData.parent`, else the file-tree parent), never browser history.
 * Task detail needs its task's tree, so it reads the same cached task query
 * the screen already loaded.
 */
export function useBackTarget(): BackTarget | null {
  const router = useRouter();
  const data = useDashboardData();
  const { pathname, search, route } = useLocationState();
  const taskId = route.name === "task" ? route.taskId : null;
  const detail = useQuery({
    queryKey: ["dash", data.state, "task", taskId ?? ""],
    queryFn: () => data.taskDetail(taskId ?? ""),
    enabled: taskId !== null,
  });
  if (!showsBack(route)) return null;
  const lookup: ParentLookup = {
    treeKeyOf(id) {
      if (id !== taskId || detail.data === undefined) return undefined;
      return detail.data === null ? null : detail.data.treeKey;
    },
  };
  const href = parentPath(router, pathname, search, lookup);
  if (!href) return null;
  return { href, label: labelFor(router, href) };
}

/** Which bottom-nav item is lit for a route and hash. */
export function bottomKeyFor(route: Route, hash: string): NavKey {
  if (route.name === "overview" && hash === "#needs-you") return "needs-you";
  const key = navKeyFor(route);
  return key === "graph" ? null : key;
}
