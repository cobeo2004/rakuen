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

/** `setQuery` for several keys in one history entry (a list's "Clear filters"). */
export function setQueries(patch: Record<string, string | null>): void {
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
    replace: true,
    resetScroll: false,
  } as Parameters<typeof router.navigate>[0]);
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
