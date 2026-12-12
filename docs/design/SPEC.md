# Rakuen (楽園) — build spec, design pass 5

*Prepared 1 Dec 2026 (AEDT) for Simon's engineering lead. Source: `/workspace/rakuen-design/` on the shared box. All data on the screens is example data (org "Acme Labs", `simon@example.com`).*

Every value below is copied from the built screens (`src/tokens.css`, `src/components.css`, `src/screens/*.html`). If a value isn't here, it isn't in the screens.

## Changelog — pass 5 (1 Dec 2026, AEDT)

Simon confirmed the pass-4 defaults. Everything below is **decided**, not proposed.

1. **Admins can pause and resume recording**, as designed in pass 4 (§7.5).
2. **Forgotten pause (decided):** remind the pauser at 5 min, alert every owner and admin on the tree at 15 min, auto-resume at 30 min after a 60 s countdown (extend by 15 min). **Auto-resume is a per-org setting, ON by default.** New org settings section **Recording & memory** (`settings.html`, §7.12) holds the toggle and every timing. Renders: `s1-settings-recording-memory(-light).png`.
3. **Members get "Request pause" on trees they started** (§7.5).
   - Owners and admins on the tree get an approval toast and a Needs you item with Approve pause / Decline (optional reason).
   - The member sees a pending pill, Cancel request, and a warning that recording continues until someone approves.
   - Requests expire after 2 min (org setting).
   - New events and audit entries are in §7.10.
   - Renders: `ws8-request-pause-member(-light).png`, `ws9-request-pause-owner(-light).png`.
4. **Agent-proposed notes go through the same review check:** decided. They're Auto-saved unless a trigger fires; held ones join the queue labelled "agent".
5. **Review limits decided:** hold for review when confidence is under 0.6, or the note is over 600 characters or the snippet over 40 lines. All three are configurable per org in the same settings section. Possible secret and possible PII triggers are locked on; the other triggers can be switched off per org.
- **Roles and events tables** updated (§4, §7.7, §7.10). **Open items:** only the unrendered 1024–1279 layout remains (§7.9).
- **Tokens: none added, renamed or removed.** New components:
  - Settings: `Toggle` (`.toggle`, on = accent, locked = 55%), `NumberField` (`.numf` value + unit), `DefaultTag` (`.dflt`), `SettingsNav`, `SettingsRow`
  - Pause requests: `PauseRequestPill` (`.req-pend`), `PendingBand` (`.pause-band.req`), `PauseRequestToast`
- The ws5 reminder toast tag changes from "Proposal" to "Org default". The Settings nav item now links to `settings.html`. Every screen is re-rendered. Previous spec kept as `SPEC-pass4.md`.

## Changelog — pass 4 (1 Dec 2026, AEDT)

Simon answered the two workspace open items. Both are designed in concept B, light and dark.

- **Recording pause (§7.5):** owners **and admins** can pause and resume terminal + desktop recording. Admins are included because the approved role table gives them the same operational rights as owners on any tree (take over control, stop others' trees, decide memory notes); only billing differs. The design covers the paused pill (who paused it and the elapsed time), a "Not recording" chip and band on each recorded pane, Resume, the `recording.paused` / `recording.resumed` events in the chat timeline and event log, a hatched gap in the evidence recording timeline, a reminder flow when nobody resumes (a **proposal**), and the viewer view. Renders: `ws5-recording-paused(-light).png`.
- **Memory snippets (§7.6, §4, e):** member saves are now **auto-approved by default**. A review check sends risky ones to owner/admin review. The triggers are possible secrets or PII, contradicting or overwriting a note, org- or project-wide rules, security/auth/permission guidance, and low-confidence or very large notes. This **replaces the pass-3 "members' snippets are Suggested" rule everywhere**. New: Auto-saved / Needs review outcomes in the save dialog (`ws6-save-auto`, `ws7-save-review`, both also `-light`), status badges and provenance in the memory browser (`e-memory-codegraph`), and a new **Memory review** queue screen (`review.html`; `f1-review-queue.png` dark, `f1-review-queue-light.png` with the reject-with-reason popover, `f2-review-empty(-light).png`). The Memory nav item shows a review count badge.
- **Roles table** (§4, §7.7): the "Accept/Reject memory suggestions" row becomes "Review held memory notes"; new rows for pausing/resuming recording and saving memory.
- **Events:** new `recording.*` and `memory.note.*` events (§4 audit and §7.10).
- **Tokens: none added, renamed or removed.** All new states reuse `status-waiting` (paused, needs review, triggers), `status-succeeded` (approved, checks), `status-cancelled` / `fg-secondary` (rejected), and `status-failed` (the diff's removed line). New CSS classes (not tokens): `.mstat`, `.trig`, `.toast`, `.hatch`, `.cbx`, `.nav-item .count.review` in `components.css`; the screen-local classes are listed in §7.5–7.6.
- **New icons:** `bolt` (auto-saved), `undo`, `record` (resume), `inbox`.
- **Re-rendered** every screen (sidebar now carries the Memory review badge). Previous spec kept as `SPEC-pass3.md`.

## Changelog — pass 3 (1 Dec 2026, AEDT)

- **Brand decided: concept B, the brush petal.** The off-white squircle app icon has a single brush-stroke sakura petal in rose. The wordmark sets 楽園 in a bold gothic CJK face and "rakuen" in a light lowercase geometric sans, both in ink. Clean SVGs are in `src/assets/brand/` (§1.4), and they're used in the sidebar, sign-in and index. The 楽 tile mark and lagoon teal are gone.
- **Palette:** zinc neutrals in both themes (ink `#09090b` canvas in dark, warm paper `#fbfaf8` canvas in light, `#fff` raised surfaces). Rose `#e11d48` is the only brand accent. New token `--accent-text` is a lighter rose in dark (`#fb7185`) and a deeper rose in light (`#be123c`) for small accent text and links, at ≥4.5:1.
- **Error red moved off rose:** `--status-failed` / `--log-error` shift from crimson (`#f2555a` / `#b8232a`, hue 357–358°) to vermilion (`#ff6b4a` / `#b93212`, hue 11°). That puts them 24° of hue and ΔE ≈ 27–31 away from rose, so a failure never reads as brand. Harness and status colours are otherwise separate from the brand and unchanged, apart from two contrast tunings: `status-cancelled` (`#88888f` / `#66666e`) and light `log-tool` (`#0b6f91`).
- **Derived values changed:** `--accent-hover` is now `accent` 85% + black (white text stays ≥6.1:1). `--bg-selected` is now `accent` 6% over `bg-hover`, a faint rose wash instead of a teal one.
- **Token names: none renamed, none removed.** Added: `--accent-text`. Values changed: every surface, border and fg token, `--accent`, `--accent-fg`, `--accent-hover`, `--bg-selected`, `--status-failed`, `--status-queued`, `--status-cancelled`, `--log-error`, `--log-agent`, `--log-system`, light `--log-tool`, and the light shadows. Removed classes (CSS only, not tokens): `.brand-mark`, `.brand-name`, `.brand-jp` → `.brand-lockup`, `.brand-icon`, `.brand-wm`.
- **Re-rendered** all 22 screens (dark + light) in the new brand. The desktop stream sample is re-captured from the new a2 render.
- **Task workspace (#50) added**, see §7.

## Changelog — pass 2 (1 Dec 2026, AEDT)

- **Brand is pending.** Accent, 楽 mark and 楽園 wordmark are unchanged. `--accent` (dark + light) and `--accent-fg` are now the only brand inputs: `--accent-hover` and `--bg-selected` are derived from `--accent` with `color-mix`, so a rebrand is a three-value swap. A concept B candidate is parked in `src/assets/brand/` (§1.4). It is not applied.
- **Harness badges use the vendors' real colours and official logos.** The SVGs come from each vendor's brand or press kit (sources in §1.1). Each logo always sits next to a text label. The monograms are gone. New token: `--harness-tint`.
- **Live desktop click-through control** on task detail (d2 view, d3 control): View/Control toggle, a "who is driving" indicator, Take / Release / Hand back to agent, a keyboard + mouse capture indicator, gating by role, and the audit entry (§4).
- **Light theme is MVP for every screen.** Every screen is rendered in dark and light (22 PNGs) and contrast is checked for both (§1.1).
- **Spend:** tokens always; `$` where it's real API spend; `≈$` with a dashed underline where it's notional (subscription logins). New `UsageCell`. The tree "Cost" column is now "Usage".
- **Lockout:** better-auth's built-in rate-limit defaults, configurable, with generic copy ("Too many attempts, try again in N minutes"). The fixed 5/15 numbers are removed. New sign-in step `lockout` (a4); recovery is now a5.
- **Tree views:** Timeline comes next. Graph is disabled with the tooltip "Graph view: Phase 2". Mobile approve view: Phase 2, not designed.
- **Roles table is APPROVED. Multi-org is confirmed** (the org switcher stays).
- **Stack is accepted** (React 19 + Vite + Tailwind v4 `@theme` + TanStack Query).
- **Token names (for `apps/web/tokens.css`):** none renamed or removed in pass 2. Added `--harness-tint`. Values changed: `--accent-hover` and `--bg-selected` (now derived), all `--harness-*` values. Light overrides removed for `--accent-hover`, `--bg-selected`, `--harness-claude` and `--harness-gemini`.
- Smaller fixes: tree rows are 52 high with the harness and turn in the caption (the Turn column is removed); graph edges and arrowheads use `fg-tertiary` (light contrast); overview recent activity shows 2 rows.

## 0. Stack mapping (ACCEPTED)

`github.com/cobeo2004/rakuen` holds only a one-line README (commit `d5e5da0`, 1 Dec 2026 11:53 AEDT), so there is no stack to match yet. The plan (`orchestrator-plan.md`, D1/D2) is to build fresh in TypeScript and borrow box-yard's patterns, and box-yard's web app is **React 19 + Vite + Tailwind v4 (`@tailwindcss/vite`, CSS-first `@theme`) + TanStack Query over REST/SSE**. **Accepted** by the engineering lead, so box-yard code can be lifted. The bootstrap agent commits `tokens.css` into `apps/web`. Token names are stable: passes 2 and 3 renamed none. Pass 3 adds `--accent-text`. Tokens go in one `@theme` block; theme switching flips CSS variables under `[data-theme="light"]`, so components need no `dark:` variants.

| Token family | CSS variable (built) | Tailwind v4 `@theme` key → utility |
|---|---|---|
| Surfaces | `--bg-canvas` … `--bg-selected` | `--color-canvas`, `--color-surface`, `--color-raised`, `--color-overlay`, `--color-inset`, `--color-hover`, `--color-selected` → `bg-surface` |
| Borders | `--border-subtle/default/strong` | `--color-line-subtle`, `--color-line`, `--color-line-strong` → `border-line` |
| Text | `--fg-primary/secondary/tertiary/disabled` | `--color-fg`, `--color-fg-2`, `--color-fg-3`, `--color-fg-disabled` → `text-fg-3` |
| Accent | `--accent`, `--accent-hover`, `--accent-fg`, `--accent-subtle`, `--accent-text` (pass 3) | `--color-accent`, `--color-accent-hover`, `--color-on-accent`, `--color-accent-subtle`, `--color-accent-text` → `text-accent-text` |
| Status | `--status-*` | `--color-status-running` → `text-status-running`, `bg-status-running/14` |
| Harness | `--harness-*` | `--color-harness-claude` → `bg-harness-claude` |
| Log | `--log-*` | `--color-log-tool` … |
| Type | `--text-*` (shorthand) | `--text-body: 14px; --text-body--line-height: 20px; --text-body--font-weight: 400` → `text-body` |
| Spacing | `--space-*` (4px steps) | Tailwind's default `--spacing: 0.25rem` (4px) already matches: `--space-1-5` = `p-1.5`, `--space-10` = `p-10` |
| Radii | `--radius-*` | Override the defaults: `--radius-xs: 4px; --radius-sm: 6px; --radius-md: 8px; --radius-lg: 12px` (Tailwind's defaults are 2/4/6/8, so **do override**) |
| Shadows | `--shadow-sm/md`, `--ring-focus`, `--scrim` | `--shadow-sm`, `--shadow-md`; ring and scrim stay plain CSS variables |
| Motion | `--duration-*`, `--ease-*` | `--ease-standard`, `--ease-enter` → `ease-standard`; durations as `duration-120/200/320` |
| Fonts | `--font-sans/mono/jp` | `--font-sans`, `--font-mono`, `--font-jp` (Inter via `@fontsource-variable/inter`, the same as box-yard) |

## 1. Design tokens

### 1.1 Colour — dark (default) and light

| Token | Dark | Light | Use |
|---|---|---|---|
| `bg-canvas` | `#09090b` | `#fbfaf8` | page background, topbar (light: warm paper) |
| `bg-surface` | `#111113` | `#ffffff` | sidebar, cards |
| `bg-raised` | `#18181b` | `#ffffff` | buttons, org switcher, mini nodes, graph nodes |
| `bg-overlay` | `#1f1f23` | `#ffffff` | active segment |
| `bg-inset` | `#050506` | `#f4f4f5` | inputs, log, terminal, graph canvas, segmented track |
| `bg-hover` | `#1c1c1f` | `#f1f1f2` | row/nav/button hover |
| `bg-selected` | `color-mix(accent 6%, bg-hover)` → `#281c21` | same → `#f0e4e8` | active nav, selected tree row/note, centre graph node |
| `border-subtle` | `#1f1f23` | `#ececee` | card borders, row dividers |
| `border-default` | `#27272a` | `#e4e4e7` | inputs, buttons, progress track, tree guides (stone / mist) |
| `border-strong` | `#3f3f46` | `#d4d4d8` | hover borders, notional `≈$` underline |
| `fg-primary` | `#fafafa` | `#09090b` | body text (ink in light) |
| `fg-secondary` | `#a1a1aa` | `#3f3f46` | secondary text, nav items |
| `fg-tertiary` | `#8b8b94` | `#5f5f67` | meta, labels, timestamps |
| `fg-disabled` | `#52525b` | `#a1a1aa` | disabled buttons, log line numbers |
| `accent` | `#e11d48` | `#e11d48` | rose: primary fills, focus ring, active tab underline, nav bar, budget bars, icons. Only brand colour |
| `accent-hover` | `color-mix(accent 85%, #000)` → `#bf193d` | same | primary hover (derived) |
| `accent-text` | `#fb7185` | `#be123c` | **new** · small accent text and links (tagline accent, "Forgot password?", parent link, Following, overlay chip) |
| `accent-fg` | `#ffffff` | `#ffffff` | text on rose fills |
| `accent-subtle` | accent at 14% (`color-mix`) | same | step icon tile, follow toggle |
| `scrim` | `rgba(0,0,0,0.60)` | same | media overlays (LIVE pill, duration, play button) |

**Status** (pill = text in the colour on a 14% `color-mix` tint; dot 6px):

| Token | Dark | Light | Meaning / labels used |
|---|---|---|---|
| `status-queued` | `#8b8b94` | `#5f5f67` | Queued, Blocked by N |
| `status-running` | `#4da3ff` | `#1a62bd` | Running, Orchestrating, Running · turn N (dot pulses) |
| `status-waiting` | `#f5b53d` | `#8f5a00` | Needs input, Rate-limited, Needs review, review triggers, Recording paused, Reconnect |
| `status-review` | `#b392f0` | `#6d28d9` | In review, PR #N |
| `status-succeeded` | `#46c46e` | `#176f37` | Done, Ready, Live, passing checks |
| `status-failed` | `#ff6b4a` | `#b93212` | errors, OTP error, Stop button text |
| `status-cancelled` | `#88888f` | `#66666e` | Cancelled; also the Draft PR pill |

**Harness.** `HarnessBadge` is 20 high: the official logo at 14px in `--h`, then the label in `fg-primary`. Fill is `--h` at `--harness-tint`, border is `--h` at 28%, radius-xs. `HarnessLogo` is a 24px tile (radius-sm) with the same fill and border, used where the label sits next to it (tree rows, activity, desktop "who"). The logo is never shown without its text label.

| Token | Dark | Light | Logo file (`src/assets/harness/`) | Label | Source |
|---|---|---|---|---|---|
| `harness-claude` | `#d97757` | same | `claude-spark-clay.svg` (also `claude-code-logo-one-color.svg`) | Claude Code | Anthropic press kit zip, https://www.anthropic.com/press-kit (file "Claude Spark - Clay.svg"). Clay `#D97757` is the file's own fill |
| `harness-codex` | `#ffffff` | `#000000` | `openai-blossom-white.svg` / `-black.svg` | Codex | https://openai.com/brand/ → https://cdn.openai.com/brand/openai-logos.zip. OpenAI's brand is monochrome. ⚠ **No Codex-specific mark was found** (openai.com/codex, github.com/openai/codex), so the OpenAI Blossom is used. Symbol viewBox cropped to `176 176 364 364` (artwork unchanged) |
| `harness-cursor` | `#edecec` | `#26251e` | `cursor-cube-2d-dark.svg` / `-light.svg` | Cursor CLI | https://cursor.com/brand (cursor-brand-assets.zip). Colours are the kit's own dark/light fills |
| `harness-gemini` | `#3186ff` | same | `gemini-sparkle-aurora.svg` (gradient kept as-is) | Gemini CLI | https://gemini.google.com serves https://www.gstatic.com/lamda/images/gemini_sparkle_aurora_33f86dc0c0257da337c63.svg. ⚠ **Gemini app mark, not a Gemini CLI logo** (github.com/google-gemini/gemini-cli has none). ⚠ **`#3186ff` is derived from the sparkle's gradient stops, not a published swatch.** Google's brand portal wasn't reachable |
| `harness-opencode` | `#eeeeee` | `#1f1f1f` | `opencode-logo-transparent-dark.svg` / `-light.svg` | OpenCode | https://opencode.ai/brand → https://opencode.ai/brand/files/ |
| `harness-tint` | `12%` | `0%` | — | — | badge and tile fill strength |

`build.py` inlines the logos as one SVG sprite (`<symbol id="lg-*">`) and swaps each logo's fixed fill for `currentColor`, so the light-theme value is applied through `--h`. Gemini keeps its gradient in both themes. Light uses a 0% tint so the clay and blue marks sit on white: a 12% tint drops Claude to 2.8:1.

**Log levels:** `log-tool` `#6fd3f5` / `#0b6f91`, `log-agent` `#fafafa` / `#09090b`, `log-system` `#8b8b94` / `#5f5f67`, `log-warn` `#f5b53d` / `#8f5a00`, `log-error` `#ff6b4a` / `#b93212` (an error row also gets an 8% tint of `log-error`).

**Measured contrast (WCAG), pass 3** (computed from `tokens.css`; tints simulated with the same `color-mix` the CSS uses):

| Pair | Dark | Light | Need |
|---|---|---|---|
| `fg-primary` on canvas / surface / inset | 19.1 / 18.1 / 19.5 | 19.1 / 19.9 / 18.1 | 4.5 |
| `fg-secondary` on canvas / surface / raised | 7.8 / 7.4 / 6.9 | 10.0 / 10.4 / 10.4 | 4.5 |
| `fg-tertiary` on canvas / surface / raised / inset / selected | 5.9 / 5.6 / 5.3 / 6.0 / 4.9 | 6.1 / 6.3 / 6.3 / 5.8 / 5.1 | 4.5 |
| rose `accent` fill vs canvas / surface / raised / inset (non-text) | 4.2 / 4.0 / 3.8 / 4.3 | 4.5 / 4.7 / 4.7 / 4.3 | 3.0 |
| `accent-fg` white on rose / on hover `#bf193d` | 4.7 / 6.1 | 4.7 / 6.1 | 4.5 |
| `accent-text` on canvas / surface / raised / inset | 7.4 / 7.0 / 6.6 / 7.6 | 6.0 / 6.3 / 6.3 / 5.7 | 4.5 |
| `accent-text` on selected / on `accent-subtle` | 6.1 / 6.4 | 5.1 / 5.0 | 4.5 |
| Raw rose `#e11d48` as small text on dark surface (why `accent-text` exists) | 4.0 ✗ | 4.7 | 4.5 |
| Status text on its 14% tint (queued, running, waiting, review, succeeded, failed, cancelled) | 4.7, 5.9, 8.0, 6.0, 6.8, 5.6, 4.5 | 5.2, 4.9, 4.8, 5.6, 5.1, 4.8, 4.7 | 4.5 |
| Log levels on `bg-inset` (tool, agent, system, warn, error) | 11.9, 19.5, 6.0, 11.2, 7.2 | 5.2, 18.1, 5.8, 5.3, 5.4 | 4.5 |
| Failed vs rose: hue / ΔE(Lab) | 11° vs 347–351° / 28.6 (vs accent-text 31.1) | 11° vs 345–347° / 28.1 (vs accent-text 26.5) | clearly distinct |

Harness badges are unchanged from pass 2: labels 11–13:1 dark and 18.3 light; logos on white are Codex 21, OpenCode 16.5, Cursor 15.4, Gemini 3.5 and Claude 3.1, all above the 3:1 floor for graphics. `fg-disabled` (2.3–2.6 in both themes) is only for disabled controls and line numbers.

### 1.2 Type

Fonts: `--font-sans` Inter; `--font-mono` JetBrains Mono; `--font-jp` Noto Sans CJK JP. The wordmark is outlined artwork, not live text (§1.4), so the UI needs no extra font.

| Token | Weight / size / line height | Used for |
|---|---|---|
| `text-display` | 600 · 28 / 36 | stat values, sign-in tagline |
| `text-h1` | 600 · 22 / 28 | page titles |
| `text-h2` | 600 · 16 / 24 | section titles ("Projects") |
| `text-h3` | 600 · 14 / 20 | card titles, project names |
| `text-body` | 400 · 14 / 20 | default body, inputs |
| `text-body-sm` | 400 · 13 / 18 | nav, table cells, buttons (weight 500), list text |
| `text-caption` | 500 · 12 / 16 | meta, pills, badges, small buttons |
| `text-micro` | 600 · 11 / 14, uppercase, tracking `0.06em` | eyebrow labels, table headers, scope tags |
| `text-mono` | 400 · 12 / 18 | log, branch names, graph node names |
| `text-mono-sm` | 500 · 11 / 16 | seq numbers, counts, SHAs, evidence ids |

Component-only sizes: OTP digit 600 · 22 / 28 mono; avatar initials 600 · 10 (12 at 32px). Brand lockup: wordmark 16 high in the sidebar, 22 on sign-in, 18 on the index; icon is the wordmark height × 1.45, rounded (23 / 32 / 26). Numbers in stats and table values use `font-variant-numeric: tabular-nums`.

### 1.3 Spacing, radii, elevation, motion

- **Spacing (4px base):** `space-0-5` 2 · `space-1` 4 · `space-1-5` 6 · `space-2` 8 · `space-3` 12 · `space-4` 16 · `space-5` 20 · `space-6` 24 · `space-10` 40 · `space-12` 48 (px).
- **Radii:** `radius-xs` 4 (badges, kbd, checkbox) · `radius-sm` 6 (nav items, segments, small inputs) · `radius-md` 8 (buttons, inputs, thumbnails, graph nodes) · `radius-lg` 12 (cards) · `radius-full` 999 (pills, progress, avatars).
- **Elevation:** `shadow-sm` `0 1px 2px rgba(0,0,0,.40)` (light: `rgba(16,24,40,.06)`), active segment. `shadow-md` `0 4px 12px rgba(0,0,0,.35)` (light: `rgba(16,24,40,.08)`), "Jump to latest" chip and index card hover. `ring-focus` `0 0 0 2px bg-canvas, 0 0 0 4px accent` on every `:focus-visible`. Cards are flat (border, no shadow).
- **Motion:** `duration-fast` 120ms (hover colour/border), `duration-base` 200ms (new log line and new event enter, card hover shadow), `duration-slow` 320ms (progress width), `duration-pulse` 1600ms (running dot, Live dot, indeterminate bar). Easing: `ease-standard` `cubic-bezier(0.2,0,0,1)` for state changes; `ease-enter` `cubic-bezier(0.05,0.7,0.1,1)` for things arriving (log lines translate 4px up, events 4px down, both fading from 0). Honour `prefers-reduced-motion`: drop the pulse and translate, keep the colour change.
- **Layout:** `sidebar-w` 232 · `topbar-h` 52 · `content-pad` 24.

### 1.4 Brand: concept B (DECIDED)

Matched against `/workspace/research/rakuen-concept-b.jpg`. Every file is clean, self-contained SVG: the wordmark glyphs are outlined, so there are no font dependencies. They're generated by `src/brandtools/make_brand.py`; edit that, not the SVGs.

| File | What | Use |
|---|---|---|
| `src/assets/brand/rakuen-icon.svg` | 512 app icon: off-white `#fbfaf8` squircle (superellipse n = 3.4), mist `#e4e4e7` edge (0.8% of size), brush petal at 70% with dry-brush gaps and bristle marks | app icon, ≥48px, marketing |
| `src/assets/brand/rakuen-icon-small.svg` | 32 grid: same squircle, simplified two-lobe petal at 82% (no brush texture) | ≤32px: favicon, sidebar, sign-in, tabs |
| `src/assets/brand/rakuen-icon-dark.svg`, `rakuen-icon-dark-small.svg` | ink `#18181b` squircle with stone `#27272a` edge | dark contexts outside the app (dock or store art on dark) |
| `src/assets/brand/rakuen-petal.svg`, `rakuen-petal-simple.svg` | petal only, transparent | loading states, empty states, watermark |
| `src/assets/brand/rakuen-wordmark-light.svg` / `-dark.svg` | 楽園 Noto Sans CJK JP **Bold** + "rakuen" **Figtree 300** at 1.14× (0.30 em gap); ink `#09090b` / `#fafafa` | text-only lockup |
| `src/assets/brand/rakuen-lockup-light.svg` / `-dark.svg` | icon + 36 gap + wordmark, horizontal | headers, docs, README |
| `src/assets/brand/checks/*.png` | renders at 16, 32 and 512 (light and dark) | QA |
| `src/assets/brand/brand-sheet.png` | icon sizes, lockups on paper and ink, palette | overview (on the Page) |

- **Petal colours:** upper lobe is a gradient `#ea4a6c` → rose `#e11d48` → `#be123c`; lower lobe `#d0173f`; crease highlight is white at 16%. These colours live in the artwork only. The UI uses just `--accent` and `--accent-text`.
- **In the UI:** the sidebar and the sign-in brand panel show `rakuen-icon-small.svg` plus the wordmark, inlined with `fill="currentColor"` so it follows `fg-primary` (ink in light, `#fafafa` in dark). The off-white icon is the mark in both themes.
- **Small sizes:** at 16px the simplified petal still reads as one rose leaf with a notch. At 512 the brush gaps and bristles show.
- **Board vs build:** the board's labelled hexes are used as given (ink, stone, mist, paper white, rose). Tuned for contrast: dark small accent text uses `#fb7185`, light uses `#be123c`, and failed/error moved to vermilion (see the changelog).

## 2. Component inventory

| Component | Props / variants | States | Where |
|---|---|---|---|
| `BrandLockup` | `height` (wordmark px) | — (icon + outlined wordmark in `currentColor`) | sidebar, a, index |
| `AppShell` | `sidebar`, `topbar`, children | — | b–e |
| `Sidebar` / `NavItem` | `icon`, `label`, `count?`, `attention?`, `active` | default, hover (`bg-hover`), active (`bg-selected` + 2px inset accent bar) | b–e |
| `OrgSwitcher` | `org`, `role` | default, open (menu not drawn yet) | b–e |
| `ProjectNavItem` | `name`, `status` dot | as NavItem | b–e |
| `Topbar` | `crumbs[]`, `example?` | — | b–e |
| `CommandSearch` | placeholder, `⌘K` | idle (280×32) | b–e |
| `LiveIndicator` | `label` | live (green pulsing dot), reconnecting (use `status-waiting`), offline (`status-failed`) | topbar, cards |
| `Button` | `variant`: secondary (default) · primary · ghost · danger; `size`: sm 28 · md 32 · lg 40; `iconOnly` (32×32); `block` | hover, focus ring, disabled (`fg-disabled` on `bg-surface`) | all |
| `Input` / `Field` | `label`, `error?`, `trailingIcon?` | default (40 high, `bg-inset`), focus ring, error (`status-failed` border) | a |
| `OtpInput` | `length=6`, `groupAt=3`, `error?` | empty, filled (`border-strong`), focused (ring), error (all red) | a |
| `Checkbox` | `checked` | checked (accent fill, check icon) | a |
| `Card` (+ `CardHeader`) | header title, trailing slot | hover border on link cards | all |
| `Tabs` | items with `count` | active (2px accent underline) | d, e |
| `Segmented` | options | selected (`bg-overlay` + `shadow-sm`) | b, c, e |
| `StatusPill` | `status` (7 values), `label` | running dot pulses | all |
| `HarnessBadge` | `harness` (5), `short?` ("Claude" vs "Claude Code") | — | all |
| `HarnessLogo` | `harness`, `size` 24 (20 in the desktop bar) | — | c, b activity, d desktop |
| `UsageCell` | `tokens`, `usd?`, `kind`: api · sub | sub → `≈$` in `fg-tertiary` with a dashed `border-strong` underline (offset 3px) and the title "Notional: subscription login, not billed per token" | b, c, d |
| `DesktopViewer` | `mode`: view · control, `driver` (agent harness / user), `latencyMs`, `fps`, `canControl` | view (scrim tag "View only · your input isn't sent"); control (2px `status-waiting` frame + 4px 18% ring, amber capture pill, local pointer, 8% amber footer) | d |
| `ControlBar` | View/Control segmented, "who" indicator, latency, Take / Release / Hand back | per role (§4) | d |
| `ProgressBar` | `value` (0–100) or `indeterminate`, `tone` (status/accent) | width animates 320ms | a, b, c |
| `Stat` | `label`, `value`, `detail`, `tone?` | — | b |
| `Banner` | `tone`: error · warn · info | — (built in CSS; not shown on a screen) | proposed for empty/error states |
| `Kbd`, `Avatar` (24 / 32), `ExampleTag` | — | — | all |
| `ProjectCard` | repo, captain harness, workspace kind, counts, budget | hover | b |
| `NeedsYouItem` | `kind` question · approval, quick replies, actions | — | b |
| `HarnessHealthRow` | harness (badge with logo), status, `running / max` | Ready · Rate-limited · (No API key → failed) | b |
| `IntegrationTile` | provider, detail, `needsReconnect` | — | b |
| `TaskTreeTable` / `TaskTreeRow` | `depth`, `isLast`, `expanded`, `role` (Captain · Verifier tag), harness (logo tile + caption "Harness · turn N"), status, progress, usage | hover, selected, collapsed | c |
| `TreeSummary` | counts, depth/max, token budget, API spend, notional | — | c |
| `EventFeed` / `EventRow` | `seq`, harness, `type`, text | new (enter animation + 6% accent tint) | c |
| `LogStream` / `LogLine` | `kind`: turn · agent · tool · ok · warn · error | hover; error tint | d |
| `LogDiffGroup` | file, +/- counts, summary | — | d |
| `FollowToggle`, `JumpToLatest` | `following`, `unseen` | Following / Paused; chip hidden when following | d |
| `WorkerComposer` | `canSteer` | Steer disabled when the harness can't steer (Cursor CLI) | d |
| `PRCard` + `CheckRow` | number, title, state, branch, diffstat, checks | Draft · Open · Merged | d |
| `EvidenceGrid` / `EvidenceThumb` | `kind`: live · screenshot · recording; `label`; `id`; `duration?` | live (green border + LIVE pill), recording (play + duration) | d |
| `ClaimRow` | AC id, text, evidence ids, met/pending | met (check), pending (clock) | d |
| `MemoryNote` | `scope` (Project · Subtree), text, `status` (auto · review · approved · rejected), `triggers[]`, provenance (author: person + role or agent harness; source: terminal/chat seq or commit; task; age; decided-by), `pinned` | selected; needs review (6% waiting tint, trigger chips, Review button, "visible to author + reviewers"); rejected (strikethrough text in `fg-tertiary`, reviewer + reason) | e |
| `MemoryStatusBadge` (`.mstat`) | `status`: auto (bolt, `bg-overlay` + `border-default`, `fg-secondary`) · review (clock, `status-waiting` on 12%) · approved (check, `status-succeeded` on 12%) · rejected (x, `fg-secondary` on `status-cancelled` 12%) | 20 high, radius 4, `text-caption` 500 | e, f, ws6–7 |
| `TriggerChip` (`.trig`) | `kind`: possible secret (key) · possible PII (eye) · contradicts/overwrites (alert) · project-wide rule (file) · security/auth guidance (shield) · low confidence (alert) · very large (file) | 22 high (20 in lists), radius full, `fg-primary` on `status-waiting` 10% + 45% inset ring | e, f, ws7 |
| `ReviewQueueItem` | checkbox, author (avatar or harness logo), role · source · task, age, text, triggers | selected (`bg-selected` + 2px accent bar), checked | f |
| `BulkBar` | count, Reject N…, Approve N | shown when ≥1 checked; `bg-selected` | f |
| `TriggerFilter` (`.fchip`) | trigger groups with counts | on (`bg-overlay` + `border-strong`) | f |
| `NoteDiff` | existing, proposed, resolution (keep both · replace) | − line `status-failed` 10%, + line `status-succeeded` 10%, changed words at 26% | f |
| `RedactionPreview` | captured snippet with `possible secret`/PII highlighted (`status-waiting` 28% + 1px ring), the redacted result, "Redact on approve" toggle (default on) | — | f, ws7 (terminal highlight) |
| `RejectPopover` | reason (4 presets + free text), "author sees this reason" | — | f (light) |
| `EmptyState` | icon, title, body, recent decisions, action | — | f2 |
| `RecordingPill` | `recording` (vermilion pulsing dot, REC, scope, time, pause button for owner/admin) · `paused` (pause icon, "Recording paused", by whom, elapsed; `status-waiting` 10% fill + 50% border) | — | ws, ws5 |
| `PausedBand` | who, when, Resume link | 6px hatched `status-waiting` left edge, 8% waiting fill | ws5 |
| `RecordingTimeline` | span, recorded segments, gaps (who, length, ongoing), evidence markers | gap = hatched `status-waiting`; recorded = `fg-tertiary`; shots = 2px accent ticks; live head = 2px `fg-primary` | ws5 |
| `Toast` | icon, title, body, actions, `tag?` ("Org default", "Member") | — | ws5, ws9 |
| `PauseRequestPill` (`.req-pend`) | who, countdown to expiry | `status-waiting` 10% fill + 50% ring | ws8, ws9 |
| `PendingBand` (`.pause-band.req`) | requested-at, Cancel | solid `status-waiting` left edge | ws8 |
| `PauseRequestToast` | requester, reason, task, expiry, Approve pause / Decline / Add reason… | role `alertdialog`; first decision wins | ws9 (+ Needs you item) |
| `Toggle`, `NumberField`, `DefaultTag`, `SettingsNav`, `SettingsRow` | see §7.12 | on / off / locked; disabled field | s1 |
| `BudgetMeter` | tokens used/limit, notes used/limit | — | e |
| `CodeGraph` | `center`, `nodes[]`, `edges[]`, `hotPath`, `changedInOverlay` | centre (accent stroke 1.5), changed (dashed accent `4 3`), hot edge (accent 1.5) | e |
| `SymbolDetails` | name, kind, location, counts, impact, touchedBy | — | e |

## 3. Per-screen layout (1440 × 900)

**Shell (b–e):** grid `232px 1fr` × `52px 1fr`; sidebar padding 12, 4px gap between items, nav item 32 high, radius 6; org switcher padding 8, radius 8; topbar padding `0 24`, search 280×32 pushed right; main padding 24, 20px gap between blocks (16 on d and e).

**a · Sign-in.** Two columns `560px 1fr`. Left panel `bg-surface`, padding 40, 24 gap: brand, tagline (`text-display`, accent second sentence), description, a row of the five full harness badges, example tree pinned to the bottom (rows 36 high, indent 24 per level). Right: card 400 wide, centred; card body padding 24, 16 gap. Steps, switched by `?step=`:
1. `password`: GitHub (lg), "or with email" divider, Email, Password with "Forgot password?", primary Continue (lg), passkey (lg). Footer: "Owners and admins must use two-factor authentication."
2. `totp`: 40×40 shield tile, six 48×56 OTP boxes, 8 gap plus an 8px spacer after digit 3, "Trust this device for 30 days", Verify (disabled until 6 digits), "Use a recovery code instead", Back.
3. `totp-error`: all boxes red, inline alert "That code didn't match. Check your authenticator and try again.", Verify enabled. No attempt count is shown.
4. `lockout`: warn banner "Too many attempts, try again in 12 minutes." N comes from the rate-limit response (example value). OTP boxes and Verify are disabled, the recovery link stays active, and the foot line reads "Recovery codes still work while code entry is paused."
5. `recovery`: one mono input (`xxxx-xxxx-…`), "Verify and sign in", link back to the authenticator.

**b · Overview.** Header row (h1 plus a caption line; New project, primary New task). Body grid `1fr 360px`, 20 gap. Left: 4-up stat card (divided by `border-subtle`, padding 16; "Usage today" shows 4.82M tokens · $18.40 API · ≈$9.10 notional), Projects header with a segmented control, 2-column project grid (12 gap, card padding 16, 12 gap inside; budget bar in tokens, e.g. 2.2M / 4M tokens, with an API $ and notional ≈$ line under it), Recent activity list (2 rows, padding `12 16`, harness logo tile plus the harness name in the subline). Right: Needs you (question with quick replies; merge approval with a 2FA step-up shield), Harnesses (rows padding `8 16`, `running / max` right-aligned mono, 56 wide), Integrations (3-up tiles, padding `8 12`, radius 8).

**c · Live task tree.** Header: Linear chip, status, caption, h1; right: segmented Tree/Timeline/Graph (Graph disabled, title "Graph view: Phase 2"), Message captain, Pause tree, Stop (danger). Summary card: padding `12 16`, 24 gap, token budget meter 200 wide (1.42M / 5M), API spend $2.09, Notional ≈$3.85. Body grid `1fr 340px`, 20 gap. Tree table: header 36 high (`text-micro`), rows 52 high, cell padding `0 12`; indent 20 per depth with 1px `border-default` guides (tee/elbow); caret 16; columns Task (24px logo tile, title, caption "Harness · turn N") · Status · Progress (140: bar plus a 32-wide mono %) · Usage (`UsageCell`, right-aligned). Notional legend under the table. Event feed: rows padding `12 16`, grid `48px 1fr` (seq | content).

**d · Task detail.** Header: harness badge, status "Running · turn 5", "Worker · depth 1", h1, meta row (branch, desktop, parent link, elapsed, tokens, budget); right: Pop out desktop, Pause, Stop. Meta shows `184k $1.47` (API) and "budget 400k tokens". In control mode the status reads "Paused · human control" (`status-waiting`). Grid `1fr 400px`, 20 gap. Left card: tabs Log | Desktop (green dot while streaming) | Tool calls | Messages | Errors | Files changed (40 high). **Log pane:** tool row (filter 220×28, source caption, Follow toggle 28 high), log area `bg-inset` with lines in a `44px 72px 56px 1fr` grid (line number | time | kind | message), diff group indented 60, composer row (36-high input, Steer now, Queue). **Desktop pane:** `ControlBar` (padding `8 16`, 12 gap, `border-subtle` bottom), `.stage` on `bg-inset` (padding 16) centring a 16:10 frame (radius 8, 1px `border-default`, image `object-fit: contain`). The frame tag is pinned top-right, 28 high, pill, padding `0 12`. Footer: padding `12 16`, `body-sm`. Right column, 16 gap: PR card (body padding 16, 12 gap); Evidence card: 2×2 grid, 12 gap, padding 16, thumbnails 16:10 with radius 8, then the claims list (`36px 1fr auto`).

**e · Memory & code graph.** Header with segmented Memory/Code graph/Split. Grid `440px 1fr`, 20 gap. Memory card: tabs (Notes, Decisions, Recaps, Review with a `status-waiting` count), search row (padding `12 16`) with a status filter (All · Live · Needs review · Mine), budget meter row, notes (padding `12 16`, 6 gap). Graph card: head (symbol input 200×32 mono, segmented Calls/Refs/Impact, overlay chip 24 high with a dashed accent border), SVG canvas on `bg-inset` (edges, arrowheads and legend line in `fg-tertiary`) (viewBox 760×380; nodes 200×44, centre 200×56, radius 8, three columns at x 20/280/540), legend bottom-left, details strip in a `1.2fr 0.9fr 1.3fr` grid.

## 4. Behaviour the static screens can't show

**Live updates (b, c, d).** The client subscribes over SSE to the seq-numbered event stream (plan §4: Postgres LISTEN/NOTIFY → SSE). Events carry `seq`; the client dedupes by `seq`, and on reconnect sends `Last-Event-ID` to resume. The topbar Live indicator turns `status-waiting` "Reconnecting…" after 3s without a heartbeat and `status-failed` "Offline" after 30s, and the tree freezes (no fake progress). New events enter at the top of the feed with the 200ms `ease-enter` animation and a 6% accent tint that fades. Progress bars only move on `status` events, animating width over 320ms; if a harness reports no percentage, use `indeterminate`. Counts in the sidebar and summary update in place, with no layout shift (tabular numbers).

**Log streaming (d).** Lines append at the bottom. While the reader is within 24px of the bottom, the view auto-scrolls ("Following"). Scrolling up pauses following ("Paused") and shows the "N new lines · Jump to latest" chip, centred 16px above the composer; clicking it smooth-scrolls and resumes following. Long tool output collapses into a `LogDiffGroup` or one line with an expander. Virtualise beyond about 2,000 lines, keep the newest 20k in memory and page older lines from the server. The filter and tabs apply client-side to loaded lines and server-side for history. The prototype (`task.html` without `frozen=1`) simulates this.

**Steering.** `WorkerComposer.canSteer` comes from `HarnessAdapter.capabilities.steer`. For Cursor CLI, "Steer now" is disabled with the tooltip "Cursor CLI can't be steered mid-turn", and Queue sends the message for the next turn (plan §10).

**Live desktop click-through (d, cua driver).**
- **Modes.** *View* (default): the agent drives. The stream is display-only, and the scrim tag reads "View only · your input isn't sent". The "who" indicator shows the agent's harness logo with "Agent driving · Cursor CLI". *Control*: the user drives. The frame gets a 2px `status-waiting` border with a 4px 18% ring, the tag becomes the amber capture pill "Keyboard + mouse captured · Ctrl Alt Esc to release", the local pointer is drawn, and "who" shows the user's avatar with "You have control".
- **Take control** (primary, view mode) asks the orchestrator to pause the worker **at its next safe point**, between tool calls; it never interrupts one mid-call. Until the pause is acknowledged the button reads "Waiting for safe point…" and input stays off. Once it's acknowledged, keyboard and mouse are captured into the stream, and the status reads "Paused · human control".
- **Release control** returns to view mode with the agent still paused, so the user can watch before deciding. **Hand back to agent** (primary, control mode) releases and resumes the worker. The worker's next turn starts with a system message summarising the human session: clicks, keystrokes, URL changes, and the files touched on disk (example: "3 clicks, 14 keystrokes, 1 URL change"). The control footer previews that summary. `Ctrl Alt Esc` releases capture locally at any time and is never forwarded.
- **Who controls.** One controller at a time. Other viewers see "Simon N. has control" with that user's avatar, and their Take control is disabled with the tooltip "Simon N. has control". Owners and admins can **take over** from another human; that action is confirmed and audited.
- **Gating (approved roles):** owner and admin can take control of any tree; members only of trees they started; viewers watch only (the Control segment and Take control aren't rendered). The view-mode footer states this rule.
- **Latency and reconnects.** The bar shows round-trip `ms · fps` (example: 38 ms · 24 fps; the tooltip adds the stream resolution, 1280×800). Proposed thresholds (configurable, not visible in the static renders): above 150 ms the value turns `status-waiting`; above 400 ms, or when frames stop for 2s, the tag shows "Reconnecting…" and input is suspended. Keystrokes are never buffered and replayed. On reconnect within 30s, control is kept. After 30s control is released automatically, the agent stays paused, and a banner asks to resume or hand back. If the stream drops for good, the last frame is dimmed with "Desktop disconnected".
- **Agent while paused.** No tool calls and no tokens. Its budget clock stops. Other workers in the tree keep running. A paused tree shows "Paused · human control" on the node in the task tree too.
- **Audit log** (append-only, also in the event stream): `desktop.control.take`, `desktop.control.release`, `desktop.control.handback`, `desktop.control.takeover`, `desktop.control.auto_release`. Each carries `{ actor, role, org, tree_id, task_id, workspace, at, duration_ms?, input_summary: { clicks, keystrokes, url_changes } }`. Raw keystrokes are never stored. The footer shows the latest entry (example: "audit · desktop.control.take · 14:07:12").
- **Recording and memory events** (append-only, in the event stream and audit log; details in §7.10): `recording.paused`, `recording.resumed`, `recording.pause_reminder`, `recording.auto_resumed`, `recording.pause_requested`, `recording.pause_request_approved`, `recording.pause_request_declined`, `recording.pause_request_cancelled`, `recording.pause_request_expired`, `settings.recording_memory.updated`, `memory.note.saved`, `memory.note.review_requested`, `memory.note.approved`, `memory.note.rejected`, `memory.note.withdrawn`.
- **Pop out desktop** opens the same viewer full-window, with the same controls and the same single-controller rule.

**Spend.** Tokens are the primary unit everywhere. `$` is shown when the harness bills per token through an API key (Cursor CLI, Gemini CLI and OpenCode in the example data). For subscription logins (Claude Code and Codex in the example), show `≈$` notional: the token cost at list price, in `fg-tertiary` with a dashed underline and a tooltip. Budgets are set in tokens. Totals show API $ and notional ≈$ separately and never sum them.

**Evidence (d).** The Live tile streams the workspace desktop (cua) at a low frame rate and opens full-size on click; when the desktop is stopped, it shows the last frame with "Desktop stopped". New evidence appears with the enter animation. Every item shows its id (`shot_31`, `rec_7`) and the commit it was captured on; when the PR head moves past that SHA, show the item as stale (`status-waiting` "Stale · re-capture") and count it as unmet for `yard/evidence`.

**Empty / loading / error.**
- Loading: skeleton rows at the real row heights (48 tree, 18 log, 44 graph node), using `bg-raised` with no shimmer. Never use spinners for whole panes.
- Empty: tree with no children ("Captain is planning…" plus the captain's latest message); no evidence ("No evidence yet. Workers attach screenshots, recordings and test logs as they go."); no memory notes ("Notes appear when someone saves a snippet or an agent records a decision"); empty review queue (f2: "Nothing to review", the list of triggers, recently decided, Review check settings).
- Error: `Banner tone="error"` at the top of the affected card, with retry. A failed node shows `status-failed` with the last error line inline under the title.

**2FA and sign-in errors (a).** Wrong code: red boxes plus the generic alert "That code didn't match. Check your authenticator and try again." (`role="alert"`); the inputs clear on the next keystroke. **Lockout uses better-auth's built-in rate-limit defaults, made configurable.** The UI never hard-codes attempt caps or windows. When the server returns rate-limited, show "Too many attempts, try again in N minutes", with N from the response's retry-after, rounded up. The boxes and Verify are disabled, and the recovery link stays available. Expired or reused code: "That code was already used. Wait for the next one." Paste fills all six boxes, Backspace on an empty box moves back, and the form auto-submits when the 6th digit is entered. Recovery code: single use; when fewer than 3 remain after sign-in, show a banner prompting regeneration. Bad password: a field-level error under the password field, generic ("Email or password is incorrect"). Never say which one was wrong.

**Permissions by role** (org roles from plan §12; resources project/task/evidence/settings/secrets; actions read/run/approve/merge/admin). **APPROVED** (1 Dec 2026).

| UI action | owner | admin | member | viewer |
|---|---|---|---|---|
| See overview, trees, logs, evidence, memory, graph | ✓ | ✓ | ✓ (granted projects) | ✓ (granted projects) |
| New task, Message/Queue/Steer, Pause, Stop own trees | ✓ | ✓ | ✓ | hidden |
| Stop someone else's tree | ✓ | ✓ | — | hidden |
| Live desktop: watch | ✓ | ✓ | ✓ (granted projects) | ✓ (granted projects) |
| Live desktop: take control / hand back | any tree (+ take over from a human) | any tree (+ take over) | trees they started | hidden |
| Save memory notes (snippets) | ✓ live directly | ✓ live directly | ✓ auto-saved unless the review check holds it | hidden |
| Review held memory notes (approve · edit and approve · reject with reason · bulk) | ✓ | ✓ | — (sees own held notes only) | hidden |
| Pause / resume recording (terminal + desktop) | ✓ any tree | ✓ any tree | — (sees the paused state) | — (sees the paused state) |
| Request a recording pause | — (pauses directly) | — (pauses directly) | ✓ trees they started (if the org allows) | — |
| Approve / decline pause requests | ✓ any tree | ✓ any tree | — | — |
| Org settings › Recording & memory | ✓ | ✓ | hidden | hidden |
| Approve merge / deploy | ✓ + 2FA step-up | ✓ + 2FA step-up | only with project `approve` grant + step-up | hidden |
| Integrations, Settings, secrets | ✓ | ✓ (no billing) | hidden | hidden |
| 2FA | required | required | optional | optional |

Hidden means the control is not rendered. Where a member lacks one grant, show the control disabled with a tooltip naming the missing permission.

## 5. Open questions

None from design passes 1–3: brand, roles, multi-org, tree views, lockout, live desktop, spend, light theme and mobile are all decided. The task workspace has one open item in §7.9 (the unrendered 1024–1279 layout).

## 6. Files

- `index.html`, `signin.html`, `overview.html`, `tree.html`, `task.html`, `memory.html`: self-contained builds (CSS, JS, logos and images inlined). Query flags: `?step=password|totp|totp-error|lockout|recovery` (sign-in); `?pane=log|desktop&mode=view|control` (task); `?theme=light`; `?frozen=1` (stops simulated updates).
- `tokens.css`: the token source (a copy of `src/tokens.css`).
- `src/`: `tokens.css`, `components.css`, `live.js`, `screens/*.html`, `build.py` (inlines everything and builds the logo sprite), `shoot.sh` (1440×900 headless Chrome renders, both themes), `assets/harness/*.svg` (official vendor logos), `assets/brand/` (concept B brand SVGs), `assets/desktop-sample-app.png` (stand-in desktop frame).
- `workspace.html`: task workspace (§7). `review.html`: memory review queue (§7.6). `settings.html`: Org settings › Recording & memory (§7.12).
- `trees.html`: Task trees list (g). `evidence.html`: Evidence index (h). Both added after pass 5 for backlog B-52; the spec for them is the [B-52 handoff](B-52-handoff.md). Renders: g-task-trees, h-evidence, each also `-light`.
- Pass 5's `build.py` and `shoot.sh` were never committed. B-52 adds a `src/build.py` (with `src/icons.py`) that rebuilds a page from `src/screens/<name>.html`, reusing the logo sprite from the committed `tree.html`; it reproduces `tree.html` byte for byte. Run `python3 docs/design/src/build.py trees evidence`.
- `screens/*.png`: ws1-wide, ws1-wide-light, ws2-narrow, ws3-viewer, ws4-save-memory (task workspace); ws5-recording-paused, ws6-save-auto, ws7-save-review, f1-review-queue, f2-review-empty (pass 4, each also `-light`); ws8-request-pause-member, ws9-request-pause-owner, s1-settings-recording-memory (pass 5, each also `-light`); a1-signin-password, a2-signin-totp, a3-signin-totp-error, a4-signin-lockout, a5-signin-recovery, b-overview, c-task-tree, d1-task-detail, d2-desktop-view, d3-desktop-control, e-memory-codegraph, each also as `*-light.png`, plus `index.png`.
- `SPEC-pass1.md`, `SPEC-pass2.md`, `SPEC-pass3.md`, `SPEC-pass4.md`: previous versions, for diffing.
- `src/brandtools/`: `make_brand.py` (brand SVG generator), `glyphs.py` (fontTools outliner), `contrast.py` (WCAG helpers).
- Evidence thumbnails and the desktop stream frame are fixed illustration images (`#0e1116`, `#1b2028`, …). They stand in for real captures and are not tokens, so they stay dark in the light theme. The desktop stream frame is the pass-3 a2 render.

## 7. Task workspace (#50): terminal + chat + live desktop

*Covers B-49 / #50. Builds on #46 (terminal, xterm.js over a websocket PTY), #47 (task-bound chat), #41 (click-through desktop), #48 (recording, snippet → memory) and #49 (TUI). Concept B, light and dark. Source `src/screens/workspace.html`; flags `?state=default|viewer|memory`, `?picker=1`, `?theme=light`.*

| Render | File |
|---|---|
| Wide 1440, dark | `screens/ws1-wide.png` |
| Wide 1440, light, chat target picker open | `screens/ws1-wide-light.png` |
| Narrow 960 (single primary pane) | `screens/ws2-narrow.png` |
| Viewer (read-only) | `screens/ws3-viewer.png` |
| Save snippet as memory (desktop collapsed) | `screens/ws4-save-memory.png` |

### 7.1 Layout and panes

- **Shell:** the workspace collapses the sidebar to a 56px icon rail (brand icon 28, org tile 32, nav items 36, active = `bg-selected` + 2px rose inset bar, attention dot in `status-waiting`), so three panes fit at 1440. Main padding 16, 12 gap.
- **Header** (one row): harness badge, status, `h1` task title, caption (worker · depth · workspace), then on the right the **recording pill**, the layout preset segmented control (`3 panes` | `Focus`), "Layout saved", Pause and Stop. Viewers see a `Viewer · read-only` chip instead of the preset, Pause and Stop.
- **Panes** (left to right, the default order): **Terminal** 500px (min 360) · **Chat** 340px (min 300) · **Desktop** flex (min 400). Each pane is a card (`bg-surface`, `border-subtle`, radius 12) with a 40-high header: icon, title, mono meta, state chips, then icon buttons (28×28): maximise and collapse (Desktop also has pop-out).
- **Resize handles:** 8px wide hit area between panes, with no visible line at rest. On hover or drag the handle shows a 2px rose line, a 6×28 rose grip and a tooltip ("Terminal 500 px · min 360 · double-click resets"), drawn in ws1. It is keyboard-operable (`role="separator"`, ←/→ move it 16px, Home/End go to min/max). Releasing below a pane's min width minus 40 snaps that pane to collapsed.
- **Collapse:** a collapsed pane becomes a 36px strip (icon, vertical label with live state, status dot; ws4 shows "Desktop · agent driving"). Click the strip or press ⌘1/⌘2/⌘3 to expand. ⌘\ collapses the focused pane. Only two panes can be collapsed; the last open pane can't be.
- **Presets:** `3 panes` (default) and `Focus` (the focused pane takes the full width; the others become strips).
- **Saved layout:** widths (as fractions of the available width), the collapsed set, the order and the narrow primary pane are saved per user under `workspace.layout.v1` (localStorage first, synced to user prefs, so it follows the user across browsers). They're restored on load. "Reset layout" lives in the preset menu, and double-clicking a handle resets that split.
- **Breakpoints:** ≥1280: three panes. 1024–1279: two panes (Terminal + the last-used of Chat/Desktop), with the third as a strip. This breakpoint is specified only, not rendered. <1024: one primary pane (ws2).
- **Narrow (<1024, ws2):** a tab switcher (`Terminal` with REC chip · `Chat` with unread count badge in rose · `Desktop` with live dot) picks the visible pane. **The primary pane is Terminal**: it's where the agent's work is live, and recording and steering start there. Chat stays one tap away and is also **docked as a composer** at the bottom (target picker + input + Queue), so you can message without leaving the terminal. The crumbs shorten to the last three and the EXAMPLE tag hides.

### 7.2 Terminal (#46)

- xterm.js on `bg-inset`, `text-mono` 12/18, padding 8/12, with fit and resize addons. The header meta shows workspace · shell · cols×rows (example `ws-rakuen-01 · zsh · 96×28`). Scrollback is 10k lines, and it reconnects with the same rules as the event stream.
- **Author gutter** (28px, outside xterm): each command line shows who typed it, either the harness logo (agent) or the user's avatar (human). It's built from the #48 recording events, so manual commands are visibly attributed.
- **States:** `Read-write` chip (`status-succeeded` on a 14% tint) with the footer "Typing as Simon N. · every keystroke is attributed and recorded" and the current seq. `Read-only` chip (lock) for viewers: no cursor, input is disabled, and the footer reads "Read-only: output streams live; yardd rejects input from viewers. Copy still works." Enforcement is server-side in yardd; the UI state only mirrors it.
- **Secrets:** shown masked inline (`ghp_••••••••• redacted`, `fg-tertiary` on `bg-overlay`) when the redactor matches; the same redaction applies to recordings.

### 7.3 Chat (#47)

- **Target picker** (header, ws1-light open): a 28-high button with the harness logo, the target name and the kind ("worker"/"captain"), plus a chevron. The popover (anchored 44 below the pane top, full pane width) has a search row (⌘K), a **Captain** group and a **Workers in this tree** group. Each row shows a 24 logo, name, harness · turn and a status pill. The current target is `bg-selected` with a rose bar and a check. Finished workers are dimmed to 55% and can be read but not messaged. The footer reads "Messages are task events with a seq number, stored with the task."
- **Messages:** your own messages are `bg-overlay` bubbles headed "→ target". Agent replies are plain, with the harness logo. Captain messages addressed to this worker appear inline, labelled "Claude Code · to this worker". The meta line shows "Delivered at turn N · seq S", or for a queued message, a dashed bubble with "Queued for turn N · Cursor CLI can't be steered mid-turn". Turn separators use `text-micro`.
- **Composer:** a 56-min-high input with "Steer now" (disabled with a tooltip when the harness can't steer) and a primary "Queue". The hint reads "Enter queues for the next turn". **Viewer:** the composer is replaced by "Read-only: viewers can read this conversation but can't message the captain or workers. Ask an owner or the task's starter for steer access."

### 7.4 Desktop (#41)

The same component as d2/d3, compacted: View/Control segmented, "who" indicator, latency, Take control, the 16:10 frame and a one-line footer. Control mode, capture pill, safe-point pause, hand-back and audit behave exactly as in §4. **Viewer:** the Control segment and Take control aren't rendered, and the footer reads "Viewers watch only; control is not offered."

### 7.5 Recording indicator (#48)

- The header pill reads `● REC · terminal + desktop · 12:41`. The dot is `--status-failed` (vermilion, not rose, so it never reads as brand), pulsing at `duration-pulse`. Each pane being recorded also shows a small `REC` chip. The tooltip reads "Recording terminal (asciinema cast) and desktop as task evidence. Secrets are redacted before storage."
- Recording is on whenever the workspace is live and is announced to every viewer.

**Pausing recording (decided, ws5).**
- **Who:** owners and admins, on any tree. Admins are included because the approved role table gives them every operational right owners have on any tree (take over control, stop others' trees, decide memory notes); only billing differs. Members, including on trees they started, and viewers can't pause or resume; they see the paused state. Any owner or admin can resume, not only the person who paused. The server enforces this; the UI only mirrors it.
- **How:** the REC pill has a 18px pause button (owner/admin only); ⌘⇧P also toggles. Pause applies to terminal **and** desktop together (one pause, one gap) so a pasted credential can't leak through the other stream.
- **Paused pill:** `‖ Recording paused · by Simon N. · 5:04` with the elapsed time counting up, `status-waiting` 10% fill and 50% border, then a secondary **Resume recording** button (record icon, vermilion centre).
- **Each recorded pane:** the `REC` chip becomes `‖ Not recording` (`status-waiting` on 12%).
  - **Terminal:** a `PausedBand` under the pane header reads "Paused by Simon N. at 12:36:58. Input and output from here aren't saved to the cast or evidence; watchers still see it live. Resume". An inline marker line `── recording paused · Simon N. · 12:36:58 ──` sits in the scrollback, and the footer reads "Typing as Simon N. · paused: audit log only, no content".
  - **Desktop:** the frame gets a top-left tag `‖ Not recording · live only` (ink text on `status-waiting`).
- **Live stays live:** watchers still see the terminal and desktop; only storage stops. Chat messages are task events and stay recorded. Keystroke *counts* stay in the audit log (who typed, how much), never content.
- **Timeline:** `recording.paused` / `recording.resumed` appear as system rows in the chat stream (`status-waiting` 8% fill: "Simon N. paused recording (terminal + desktop) · recording.paused · 12:36:58 · seq 4,813"), in the task event feed (c) and in the audit log.
- **Evidence gap:** a `RecordingTimeline` strip under the panes (and the same scrubber on recording evidence in d) shows recorded segments in `fg-tertiary`, gaps hatched in `status-waiting` with "gap 0:38 · Simon N." labels, an ongoing gap that ends at the live head, evidence shots as rose ticks, and a summary ("0:00 → 18:23 · recorded 12:41 · 2 gaps · 2 shots"). A gap doesn't fail `yard/evidence`, but merge approval lists each gap with who and how long.
- **If nobody resumes (decided; per-org setting, §7.12):**
  - At 5 minutes the pauser gets a toast: "Recording paused for 5 minutes", with Resume recording and "Keep paused 10 min" (ws5).
  - At 15 minutes every owner and admin on the tree gets a Needs you item.
  - At 30 minutes recording resumes automatically after a 60 s countdown in the band, which any owner or admin can extend by 15 minutes. Auto-resume is **on by default** and can be switched off per org; when it's off, the 5- and 15-minute reminders still fire and the 15-minute Needs you item repeats every 15 minutes.
  - The ws5 toast's tag reads "Org default".
  - Pauses end when the task finishes, and survive reconnects.
  - Each step emits `recording.pause_reminder` / `recording.auto_resumed`.
- **Viewers and members:** they see the same paused pill (with who paused it and the elapsed time), the pane chips, band, marker and timeline, but no pause button, no Resume and no reminders.

**Request pause (members, decided; ws8 member view, ws9 owner view).**
- **Who:** members, on trees they started, while the org setting "Members can request a pause" is on (default on). Viewers can't request.
- **Button:** where owners have the pause button in the REC pill, the member has "Request pause" (pause icon + label). Clicking opens a small popover: "Reason (optional, shared with owners and admins)" and Send request.
- **Member pending state (ws8):**
  - `PauseRequestPill`: amber 10% fill and 50% ring, "◷ Pause requested · awaiting owner/admin · 1:42", counting down to expiry, with a ghost "Cancel request" button. The REC pill stays live.
  - `PendingBand` in the terminal: "You asked to pause recording at 12:41:10. **Recording continues until an owner or admin approves**, so don't paste the secret yet." with Cancel.
  - Chat shows the `recording.pause_requested` row with the reason.
- **Owner/admin side (ws9):**
  - Every owner and admin with the tree open gets a `PauseRequestToast` (role `alertdialog`): "Mai R. asks to pause recording" with a Member tag, the reason, the task, "Expires in 1:42 · also in Needs you", then **Approve pause** (primary), **Decline** and "Add reason…".
  - The header shows "Pause requested · by Mai R. · 1:42".
  - Owners and admins without the tree open get the same request as a Needs you item, with the same two actions.
  - The first decision wins; the others see "Approved by Simon N." or "Declined by …" and their toast closes.
- **Outcomes:**
  - **Approve:** the paused state as in ws5, with "Paused by Simon N. at Mai R.'s request". The member doesn't get Resume; the forgotten-pause reminders go to the approver.
  - **Decline:** the member gets a toast "Declined by Simon N." with the reason, if any.
  - **Expired:** after 2 min (org setting) with no answer, the member sees "No one answered. Recording continued." and can request again.
  - **Cancelled:** the member cancelled before a decision.
  - Each outcome is an event and an audit entry (§7.10).

### 7.6 Save snippet as memory (#48)

- **Selecting text** in the terminal or the transcript, or hovering a chat message, shows a floating toolbar (`bg-overlay`, radius 8, shadow-md) with `Copy` and a primary `Save as memory ⌘⇧M`. In the selection, the selected lines use rose at 26% with a 40% outline.
- **Dialog** (392 wide, `bg-raised`, anchored beside the selection, ws4):
  - snippet preview (mono, `bg-inset`) labelled with the source and seq range
  - redaction notice (`status-waiting`): "1 secret redacted before saving (GitHub token)"
  - the note text, which is focused and must be filled in: what agents should remember
  - scope (`Project` | `Subtree`, default Subtree)
  - automatic tags as chips: `LIN-142`, `source=terminal` (or `source=chat`), `by Simon N.`
  - the footer "Saved via the memory API yard-mcp uses", with Cancel and the primary "Save note"
- **Review check row** (pre-save, live as you type): a green row "Review check: no triggers…" or an amber row "Will need review: Possible secret · Project-wide rule", with the trigger chips. In ws4 the owner sees "no triggers. Owner and admin saves go live directly".
- **Who can save, and what happens:**
  - **Members:** saves are **auto-approved by default**. The review check (classifier + redactor, run server-side by the memory API) holds a save for owner/admin review only when a trigger fires.
  - **Owners and admins:** saves go live directly. If a secret or PII trigger fires, they must confirm "Save anyway" first.
  - **Viewers:** only get Copy.
  - **Agent-proposed notes (decided):** go through the same check. Unflagged ones are Auto-saved; flagged ones join the same queue, labelled "agent". This replaces "Captain accepts worker suggestions".
- **Triggers** (each a `TriggerChip`):
  - **Possible secret:** a high-entropy or credential-shaped value the redactor couldn't match to a known pattern. Known patterns are just redacted and don't trigger.
  - **Possible PII:** emails, phone numbers, names with contact details.
  - **Contradicts or overwrites** an existing note.
  - **Org- or project-wide rule:** Project scope or convention phrasing, as opposed to task-local Subtree notes.
  - **Security, auth or permission guidance.**
  - **Low confidence:** classifier confidence below **0.6**.
  - **Very large:** over **600** characters of note, or over **40** snippet lines.
  - These limits are **decided defaults**, configurable per org in Org settings › Recording & memory (§7.12). Possible secret and possible PII are locked on; the other five triggers can be switched off per org.
- **After saving, Auto-saved** (ws6, member Mai R.): the dialog turns into "Saved to memory" with an `Auto-saved` badge, the note, scope and provenance, the four passed checks, and "Live now. Agents in the LIN-142 subtree read it from their next turn. Owners and admins can still edit or remove it, and you'll be told if they do." Footer: Undo (30 s countdown) · View in memory · Done.
- **After saving, Needs review** (ws7): "Sent for review" with a `Needs review` badge, the trigger chips with one line each on why, the highlighted possible secret in the terminal selection, and the box "**While it waits:** only you can see it (Memory → My notes, marked Needs review). Agents don't read it until an owner or admin approves it. You'll be notified of the decision." Footer: Withdraw · Edit note (re-runs the check) · Done.
- **The decision** reaches the member as a notification. Approved notes go live; edited-and-approved notes show "edited by <reviewer>"; rejected notes stay visible to the author only, with the reason.

**Memory browser (e).** Every note shows a `MemoryStatusBadge` and provenance:
- **Needs review:** waiting tint, trigger chips, Review button for owners and admins, "visible to author + reviewers".
- **Approved:** "approved by Simon N.".
- **Auto-saved:** the author, terminal/chat seq and "check passed".
- **Rejected:** struck-through text, the reviewer and the reason. Only owners, admins and the author see rejected notes.

The tabs are Notes · Decisions · Recaps · **Review N** (owner/admin), with a status filter All · Live · Needs review · Mine.

**Review queue (f, `review.html`).** Owners and admins only; members never see it.
- **Navigation:** Memory nav item gets a count badge (`status-waiting` on 14%, radius full, tooltip "4 memory notes waiting for review"), plus a dot on the rail. Queued notes also roll up into one Needs you item.
- **Layout:** header "Memory review" with Review check settings, then the tabs with "Oldest waiting 2 h · median decision 14 min", then a grid `520px 1fr` (16 gap).
- **List:**
  - `BulkBar` ("2 selected · Reject 2… · Approve 2"; `bg-selected`).
  - Trigger filter chips with counts: All · Secrets / PII · Conflicts · Org / project rules · Security / auth · Low confidence / large.
  - `ReviewQueueItem` rows: checkbox, author, role · source · task, age, the note's text and trigger chips.
- **Detail:**
  - author and source line with a `Needs review` badge
  - each trigger with its reason
  - **Conflicts with an approved note:** a `NoteDiff` (− existing / + proposed with the changed words highlighted). If approved, choose "Keep both (add as an exception)" (default) or "Replace the existing note".
  - **Redaction preview:** captured vs "what agents will read", with the possible secret highlighted and "Redact on approve" on by default.
  - the editable note, with a scope switch (here narrowed to Subtree · LIN-142)
  - footer: Reject… (danger) · keyboard hints J/K/A/E/R · Edit and approve · Approve (primary)
- **Reject with a reason** (f1-light): four presets (secret/PII · conflicts · should be task-local · inaccurate) plus free text, "Mai R. sees this reason", Cancel / Reject.
- **Bulk:** Approve N applies each note's default resolution (keep both, redact on). Reject N asks for one reason for all.
- **Empty** (f2): "Nothing to review", the list of triggers, the last three decisions with badges, and Review check settings.

### 7.7 Roles in the workspace (approved table)

| Action | owner | admin | member | viewer |
|---|---|---|---|---|
| Watch terminal, chat, desktop | ✓ | ✓ | granted projects | granted projects |
| Type in terminal · send chat (steer) | any tree | any tree | trees they started | read-only (server-enforced) |
| Take desktop control | any tree (+ take over) | any tree (+ take over) | trees they started | hidden |
| Save snippet as memory | ✓ live directly (confirm if secret/PII) | ✓ live directly (confirm if secret/PII) | ✓ auto-saved; held for review only when a trigger fires | hidden (Copy only) |
| Review held notes | ✓ | ✓ | — | — |
| Pause / resume recording | ✓ any tree | ✓ any tree | — (sees paused state) | — (sees paused state) |
| Request pause | — | — | ✓ trees they started | — |
| Approve / decline a pause request | ✓ | ✓ | — | — |
| Change saved layout | ✓ | ✓ | ✓ | ✓ (own prefs) |

### 7.8 TUI sketch (#49, post-MVP)

Same yardd API (websocket PTY + chat); no TUI-only endpoints. Keys: `Tab` switches pane, `Ctrl-w h/l` moves focus, `Ctrl-w </>` resizes, `t` opens the task picker, `@` opens the chat target picker, `m` saves the selection as memory, `?` shows help.

```
┌ 楽園 rakuen ─ Acme Labs / rakuen / LIN-142 ─────────────────── ● REC 12:41 ─ SN (owner) ┐
│ Tasks (t)              │ Terminal · ws-rakuen-01 · rw        │ Chat → Web: 2FA screens (@)   │
│ ▾ Captain · rakuen  ●  │ ➜ rakuen pnpm -F web test Lockout…  │ ── turn 5 · 14:02 ──          │
│   ├ API: 2FA endp.  ◆  │  ✓ shows generic copy        12ms   │ SN → worker                   │
│   ├ Web: 2FA scr. ● ◂  │  ✓ disables code entry        8ms   │   Use the generic lockout     │
│   ├ Tests: lockout ✓   │  Tests 3 passed (3)                 │   copy from the spec.         │
│   └ Evidence run   ●   │ ➜ rakuen curl -s :5173/api/auth/…   │   ✓ delivered · seq 4,790     │
│                        │ { "retryAfter": 720,                │ ◇ Web: 2FA screens (Cursor)   │
│ ● running  ◆ review    │   "token": "[REDACTED]" }           │   Updated LockoutBanner.tsx…  │
│ ✓ done     ◌ queued    │ ➜ rakuen █                          │ ◆ Captain → this worker       │
│                        │                                     │   AC2 evidence on a41c9e2.    │
│                        │                                     │ ⧗ queued for turn 7           │
├────────────────────────┴─────────────────────────────────────┴───────────────────────────────┤
│ > Message Web: 2FA screens…                                         [Enter] queue  [⌃S] steer │
├───────────────────────────────────────────────────────────────────────────────────────────────┤
│ Tab pane · t tasks · @ target · m save as memory · ⌃w h/l focus · ⌃w </> resize · ? help · q quit │
└───────────────────────────────────────────────────────────────────────────────────────────────┘
 viewer mode: the terminal title reads "ro", the input line becomes "read-only · viewers can't send", and `m` is hidden.
```

### 7.9 Task workspace: open items

1. **Two-pane breakpoint (1024–1279):** specified but not rendered. Confirm Terminal + last-used is the right pairing.

Everything else from passes 4 and 5 is decided (pause roles, forgotten-pause timings and auto-resume, member pause requests, agent notes through the review check, review limits).

### 7.10 Events (passes 4–5)

All are seq-numbered task events (SSE stream) and audit-log entries, with `{ actor, role, org, tree_id, task_id, at, seq }` plus:

| Event | Extra fields |
|---|---|
| `recording.paused` | `streams: [terminal, desktop]`, `workspace` |
| `recording.resumed` | `gap_ms`, `resumed_by` (may differ from the pauser) |
| `recording.paused` (on approval) | also `requested_by`, `request_id` |
| `recording.pause_reminder` | `elapsed_ms`, `notified: pauser \| owners_admins` |
| `recording.auto_resumed` | `gap_ms`, `extended_count` |
| `recording.pause_extended` | `by`, `extend_ms` |
| `recording.pause_requested` | `request_id`, `requested_by`, `reason?`, `expires_at` |
| `recording.pause_request_approved` | `request_id`, `approver` (followed by `recording.paused`) |
| `recording.pause_request_declined` | `request_id`, `decider`, `reason?` |
| `recording.pause_request_cancelled` | `request_id` (by the requester) |
| `recording.pause_request_expired` | `request_id`, `waited_ms` |
| `settings.recording_memory.updated` | org-level audit only: `changes: [{ key, from, to }]` (e.g. `auto_resume.enabled`, `remind_after_min`, `alert_after_min`, `auto_resume_after_min`, `countdown_s`, `extend_min`, `member_requests.enabled`, `request_expiry_min`, `review.min_confidence`, `review.max_chars`, `review.max_lines`, `review.triggers.*`) |
| `memory.note.saved` | `note_id`, `source: terminal \| chat \| agent`, `seq_range`, `scope`, `status: auto_saved \| needs_review \| live`, `redactions[]` |
| `memory.note.review_requested` | `note_id`, `triggers[]`, `classifier_version`, `confidence`, `conflicts_with?` |
| `memory.note.approved` | `note_id`, `reviewer`, `edited`, `resolution: keep_both \| replace`, `redacted`, `batch_id?` |
| `memory.note.rejected` | `note_id`, `reviewer`, `reason_code`, `reason_text`, `batch_id?` |
| `memory.note.withdrawn` | `note_id` |

Bulk actions emit one event per note with a shared `batch_id`. Every recording.* event is also an audit entry, carrying the actor's role. Paused periods are stored as gaps; no content from them is stored.

### 7.11 Pass-4 renders

| Render | File |
|---|---|
| Recording paused (with the 5-min reminder toast) | `screens/ws5-recording-paused.png`, `-light.png` |
| Save as memory → Auto-saved (member) | `screens/ws6-save-auto.png`, `-light.png` |
| Save as memory → Needs review (member) | `screens/ws7-save-review.png`, `-light.png` |
| Memory review queue (dark) | `screens/f1-review-queue.png` |
| Memory review queue (light, reject popover open) | `screens/f1-review-queue-light.png` |
| Review queue empty | `screens/f2-review-empty.png`, `-light.png` |
| Memory browser with status badges | `screens/e-memory-codegraph.png`, `-light.png` |

Flags: `workspace.html?state=paused|saved-auto|saved-review`; `review.html?reject=1`, `?empty=1`. The saved-* states show the member's view (example member "Mai R." started this tree).

### 7.12 Org settings › Recording & memory (pass 5, `settings.html`, s1)

- **Access:** owners and admins only. Members and viewers don't get the page. The Settings nav item is active. Org settings has a 180px sub-nav (General · Members & roles · Security & 2FA · **Recording & memory** · Integrations · Harnesses · Billing, the last under "Owner only"); the active item uses `bg-selected` + a 2px accent bar.
- **Layout:** two cards side by side (`1fr 1fr`, 16 gap), each made of `SettingsRow`s (title `text-body-sm` 500, description `text-caption` in `fg-tertiary`, controls on the right; rows padding `12 16`, divided by `border-subtle`).
- **Recording card:**
  - Record terminal and desktop while live: locked on (lock icon). "Owners and admins can pause and resume on any tree."
  - Members can request a pause on trees they started: toggle **on**, request expiry **2 min**.
  - Remind the person who paused: **5 min** (Default tag).
  - Alert every owner and admin on the tree: **15 min**.
  - Auto-resume a forgotten pause: toggle **on** ("On by default" tag). Sub-row: resume after **30 min** · **60 s** countdown · **15 min** per extend. These fields are disabled (`.numf.dis`, 50%) when auto-resume is off.
- **Memory review check card:**
  - Auto-approve saves unless a trigger fires: locked on, for members and agents.
  - Hold for review when the note has: Possible secret 🔒, Possible PII 🔒 (locked checkboxes), then Contradicts or overwrites, Org- or project-wide rule, Security/auth/permission guidance (checkboxes).
  - Low confidence: below **0.60**, with a toggle.
  - Very large note: over **600 chars** or **40 lines**, with a toggle.
- **Footer:** "Changes apply to new pauses and saves", the latest audit entry (`settings.recording_memory.updated · Simon N. · 12:58`), Reset to defaults, and Save changes (shown as disabled "Saved" when nothing has changed).
- **Components:**
  - `Toggle`: 32×18, accent when on, `border-strong` when off, 14px white knob.
  - `NumberField`: 28 high, `bg-inset`, mono value right-aligned (min 44 wide) plus a unit segment on `bg-surface`.
  - `DefaultTag`: `text-micro` uppercase, `border-default` ring.

### 7.13 Pass-5 renders

| Render | File |
|---|---|
| Member's pending pause request | `screens/ws8-request-pause-member.png`, `-light.png` |
| Owner's approval toast (Approve pause / Decline) | `screens/ws9-request-pause-owner.png`, `-light.png` |
| Org settings › Recording & memory | `screens/s1-settings-recording-memory.png`, `-light.png` |

Flags: `workspace.html?state=request` (member Mai R.) and `?state=request-owner` (owner Simon N.); `settings.html`.
