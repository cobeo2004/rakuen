import { createBrowserHistory, createRouter, type RouterHistory } from "@tanstack/react-router";
import { routeTree } from "../routeTree.gen";
import { setAppRouter } from "./instance";
import { parseSearch, stringifySearch } from "./search";

/**
 * The dashboard router (ADR 0009). File routes live in `src/routes`; the Vite
 * plugin writes `src/routeTree.gen.ts`, which is committed.
 */
export function createAppRouter(
  options: { history?: RouterHistory; isServer?: boolean; origin?: string } = {},
) {
  const router = createRouter({
    routeTree,
    history: options.history ?? createBrowserHistory(),
    // Tests run in Node and pass `isServer: false` (and an origin, as there is no
    // window) to get the browser's load path.
    ...(options.isServer === undefined ? {} : { isServer: options.isServer }),
    ...(options.origin === undefined ? {} : { origin: options.origin }),
    parseSearch,
    stringifySearch,
    // `/o/side-studio/` and `/o/side-studio` are the same page, as before.
    trailingSlash: "preserve",
    // `/SIGNIN` and `/Tasks/x` are not found, as before.
    caseSensitive: true,
    // Scrolling is ours, as before TanStack: see `keepScrollAsBefore` below.
    scrollRestoration: false,
    // Unknown paths show the one NotFound screen from the root route.
    notFoundMode: "root",
  });
  keepScrollAsBefore(router);
  setAppRouter(router);
  return router;
}

/**
 * Scroll as the hand-written router did: `navigate` jumps to the top, or to
 * `#hash`, and back and forward leave scrolling to the browser's own
 * restoration. TanStack registers an `onRendered` scroll handler even with
 * `scrollRestoration: false`; on every history step it scrolls to the
 * location's hash or to the top, which moves the page where the old router
 * did not (QA: forward into `/o/acme-labs#needs-you`). It is the router's only
 * `onRendered` listener at this point, so remove it. `test/routes.test.ts`
 * checks that rendering a location no longer scrolls. Re-check this on every
 * TanStack upgrade (ADR 0009); in dev it warns when it did not remove exactly
 * one listener.
 */
function keepScrollAsBefore(router: { subscribers: Set<{ eventType: string }> }): void {
  let removed = 0;
  for (const listener of router.subscribers) {
    if (listener.eventType === "onRendered") {
      router.subscribers.delete(listener);
      removed += 1;
    }
  }
  if (import.meta.env.DEV && removed !== 1) {
    console.warn(
      `keepScrollAsBefore removed ${removed} onRendered listeners, expected 1: TanStack's scroll handling may have changed (ADR 0009).`,
    );
  }
}

export type AppRouter = ReturnType<typeof createAppRouter>;

declare module "@tanstack/react-router" {
  interface Register {
    router: AppRouter;
  }
}
