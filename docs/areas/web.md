# Web

`apps/web` is React 19, Vite, Tailwind CSS v4, and TanStack Query.

- Design tokens, unchanged from the designer, are `apps/web/src/styles/tokens.css`. Dark is the default. `[data-theme="light"]` overrides colour and shadow.
- `apps/web/src/styles/theme.css` maps every token into `@theme`. `@theme inline` points utilities at those variables, so the light override still applies. The Tailwind radius scale is cleared and replaced with the token radii (4, 6, 8, 12, 999). Font shorthands (`--text-h1` and the rest) and the duration tokens are `@utility` rules because they are not font-size or duration theme keys.
- `App` renders one placeholder: the name from a static TanStack query, body copy, and an accent chip. It does not call `yardd`. There is no router and no sign-in.
- `apps/web/test/tokens.test.ts` fails the build if a token is missing from the theme file, or if the built CSS still has `rounded-xl` through `rounded-4xl` or the bare `rounded` utility.

Screens are backlog B-38, after the design note in B-06. The dev server is `pnpm --filter @rakuen/web dev`. Preview listens on port 4173.
