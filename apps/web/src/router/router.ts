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
    // The page jumps to the top on navigation; `navigate` handles `#hash` focus.
    scrollRestoration: false,
    // Unknown paths show the one NotFound screen from the root route.
    notFoundMode: "root",
  });
  setAppRouter(router);
  return router;
}

export type AppRouter = ReturnType<typeof createAppRouter>;

declare module "@tanstack/react-router" {
  interface Register {
    router: AppRouter;
  }
}
