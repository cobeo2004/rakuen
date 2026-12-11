/**
 * Typed routes for the dashboard. `parseRoute` is pure so the table tests can
 * cover every path and every legacy query switch without a DOM.
 *
 * Canonical paths follow the B-38 handoff (`/o/:org/p/:project/...`). The short
 * paths (`/tasks/:id`, `/memory`, `/review`, `/settings`, `/orgs/:org/projects/:project`)
 * are aliases for the default org and project.
 */

export const DEFAULT_ORG = "acme-labs";
export const DEFAULT_PROJECT = "rakuen";
export const DEFAULT_TASK = "task-web";

export type LegacyPane = "terminal" | "workspace" | "review" | "settings" | "save";
export type DemoState = "running" | "empty" | "waiting" | "pr";
export type SignInStep = "password" | "totp" | "totp-error" | "lockout" | "recovery";
export type TaskTab = "log" | "desktop" | "tools" | "messages" | "errors" | "files";
export type MemoryView = "memory" | "graph" | "split";
export type MemoryTab = "notes" | "decisions" | "recaps";
export type MemoryFilter = "all" | "live" | "review" | "mine";
export type Role = "owner" | "admin" | "member" | "viewer";

export type Route =
  | { name: "legacy-pane"; pane: LegacyPane }
  | { name: "signin"; step: SignInStep | null }
  | { name: "overview"; org: string; project: string | null }
  | { name: "tree"; org: string; project: string; treeKey: string; view: "tree" | "timeline" }
  | {
      name: "task";
      org: string;
      project: string;
      taskId: string;
      tab: TaskTab;
      mode: "view" | "control";
    }
  | { name: "workspace"; org: string; project: string; taskId: string }
  | {
      name: "memory";
      org: string;
      project: string;
      view: MemoryView | null;
      tab: MemoryTab;
      filter: MemoryFilter;
      symbol: string | null;
    }
  | { name: "review"; org: string; project: string; empty: boolean }
  | { name: "settings"; org: string; section: "recording-memory" }
  | { name: "not-found"; path: string };

/** Query switches that select the dev principal, theme, or fixtures. They survive navigation. */
export const STICKY_PARAMS = [
  "theme",
  "role",
  "userId",
  "startedBy",
  "name",
  "state",
  "endpoint",
] as const;

export interface GlobalQuery {
  theme: "light" | "dark" | null;
  role: Role;
  userId: string;
  startedBy: string | null;
  name: string | null;
  picker: boolean;
  state: DemoState;
}

function pick<T extends string>(value: string | null, allowed: readonly T[]): T | null {
  return value !== null && (allowed as readonly string[]).includes(value) ? (value as T) : null;
}

const LEGACY_PANES = ["terminal", "workspace", "review", "settings", "save"] as const;
const STEPS = ["password", "totp", "totp-error", "lockout", "recovery"] as const;
const TABS = ["log", "desktop", "tools", "messages", "errors", "files"] as const;
const VIEWS = ["memory", "graph", "split"] as const;
const MEMORY_TABS = ["notes", "decisions", "recaps"] as const;
const FILTERS = ["all", "live", "review", "mine"] as const;
const STATES = ["running", "empty", "waiting", "pr"] as const;
const ROLES = ["owner", "admin", "member", "viewer"] as const;

export function parseGlobalQuery(search: string): GlobalQuery {
  const params = new URLSearchParams(search);
  return {
    theme: pick(params.get("theme"), ["light", "dark"] as const),
    role: pick(params.get("role"), ROLES) ?? "owner",
    userId: params.get("userId") ?? params.get("user") ?? "simon",
    startedBy: params.get("startedBy"),
    name: params.get("name"),
    picker: params.get("picker") === "1",
    state: pick(params.get("state"), STATES) ?? "running",
  };
}

function segmentsOf(pathname: string): string[] {
  return pathname
    .split("/")
    .filter((part) => part.length > 0)
    .map((part) => {
      try {
        return decodeURIComponent(part);
      } catch {
        return part;
      }
    });
}

/** Project-scoped tail: `trees/:key`, `tasks/:id`, `tasks/:id/workspace`, `memory`, `memory/review`. */
function parseProjectTail(
  org: string,
  project: string,
  tail: readonly string[],
  params: URLSearchParams,
): Route | null {
  const [head, second, third, ...rest] = tail;
  if (head === undefined) return { name: "overview", org, project };
  if (head === "trees" && second !== undefined && third === undefined) {
    return {
      name: "tree",
      org,
      project,
      treeKey: second,
      view: params.get("view") === "timeline" ? "timeline" : "tree",
    };
  }
  if (head === "tasks" && second !== undefined) {
    if (third === undefined) {
      return {
        name: "task",
        org,
        project,
        taskId: second,
        tab: pick(params.get("tab"), TABS) ?? "log",
        mode: params.get("mode") === "control" ? "control" : "view",
      };
    }
    if (third === "workspace" && rest.length === 0) {
      return { name: "workspace", org, project, taskId: second };
    }
    return null;
  }
  if (head === "memory") {
    if (second === undefined) {
      return {
        name: "memory",
        org,
        project,
        view: pick(params.get("view"), VIEWS),
        tab: pick(params.get("tab"), MEMORY_TABS) ?? "notes",
        filter: pick(params.get("filter"), FILTERS) ?? "all",
        symbol: params.get("symbol"),
      };
    }
    if (second === "review" && third === undefined) {
      return { name: "review", org, project, empty: params.get("empty") === "1" };
    }
  }
  return null;
}

export function parseRoute(pathname: string, search: string): Route {
  const params = new URLSearchParams(search);
  const pane = pick(params.get("pane"), LEGACY_PANES);
  // Legacy dev previews: `?pane=` wins on any path, exactly as before the router.
  if (pane) return { name: "legacy-pane", pane };

  const parts = segmentsOf(pathname);
  const [first, second, third, fourth, ...rest] = parts;
  const notFound: Route = { name: "not-found", path: pathname };

  if (first === undefined) {
    // Legacy `/?task=` and `/?picker=1` keep opening the workspace for existing
    // preview and evidence links (PR #61, SPEC section 7).
    const task = params.get("task");
    if (task || params.get("picker") === "1") {
      return {
        name: "workspace",
        org: DEFAULT_ORG,
        project: DEFAULT_PROJECT,
        taskId: task ?? DEFAULT_TASK,
      };
    }
    return { name: "overview", org: DEFAULT_ORG, project: null };
  }

  if ((first === "signin" || first === "sign-in") && second === undefined) {
    return { name: "signin", step: pick(params.get("step"), STEPS) };
  }

  // Canonical `/o/:org/...`.
  if (first === "o" && second !== undefined) {
    if (third === undefined) return { name: "overview", org: second, project: null };
    if (third === "p" && fourth !== undefined) {
      return parseProjectTail(second, fourth, rest, params) ?? notFound;
    }
    if (third === "settings" && rest.length === 0) {
      if (fourth === undefined || fourth === "recording-memory") {
        return { name: "settings", org: second, section: "recording-memory" };
      }
    }
    return notFound;
  }

  // `/orgs/:org` and `/orgs/:org/projects/:project/...`.
  if (first === "orgs" && second !== undefined) {
    if (third === undefined) return { name: "overview", org: second, project: null };
    if (third === "projects" && fourth !== undefined) {
      return parseProjectTail(second, fourth, rest, params) ?? notFound;
    }
    return notFound;
  }

  // Short aliases for the default org and project.
  if (first === "tasks" || first === "trees" || first === "memory") {
    return parseProjectTail(DEFAULT_ORG, DEFAULT_PROJECT, parts, params) ?? notFound;
  }
  if (first === "review" && second === undefined) {
    return {
      name: "review",
      org: DEFAULT_ORG,
      project: DEFAULT_PROJECT,
      empty: params.get("empty") === "1",
    };
  }
  if (first === "settings" && (second === undefined || second === "recording-memory")) {
    if (third === undefined) {
      return { name: "settings", org: DEFAULT_ORG, section: "recording-memory" };
    }
  }
  return notFound;
}

function enc(value: string): string {
  return encodeURIComponent(value);
}

/** Canonical path (no query) for a route. */
export function pathFor(route: Route): string {
  switch (route.name) {
    case "legacy-pane":
      return `/?pane=${route.pane}`;
    case "signin":
      return "/sign-in";
    case "overview":
      return route.project
        ? `/o/${enc(route.org)}/p/${enc(route.project)}`
        : `/o/${enc(route.org)}`;
    case "tree":
      return `/o/${enc(route.org)}/p/${enc(route.project)}/trees/${enc(route.treeKey)}`;
    case "task":
      return `/o/${enc(route.org)}/p/${enc(route.project)}/tasks/${enc(route.taskId)}`;
    case "workspace":
      return `/o/${enc(route.org)}/p/${enc(route.project)}/tasks/${enc(route.taskId)}/workspace`;
    case "memory":
      return `/o/${enc(route.org)}/p/${enc(route.project)}/memory`;
    case "review":
      return `/o/${enc(route.org)}/p/${enc(route.project)}/memory/review`;
    case "settings":
      return `/o/${enc(route.org)}/settings/recording-memory`;
    case "not-found":
      return route.path;
  }
}

/**
 * Join a target href with the sticky switches from the current search, so a dev
 * principal (`?role=viewer`) or a fixture state (`?state=empty`) survives a click.
 * Params already on the target win.
 */
export function withSticky(href: string, currentSearch: string): string {
  const [pathAndQuery = "", hash] = href.split("#", 2);
  const [path = "", query = ""] = pathAndQuery.split("?", 2);
  const target = new URLSearchParams(query);
  const current = new URLSearchParams(currentSearch);
  for (const key of STICKY_PARAMS) {
    const value = current.get(key);
    if (value !== null && !target.has(key)) target.set(key, value);
  }
  const qs = target.toString();
  return `${path}${qs ? `?${qs}` : ""}${hash !== undefined ? `#${hash}` : ""}`;
}

/** Which sidebar item a route lights up. */
export type NavKey =
  | "overview"
  | "trees"
  | "needs-you"
  | "evidence"
  | "memory"
  | "graph"
  | "settings"
  | null;

export function navKeyFor(route: Route): NavKey {
  switch (route.name) {
    case "overview":
      return "overview";
    case "tree":
    case "task":
    case "workspace":
      return "trees";
    case "memory":
      return route.view === "graph" ? "graph" : "memory";
    case "review":
      return "memory";
    case "settings":
      return "settings";
    default:
      return null;
  }
}
