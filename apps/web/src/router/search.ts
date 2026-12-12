/**
 * Search params for the TanStack Router file routes.
 *
 * The URL format stays plain `URLSearchParams`: every value is a string and
 * nothing is JSON-quoted, so `?symbol=123` stays `?symbol=123` (TanStack's
 * default would write `?symbol=%22123%22`).
 *
 * Validators keep the URL's own string form (`empty: "1"`, never `true`) and
 * never fill in defaults, because TanStack writes the validated search back
 * into the address bar on first load. A valid URL is therefore left exactly as
 * it was. A param with a value the route does not know (`?tab=bogus`) comes
 * back as `undefined`: the screen shows its default, as before, and the bad
 * value is dropped from the address bar.
 */

import {
  type DemoState,
  FILTERS,
  MEMORY_TABS,
  type MemoryFilter,
  type MemoryTab,
  type MemoryView,
  ROLES,
  type Role,
  type SignInStep,
  STATES,
  STEPS,
  TABS,
  type TaskTab,
  VIEWS,
} from "./routes";

type Raw = Record<string, unknown>;

/** First value wins for a repeated key, as `URLSearchParams.get` did. */
export function parseSearch(searchStr: string): Raw {
  const out: Record<string, string> = {};
  for (const [key, value] of new URLSearchParams(searchStr)) {
    if (!(key in out)) out[key] = value;
  }
  return out;
}

export function stringifySearch(search: Raw): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(search)) {
    if (value === undefined || value === null) continue;
    params.set(key, typeof value === "string" ? value : String(value));
  }
  const qs = params.toString();
  return qs ? `?${qs}` : "";
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[]): T | undefined {
  return typeof value === "string" && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : undefined;
}

function text(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

/** Keep only keys the URL actually had, so an absent param stays absent. */
function present<T extends object>(raw: Raw, typed: T): T {
  const out: Partial<T> = {};
  for (const key of Object.keys(typed) as (keyof T)[]) {
    if (key in raw) out[key] = typed[key];
  }
  return out as T;
}

/** Root: the dev principal, theme, fixture state and terminal endpoint. On every route. */
export interface GlobalSearch {
  theme?: "light" | "dark" | undefined;
  role?: Role | undefined;
  userId?: string | undefined;
  /** Older spelling of `userId`, still read. */
  user?: string | undefined;
  startedBy?: string | undefined;
  name?: string | undefined;
  state?: DemoState | undefined;
  endpoint?: string | undefined;
  /** `?picker=1` opens the workspace's chat target picker on first load. */
  picker?: "1" | undefined;
}

export function validateGlobalSearch(raw: Raw): GlobalSearch {
  return present(raw, {
    theme: oneOf(raw.theme, ["light", "dark"] as const),
    role: oneOf(raw.role, ROLES),
    userId: text(raw.userId),
    user: text(raw.user),
    startedBy: text(raw.startedBy),
    name: text(raw.name),
    state: oneOf(raw.state, STATES),
    endpoint: text(raw.endpoint),
    picker: oneOf(raw.picker, ["1"] as const),
  });
}

/** `/`: the legacy `?task=` link opens that task's workspace. */
export interface HomeSearch {
  task?: string | undefined;
}

export function validateHomeSearch(raw: Raw): HomeSearch {
  return present(raw, { task: text(raw.task) });
}

export interface SignInSearch {
  step?: SignInStep | undefined;
}

export function validateSignInSearch(raw: Raw): SignInSearch {
  return present(raw, { step: oneOf(raw.step, STEPS) });
}

export interface TreeSearch {
  view?: "tree" | "timeline" | undefined;
}

export function validateTreeSearch(raw: Raw): TreeSearch {
  return present(raw, { view: oneOf(raw.view, ["tree", "timeline"] as const) });
}

export interface TaskSearch {
  tab?: TaskTab | undefined;
  mode?: "view" | "control" | undefined;
}

export function validateTaskSearch(raw: Raw): TaskSearch {
  return present(raw, {
    tab: oneOf(raw.tab, TABS),
    mode: oneOf(raw.mode, ["view", "control"] as const),
  });
}

export interface MemorySearch {
  view?: MemoryView | undefined;
  tab?: MemoryTab | undefined;
  filter?: MemoryFilter | undefined;
  symbol?: string | undefined;
}

export function validateMemorySearch(raw: Raw): MemorySearch {
  return present(raw, {
    view: oneOf(raw.view, VIEWS),
    tab: oneOf(raw.tab, MEMORY_TABS),
    filter: oneOf(raw.filter, FILTERS),
    symbol: text(raw.symbol),
  });
}

export interface ReviewSearch {
  empty?: "1" | undefined;
  /** B-51: the held note open as its own page on a phone. */
  note?: string | undefined;
}

export function validateReviewSearch(raw: Raw): ReviewSearch {
  return present(raw, { empty: oneOf(raw.empty, ["1"] as const), note: text(raw.note) });
}
