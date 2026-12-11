import { type AnchorHTMLAttributes, type MouseEvent, useMemo, useSyncExternalStore } from "react";
import { parseRoute, type Route, withSticky } from "./routes";

/** A tiny history router: `pushState` plus `popstate`. No dependency. */

const NAVIGATE_EVENT = "rakuen:navigate";

function subscribe(onChange: () => void): () => void {
  window.addEventListener("popstate", onChange);
  window.addEventListener(NAVIGATE_EVENT, onChange);
  return () => {
    window.removeEventListener("popstate", onChange);
    window.removeEventListener(NAVIGATE_EVENT, onChange);
  };
}

function snapshot(): string {
  return `${window.location.pathname}${window.location.search}${window.location.hash}`;
}

export interface LocationState {
  pathname: string;
  search: string;
  hash: string;
  route: Route;
}

export function useLocationState(): LocationState {
  const href = useSyncExternalStore(subscribe, snapshot, snapshot);
  return useMemo(() => {
    const url = new URL(href, "http://local");
    return {
      pathname: url.pathname,
      search: url.search,
      hash: url.hash,
      route: parseRoute(url.pathname, url.search),
    };
  }, [href]);
}

export function navigate(href: string, options: { replace?: boolean } = {}): void {
  const target = withSticky(href, window.location.search);
  if (options.replace) window.history.replaceState(null, "", target);
  else window.history.pushState(null, "", target);
  window.dispatchEvent(new Event(NAVIGATE_EVENT));
  const hash = target.split("#")[1];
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

/** Replace one query switch on the current URL (tabs, segmented views, fixture steps). */
export function setQuery(key: string, value: string | null): void {
  const params = new URLSearchParams(window.location.search);
  if (value === null) params.delete(key);
  else params.set(key, value);
  const qs = params.toString();
  window.history.replaceState(null, "", `${window.location.pathname}${qs ? `?${qs}` : ""}`);
  window.dispatchEvent(new Event(NAVIGATE_EVENT));
}

type LinkProps = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href"> & { to: string };

export function Link({ to, onClick, children, ...rest }: LinkProps) {
  const href = withSticky(to, typeof window === "undefined" ? "" : window.location.search);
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
