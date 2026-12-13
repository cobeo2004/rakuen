/**
 * Route vocabulary for the dashboard. The URLs themselves are TanStack Router
 * file routes under `src/routes` (ADR 0009); `describeLocation` in `./describe`
 * turns the matched route into the `Route` union below, which screens, the nav
 * and the table tests share.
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
/** Task trees list (B-52): which trees the segmented control shows. */
export type TreeState = "all" | "active" | "finished";
export type TreeSort = "activity" | "started" | "usage";
/** Evidence index (B-52): `other` is coverage, trace and HAR. */
export type EvidenceKindFilter = "all" | "screenshot" | "recording" | "test-log" | "other";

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
      /** `project` is the route's own project (the list locked to it); `projectFilter` is `?project=` on the org list. */
      name: "trees";
      org: string;
      project: string | null;
      status: TreeState;
      needs: boolean;
      projectFilter: string | null;
      by: "me" | null;
      q: string | null;
      sort: TreeSort;
    }
  | {
      name: "evidence";
      org: string;
      project: string | null;
      kind: EvidenceKindFilter;
      projectFilter: string | null;
      pr: string | null;
      task: string | null;
      unmet: boolean;
      stale: boolean;
      q: string | null;
      item: string | null;
    }
  | {
      name: "memory";
      org: string;
      project: string;
      view: MemoryView | null;
      tab: MemoryTab;
      filter: MemoryFilter;
      symbol: string | null;
    }
  | { name: "review"; org: string; project: string; empty: boolean; note: string | null }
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

export const LEGACY_PANES = ["terminal", "workspace", "review", "settings", "save"] as const;
export const STEPS = ["password", "totp", "totp-error", "lockout", "recovery"] as const;
export const TABS = ["log", "desktop", "tools", "messages", "errors", "files"] as const;
export const VIEWS = ["memory", "graph", "split"] as const;
export const MEMORY_TABS = ["notes", "decisions", "recaps"] as const;
export const FILTERS = ["all", "live", "review", "mine"] as const;
export const STATES = ["running", "empty", "waiting", "pr"] as const;
export const ROLES = ["owner", "admin", "member", "viewer"] as const;
export const TREE_STATES = ["all", "active", "finished"] as const;
export const TREE_SORTS = ["activity", "started", "usage"] as const;
export const EVIDENCE_KINDS = ["all", "screenshot", "recording", "test-log", "other"] as const;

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

/** Legacy dev previews: `?pane=` wins on any path, exactly as before the router. */
export function legacyPaneOf(search: string): LegacyPane | null {
  return pick(new URLSearchParams(search).get("pane"), LEGACY_PANES);
}

/** Encode one path segment. */
export function enc(value: string): string {
  return encodeURIComponent(value);
}

/** The org's list (`/o/:org/trees`) or one project's (`/o/:org/p/:project/trees`). */
export function listPath(org: string, project: string | null, list: "trees" | "evidence"): string {
  return project ? `/o/${enc(org)}/p/${enc(project)}/${list}` : `/o/${enc(org)}/${list}`;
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
    case "trees":
      return listPath(route.org, route.project, "trees");
    case "evidence":
      return listPath(route.org, route.project, "evidence");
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
    case "trees":
    case "tree":
    case "task":
    case "workspace":
      return "trees";
    case "evidence":
      return "evidence";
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
