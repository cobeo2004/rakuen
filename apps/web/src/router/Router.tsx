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

function afterNavigate(hash: string | undefined): void {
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
  const target = withSticky(href, window.location.search);
  const hash = target.split("#")[1];
  void getAppRouter()
    .navigate({ href: target, replace: options.replace ?? false })
    .then(() => afterNavigate(hash));
}

/** Replace one query switch on the current URL (tabs, segmented views, fixture steps). */
export function setQuery(key: string, value: string | null): void {
  const params = new URLSearchParams(window.location.search);
  if (value === null) params.delete(key);
  else params.set(key, value);
  const qs = params.toString();
  void getAppRouter().navigate({
    href: `${window.location.pathname}${qs ? `?${qs}` : ""}`,
    replace: true,
    resetScroll: false,
  });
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
