/**
 * Turns the matched TanStack route into the `Route` union from `./routes`, and
 * works out the parent page that a phone Back button goes to (B-51).
 *
 * Each leaf file route says which screen it is through `staticData.screen`.
 * Aliases (`/tasks/:id`, `/orgs/:org/projects/:project/...`) use the same screen
 * names, so a path renders the same screen whichever spelling the URL uses.
 */

import type { AnyRouter } from "@tanstack/react-router";
import {
  DEFAULT_ORG,
  DEFAULT_PROJECT,
  DEFAULT_TASK,
  type MemoryFilter,
  type MemoryTab,
  type MemoryView,
  pathFor,
  type Route,
  type SignInStep,
  type TaskTab,
} from "./routes";

export type ScreenName =
  | "home"
  | "signin"
  | "overview"
  | "tree"
  | "task"
  | "workspace"
  | "memory"
  | "review"
  | "settings";

/**
 * What a phone Back button needs from the app's data. `rootTaskOf` returns the
 * root task id of a task, `null` for an unknown task, or `undefined` while it
 * is still loading.
 */
export interface ParentLookup {
  rootTaskOf(taskId: string): string | null | undefined;
}

export interface ParentContext {
  route: Route;
  data: ParentLookup;
}

/**
 * Overrides the file-tree parent. Return a path, or `null` to fall back to the
 * file-tree parent (for example while the data it needs is still loading).
 */
export type ParentResolver = (ctx: ParentContext) => string | null;

declare module "@tanstack/react-router" {
  interface StaticDataRouteOption {
    /** Which dashboard screen a leaf route shows. Layout routes leave it out. */
    screen?: ScreenName;
    /** The page Back goes to, when it is not the file-tree parent. */
    parent?: ParentResolver;
  }
}

type Params = Record<string, string | undefined>;
type Search = Record<string, unknown>;

interface MatchLike {
  params: unknown;
  search: unknown;
  staticData?: { screen?: ScreenName | undefined } | undefined;
  status?: string;
  /** Set on the match that shows the not-found boundary (the root, here). */
  _notFound?: boolean | undefined;
}

function str(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

/** Build the `Route` for one screen from its params and validated search. */
export function routeFor(
  screen: ScreenName,
  params: Params,
  search: Search,
  pathname: string,
): Route {
  const org = params.org ?? DEFAULT_ORG;
  const project = params.project ?? DEFAULT_PROJECT;
  switch (screen) {
    case "home": {
      const task = str(search.task);
      // Legacy `/?task=` and `/?picker=1` keep opening the workspace for existing
      // preview and evidence links (PR #61, SPEC section 7).
      if (task || search.picker === "1") {
        return { name: "workspace", org, project, taskId: task ?? DEFAULT_TASK };
      }
      return { name: "overview", org, project: null };
    }
    case "signin":
      return { name: "signin", step: (str(search.step) as SignInStep | null) ?? null };
    case "overview":
      return { name: "overview", org, project: params.project ?? null };
    case "tree":
      return {
        name: "tree",
        org,
        project,
        treeKey: params.treeKey ?? "",
        view: search.view === "timeline" ? "timeline" : "tree",
      };
    case "task":
      return {
        name: "task",
        org,
        project,
        taskId: params.taskId ?? "",
        tab: (str(search.tab) as TaskTab | null) ?? "log",
        mode: search.mode === "control" ? "control" : "view",
      };
    case "workspace":
      return { name: "workspace", org, project, taskId: params.taskId ?? "" };
    case "memory":
      return {
        name: "memory",
        org,
        project,
        view: (str(search.view) as MemoryView | null) ?? null,
        tab: (str(search.tab) as MemoryTab | null) ?? "notes",
        filter: (str(search.filter) as MemoryFilter | null) ?? "all",
        symbol: str(search.symbol),
      };
    case "review":
      return { name: "review", org, project, empty: search.empty === "1" };
    case "settings":
      return { name: "settings", org, section: "recording-memory" };
  }
  return { name: "not-found", path: pathname };
}

/** The `Route` for the deepest match, or not-found when no leaf route matched. */
export function describeMatches(matches: readonly MatchLike[], pathname: string): Route {
  const leaf = matches[matches.length - 1];
  const screen = leaf?.staticData?.screen;
  if (!leaf || !screen || matches.some((match) => match._notFound || match.status === "notFound")) {
    return { name: "not-found", path: pathname };
  }
  return routeFor(screen, (leaf.params ?? {}) as Params, (leaf.search ?? {}) as Search, pathname);
}

function decodeSegment(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** The leaf route a path would match, without loading it. */
function leafFor(router: AnyRouter, pathname: string) {
  const [, , found] = router.getMatchedRoutes(pathname);
  return found?.options.staticData?.screen ? found : undefined;
}

/** The page a path shows, from its params alone (search left out). */
function pageAt(router: AnyRouter, pathname: string, search: Search = {}): Route | null {
  const leaf = leafFor(router, pathname);
  const screen = leaf?.options.staticData?.screen;
  if (!screen) return null;
  const [, rawParams] = router.getMatchedRoutes(pathname);
  const params: Params = {};
  for (const [key, value] of Object.entries(rawParams)) params[key] = decodeSegment(value);
  return routeFor(screen, params, search, pathname);
}

/**
 * The file-tree parent: drop path segments until a path shows a different page.
 * `/o/acme/settings/recording-memory` skips `/o/acme/settings` (the same
 * settings page) and lands on `/o/acme`. `/` is never a parent: an org's
 * overview is the top.
 */
export function fileTreeParent(router: AnyRouter, pathname: string): string | null {
  const here = JSON.stringify(pageAt(router, pathname));
  const parts = pathname.split("/").filter((part) => part.length > 0);
  while (parts.length > 1) {
    parts.pop();
    const candidate = `/${parts.join("/")}`;
    const page = pageAt(router, candidate);
    if (page && JSON.stringify(page) !== here) return candidate;
  }
  return null;
}

/**
 * The page Back goes to: the leaf's own `staticData.parent` when it has one and
 * it answers, otherwise the file-tree parent. `null` means there is no parent.
 */
export function parentPath(
  router: AnyRouter,
  pathname: string,
  search: string,
  data: ParentLookup,
): string | null {
  const resolve = leafFor(router, pathname)?.options.staticData?.parent;
  const route = pageAt(router, pathname, router.options.parseSearch(search) as Search);
  if (resolve && route) {
    const resolved = resolve({ route, data });
    if (resolved !== null) return resolved;
  }
  return fileTreeParent(router, pathname);
}

/** Task detail goes back to the task's own tree. A root task is its tree already. */
export const taskParent: ParentResolver = ({ route, data }) => {
  if (route.name !== "task") return null;
  const root = data.rootTaskOf(route.taskId);
  if (!root) return null;
  if (root === route.taskId) {
    return pathFor({ name: "overview", org: route.org, project: route.project });
  }
  return pathFor({
    name: "tree",
    org: route.org,
    project: route.project,
    treeKey: root,
    view: "tree",
  });
};

/** The live tree goes back to the project overview until B-52 adds the trees list. */
export const treeParent: ParentResolver = ({ route }) => {
  if (route.name !== "tree") return null;
  return pathFor({ name: "overview", org: route.org, project: route.project });
};
