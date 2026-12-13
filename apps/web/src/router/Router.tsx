import { useRouterState } from "@tanstack/react-router";
import { type AnchorHTMLAttributes, type MouseEvent, useMemo } from "react";
import { describeMatches } from "./describe";
import { getAppRouter } from "./instance";
import { type Route, withSticky } from "./routes";

/**
 * The screens' routing helpers, on top of TanStack Router (ADR 0009). Screens
 * keep using string hrefs (`/o/acme/p/rakuen/memory?view=graph`); new code can
 * use TanStack's typed `<Link to params search>` directly. Both keep the sticky
 * switches (`theme`, `role`, ...) through the root route's search middleware.
 */

export interface LocationState {
  pathname: string;
  search: string;
  hash: string;
  route: Route;
}

export function useLocationState(): LocationState {
  const location = useRouterState({ select: (state) => state.location });
  const matches = useRouterState({ select: (state) => state.matches });
  return useMemo(
    () => ({
      pathname: location.pathname,
      search: location.searchStr,
      hash: location.hash ? `#${location.hash}` : "",
      route: describeMatches(matches, location.pathname),
    }),
    [location, matches],
  );
}

/**
 * Whether `navigate` jumps to `#hash` on this page. The live tree places its
 * own `#task-<taskId>` rows (B-52 §3b: expand, scroll, select, focus) once the
 * tree data has loaded, so jumping here too would scroll and focus the same
 * row a second time, a frame later. Any other hash, on the tree page as on
 * every other page, jumps as before.
 */
export function jumpsToHash(route: Route, hash: string | undefined): boolean {
  if (!hash) return false;
  return !(route.name === "tree" && hash.startsWith("task-"));
}

function afterNavigate(hash: string | undefined): void {
  const router = getAppRouter();
  const route = describeMatches(router.state.matches, router.state.location.pathname);
  if (hash && !jumpsToHash(route, hash)) return;
  if (hash) {
    requestAnimationFrame(() => {
      const node = document.getElementById(hash);
      node?.scrollIntoView({ block: "start" });
      node?.focus({ preventScroll: true });
    });
  } else {
    window.scrollTo(0, 0);
  }
}

export function navigate(href: string, options: { replace?: boolean } = {}): void {
  // The router's own latest location, not `window.location`: two calls in one
  // handler must see each other's change before the browser's URL catches up.
  const target = withSticky(href, getAppRouter().latestLocation.searchStr);
  const hash = target.split("#")[1];
  void getAppRouter()
    .navigate({ href: target, replace: options.replace ?? false })
    .then(() => afterNavigate(hash));
}

/**
 * Replace one query switch on the current URL (tabs, segmented views, fixture
 * steps); `null` removes it. Sticky switches can be cleared too: an explicit
 * `undefined` key tells the root route's `retainSearchParams` not to carry the
 * old value over. The hash is dropped, as before.
 */
export function setQuery(key: string, value: string | null): void {
  setQueries({ [key]: value });
}

/**
 * `setQuery` for several keys in one history entry (a list's "Clear filters").
 * It replaces the current entry unless `push` is set: opening a view that Back
 * should close again (Evidence's item detail on a phone) pushes one.
 */
export function setQueries(
  patch: Record<string, string | null>,
  options: { push?: boolean } = {},
): void {
  const router = getAppRouter();
  const { href, searchStr } = router.latestLocation;
  const current = router.options.parseSearch(searchStr);
  const next = { ...current };
  for (const [key, value] of Object.entries(patch)) {
    (next as Record<string, unknown>)[key] = value ?? undefined;
  }
  void router.navigate({
    // The path as it stands in the URL (still encoded), like an href.
    to: href.split(/[?#]/, 1)[0] ?? "/",
    search: next,
    replace: !options.push,
    resetScroll: false,
  } as Parameters<typeof router.navigate>[0]);
}

/** The current location as the router sees it (path and search string). */
export function currentLocation(): { pathname: string; search: string } {
  const { pathname, searchStr } = getAppRouter().latestLocation;
  return { pathname, search: searchStr };
}

/** One step back in the browser's history, as the Back button would. */
export function goBack(): void {
  getAppRouter().history.back();
}

/**
 * Whether two search strings name the same filters once `key` is dropped from
 * both. Order doesn't matter. Evidence uses it to tell whether closing an item
 * can step Back to the gallery it was opened from, or must replace the entry
 * because the filters changed since.
 */
export function sameSearchExcept(a: string, b: string, key: string): boolean {
  const norm = (search: string) => {
    const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
    params.delete(key);
    return [...params.entries()]
      .map(([name, value]) => `${name}=${value}`)
      .sort()
      .join("&");
  };
  return norm(a) === norm(b);
}

/**
 * Whether closing a view opened with `setQueries(..., { push: true })` can step
 * Back to the entry it was opened from: only when this page pushed it (`from`
 * is set) and nothing but `key` changed since. A page loaded straight onto the
 * view (no `from`), or one whose filters changed meanwhile, clears `key` in
 * place instead, so closing never leaves the page.
 */
export function closeStepsBack(
  from: { pathname: string; search: string } | null,
  now: { pathname: string; search: string },
  key: string,
): boolean {
  return (
    from !== null &&
    from.pathname === now.pathname &&
    sameSearchExcept(from.search, now.search, key)
  );
}

/** Whether a search string already holds `key` (the router's own, not React's lagging copy). */
export function searchHas(search: string, key: string): boolean {
  return new URLSearchParams(search.startsWith("?") ? search.slice(1) : search).has(key);
}

/**
 * The view last opened with `setQueries(..., { push: true })`: its query key
 * and the entry it was pushed from. One at a time; Evidence's item is the only
 * one today. Kept here, not in the screen, so the phone top bar's Back can step
 * back to the same entry the screen's own close does.
 */
let pushedView: {
  key: string;
  from: { pathname: string; search: string };
  /** The canonical path of the entry it was pushed from, when `from` is an alias. */
  path: string;
} | null = null;

/**
 * Remember the view just pushed. `path` is the canonical path of the page it
 * was pushed from, for pages that a short alias also shows: `/evidence` is the
 * org's `/o/:org/evidence`, and the phone top bar's Back names the canonical
 * path (B-53). It defaults to `from.pathname`.
 */
export function rememberPushedView(
  key: string,
  from: { pathname: string; search: string },
  path: string = from.pathname,
): void {
  pushedView = { key, from, path };
}

export function forgetPushedView(key: string): void {
  if (pushedView?.key === key) pushedView = null;
}

/**
 * Close the pushed view by stepping Back, when `closeStepsBack` allows it and,
 * if `targetPath` is given, Back would land on that path (the entry's own path
 * or its canonical one). Returns whether it
 * stepped back; otherwise the caller clears the view or navigates itself. The
 * view is forgotten either way, except when `key` names another view.
 */
export function stepBackFromPushedView(
  options: { key?: string; targetPath?: string } = {},
): boolean {
  const view = pushedView;
  if (!view || (options.key !== undefined && view.key !== options.key)) return false;
  pushedView = null;
  if (
    options.targetPath !== undefined &&
    options.targetPath !== view.path &&
    options.targetPath !== view.from.pathname
  )
    return false;
  if (!closeStepsBack(view.from, currentLocation(), view.key)) return false;
  goBack();
  return true;
}

type LinkProps = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href"> & { to: string };

export function Link({ to, onClick, children, ...rest }: LinkProps) {
  const search = useRouterState({ select: (state) => state.location.searchStr });
  const href = withSticky(to, search);
  function handle(event: MouseEvent<HTMLAnchorElement>) {
    onClick?.(event);
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey ||
      rest.target === "_blank"
    ) {
      return;
    }
    event.preventDefault();
    navigate(to);
  }
  return (
    <a href={href} onClick={handle} {...rest}>
      {children}
    </a>
  );
}
