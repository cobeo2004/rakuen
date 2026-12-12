# ADR 0009: TanStack Router with file-based routes for the dashboard

## Status

Accepted — 12 Dec 2026 (first piece of the wave after wave 2, ahead of B-51 and B-52)

## Context

B-38 wave 1 gave `apps/web` a hand-written router: `parseRoute(pathname, search)` in `src/router/routes.ts`, about 300 lines of path and query parsing, and a `pushState` router in `Router.tsx`. It worked and had table tests, but every new screen meant another branch in one parser, search params were read as loose strings in each screen, and nothing linked a URL to its parent page. Design's next two pieces add screens on top of it: B-52 (task trees list and evidence screens, with about a dozen search params each) and B-51 (phone and tablet layouts, where Back goes to the parent page). The dashboard already uses TanStack Query.

## Decision

Use `@tanstack/react-router` with `@tanstack/router-plugin`'s Vite plugin and file-based routes under `apps/web/src/routes`.

- **One file per URL.** The canonical B-38 paths (`/o/$org/p/$project/...`) and every alias (`/orgs/$org/projects/$project/...`, `/tasks/$taskId`, `/memory`, `/review`, `/settings`, ...) are file routes. An alias renders in place, with no redirect, so every existing URL keeps its screen and its address. Aliases share their options with the canonical route through `src/router/leaves.ts`.
- **Typed search params.** Each leaf route validates its own search (`src/router/search.ts`). Validators keep the URL's string form (`empty: "1"`) and never fill in defaults, because TanStack writes the validated search back into the address bar on first load: a valid URL is left exactly as it was. An unknown value (`?tab=bogus`) is dropped from the bar and the screen shows its default, as before.
- **Plain query strings.** The router uses `URLSearchParams` for `parseSearch` and `stringifySearch`, not TanStack's JSON default, so `?symbol=123` is not rewritten to `?symbol=%22123%22`.
- **Sticky switches** (`theme`, `role`, `userId`, `startedBy`, `name`, `state`, `endpoint`) are validated on the root route and carried by its `retainSearchParams` middleware, so typed `<Link to params search>` and the string-href helpers both keep them. The target's own value wins.
- **`?pane=` previews stay outside the router.** `main.tsx` checks `legacyPaneOf(search)` and mounts the terminal or recording preview before the router exists, so `?pane=` still wins on any path.
- **Screens did not change.** `Router.tsx` keeps `useLocationState`, `navigate`, `setQuery` and `<Link to="...">` with the same signatures, now on the TanStack router. `describeMatches` turns the matched route into the existing `Route` union, which the screens, the sidebar and the tests share.
- **Parents for Back (B-51).** A leaf's `staticData.parent` can override its file-tree parent. `parentPath` returns the effective parent: task detail goes to its root task's tree (data-dependent), the live tree goes to the project overview until B-52's trees list exists, and everything else uses the nearest ancestor path that shows a different page.
- **The generated route tree is committed** (`apps/web/src/routeTree.gen.ts`). `pnpm typecheck` runs before `pnpm build` in CI, and `tsc` needs the tree to type the routes, so it has to exist without running Vite first. A stale tree fails `tsc`: `createFileRoute("/path")` is checked against the paths in the committed tree, and a deleted route file is a missing import. The file is excluded from Biome, and `pnpm --filter @rakuen/web build` or `dev` rewrites it.

## Consequences

- A new screen is a new file under `src/routes`, plus a validator and a leaf in `src/router/leaves.ts`. Commit the regenerated `routeTree.gen.ts` with it.
- Two routes must not share one options object: TanStack writes the route's id and path into it. Route files spread the leaf (`{ ...taskLeaf }`).
- B-52 adds `trees/index.tsx` and `evidence/index.tsx` at org and project level. `trees/$treeKey.tsx` stays where it is and becomes a child of the list without moving a URL. Until then there is deliberately no empty `trees` layout, so `/o/:org/p/:project/trees` stays not found.
- Route tests load the real router in Node with a memory history and `isServer: false`. The route components are stubbed there because the workspace pulls in xterm, which needs a browser.
- The production bundle grows by the router runtime (87 kB more JavaScript, 30 kB gzipped, in the Vite build on 12 Dec). Code splitting per route is available (`autoCodeSplitting`) and left off for now.
