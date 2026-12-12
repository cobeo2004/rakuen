# ADR 0009: TanStack Router with file-based routes for the dashboard

## Status

Accepted — 12 Dec 2026 (first piece of the wave after wave 2, ahead of B-51 and B-52)

## Context

B-38 wave 1 gave `apps/web` a hand-written router: `parseRoute(pathname, search)` in `src/router/routes.ts`, about 300 lines of path and query parsing, and a `pushState` router in `Router.tsx`. It worked and had table tests, but every new screen meant another branch in one parser, search params were read as loose strings in each screen, and nothing linked a URL to its parent page. Design's next two pieces add screens on top of it: B-52 (task trees list and evidence screens, with about a dozen search params each) and B-51 (phone and tablet layouts, where Back goes to the parent page). The dashboard already uses TanStack Query.

## Decision

Use `@tanstack/react-router` with `@tanstack/router-plugin`'s Vite plugin and file-based routes under `apps/web/src/routes`.

- **One file per URL.** The canonical B-38 paths (`/o/$org/p/$project/...`) and every alias (`/orgs/$org/projects/$project/...`, `/tasks/$taskId`, `/memory`, `/review`, `/settings`, ...) are file routes. An alias renders in place, with no redirect, so every existing URL keeps its screen and its address. Aliases share their options with the canonical route through `src/router/leaves.ts`.
- **Typed search params.** Each leaf route validates its own search (`src/router/search.ts`). Validators keep the URL's string form (`empty: "1"`) and never fill in defaults, because TanStack writes the validated search back into the address bar on first load: a valid URL is left exactly as it was. An unknown value (`?tab=bogus`) is dropped from the bar and the screen shows its default, as before.
- **Paths match as before.** Matching is case-sensitive (`/SIGNIN` is not found) and trailing slashes are kept as typed. Two small differences remain: a doubled slash is collapsed in the address bar on load (`/tasks//task-web` becomes `/tasks/task-web`, same page), and a malformed escape such as `/tasks/%ZZ` is not found instead of a task called `%ZZ`.
- **Scrolling is ours.** `navigate` jumps to the top or to `#hash` as before, and back and forward leave scrolling to the browser. TanStack registers an `onRendered` scroll handler even with `scrollRestoration: false`, which scrolled to the hash or the top on every history step; `createAppRouter` removes it, and a test checks that rendering a location scrolls nothing. This leans on TanStack internals, so re-check `keepScrollAsBefore` on every TanStack upgrade; in dev it warns when it did not remove exactly one listener. It also means TanStack's typed `<Link hash>` no longer scrolls to its section on its own: only the app's `navigate` and `<Link to>` do, which B-52's screens need to know.
- **Plain query strings.** The router uses `URLSearchParams` for `parseSearch` and `stringifySearch`, not TanStack's JSON default, so `?symbol=123` is not rewritten to `?symbol=%22123%22`.
- **Sticky switches** (`theme`, `role`, `userId`, `startedBy`, `name`, `state`, `endpoint`) are validated on the root route and carried by its `retainSearchParams` middleware, so typed `<Link to params search>` and the string-href helpers both keep them. The target's own value wins, and `setQuery(key, null)` clears a sticky key by passing it as an explicit `undefined`.
- **`?pane=` previews stay outside the router.** `main.tsx` checks `legacyPaneOf(search)` and mounts the terminal or recording preview before the router exists, so `?pane=` still wins on any path.
- **Screens did not change.** `Router.tsx` keeps `useLocationState`, `navigate`, `setQuery` and `<Link to="...">` with the same signatures, now on the TanStack router. `describeMatches` turns the matched route into the existing `Route` union, which the screens, the sidebar and the tests share.
- **Parents for Back (B-51).** A leaf's `staticData.parent` can override its file-tree parent. `parentPath` returns the effective parent: task detail goes to the tree the task belongs to, a root task included (data-dependent; a task with no tree goes to the project overview), the live tree goes to the project overview until B-52's trees list exists, and everything else uses the nearest ancestor of the page's canonical path that shows a different page, so `/memory` and `/o/:org/p/:project/memory` get the same Back.
- **The generated route tree is committed** (`apps/web/src/routeTree.gen.ts`). `pnpm typecheck` runs before `pnpm build` in CI, and `tsc` needs the tree to type the routes, so it has to exist without running Vite first. The tree is `@ts-nocheck` and `vite build` rewrites it without failing, so neither catches a stale one on its own. `tsc` only catches a route file whose `createFileRoute("/path")` is missing from the tree. `apps/web/test/route-tree.test.ts` checks the rest: the tree imports every file in `src/routes` and no other, each import exists, and each file is registered under the path its `createFileRoute` names. Because CI builds before it tests, the same test also fails in CI (`CI` set) when the build's tree differs from the committed one. The file is excluded from Biome, and `pnpm --filter @rakuen/web build` or `dev` rewrites it.

## Consequences

- A new screen is a new file under `src/routes`, plus a validator and a leaf in `src/router/leaves.ts`. Commit the regenerated `routeTree.gen.ts` with it.
- Two routes must not share one options object: TanStack writes the route's id and path into it. Route files spread the leaf (`{ ...taskLeaf }`).
- B-52 adds `trees/index.tsx` and `evidence/index.tsx` at org and project level. `trees/$treeKey.tsx` stays where it is and becomes a child of the list without moving a URL. Until then there is deliberately no empty `trees` layout, so `/o/:org/p/:project/trees` stays not found.
- Route tests load the real router in Node with a memory history and `isServer: false`. The route components are stubbed there because the workspace pulls in xterm, which needs a browser.
- The production bundle grows by the router runtime (87 kB more JavaScript, 30 kB gzipped, in the Vite build on 12 Dec). Code splitting per route is available (`autoCodeSplitting`) and left off for now.
