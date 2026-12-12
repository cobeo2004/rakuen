import { createRootRoute, retainSearchParams } from "@tanstack/react-router";
import { NotFoundRoute, RootLayout } from "../App";
import { STICKY_PARAMS } from "../router/routes";
import { type GlobalSearch, validateGlobalSearch } from "../router/search";

/**
 * Root route: the dev principal, theme, fixture state and terminal endpoint are
 * read on every page, and the sticky ones ride along on every navigation (the
 * target's own value wins). `?pane=` previews never reach the router; main.tsx
 * mounts them first.
 */
export const Route = createRootRoute({
  validateSearch: validateGlobalSearch,
  search: {
    middlewares: [retainSearchParams<GlobalSearch>([...STICKY_PARAMS])],
  },
  component: RootLayout,
  notFoundComponent: NotFoundRoute,
});
