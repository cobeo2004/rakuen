# Web

`apps/web` is React 19, Vite, Tailwind CSS v4, and TanStack Query.

- Design tokens are `apps/web/src/styles/tokens.css`. Concept B: rose `#e11d48` is the only accent, on zinc neutrals. Dark is the default. `[data-theme="light"]` overrides colour and shadow. Failed status is vermilion (`#ff6b4a` dark, `#b93212` light), not red. `--accent-text` maps to the Tailwind colour `accent-text`.
- Brand SVGs live in `apps/web/public/brand/`. The icon is the favicon. The header lockup uses `.brand-lockup`, `.brand-icon`, and `.brand-wm`, and swaps the light and dark artwork.
- `apps/web/src/styles/theme.css` maps every token into `@theme`. `@theme inline` points utilities at those variables, so the light override still applies. The Tailwind radius scale is cleared and replaced with the token radii (4, 6, 8, 12, 999). Font shorthands (`--text-h1` and the rest) and the duration tokens are `@utility` rules because they are not font-size or duration theme keys.
- `App` renders the task workspace (design pass 5, SPEC §7). There is no router and no sign-in. The open task defaults to the example worker `task-web`. `?role=`, `?userId=`, `?startedBy=`, `?name=`, `?theme=light|dark`, and `?picker=1` select the dev principal, theme, and whether the chat target picker starts open. `?pane=terminal` still mounts the terminal on its own. `?pane=workspace`, `save`, `review`, and `settings` still mount the recording previews.
- Wide (≥1280px) shows terminal, chat, and desktop. 1024–1279px shows the terminal plus the last-used of chat or desktop, with the other as a strip. That breakpoint is specified in §7.1 and was not rendered in the design pack; the shell follows the spec text and still needs confirmation. Below 1024px one pane is visible, terminal is the primary, and chat stays docked as a composer. Widths, collapsed panes, and the narrow primary are saved in `localStorage` under `workspace.layout.v1`.
- The terminal pane calls `mountTerminalPane` on `data-terminal-mount`. That sets `data-rakuen-mount="rakuen-terminal-pane"` and fills it with the live xterm. The desktop pane is still a mount point (`data-desktop-mount`).
- The chat pane loads and sends through yardd (`/api/tasks/:id/chat`). Steer now stays disabled when the selected harness cannot steer. A viewer, or a member who did not start the tree, gets the read-only composer. The server uses `terminalMode`.
- The recording pill, the paused banner, and pause or request-pause call `/api/recording/:taskId`. Owners and admins pause and resume. A member who can steer the tree can request a pause.
- `apps/web/test/tokens.test.ts` fails the build if a token is missing from the theme file, or if the built CSS still has `rounded-xl` through `rounded-4xl` or the bare `rounded` utility.

Screens beyond this workspace are still backlog B-38. The dev server is `pnpm --filter @rakuen/web dev`, which proxies `/api` and `/pty` to yardd on port 8787. Preview listens on port 4173 and uses the same proxy.
