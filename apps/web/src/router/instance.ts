import type { AnyRouter } from "@tanstack/react-router";

/**
 * The app's one router, for `navigate` and `setQuery` calls made outside React
 * render (event handlers). Kept apart from `./router` so screens can import the
 * helpers without importing the route tree, which imports the screens.
 */
let current: AnyRouter | null = null;

export function setAppRouter(router: AnyRouter): void {
  current = router;
}

export function getAppRouter(): AnyRouter {
  if (!current) throw new Error("the router is not created yet");
  return current;
}
