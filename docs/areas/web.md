# Web

`apps/web` is React 19, Vite, Tailwind CSS v4, and TanStack Query.

- Design tokens are `apps/web/src/styles/tokens.css`. Concept B: rose `#e11d48` is the only accent, on zinc neutrals. Dark is the default. `[data-theme="light"]` overrides colour and shadow. Failed status is vermilion (`#ff6b4a` dark, `#b93212` light), not red. `--accent-text` maps to the Tailwind colour `accent-text`.
- Brand SVGs live in `apps/web/public/brand/`. The icon is the favicon. The header lockup uses `.brand-lockup`, `.brand-icon`, and `.brand-wm`, and swaps the light and dark artwork.
- `apps/web/src/styles/theme.css` maps every token into `@theme`. `@theme inline` points utilities at those variables, so the light override still applies. The Tailwind radius scale is cleared and replaced with the token radii (4, 6, 8, 12, 999). Font shorthands (`--text-h1` and the rest) and the duration tokens are `@utility` rules because they are not font-size or duration theme keys.
- `App` renders one placeholder: the name from a static TanStack query, body copy, and an accent chip. It does not call `yardd`. There is no router and no sign-in.
- The terminal is a separate mount. `mountTerminalPane(element, props)` from `src/terminal/mount.tsx` fills a node the workspace layout owns (`rakuen-terminal-pane`). `/?pane=terminal` renders that mount against yardd for development. xterm.js uses the fit addon, 10k lines of scrollback, and reconnects with a capped backoff. The read-only state disables stdin; yardd still rejects the write.
- Recording and memory are separate mounts too: `/?pane=workspace` (recording bar plus terminal), `/?pane=save`, `/?pane=review`, and `/?pane=settings`. The workspace layout can mount `RecordingBar`, `SaveMemoryDialog`, `ReviewQueue`, and `SettingsPage` on its own.
- `apps/web/test/tokens.test.ts` fails the build if a token is missing from the theme file, or if the built CSS still has `rounded-xl` through `rounded-4xl` or the bare `rounded` utility.

Screens are backlog B-38, after the design note in B-06. The dev server is `pnpm --filter @rakuen/web dev`. Preview listens on port 4173.
