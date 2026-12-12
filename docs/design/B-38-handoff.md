# B-38 dashboard screens: implementation handoff

Product design, 11 Dec 2026. Covers backlog B-38 (issue #39), built from B-06 / design pass 5.

> Saved verbatim from the Designer's handoff for the B-38 build. Where the build deviates, the reason is in [Implementation notes](#implementation-notes-wave-1) at the end and in [docs/areas/web.md](../areas/web.md).

**Sources read:** `docs/design/SPEC.md` (pass 5), the mockups `docs/design/{signin,overview,tree,task,memory,review,settings,workspace,index}.html`, the renders in `docs/design/screens/*.png`, `apps/web/src` (workspace, recording previews, terminal), `apps/web/src/styles/tokens.css` and `theme.css`, `docs/areas/web.md`, `docs/backlog.md` (B-06, B-38), and the yardd routes in `apps/yardd/src/*.ts`.

**Ground rules for the build**

- **No new visual language.** Every colour, size, radius, shadow and duration below is a token from `apps/web/src/styles/tokens.css`. In Tailwind it's the `theme.css` utility (`bg-surface`, `text-fg-3`, `text-accent-text`, `rounded-lg`, `text-body-sm`…). Raw hex is never used. The only exceptions are the fixed illustration images (evidence thumbs, desktop frame), as SPEC §6 says.
- **Copy comes from the mockups.** Strings in quotes below are copied from the HTML. Example data ("Acme Labs", "Simon N.", LIN-142…) is fixture content, not hard-coded copy.
- **Mockups are 1440×900 only.** For b–f and s1, the breakpoint rules below are **derived** from the one responsive pattern the design does have, the workspace rail (§7.1). Each derived rule is marked *(derived)*. QA should treat those as proposals Simon can veto, not as design-signed.
- **Role gating:** "hidden" means not rendered. "Disabled" means rendered with a tooltip that names the missing permission (SPEC §4). The server enforces roles; the UI only mirrors them.

---

## 1. Route map

There's no router today. `main.tsx` switches on `?pane=` and `App` always renders `<Workspace/>`. Add a router. The recommendation is TanStack Router (it pairs with TanStack Query, which is already in the stack) or a small history-based switch (see the open questions). Either way:

| Route | Screen | Mockup / render | Gate |
|---|---|---|---|
| `/sign-in` (dev: `?step=password\|totp\|totp-error\|lockout\|recovery`) | a · Sign-in | `signin.html`, a1–a5 | signed-out only |
| `/` | redirect → `/o/:lastOrg` (or `/sign-in`). **Legacy:** when `?task=` or `?pane=` is present, keep today's behaviour (workspace or recording preview), so existing evidence links and dev URLs still work | — | — |
| `/o/:org` | b · Overview | `overview.html`, b-overview | any role |
| `/o/:org#needs-you` | the Needs you nav item scrolls to and focuses the Needs you card (the mockup's Needs you links to `overview.html`) | — | any |
| `/o/:org/p/:project/trees/:treeKey` (`?view=tree\|timeline`) | c · Live task tree | `tree.html`, c-task-tree | granted project |
| `/o/:org/p/:project/tasks/:taskId` (`?tab=log\|desktop\|tools\|messages\|errors\|files`, `&mode=view\|control`) | d · Task detail | `task.html`, d1–d3 | granted project |
| `/o/:org/p/:project/tasks/:taskId/workspace` | **existing `<Workspace/>`** (crumb "… / Web: 2FA screens / Workspace") | `workspace.html`, ws1–ws9 | granted project |
| `/o/:org/p/:project/memory` (`?view=memory\|graph\|split`, `&tab=notes\|decisions\|recaps`, `&filter=all\|live\|review\|mine`, `&symbol=`) | e · Memory & code graph | `memory.html`, e-memory-codegraph | granted project |
| `/o/:org/p/:project/memory/review` (`?empty=1` is fixture-only) | f · Memory review | `review.html`, f1, f2 | **owner/admin**. Members and viewers get a 404-style "not found" (never a "forbidden" that reveals the page) |
| `/o/:org/settings/recording-memory` | s1 · Org settings › Recording & memory | `settings.html`, s1 | **owner/admin** |
| `/o/:org/settings` | redirect → `/o/:org/settings/recording-memory` (the other sub-nav items aren't designed; render them as disabled nav rows) | — | owner/admin |

**Keeping the workspace reachable**

- `Workspace` reads `taskIdFromLocation()` (`?task=`, default `task-web`). Change that to a `taskId` prop that comes from the route param, with `?task=` as the fallback for the legacy `/` entry.
- `?role=`, `?userId=`, `?startedBy=`, `?name=`, `?theme=` and `?picker=1` keep working on every route. They're the dev principal until better-auth lands.
- Do not remove `?pane=terminal|workspace|save|review|settings` from `main.tsx`. Tests and evidence use them.

**Sidebar targets:**

- Overview → `/o/:org`.
- Task trees → see the open questions; for now, the most recent running tree.
- Needs you → `/o/:org#needs-you`.
- Evidence → see the open questions; for now, hidden or disabled.
- Memory → `…/memory?view=memory`.
- Code graph → `…/memory?view=graph`.
- Project items → that project's most recent tree.
- Integrations → disabled.
- Settings → `/o/:org/settings/recording-memory`.

**Cross-links:**

- Tree row title → task detail.
- Task detail "parent Captain · rakuen" → tree.
- Task detail gets an "Open workspace" route to `/…/workspace`. That's the only addition; see the open questions.
- Workspace crumb "Web: 2FA screens" → task detail, and "LIN-142" → tree.
- Memory review "Review" button / tab ↔ `/memory/review`.
- "Review check settings" → settings.

## 2. App shell

### 2.1 Full shell (b, c, d, e, f, s1 at ≥1280)

- **Grid:** `--sidebar-w` (232) `1fr` × `--topbar-h` (52) `1fr`.
  - Main padding is `--content-pad` (24), with a `space-5` (20) gap between blocks. Task detail (d) and memory (e) use `space-4` (16).
  - Canvas is `bg-canvas`. The sidebar is `bg-surface` with a `border-subtle` right edge.

**Sidebar**, top to bottom: padding `space-3`, `space-1` gap between items.

1. `BrandLockup`, wordmark 16 high (icon 23). It uses `rakuen-icon-small.svg` plus the wordmark in `currentColor` = `fg-primary`.
2. `OrgSwitcher`: avatar tile "AL", org name "Acme Labs" (`text-body-sm` 500), "Example org · Owner" (`text-caption`, `fg-tertiary`) and a chevron. `bg-raised`, `border-subtle`, radius `radius-md`, padding `space-2`. Open state: a menu listing the user's orgs, with the current one checked. *The menu isn't drawn in the mockups. Build it from `bg-overlay`, `shadow-md` and `radius-md` rows (32 high) with the same NavItem states.* Multi-org is confirmed, so the menu is required for B-38's AC "member of more than one org".
3. `NavItem`s (32 high, `radius-sm`, icon 16 + `text-body-sm`, `fg-secondary`). Hover is `bg-hover`. Active is `bg-selected` + 2px inset `accent` bar + `fg-primary`. `aria-current="page"`.
   - "Overview"
   - "Task trees" with count `7`: `text-mono-sm`, `fg-tertiary`, right-aligned.
   - "Needs you" with count `2` in `status-waiting`.
   - "Evidence"
   - "Memory" with a review badge `4`: `.count.review`, `status-waiting` on a 14% tint, `radius-full`, title "4 memory notes waiting for review (owners and admins)". **Owner/admin only.** Members and viewers see no badge.
   - "Code graph"
4. "Projects" eyebrow (`text-micro`, `fg-tertiary`), then a `ProjectNavItem` for each project, each with a 6px status dot:
   - `status-running` if any tree is running
   - `status-waiting` if anything needs you
   - `status-succeeded` if it's idle and green
   - `status-failed` if the last run failed
5. "Org" eyebrow, then "Integrations" and "Settings". **Both are hidden for member/viewer** (SPEC §4).
6. Footer, pinned to the bottom with a `border-subtle` top: avatar 32 ("SN"), name "Simon N." and a "2FA on" caption, plus an icon button (gear in the mockup). Put the theme toggle here, as the rail already does.

**Topbar** (`bg-canvas`, `border-subtle` bottom, padding `0 24`):

- Crumbs: `text-body-sm`, `fg-tertiary`, with `fg-primary` 500 on the last crumb and "/" separators.
- `ExampleTag` "Example data", shown only while fixture data is in use. Gate it on a fixture flag, and never show it against real data.
- Spacer.
- `CommandSearch` 280×32: placeholder "Search tasks, notes, symbols", `Kbd` "⌘K". `bg-raised` (it reads as inset in the mockup; use `bg-inset` + `border-default` to match `Input`).
- `LiveIndicator`: "Live" with a pulsing `status-succeeded` dot.
- Notifications icon button (`aria-label="Notifications"`).

### 2.2 Rail shell (all routes at 1024–1279, and the workspace at every width)

This reuses the existing workspace rail (§7.1, `.rail` in `workspace.css`):

- 56px wide. Brand icon 28, org tile 32, nav items 36.
- Active state is `bg-selected` + 2px rose inset bar. The attention dot is `status-waiting`. Tooltips carry the labels.
- **Extract the rail from `Workspace.tsx`** into a shared `AppShell` with `variant="full" | "rail"`. Today the workspace rail buttons have no `onClick`; wire them to the routes in §1. Add Memory and Code graph to the rail; the ws1 render shows six nav icons: home, tree, chat/needs-you, image/evidence, notes/memory, graph.
- *(derived)* At 1024–1279, b/c/d/e/f/s1 use the rail instead of the 232 sidebar. The Projects list moves into the org-tile popover. This is the same pattern the workspace already ships, so no new visuals.

### 2.3 Below 1024 (all routes)

> Superseded 12 Dec 2026 by the [B-51 responsive handoff](B-51-responsive-handoff.md), which replaces every *(derived)* rule below 1024 in this document, screen by screen.

- The rail stays at 56 (as in ws2).
- Crumbs shorten to the last three, and the EXAMPLE tag hides (§7.1).
- The search collapses to a 32×32 icon button that opens the same command palette *(derived)*.
- Content goes to one column (per-screen rules below).

### 2.4 Shared state treatments (SPEC §4)

- **Loading:**
  - Skeleton rows at real heights in `bg-raised`, with no shimmer and no whole-pane spinners.
  - Heights: tree row **52** (the SPEC's "48 tree" predates pass 2's 52-high rows, so use 52), log line 18, graph node 44, list rows at their row height, stat values at 36 (`text-display` line).
- **Error:**
  - `Banner tone="error"` at the top of the affected card, with a "Retry" secondary sm button. Other cards keep working. The class exists in CSS but isn't drawn in a screen.
  - Banner styling: `status-failed` text and icon, 8% `status-failed` fill, 1px `status-failed` at 28% border, `radius-md`, padding `space-2 space-3`, `text-body-sm`.
  - Copy pattern: "Couldn't load <thing>." plus the server's error message when it's safe (yardd returns `{ error }`).
- **Live connection:**
  - "Live" = `status-succeeded`.
  - "Reconnecting…" = `status-waiting`, after 3 s with no heartbeat.
  - "Offline" = `status-failed`, after 30 s. Trees freeze: no fake progress.
  - See the transport gap in §5.
- **Viewer:** controls marked "hidden" are not rendered. The workspace's "Viewer · read-only" chip (eye icon) pattern is reused in c and d headers *(derived; c and d have no viewer render)*.
- **Motion:** `prefers-reduced-motion` drops pulses and translates but keeps colour changes. `workspace.css:1115` already does this; make it global.

---

## 3. Screens

### a · Sign-in (`/sign-in`) — a1–a5

**Purpose.** Email/password, GitHub or passkey sign-in, then TOTP for owners and admins.

**Layout (1440):**

- Two columns, `560px 1fr`.
- **Left panel:** `bg-surface`, `border-subtle` right edge, padding `space-10`, `space-6` gap.
  - `BrandLockup` (wordmark 22 / icon 32).
  - Tagline in `text-display`: "One captain. Many workers." then, on its own line in `accent-text`, "Every claim backed by evidence."
  - Description in `text-body`, `fg-secondary`: "Orchestrate five coding harnesses from one task tree, with shared memory, a code graph and a desktop per workspace."
  - A wrap row of five full `HarnessBadge`s: Claude Code, Codex, Cursor CLI, Gemini CLI, OpenCode.
  - Pinned to the bottom: "Example tree" eyebrow plus four 36-high rows (indent 24 per level). These are a static illustration, not live data.
- **Right:** centred column 400 wide.
  - Title "Sign in to Rakuen" (`text-h1`), sub "Acme Labs workspace (example)" (caption, `fg-tertiary`).
  - Card: `bg-surface`, `border-subtle`, `radius-lg`, body padding `space-6`, `space-4` gap.
  - Foot line under the card in caption, `fg-tertiary`.

**Breakpoints:**

- 1024–1279 *(derived)*: left panel 440, and the example tree hides below 820px viewport height.
- <1024 *(derived)*: the left panel collapses to a header strip (lockup + tagline only, padding `space-6`). The card goes full width up to 400 and is centred.

**Steps:** in-component state. `?step=` is a dev override only.

1. **password**
   - "Continue with GitHub" (secondary lg, block)
   - divider "or with email"
   - `Field` "Email", 40 high, `bg-inset`
   - `Field` "Password" with a trailing eye toggle and the right-aligned link "Forgot password?" in `accent-text`
   - "Continue" (primary lg, block)
   - "Sign in with a passkey" (secondary lg, key icon)
   - Foot: "Owners and admins must use two-factor authentication."
   - Bad password: a field-level error under Password, "Email or password is incorrect" (`status-failed`, `role="alert"`). Never say which one was wrong.
2. **totp**
   - 40×40 shield tile (`accent-subtle` fill, `accent` icon)
   - "Enter your 6-digit code"
   - "Open your authenticator app and enter the code for Rakuen · simon@example.com."
   - `OtpInput`: six 48×56 boxes, `space-2` gap, plus an 8px spacer after digit 3. Digits 600 22/28 mono. `aria-label="Authentication code"`.
   - `Checkbox` "Trust this device for 30 days"
   - "Verify" (primary, **disabled until 6 digits**)
   - "Use a recovery code instead" link, "Back"
   - Foot: "Lost your device and your recovery codes? An org owner can reset 2FA for you."
3. **totp-error**
   - All boxes get a `status-failed` border.
   - Inline alert (`role="alert"`): "That code didn't match. Check your authenticator and try again."
   - Verify is enabled, and the boxes clear on the next keystroke.
   - Foot: "Codes refresh every 30 seconds. Check your device clock if codes keep failing."
   - Expired or reused code: "That code was already used. Wait for the next one."
4. **lockout**
   - Warn banner (`status-waiting`) titled "Too many attempts", with the body "For your security, code entry is paused for simon@example.com." and "Too many attempts, try again in N minutes."
   - N is `ceil(retryAfter / 60)` from the rate-limit response. **Never hard-code it.**
   - Boxes and Verify are disabled (`fg-disabled`). The recovery link stays active.
   - Foot: "Recovery codes still work while code entry is paused."
5. **recovery**
   - "Use a recovery code"
   - "Each recovery code works once. You'll be asked to set up 2FA again if fewer than 3 remain."
   - One mono input, label "Recovery code", placeholder `xxxx-xxxx-…`
   - "Verify and sign in" (primary)
   - Link "Use authenticator code instead"

**States:**

- Loading: the submitting button keeps its label and turns disabled. No spinner overlay.
- Error: per step, as above. A network failure shows a `Banner` error at the top of the card: "Couldn't reach Rakuen. Try again."
- Viewer: N/A.
- After sign-in, if fewer than 3 recovery codes remain, show a warn `Banner` on the overview prompting regeneration.

**OTP behaviour:** paste fills all six boxes, Backspace on an empty box moves back, and the form auto-submits on the 6th digit.

**Data:** better-auth (email-password, github-oauth, two-factor, passkey) per `packages/auth` `PLANNED_AUTH_PLUGINS`. **Nothing exists today.** `BetterAuthPolicy` is a stub (B-28/B-29). Build against a fixture auth client that has the same shape as better-auth's client (`signIn.email`, `twoFactor.verifyTotp`, `twoFactor.verifyBackupCode`, and a 429 with `retryAfter`). Swap in the real client when B-29 merges.

### b · Overview (`/o/:org`) — b-overview

**Purpose.** An org-level glance: what's running, what needs me, spend, harness health.

**Layout (1440):**

- **Header row:**
  - h1 "Good afternoon, Simon". The greeting is by local time: morning before 12, afternoon before 18, evening otherwise.
  - Caption "4 projects · 7 task trees running · budget resets 00:00 AEDT".
  - Right: "New project" (secondary, plus icon) and "New task" (primary, play icon). Both are **hidden for viewers**.
- **Body grid:** `1fr 360px`, `space-5` gap.
- **Left column, stat card:** 4-up, divided by `border-subtle`, each cell padding `space-4`.
  - Label in `text-micro`, value in `text-display` tabular-nums, detail in caption `fg-tertiary`.
  - "Running tasks" `12` "across 7 trees · 5 harnesses"
  - "Needs you" `2` (value in `status-waiting`) "1 question · 1 merge approval"
  - "PRs in review" `3` "2 with full evidence"
  - "Usage today" `4.82M` "tokens" plus `$18.40 API ·` and a `UsageCell` notional `≈$9.10` "notional"
- **Left column, Projects:**
  - Header "Projects" (`text-h2`) with a `Segmented` control: "Active" | "All" | "Archived".
  - A 2-column `ProjectCard` grid (`space-3` gap, card padding `space-4`, `space-3` inner gap). Each card has:
    - status dot and name (`text-h3`)
    - `HarnessBadge short` with "captain" caption
    - repo line "acme-labs/rakuen · main · desktop workspace"
    - counts row "3 trees  8 running  1 needs you  2 PRs" (numbers 500)
    - budget `ProgressBar` (tone accent) between "2.2M" and "4M tokens"
    - "$7.95 API · ≈$3.25 notional"
  - Hover: `border-strong`. The whole card is a link to the project's most recent tree.
- **Left column, Recent activity:**
  - Card header "Recent activity", right "Live" with a dot. Two rows, padding `space-3 space-4`.
  - Each row: `HarnessLogo` 24, title (`text-body-sm` 500), subline "Cursor CLI · rakuen · LIN-142 · 2 min ago", and a `StatusPill` on the right.
- **Right column, Needs you** (`id="needs-you"`): header count pill `2` (`status-waiting`). Items:
  - **Question:** chat icon in `status-waiting`. "Which TOTP issuer name should the QR code use?", then "Enrolment: QR + backup codes ·" with a `HarnessBadge` "OpenCode" and "· asked 4 min ago". Quick replies are secondary sm buttons: `"Rakuen"`, `"Acme Labs"`, then a ghost "Reply…".
  - **Approval:** PR icon. "Approve merge of PR #45 into main", "docs-site · evidence 3/3 criteria · needs 2FA step-up". Then "Approve" (primary sm, shield icon; it triggers the TOTP step-up modal reusing `OtpInput`) and "View evidence".
  - **Pause request** (§7.5): "Mai R. asks to pause recording" with Approve pause / Decline.
  - **Held memory notes** roll up into one item (owner/admin).
- **Right column, Harnesses:**
  - Header "Harnesses", right caption "running / max".
  - Rows padding `space-2 space-4`: full `HarnessBadge`, a `StatusPill` ("Ready" succeeded · "Rate-limited" waiting · "No API key" failed), and `running / max` in mono, right-aligned, 56 wide.
- **Right column, Integrations:**
  - Header "Integrations", right link "Manage" (owner/admin only).
  - 3-up tiles (padding `space-2 space-3`, `radius-md`): "GitHub" "App · 4 repos"; "Linear" "ACME team"; "Slack" "Reconnect" (`accent-text`; `status-waiting` if you treat it as a warning). The whole card is **hidden for member/viewer**.

**Breakpoints:**

- **≥1280:** as above.
- **1024–1279** *(derived)*:
  - Rail shell, and the main column gets 24px more room.
  - The right column narrows to 320.
  - The stat card goes 2×2.
  - The project grid stays 2-up down to ~1100 content width, then goes 1-up.
- **<1024** *(derived)*:
  - Single column in this order: Needs you, stats (2×2), Projects (1-up), Recent activity, Harnesses, Integrations.
  - Needs you moves first because it's the actionable card.

**States:**

- Loading: skeleton stat values, 2 skeleton project cards, 2 activity rows, 5 harness rows.
- Empty org (no projects; this is B-06's "empty project"):
  - Projects card body: `EmptyState` with the `rakuen-petal-simple.svg` icon, title "No projects yet", body "Connect a repo to start a task tree." and the primary "New project" (owner/admin).
  - *Copy is not in the mockups. Draft; confirm with Simon.*
- Empty Needs you: a caption row "Nothing needs you right now." *(draft copy)*.
- Error: a `Banner` per card.
- Viewer: no New project / New task, no Approve or quick replies on Needs you (viewers get no Needs you items anyway), no Integrations card.
- Member:
  - Approve merge only with a project `approve` grant. Otherwise the button is disabled with the tooltip "Needs the approve permission on docs-site".
  - Members see only granted projects.

**Data:**

| Need | Today | Gap |
|---|---|---|
| Me, orgs, role, 2FA status | dev principal via `x-rakuen-role/-user/-name/-started-by` headers (`recording/api.ts` `yardHeaders`) | **fixture** `GET /api/me` → `{ user, orgs:[{id,slug,name,role}], twoFactor }` |
| Stats, projects, budgets, usage | `Store.getOrg/getProject` only (no list, no usage) | **fixture** `GET /api/orgs/:org/overview` |
| Recent activity | per-task `GET /api/tasks/:id/events` only | **fixture**, later an org event stream |
| Needs you | none | **fixture** `GET /api/orgs/:org/needs-you` |
| Harness health | `HARNESS_CAPABILITIES` (static) | **fixture** for status and `running/max` |
| Integrations | none | **fixture** |

### c · Live task tree (`/o/:org/p/:project/trees/:treeKey`) — c-task-tree

**Purpose.** Watch a whole tree: every node's status, progress and usage, plus the event feed.

**Header:**

- Line 1:
  - Linear chip "LIN-142" (`border-default`, `radius-xs`, Linear icon)
  - `StatusPill` "Running"
  - caption "started 38 min ago by Simon N. via Linear"
- Line 2: h1 "Add two-factor sign-in (TOTP + recovery codes)".
- Right:
  - `Segmented` "Tree" | "Timeline" | "Graph". **Graph is disabled with title "Graph view: Phase 2".** Timeline is designed as "next" but not drawn, so ship it disabled with title "Timeline view: coming next" *(draft)*, or omit it.
  - "Message captain" (secondary, chat icon)
  - "Pause tree" (secondary)
  - "Stop" (danger)
- Viewer: the three buttons are hidden, and a "Viewer · read-only" chip shows instead.
- Member on a tree they didn't start: Pause/Stop are hidden ("Stop someone else's tree" is owner/admin only). Message captain stays.

**Summary card:** padding `space-3 space-4`, `space-6` gap.

- Labelled values: "Nodes" 9 · "Running" 3 (`status-running`) · "Needs you" 1 (`status-waiting`) · "Done" 2 (`status-succeeded`) · "Depth" "2 / 3 max" · "Tokens" 1.42M.
- "Token budget" meter, 200 wide, "1.42M / 5M".
- "API spend" "$2.09" · "Notional" "≈$3.85" (`UsageCell` sub).
- Labels in caption `fg-tertiary`, values `text-body` 500 tabular-nums.

**Body grid:** `1fr 340px`, `space-5` gap.

**`TaskTreeTable`:** `role="treegrid"`.

- Header row 36 high, `text-micro`: "Task" "Status" "Progress" "Usage".
- Rows 52 high, cell padding `0 12`.
- Indent 20 per depth with 1px `border-default` tee/elbow guides, and a 16 caret.
- **Task** cell: 24 `HarnessLogo`, title `text-body-sm` 500, caption "Claude Code · turn 6", and an optional role tag (`text-micro`, `border-default` ring) "Captain" or "Verifier".
- **Status** cell: `StatusPill`.
- **Progress** cell: 140 wide, a bar plus a 32-wide mono % ("—" when queued). The bar uses the row's status tone; use `indeterminate` when there's no %.
- **Usage** cell: `UsageCell`, right-aligned, e.g. "212k ≈$1.84" or "96k $0.29".
- Hover is `bg-hover`. Selected (the task in the URL hash or last visited) is `bg-selected` + 2px `accent` left bar.
- A failed node shows its last error line under the title in `status-failed` caption.
- Footer legend: "≈$ notional: subscription login (Claude Code, Codex), not billed per token. Plain $ is real API spend."

**Status label mapping:** core `TaskStatus` has six values, but the UI shows nine labels, so yardd must send `statusLabel` (the workspace payload already does).

| Core status | Labels | Token |
|---|---|---|
| queued | "Queued", "Blocked by N" | `status-queued` |
| running | "Running", "Orchestrating" (captain), "Running · turn N" | `status-running` |
| waiting | "Needs input", "Rate-limited", "Paused · human control" | `status-waiting` |
| running + open PR | "PR #48", "In review" | `status-review` |
| succeeded | "Done" | `status-succeeded` |
| failed | failed | `status-failed` |
| cancelled | "Cancelled" | `status-cancelled` |

**Tree events card:**

- Header "Tree events", right "● seq 4,812" (`status-succeeded` dot, mono).
- Rows padding `space-3 space-4`, grid `48px 1fr`:
  - seq (`text-mono-sm`, `fg-tertiary`)
  - short `HarnessBadge` plus the event type in mono `fg-tertiary` (`evidence.screenshot`, `subtask.spawned`, `question`, `pr.opened`, `subtask.finished`, `memory.note_accepted`)
  - text in `text-body-sm`; a `question` text uses `status-waiting`
- New events enter at the top with the `duration-base`/`ease-enter` 4px-down fade and a 6% `accent` tint that fades.

**Breakpoints:**

- 1024–1279 *(derived)*: rail shell. The events card drops below the table (full width, max 6 rows, then "Show all"). The table keeps every column, and Progress shrinks to 100.
- <1024 *(derived)*:
  - The summary wraps to two rows.
  - The table hides the Progress column (% moves into the status pill title) and the Usage `$` part (tokens stay).
  - Events go below.
  - The header buttons become icon-only 32×32 with `aria-label`s.

**States:**

- Loading: 9 skeleton rows at 52.
- Empty tree (no children; B-06 empty):
  - The captain row only, then a row spanning the table: "Captain is planning…" plus the captain's latest message (`text-body-sm`, `fg-secondary`).
- Waiting-on-user (B-06):
  - Node pill "Needs input" plus the event-feed `question` row in `status-waiting`.
  - The row links to task detail's Messages tab.
- Offline: the Live indicator goes "Offline", and bars and counts freeze. Never extrapolate.
- Error: `Banner` in the table card.

**Live updates:**

- Progress bars only move on `status` events, with width over `duration-slow`.
- Counts update in place (tabular-nums, no layout shift).
- Dedupe by `seq`.

**Data:**

| Need | Today | Gap |
|---|---|---|
| Tree nodes | `Store.getTask` + `listChildTasks` (in yardd's `treeTasks`); the workspace's `targets[]` gives id/title/role/harness/status/statusLabel/turn/finished | **needs** `GET /api/trees/:rootId` → nodes with `parentId, depth, progress?, usage{tokens, usd?, kind}, statusLabel, roleTag?, lastError?`. **Fixture** until then |
| Summary, budget | `Task.budget` exists on core `Task` | **fixture** for usage roll-ups |
| Event feed | per-task `GET /api/tasks/:id/events` and per-task SSE `/api/tasks/:id/events/stream` | **needs a tree-level stream** (§5). Do not open one EventSource per node: browsers cap HTTP/1.1 at 6 connections per host |
| Linear key / source | `treeKey` is hard-coded to "LIN-142" for the example project | **fixture** |

### d · Task detail (`/o/:org/p/:project/tasks/:taskId`) — d1, d2, d3

**Purpose.** One worker: log stream, desktop, PR and evidence. This is B-38's "pull request with evidence" state.

**Header:**

- Line 1: `HarnessBadge` "Cursor CLI", `StatusPill` "Running · turn 5" (control mode: "Paused · human control", `status-waiting`), caption "Worker · depth 1".
- Line 2: h1 "Web: 2FA screens".
- Meta row (`text-mono` / caption, `fg-tertiary`):
  - branch icon + "rakuen/t-0193-2fa-screens"
  - monitor icon + "ws-rakuen-01" "desktop"
  - "parent" + link "Captain · rakuen" (`accent-text`)
  - "17m 42s"
  - "184k $1.47" (`UsageCell`)
  - "budget 400k tokens"
- Right: "Pop out desktop" (secondary, external icon), "Pause", "Stop" (danger). **Add "Open workspace"** (secondary) linking to `/workspace`; see the open questions. Viewer: only Pop out desktop.

**Grid:** `1fr 400px`, `space-4` gap.

**Left card, `Tabs`** (40 high; active = 2px `accent` underline + `fg-primary`; counts `text-mono-sm`): "Log 312" · "Desktop" (with a `status-succeeded` dot while streaming) · "Tool calls 141" · "Messages 38" · "Errors 1" · "Files changed 9".

- **Log pane:**
  - Tool row:
    - "Filter log" input, 220×28
    - caption "stream-json · seq 4,812"
    - `FollowToggle` 28 high: "Following" (`accent-subtle` fill, `accent-text`) or "Paused"
  - Log area on `bg-inset`. Lines use the grid `44px 72px 56px 1fr`: line no. (`fg-disabled`), time, kind, message. Each kind colours via `log-*`:

    | Kind | Token |
    |---|---|
    | turn | `log-system` |
    | agent | `log-agent` |
    | tool | `log-tool` (the tool name; args in `fg-secondary`) |
    | ok | `status-succeeded` |
    | warn | `log-warn` |
    | error | `log-error`, plus an 8% `log-error` row tint |

  - `LogDiffGroup` is indented 60: "+ 86 − 12 web/src/auth/TotpStep.tsx · OtpInput, attempts-left banner, recovery link".
  - `JumpToLatest` chip: "N new lines · Jump to latest", `shadow-md`, centred 16 above the composer, and only while Paused.
  - Composer row:
    - 36-high input, placeholder "Message this worker… (queues for next turn)"
    - "Steer now" (secondary; disabled with title "Cursor CLI can't be steered mid-turn" when `HARNESS_CAPABILITIES[h].steer` is false)
    - "Queue" (primary)
    - Viewer: the composer is replaced by the read-only line from §7.3.
- **Desktop pane:** reuse the workspace `DesktopViewer` + `ControlBar`. Don't build a second one.
  - Segmented "View" | "Control" (`aria-label="Desktop mode"`).
  - Who: "Agent driving · Cursor CLI" or avatar + "You have control" / "Simon N. has control".
  - Latency "38 ms · 24 fps" (title "Round-trip input latency · frame rate · stream 1280×800"). It goes `status-waiting` above 150 ms.
  - Buttons:
    - "Take control" (primary), then "Waiting for safe point…"
    - in control: "Release control" (secondary) and "Hand back to agent" (primary)
  - Frame: 16:10, `radius-md`, `border-default`, on a `bg-inset` stage (padding `space-4`).
  - View tag: "View only · your input isn't sent" (`scrim` pill).
  - Control:
    - 2px `status-waiting` frame + 4px ring at 18%
    - amber pill "Keyboard + mouse captured · Ctrl Alt Esc to release"
  - Footers:
    - view: "Taking control pauses the agent at its next safe point (between tool calls). Owners and admins can take any tree; members only trees they started; viewers watch."
    - control (8% `status-waiting` fill): "Agent paused at turn 5 after read RecoveryStep.tsx. On hand-back it resumes with a summary of your session: 3 clicks, 14 keystrokes, 1 URL change." plus "audit · desktop.control.take · 14:07:12"
  - Viewer: no Control segment, no Take control.
- **Tool calls / Messages / Errors / Files changed:** not drawn. Render them as filtered `LogStream` views (Tool calls = kind tool; Errors = error and warn; Messages = the chat projection already in `/api/tasks/:id/chat`) and Files changed as a `LogDiffGroup` list. *(derived)*

**Right column** (`space-4` gap):

- **`PRCard`:**
  - Header "Linked pull request" with a PR icon, right link "GitHub ↗".
  - Body padding `space-4`, `space-3` gap:
    - `StatusPill` "Draft" (`status-cancelled`), "Open" (`status-succeeded`) or "Merged" (`status-review`)
    - "#49 Web: two-factor sign-in screens"
    - mono line "rakuen/t-0193-2fa-screens → main" with "+412" (`status-succeeded`), "−38" (`status-failed`) and "· 9 files"
  - `CheckRow`s:
    - "ci / test-web" with a check icon and "2m 14s"
    - "yard/evidence" with a clock icon and "2 of 3 criteria" in `status-waiting`
  - No PR yet: the card body reads "No pull request yet." *(draft)*.
- **Evidence card:**
  - Header "Evidence", right "on a41c9e2" (mono).
  - 2×2 grid, `space-3` gap, padding `space-4`. Thumbs are 16:10 at `radius-md`, and each label row has an icon, name and mono id:
    - "Desktop" + "agent" or "you": LIVE pill with a `status-succeeded` dot on `scrim`, and a `status-succeeded` border
    - "totp-step" shot_31
    - "totp-error-state" shot_32
    - "recovery-code-flow" rec_7, with a play button and a "0:42" `scrim` pill
  - Stale item: a `status-waiting` "Stale · re-capture" pill. It counts as unmet.
  - Then the "Acceptance criteria → evidence" eyebrow and `ClaimRow`s (`36px 1fr auto`), each with an AC id (mono), text, evidence ids, and a check (`status-succeeded`) or clock (`status-waiting`):
    - AC1 "Valid TOTP signs in" shot_31 ✓
    - AC2 "Wrong code shows attempts left" shot_32 ✓
    - AC3 "Recovery code signs in once" "rec_7 · test pending"
  - Empty: "No evidence yet. Workers attach screenshots, recordings and test logs as they go."
  - Desktop stopped: the last frame with "Desktop stopped".
  - Test log evidence (B-38 AC) isn't drawn as a thumb. Render it as a thumb with the `terminal` icon on `bg-inset`, its id and pass/fail counts *(derived)*.

**Breakpoints:**

- 1024–1279 *(derived)*: rail shell. The right column narrows to 340. The tab labels drop their counts below 1120.
- <1024 *(derived)*:
  - One column; the PR and Evidence cards go below the tabs.
  - Log grid becomes `36px 1fr`: time and kind fold into a mono prefix on the message line.
  - The header meta row wraps.
  - Buttons go icon-only.

**States:**

- Loading: 18-high skeleton log lines, 2×2 skeleton thumbs, a 3-row PR skeleton.
- Running (B-06): the default render.
- Waiting-on-user (B-06): status "Needs input" plus the question highlighted in the Messages tab, and the composer gets focus.
- PR with evidence (B-06): d1.
- Error: a `Banner` in the failing card. The log's error rows are content, not a fetch error.
- Viewer: read-only composer, no Take control, no Pause/Stop.

**Log behaviour:**

- Auto-follow within 24px of the bottom.
- Virtualise past ~2,000 lines, keep the newest 20k, and page older lines from the server.

**Data:**

| Need | Today | Gap |
|---|---|---|
| Header (title, harness, status, statusLabel, turn, depth, workspaceName, desktopSize) | `GET /api/tasks/:id/workspace` ✓ | branch, elapsed, usage, budget, parent link → **fixture** fields |
| Log lines | `GET /api/tasks/:id/events?afterSeq=` + SSE `/events/stream` (`task-event`) ✓ for event rows | log-line projection (kind/time/message) → **fixture** or a yardd projection like `chat-view.ts` |
| Messages | `GET/POST /api/tasks/:id/chat` ✓ | — |
| Steer capability | `targets[].canSteer` ✓ | — |
| Evidence | `Store.listEvidence(taskId)` exists, **no HTTP route** | **needs** `GET /api/tasks/:id/evidence` (with `commitSha`, kind, label, claims, uri). **Fixture** for now |
| PR + checks | none | **fixture** (B-36) |
| Desktop frame | `data-desktop-mount` placeholder only | **fixture** image (B-40 builds the stream) |
| Recording state | `GET /api/recording/:taskId` ✓ | — |

### Task workspace (existing, `/…/tasks/:taskId/workspace`) — ws1–ws9

This is already built (`Workspace.tsx`, `layout.ts`). B-38 changes only these:

1. Mount it under the route and pass `taskId` as a prop.
2. Replace its inline rail with the shared `AppShell variant="rail"` and wire the nav.
3. Fix the 1024–1279 Focus no-op (§4).

Everything else in §7 stays as shipped.

### e · Memory & code graph (`/o/:org/p/:project/memory`) — e-memory-codegraph

**Purpose.** The project's shared memory (notes, decisions, recaps), with review status, plus the code graph that agents query.

**Header:**

- h1 "Memory & code graph", sub "Shared by every harness at every depth through the yard-mcp context plane."
- Right: `Segmented` "Memory" | "Code graph" | "Split" (default **Split** at ≥1280).
- The sidebar's Memory and Code graph items both land here, with `?view=memory` / `graph`. The active nav item follows `view` (Split → Memory).

**Grid (Split):** `440px 1fr`, `space-4` gap.

**Memory card:**

- `Tabs`: "Notes 18" · "Decisions 64" · "Recaps 112" · "Review 4". **Review is owner/admin only.** Its count is `status-waiting`, and clicking it navigates to `/memory/review`.
- Search row (padding `space-3 space-4`):
  - "Search memory" input
  - `Segmented` "All" | "Live" | "Needs review" | "Mine"
  - filter icon button (`aria-label="Filter"`)
- Budget row: "Start-up budget", a meter, and mono "3.1k / 4k tok · 18 / 25 notes" (`BudgetMeter`).
- Note list. Each `MemoryNote` has padding `space-3 space-4` and a 6px gap, and holds:
  - a `MemoryStatusBadge`:

    | Status | Icon | Style |
    |---|---|---|
    | "Auto-saved" | bolt | `bg-overlay` + `border-default`, `fg-secondary` |
    | "Needs review" | clock | `status-waiting` on 12% |
    | "Approved" | check | `status-succeeded` on 12% |
    | "Rejected" | x | `fg-secondary` on `status-cancelled` 12% |

    All 20 high, `radius-xs`, `text-caption`.
  - a scope tag ("Project" / "Subtree" in `text-micro` ring, plus "LIN-142")
  - an optional pin icon, and a right-side "read by 9" or a "Review" button (owner/admin)
  - body text (`text-body-sm`)
  - `TriggerChip`s: "Possible secret", "Contradicts a note", "Auth guidance", then "+1" overflow. 20 high in lists.
  - provenance line:
    - auto: "Mai R. · member · terminal 4,816 · 2 min"
    - agent: `HarnessBadge` "Claude" "Captain · approved by Simon N. · 41 min"
    - auto: "check passed"
    - review: "visible to author + reviewers"
    - rejected: strikethrough body in `fg-tertiary` plus "rejected by Simon N.: "use the resetLockout() helper""
  - Needs-review rows get a 6% `status-waiting` tint. The selected row is `bg-selected` + 2px `accent` bar.
  - Visibility: rejected notes show only to owners, admins and the author. Members see their own held notes only (under Mine).

**Graph card:**

- Head:
  - symbol input 200×32 mono, "verifyTotp" with a "fn" kind tag
  - `Segmented` "Calls" | "Refs" | "Impact"
  - overlay chip, 24 high, dashed `accent` border, `accent-text`: "main@a41c9e2 + t-0193 overlay"
- SVG canvas on `bg-inset` (`aria-label="Call graph around verifyTotp"`):
  - viewBox 760×380. Nodes are 200×44 (centre 200×56), `radius-md`, `bg-raised` + `border-default`, mono names and a path caption.
  - Columns at x 20/280/540 with "Callers" and "Callees" eyebrows.
  - The centre node gets a 1.5 `accent` stroke + `bg-selected`. Changed nodes get a dashed `accent` `4 3` stroke. Hot-path edges are 1.5 `accent`; other edges and arrowheads are `fg-tertiary`.
  - Legend bottom-left: "calls" · "path in current task" · "changed in branch overlay".
- Details strip, `1.2fr 0.9fr 1.3fr`:
  - "verifyTotp()" fn, "server/auth/two-factor.ts:57–94", "Checks a 6-digit TOTP against the decrypted secret, enforcing the attempt cap."
  - "References 6 / Callers 3 / Callees 3 / Impact 4 files · 2 tests"
  - "Touched by" with short `HarnessBadge`s and task titles, and the button "Copy as cg.impact query"
- Nodes are focusable buttons. Enter re-centres on that symbol.

**Breakpoints:**

- 1024–1279 *(derived)*: rail shell. Split stays, with the Memory card at 380. The graph canvas scales its viewBox (it's SVG, so no relayout). The details strip stacks 2+1.
- <1024 *(derived)*: Split is disabled with title "Split needs a wider window". Default to Memory, and Memory and Code graph become full width.

**States:**

- Loading: 4 note skeletons (~88 high), 7 graph-node skeletons at 44.
- Empty notes: "Notes appear when someone saves a snippet or an agent records a decision".
- Empty graph: "Search a symbol to see its callers and callees." *(draft)*.
- Error: a `Banner` per card.
- Viewer: read-only. No Review buttons and no Review tab. Notes with Live status only.
- Member: no Review tab, and Mine shows their held notes with "Needs review".

**Data:**

| Need | Today | Gap |
|---|---|---|
| Notes with status, triggers, scope, provenance | `GET /api/memory/notes?projectId=` → `{ notes: MemoryNote[] }` (packages/memory `review.ts`: status `active\|pending_review\|rejected`, `triggers[]`, `scope`, `source`, `author`, `authorRole`) ✓ | UI maps `active` → Approved or Auto-saved (needs a `decidedBy` / `autoSaved` flag: **fixture** until added). `read by N`, `pinned`, `confidence` → **fixture** |
| Decisions, Recaps tabs and counts | `MemoryPort.logDecision` / `MemoryKind` exist, no route | **fixture** |
| Review count | `GET /api/memory/review` (owner/admin) ✓, so the count is its length | — |
| Start-up budget | none | **fixture** |
| Code graph | `CodeGraphPort` (`packages/codegraph`) is not implemented and has no HTTP route (B-18) | **fixture** `GET /api/projects/:id/cg/{refs,callers,impact}?symbol=` |

### f · Memory review (`/o/:org/p/:project/memory/review`) — f1, f1-light, f2

**Purpose.** Owners and admins decide notes the review check held.

**Header:**

- h1 "Memory review", sub "Notes the review check held back. Everything else members save goes live automatically. Owners and admins only."
- Right: "Review check settings" (secondary, gear) → settings.
- The same Memory `Tabs` with Review active, and the right caption "Oldest waiting: 2 h · median decision 14 min". When empty: "Last decision 12 min ago".

**Grid:** `520px 1fr`, `space-4` gap.

**List card:**

- `BulkBar` (`bg-selected`), only when ≥1 row is checked: master checkbox, "2 selected", "Reject 2…" (secondary, x) and "Approve 2" (primary, check).
- `TriggerFilter` chips with counts: "All 4", "Secrets / PII 2", "Conflicts 1", "Org / project rules 2", "Security / auth 2", "Low confidence / large 1". A chip that's on gets `bg-overlay` + `border-strong`.
- `ReviewQueueItem`s:
  - checkbox
  - author avatar (or `HarnessLogo` for agents)
  - name (500), and "member · terminal · LIN-142" or "agent · Codex"
  - age, right-aligned
  - text
  - trigger chips
  - Selected: `bg-selected` + 2px `accent` bar.

**Detail card:**

- Head: avatar, "Mai R.", "member · terminal seq 4,816 · LIN-142 Web: 2FA screens · 2 min", and a `Needs review` badge.
- Trigger list, each chip with a reason in `text-body-sm` `fg-secondary`:
  - "Possible secret": "SMTP_PASS value looks like a credential; no known pattern, so it wasn't auto-redacted."
  - "Contradicts a note": "Conflicts with an approved Project note (below)."
  - "Project-wide rule": "Project scope, phrased as a convention for all accounts."
  - "Auth guidance": "Changes when 2FA is enforced."
- "Conflicts with an approved note · Project · approved by Simon N. · read by 9 tasks", then the `NoteDiff`:
  - − line on 10% `status-failed`, tagged "existing"
  - + line on 10% `status-succeeded`, tagged "proposed"
  - changed words at 26%
  - "If approved:" radios "Keep both (add as a staging exception)" (default) / "Replace the existing note"
- "Redaction preview" with the `Toggle` "Redact on approve" (on):
  - two mono panes on `bg-inset`, "Snippet as captured" / "What agents will read"
  - the secret highlighted at 28% `status-waiting` + 1px ring, and "[REDACTED · possible secret]"
- "Note · edit before approving if needed" with a scope `Segmented` "Project" | "Subtree · LIN-142", and an editable textarea.
- Footer:
  - "Reject…" (danger)
  - hints "J / K next · A approve · E edit · R reject" (caption `fg-tertiary`, `Kbd`)
  - "Edit and approve" (secondary)
  - "Approve" (primary)

**`RejectPopover`** (`role="dialog"`, `aria-label="Reject note"`):

- "Reject with a reason", then the presets as radio rows: "Contains a secret or PII", "Conflicts with an approved note", "Should be task-local, not project-wide", "Inaccurate or out of date".
- A free-text field (placeholder e.g. "Credentials belong in the secrets store. Re-save the 2FA part as a Subtree note.").
- "Mai R. sees this reason", "Cancel", "Reject" (danger).
- Bulk reject asks one reason for all.

**Empty (f2):**

- A centred `EmptyState`: a 48 round check tile (`status-succeeded` at 12%), "Nothing to review".
- Body: "Members' saves go live automatically. A note waits here only when the review check flags it: possible secrets or PII, a conflict with an existing note, an org- or project-wide rule, security or auth guidance, low confidence or a very large note."
- A "Recently decided" list: badge + text + "Simon N. · 12 min". Badges are "Approved", "Edited and approved" or "Rejected".
- Then "Review check settings".

**Breakpoints:**

- 1024–1279 *(derived)*: rail shell, grid `420px 1fr`.
- <1024 *(derived)*: list only. Selecting a row pushes the detail as a full-width view with a "Back to queue" ghost button. J/K still work.

**States:**

- Loading: 4 skeleton list rows and a detail skeleton.
- Error: a `Banner` per card. A decision POST that fails keeps the row and shows an inline error in the footer.
- Member/viewer: the route is not rendered (see §1).

**Data:**

| Need | Today | Gap |
|---|---|---|
| Queue | `GET /api/memory/review` (owner/admin, 403 otherwise) ✓ | `conflictsWith` (the existing note body for the diff), confidence, oldest/median stats → **fixture** |
| Approve / Reject | `POST /api/memory/review/:noteId/approve\|reject` with `{ resolution: keep_both\|replace }` / `{ reason }` ✓ | edited body, scope change and `redact` flag aren't accepted yet → **needs** body fields. Bulk = N calls with a client `batch_id`, or a batch route |
| Recently decided | `MemoryService.audit` exists, no route | **fixture** |

The existing `apps/web/src/recording/ReviewQueue.tsx` preview should be promoted into this screen, not duplicated.

### s1 · Org settings › Recording & memory (`/o/:org/settings/recording-memory`)

**Purpose.** Per-org timings for forgotten pauses and the memory review check.

**Header:**

- h1 "Org settings", sub "Acme Labs (example org) · owners and admins can change these; members and viewers can't see this page."
- Crumbs "Acme Labs / Settings / Recording & memory".

**Grid:** `180px 1fr`.

- **`SettingsNav`:**
  - "General", "Members & roles", "Security & 2FA", **"Recording & memory"** (active: `bg-selected` + 2px `accent` bar), "Integrations", "Harnesses"
  - eyebrow "Owner only", then "Billing"
  - Undesigned items are disabled with title "Not designed yet" *(draft)*. Billing is hidden for admins.
- **Content:** two cards, `1fr 1fr`, `space-4` gap.
  - **"Recording"** (right caption "Terminal + desktop evidence"). `SettingsRow`s:
    - "Record terminal and desktop while a workspace is live" (lock icon; locked `Toggle` at 55%), with "Always on. Owners and admins can pause and resume on any tree (role table)."
    - "Members can request a pause on trees they started": `NumberField` `2` "min expiry" plus a toggle, with "An owner or admin approves or declines. Unanswered requests expire."
    - "Remind the person who paused": `DefaultTag` "Default", `5` "min", with "Toast with Resume and Keep paused 10 min."
    - "Alert every owner and admin on the tree": "Default", `15` "min", with "A Needs you item until someone resumes."
    - "Auto-resume a forgotten pause": "On by default" tag plus a toggle, with "Resumes after a visible countdown; any owner or admin can extend."
    - Sub-row "Resume after": `30` "min", `60` "s countdown", `15` "min per extend". All three are disabled (`.numf.dis`, 50%) when auto-resume is off.
  - **"Memory review check"** (right caption "Member and agent saves"):
    - "Auto-approve saves unless a trigger fires" (locked on), with "Applies to members and agents. Owner and admin saves go live directly (they confirm if a secret or PII trigger fires)."
    - "Hold for review when the note has": locked checkboxes "Possible secret" 🔒 and "Possible PII" 🔒, then checkboxes "Contradicts or overwrites a note", "Org- or project-wide rule", "Security, auth or permission guidance".
    - "Low confidence": "Classifier confidence below this value.", "Default", `0.60` "confidence", plus a toggle.
    - "Very large note": "Note text over the character limit, or a snippet over the line limit.", "Default", `600` "chars", `40` "lines", plus a toggle.
- **Footer:** clock icon, "Changes apply to new pauses and saves.", mono "audit · settings.recording_memory.updated · Simon N. · 12:58", "Reset to defaults" (secondary) and "Save changes" (primary; disabled "Saved" when clean).

**Controls:**

- `Toggle`: 32×18; `accent` on, `border-strong` off; 14 knob in `accent-fg`. Locked = 55% + lock icon, `aria-disabled`.
- `NumberField`: 28 high, `bg-inset`, mono value right-aligned (min 44), unit segment on `bg-surface`.
- `DefaultTag`: `text-micro`, `border-default` ring.

**Breakpoints:**

- 1024–1279 *(derived)*: rail shell. The two cards stack (`1fr`), and the sub-nav stays at 180.
- <1024 *(derived)*: the sub-nav becomes a horizontal scrolling `Tabs` row above the cards.

**States:**

- Loading: row skeletons at the row height.
- Error on load: `Banner`.
- Error on save:
  - A `Banner` in the footer row; fields keep the user's values.
  - Out-of-range numbers get a field error under the row in `status-failed`. *Ranges aren't specified: take them from yardd validation.*
- Member/viewer: not rendered.

**Data:** `GET /api/settings/recording` and `PUT /api/settings/recording` ✓ (they exist and return the audit entry). The existing `recording/SettingsPage.tsx` preview is the starting point; promote it.

---

## 4. The 1024–1279 two-pane workspace (SPEC §7.1 / §7.9): confirmation and corrections

**Confirmed:** Terminal plus the last-used of Chat or Desktop, with the third as a 36px strip. The same rationale as narrow applies: the terminal is where work is live, and recording and steering start there.

**The widths fit.** At 1024: 1024 − 56 rail − 32 main padding = 936. Then 936 − 36 strip − 2×12 gaps − 8 handle ≈ 868 for two panes.

| Pair | Minimums | Fits at 1024 (868)? |
|---|---|---|
| Terminal + Chat | 360 + 300 = 660 | yes |
| Terminal + Desktop | 360 + 400 = 760 | yes (16:10 frame ~ 470×294 at the default split) |

**Default companion: Chat.** `DEFAULT_LAYOUT.lastCompanion = "chat"` is right. A new user's first need is messaging, and the desktop stays one click away on the strip.

**Corrections and clarifications** (the implementation is in `apps/web/src/workspace/layout.ts` and `Workspace.tsx`):

1. **The Focus preset is a no-op at 1024–1279 (bug).**
   - What happens: `resolvePanes` applies `preset === "focus"` only when `breakpoint === "wide"`, but the header still renders the `3 panes | Focus` control at `two`.
   - Fix: at `two`, Focus makes the focused pane full width and the others strips, exactly as at wide. "3 panes" at `two` means Terminal + companion.
   - Rename nothing. The label stays "3 panes", since that's the preset name and not a pane count.
2. **Expanding the companion's strip swaps the companion.** `expandPane` already does this (it sets `lastCompanion`): clicking the Desktop strip makes Desktop the companion and Chat the strip. Confirmed as the intended behaviour.
3. **Strip order:** strips stay in `layout.order` position, so with Desktop as the companion the Chat strip sits between Terminal and Desktop. That's correct. Don't move strips to the edge, because ⌘1/⌘2/⌘3 map to order.
4. **Wide-collapsed panes carry over.**
   - If the user collapsed the companion at wide, then at `two` both non-terminal panes are strips and only Terminal is open. That's allowed (at least one pane is open).
   - Recommendation: when `lastCompanion` is in `collapsed`, use the other non-collapsed pane as the companion, so `two` shows two panes when it can.
5. **No docked composer at `two`.** The docked chat composer is narrow-only (<1024).
   - When Chat is the strip at `two`, the strip shows the unread count badge, the same rose count pill the narrow tab uses (`accent` fill, `accent-fg` text, `radius-full`).
   - The strip label reads "Chat · N unread". Today it shows only a dot.
6. **Header at `two`:** `workspace.css` hides `.sub`, `.saved` and the ghost "Reset layout". That's correct; keep "Reset layout" reachable as a menu item in the preset control's overflow (§7.1 says "Reset layout lives in the preset menu").
   - The h1 truncates with an ellipsis and a `title`.
   - The REC pill keeps its full text down to 1100, then drops the "terminal + desktop" scope.
7. **Resize handle at `two`:** there's one handle, between Terminal and the companion. Its keyboard behaviour is unchanged (←/→ 16px, Home/End). The tooltip names the companion's min ("Chat 340 px · min 300" or "Desktop … · min 400").
8. **Rendering:** this layout has never been rendered. QA must capture 1100×800 and 1024×768 screenshots in dark and light, with both companion states, as PR evidence. Simon signs off on those renders; that closes SPEC §7.9.

---

## 5. Live transport gaps (affect b, c, d)

The yardd SSE (`GET /api/tasks/:id/events/stream`) today:

1. **Only sends `ping` every 15 s.**
   - SPEC §4 turns the indicator "Reconnecting…" after **3 s** without a heartbeat, so the UI would flap.
   - Fix (pick one): yardd pings every 2 s, or the UI threshold becomes 2 × ping interval (30 s), and "Offline" moves to 60 s.
   - **Needs Simon's call.** Until then, build the indicator with the threshold as a config value.
2. **Writes no `id:` field**, so `Last-Event-ID` resume can't work. Each `task-event` should carry `id: <seq>`, and yardd should replay `afterSeq` on reconnect. The client still dedupes by `seq` (`dedupeBySeq`).
3. **Is per task.** The tree screen needs one stream per tree (`/api/trees/:rootId/events/stream`), and the overview needs an org stream for Recent activity and Needs you counts.

Until 2 and 3 land: on the tree screen, poll `GET /api/tasks/:id/events?afterSeq=` for the root only, and use fixtures for the rest. Never open one EventSource per node.

---

## 6. Accessibility

**Focus:**

- Every interactive element uses `--ring-focus` on `:focus-visible` (2px `bg-canvas` gap + 2px `accent`).
- Never remove outlines without the ring.
- Accent fill vs surfaces is 3.8–4.7:1, which passes the 3:1 non-text rule.

**Skip link:** "Skip to content" as the first tab stop on every shell route.

**Focus order:**

- **Shell:** skip link → sidebar (brand, org switcher, nav, projects, org, footer) → topbar (crumbs, search, notifications) → page header actions → main content left to right, top to bottom.
- **Overview:** header buttons → stat card (not focusable; it's text) → Projects segmented → project cards → Recent activity rows → right column (Needs you actions first).
- **Tree:** header actions → summary (text) → treegrid → events.
- **Task detail:** tabs → active pane (filter → follow toggle → log (focusable region, `tabindex=0`) → composer) → right column (PR link → evidence thumbs → claims).
- **Review:** BulkBar → filter chips → list → detail (triggers → keep-both radios → redact toggle → note scope → note → footer buttons).
- **Sign-in:** left panel is not focusable except the brand. The card's fields are in visual order.

**Keyboard:**

- ⌘K / Ctrl K opens search from anywhere (`role="dialog"` palette, Esc closes and returns focus).
- **Tree** (`role="treegrid"`, roving tabindex):
  - ↑/↓ move between rows
  - → expands or moves to the first child; ← collapses or moves to the parent
  - Enter opens task detail
  - Home/End go to the first/last row
  - `aria-level`, `aria-expanded`, `aria-setsize`, `aria-posinset`
- **Tabs:** `role="tablist"`, ←/→ move, Home/End. A tab's count is in its accessible name ("Log, 312 lines").
- **Segmented controls** are radio groups (`role="radiogroup"`, or `fieldset` + `legend` as the workspace already does), with ←/→. Disabled Graph: `aria-disabled="true"` plus a visible tooltip on focus.
- **Review:** J/K next/previous, A approve, E edit (focuses the note), R opens the reject popover. These are only active when focus isn't in a text field. List checkboxes respond to Space.
- **Desktop:** while captured, every key goes to the stream except Ctrl Alt Esc. Announce "Keyboard and mouse captured. Press Control Alt Escape to release." via `aria-live="assertive"` once on capture.
- **Workspace:** ⌘1/⌘2/⌘3, ⌘\\, ⌘⇧P, ⌘⇧M (§7). Separators are `role="separator"` with `aria-valuenow/min/max`.
- **OTP:** one visible group with `aria-label="Authentication code"`. Each box is labelled "Digit N of 6". Paste and auto-advance follow SPEC §4. Use `autocomplete="one-time-code"` on the first box.

**Live regions:**

- `LiveIndicator`: `role="status"`.
- Banners and errors: `role="alert"`.
- Tree events feed: `aria-live="polite"`, throttled to at most one announcement per 5 s ("3 new tree events").
- Log stream: `role="log"` with `aria-live="off"`. It's too noisy; the Jump-to-latest chip and the Following state carry the information.
- `PauseRequestToast`: `role="alertdialog"` that doesn't steal focus from the terminal. Announce it, and move focus only via its own shortcut or a Tab cycle.

**Contrast rules** (measured in SPEC §1.1; keep within them):

- Small rose text **must** use `accent-text`, never `accent`. Raw rose on a dark surface is 4.0:1 and fails. This applies to links ("Forgot password?", "parent Captain · rakuen"), the overlay chip, Following and "Reconnect".
- `fg-tertiary` is fine on canvas, surface, raised, inset and selected (≥4.9). Don't put it on `bg-overlay` hover states with tints stacked.
- Status text only goes on its own 14% tint or on plain surfaces. `status-cancelled` is exactly 4.5 dark and 4.7 light on its tint, so don't shrink it below `text-caption` or stack tints under it.
- `fg-disabled` is only for disabled controls and log line numbers (2.3–2.6:1, exempt).
- Harness logos always sit with a text label. In light, `--harness-tint` is 0%. Don't reintroduce a tint (Claude drops to 2.8:1).
- Status is never colour-only: pills carry labels, dots carry `aria-label` or adjacent text, and the diff +/− lines carry the "existing"/"proposed" tags.

**Hit targets:** icon buttons are at least 28×28 (sm), or 32 elsewhere. Rail items are 36.

---

## 7. Build order (suggested)

1. Router + `AppShell` (full and rail) + `/me` fixture + org switcher. Keep the workspace on its route and on legacy `/?task=`.
2. Overview (b), with fixtures.
3. Tree (c) + the tree stream contract (fixture-backed).
4. Task detail (d), reusing the workspace desktop and composer.
5. Memory and code graph (e) on the real `/api/memory/notes` + a graph fixture.
6. Review (f) and Settings (s1), promoted from `recording/` previews onto the real routes.
7. Sign-in (a) on a fixture auth client. Swap in better-auth when B-29 lands.

Each screen's PR carries dark and light screenshots at 1440, 1100 and 900 as evidence, and updates `docs/areas/web.md` (the route list, and "Screens beyond this workspace are still backlog B-38").

Fixture rule: fixtures live under `apps/web/src/fixtures/`, behind one `useFixtures()` switch, and are the only thing that shows the "Example data" tag. They contain no secrets and no real transcripts.

---

## Implementation notes (wave 1)

Added by the sub-engineer on `team/web-screens`. These are the places the build differs from the text above, and why.

- **Router.** A hand-rolled history router (`apps/web/src/router/`), not TanStack Router: the wave was scoped to no new npm dependencies so `pnpm-lock.yaml` stays untouched. The handoff's `/o/:org/...` paths are canonical. The engineering brief's short paths (`/signin`, `/tasks/:id`, `/memory`, `/review`, `/settings`, `/orgs/:org/projects/:project`) are aliases for the example org and project, so both sets of URLs work. `/` renders the overview for the example org instead of redirecting, because there is no "last org" without sign-in.
- **Timeline.** The tree's Timeline tab is enabled and lists the tree events in seq order. The brief asked for a Timeline tab; the handoff allowed shipping it disabled.
- **Rail.** The workspace keeps its own rail markup, with links to the routes and Memory and Code graph added. The dashboard rail lives in `AppShell`. Extracting a single shared rail component, and the Focus fix at 1024–1279 (§4.1), were left out to keep the workspace's behaviour unchanged in this wave.
- **Sign-in.** No better-auth-shaped fixture client yet: the screen is local state with the fixture rule in `screens/SignIn.tsx` (`123456` verifies; the third failure locks out with `retryAfter` 720 s). The bad-password field error and the network-failure banner are not wired, since no request is made.
- **Review and settings.** The routed screens run on fixtures. `recording/ReviewQueue.tsx` and `recording/SettingsPage.tsx` still back the `?pane=review|settings` previews against yardd; promoting them waits for the yardd-backed `DashboardData`.
- **Live indicator.** Always "Live" on fixtures. The heartbeat thresholds (§5.1) wait for the real stream.
- **Command palette.** ⌘K focuses the topbar search input; there is no palette dialog yet.
- **Segmented controls** use `fieldset` + `legend` with `aria-pressed` buttons, as the workspace's preset control does.
