# B-51 phone and tablet layouts: implementation handoff

Product design, 12 Dec 2026. Covers backlog B-51. Replaces every *(derived)* breakpoint rule below 1024 in the [B-38 handoff](B-38-handoff.md), and fixes one bug that also shows at 1024–1279.

**Rule: full parity.** Simon, 12 Dec: "what desktop can do also can do on mobile view as well". Nothing is hidden or made read-only because the screen is small: phones and tablets get every action desktop has, with the same role gating (B-38 §2.4, SPEC §4). Only the layout and the input method change.

**Why.** Simon, 12 Dec: "mobile looks kind of sucks", and "can we make it more readable and more responsive?". The B-38 mockups were drawn at 1440×900 only, so everything below 1024 was derived from the workspace rail. The wave 1 build follows those derived rules, and the QA renders at 390×844 show they don't hold up on a phone.

**Sources read:** the B-38 handoff, `docs/design/SPEC.md` (pass 5, §7.1 narrow workspace), the built screens in `apps/web/src` (`AppShell.tsx`, `TaskTree.tsx`, `TaskDetail.tsx`, `ui/primitives.tsx`, `Settings`, `SignIn`, `styles/tokens.css`, `styles/dashboard.css`), and the QA renders in `docs/evidence/web-screens/` at 390×844 and 1100×800. There are no renders at 768. Tablet problems below are read from the code, not from a screenshot, and say so.

**Mockups:** `docs/design/responsive/` — `overview.html`, `tree.html`, `task.html`, `review.html` (queue, and the tablet split), `review-detail.html` (phone detail), `workspace.html` (terminal pane with the extra-keys row), `workspace-control.html` (desktop pane in control, touch input), `approve.html` (approve merge with the 2FA step-up), and `index.html`, a board that frames each one at 390×844 and 768×1024, dark and light. Add `?theme=light` to any page for light; open `?sheet=more` to see the More sheet. Sources are in `docs/design/src/responsive/`; rebuild with `python3 docs/design/src/build_responsive.py`. Renders by QA are in `docs/design/responsive/screens/` (see §7).

**Ground rules** (unchanged from B-38)

- No new visual language. Colours, radii, shadows and type are tokens from `apps/web/src/styles/tokens.css`. No raw hex. Three new tokens and four phone values for existing tokens are proposed in §2.2, and nothing else changes in the token file.
- Copy comes from the mockups. Fixture names (Acme Labs, Simon N., LIN-142) are example data.
- ≥1024 is out of scope except the task activity fix (§4 d). The 1024–1279 rail shell and the ≥1280 full shell stay as built.

---

## 1. Audit: what hurts readability today

Screens as built on `main` (wave 1, PR #62). File names are in `docs/evidence/web-screens/`.

### The five biggest problems

1. **Task detail loses its main content below 1280.** The Task activity card (tabs, log, message box) collapses to almost zero height, so the page shows the header, a thin line, then the PR and Evidence cards. On a phone the log is simply gone. Cause: the grid keeps `min-h-0 flex-1` in one column and the card is `overflow-hidden`, so it is squeezed out. *d1-detail-dark-1100x800, d1-detail-dark-390x844.*
2. **The task tree table breaks at 390.** The fixed columns (150 + 120 + 110 = 380px) are wider than the ~286px left for content, so the Task column gets 0px. Logos, titles and status pills print on top of each other, and the header reads "TASK/STATUS" overprinted. The Timeline view at 390 leaves the message column about two characters wide. *c-tree-dark-390x844, c-tree-timeline-light-390x844.*
3. **Page titles squeeze into a strip and wrap word by word.** `PageHeader` puts the title and the actions on one row, so at 390 the title gets ~50px: "Good / evening, / Simon", "Memory / & / code / graph", and captions one word per line. *b-overview-dark-390x844, e-memory-dark-390x844, f1-review-dark-390x844.*
4. **The shell takes a quarter of the phone.** The 56px rail plus 24px padding on both sides leaves ~286px (73%) for content. Rail labels are hover tooltips, which a phone never shows. The crumbs cut to "Acme Labs / Ov", the EXAMPLE DATA tag wraps onto two lines, and search disappears. *every 390 render.*
5. **Controls are mouse-sized and rows overflow.** Buttons are 28–32px high and filter chips 20–22px, against a 44px touch minimum. Memory's tab row is clipped (the Review tab is off screen), its search collapses to an icon, and "Mine" collides with the filter icon. Review's tab row overlaps the "Oldest waiting" caption, author names wrap and meta lines truncate. Inputs are 13px, so iOS zooms the page when one gets focus. *e-memory-dark-390x844, f1-review-dark-390x844.*

### Per screen

| Screen | 390×844 | ~768 (from code) | 1100×800 |
|---|---|---|---|
| a · Sign-in | The hero (tagline and example tree) fills the first screen; the form starts below the fold. | Same, `lg:` hero rules only. | Fine. |
| b · Overview | Title wraps word by word (#3). Needs you is not first, though B-38 said it should be. "4.82M tokens" wraps. Stats 2×2 are fine. | One long column; stats and projects could go wider. | Fine. |
| c · Task tree | Table overprints (#2). Header buttons (Message captain, Pause, Stop) take a full row. Summary strip wraps unevenly. | Fixed columns leave the Task column ~240px; usable but tight. | Fine. Events below the table as designed. |
| d · Task detail | Activity collapsed (#1). Badge row and meta wrap into fragments. Evidence thumbs go full width and very tall. | Activity collapsed (#1). | Activity collapsed (#1). Evidence thumbs full width. |
| Workspace | Title cut to "Task works…". Panes stack as built (SPEC §7.1). | As SPEC §7.1. | Fine. |
| e · Memory | Title wraps (#3). Tabs clipped, search collapses, "Mine" collides (#5). | Tabs fit; split disabled as designed. | Fine. |
| f · Memory review | Tabs overlap the caption, names wrap, meta truncates, chips 20px (#5). | List-only below 1024 wastes the width. | Fine. |
| s1 · Settings | The sub-nav is an 8-row vertical list above the content (B-38 said horizontal tabs). Each row's label is squeezed beside its control. | Same. | Fine. |

---

## 2. The responsive system

### 2.1 Breakpoints

| Name | Width | Designed at | Shell |
|---|---|---|---|
| Phone | < 768 | 390 (holds down to 360) | Top bar + bottom nav (§3.1) |
| Tablet | 768–1023 | 768 | Rail at touch size + drawer + topbar (§3.2) |
| Compact desktop | 1024–1279 | as built | Rail shell (B-38 §2.2), unchanged |
| Wide | ≥ 1280 | 1440 | Full shell (B-38 §2.1), unchanged |

In Tailwind these are the default `md` (768), `lg` (1024) and `xl` (1280). Phone is the unprefixed base. Don't use `sm` (640) for layout; between 640 and 767 the phone layout simply gets wider.

### 2.2 Tokens

Add to `tokens.css` (and map in `theme.css`):

| Token | Value | Why |
|---|---|---|
| `--hit-min` **NEW** | 44px | Minimum touch target below 1024 and on any coarse pointer. |
| `--bottomnav-h` **NEW** | 56px | Phone bottom nav height, before `env(safe-area-inset-bottom)`. |
| `--rail-w` **NEW** | 56px | Names the rail width that is a literal in `AppShell` and `workspace.css` today. |

Phone values for existing tokens (names don't change; set inside `@media (max-width: 767px)` on `:root`):

| Token | Today | Phone | Tablet |
|---|---|---|---|
| `--content-pad` | 24 | **16** | **20** |
| `--text-display` | 600 28/36 | **600 24/32** | as today |
| `--text-h1` | 600 22/28 | **600 20/26** | as today |
| `--text-body-sm` | 400 13/18 | **400 14/20** | as today |

`body-sm` is the size most rows, captions-with-content and log lines use. At 13px on a phone it is the main reason the screens read as small; 14/20 fixes that across every screen with no per-component change. `--text-body` (14/20 today) stays. Caption, micro and mono stay as they are.

### 2.3 Touch sizing

Applies below 1024 **and** under `@media (pointer: coarse)` at any width (a touch laptop at 1280 needs it too).

- `.btn` / `Button`: 40 high, 16px side padding, `body-sm` 500. Its hit area extends to 44 with a transparent `::after` (`inset: -2px 0`). `size="sm"` stays 32 high with a 44 hit area.
- Icon buttons (`IconButton`, header actions, top bar): 44×44 with a 20px icon.
- Tabs: 44 high. Segmented control: 36 high per option, `body-sm` 500, options share the width.
- Filter chips: 36 high, `radius-md`, `body-sm`. Selected uses `bg-overlay` + `border-strong`.
- Checkboxes in lists: 20px box centred in a 44×44 hit area.
- Toggles: 44×26 with a 20px knob.
- Text inputs and textareas: 16px text (400 16/24, `--font-sans`). Anything smaller makes iOS Safari zoom on focus.
- Rows that open something (tree rows, queue items, list rows) are ≥ 44 high, and the whole row is the target.

### 2.4 Rows that would overflow

Never wrap or clip a tab row or a chip row. Make it one horizontal scrolling row (`overflow-x: auto`, scrollbar hidden, `scroll-snap-type: x proximity` with items snapping to their start) with a 24px fade at the right edge (`mask-image` gradient), so it's clear there's more. Once the row is scrolled away from its start, the left edge gets the same 24px fade. Set `scroll-padding-inline` to the row's own side padding (16px for tab rows, `--content-pad` for the extra-keys row, 0 for chip rows with no padding); otherwise snapping lands 16px in and cuts the first label when the active item is already first. The active tab scrolls into view on load, stopping at the start of an item so the left edge never shows half a label. Applies to: task detail tabs, memory tabs, review reason chips, settings sub-nav, tree filter chips.

### 2.5 Page headers

`PageHeader` changes below 768: the title block takes the full width on its own row, and the actions go on the row below (left-aligned, they may wrap). Caption under the title, never beside it. On tablet the title and actions share a row only if the actions fit; otherwise the same stack. The `t` block keeps `min-width: 0` so long titles ellipsize on one line instead of wrapping word by word.

Headers on phone hold at most **two** visible actions. Anything else (Pause, Stop, Pop out desktop, Edit and approve) moves into a 44×44 overflow button ("More task actions", `more` icon) that opens a bottom sheet (§3.3).

---

## 3. Shell

### 3.1 Phone (< 768)

No rail. The content gets the full width minus 16px each side: 358px at 390, against 286 today.

**Top bar** (sticky, `--topbar-h`, `bg-canvas`, bottom `border-subtle`):

- Top-level pages: brand icon 24, the page title (`h3`, one line, ellipsis), then Search (44 icon button, opens the command palette) and Notifications (44 icon button, `status-waiting` pip when there's something new).
- Pages below a list (tree, task, review detail, settings sections): a back button (44, `chev-left`, `aria-label="Back to <parent>"`) in place of the brand, then the title. Back goes to the parent route, not browser history.
- The live indicator (B-38 §5) sits before Search when it isn't Live.
- No crumbs, and no EXAMPLE DATA tag on phone (the tag reappears in the More sheet's footer; see §6).

**Bottom nav** (fixed, `--bottomnav-h` + safe-area inset, `bg-surface`, top `border-subtle`). Five equal items, icon 20 over a caption label, always labelled:

| Item | Route | Badge |
|---|---|---|
| Overview | `/o/:org` | — |
| Trees | `/o/:org/trees` (B-52); until that's built, the latest tree as today | — |
| Needs you | `/o/:org#needs-you` | count pill when > 0 |
| Memory | `/o/:org/p/:project/memory` | review count pill, owners and admins only |
| More | opens the More sheet | attention pip if anything inside needs attention |

The active item is `fg-primary` with a 2px `accent` bar on its top edge; the others `fg-tertiary`. The count pill is the rose unread pill from the narrow workspace tabs (SPEC §7.1): `accent` fill, `accent-fg` text, mono-sm 10px, 16 high.

**More sheet**: the org switcher, then Task trees, Evidence, Code graph, Projects, Integrations, Settings, then the account row with the theme toggle, a Sign out row, and a footer with the EXAMPLE DATA tag and the caption "Fixture content, not your org". Rows are 44 high. See `?sheet=more` on any phone mockup.

The workspace route (`…/workspace`) has no bottom nav on phone: it keeps its own pane tabs (SPEC §7.1) under a back-button top bar, since its panes need the height.

### 3.2 Tablet (768–1023)

- The existing rail, `--rail-w` wide, with nav items at 44×44 (36 today) and icons 18. Count pills on Needs you and Memory as on phone, top right of the item.
- A menu button at the top of the rail opens the 232 sidebar as a **drawer** over a scrim (`bg-canvas` at 60%, tap to close). The drawer is the ≥1280 sidebar, unchanged, so the labels and the Projects list are one tap away. This replaces the hover tooltips as the way to learn the icons; tooltips stay for mouse users.
- The existing topbar stays, with the search as a 44 icon button. Crumbs keep the last three; EXAMPLE DATA stays.

### 3.3 Sheets

Overflow menus, the More menu and the Reject reason picker open as bottom sheets on phone: `bg-overlay`, `radius-lg` top corners, `border-default` top edge, `shadow-md`, a grab handle, 44-high rows, a scrim behind. `role="dialog"`, `aria-modal="true"`, focus moves to the first row and returns to the trigger on close; Escape and a tap on the scrim close it. On tablet the same content opens as the existing popover menu.

---

## 4. Screens

Each section replaces the B-38 *(derived)* rules for < 1024. Mockup in brackets.

### a · Sign-in

- Phone: the left hero shrinks to a header strip: lockup and tagline only, 24px padding. The example tree is hidden. The card is full width (16px sides) and the email field is in the first screen. Inputs at 16px; buttons 44 high and full width.
- Tablet: same strip, card centred at 400 wide.

### b · Overview  [`overview.html`]

- Phone, one column in this order: **Needs you**, stats (2×2), Projects (1-up, three shown, then "Show N more projects"), Recent activity (five rows, then "View all"), Harnesses, Integrations.
- Header: "Good afternoon, Simon" in `display` on its own row, caption below, then New task (primary) and New project.
- Tablet: Needs you first, stats 4-up in one row, Projects 2-up, Recent activity full width, Harnesses and Integrations side by side.
- Usage values don't wrap: "4.82M tokens" sets `white-space: nowrap`, and the `$` part drops to the line below when it doesn't fit.

### Approve merge and the 2FA step-up  [`approve.html`]

Approving a merge works on phone and tablet, with the same roles and the same 2FA step-up as desktop (SPEC §4: owner and admin, or a member with the project `approve` grant).

- **Where it starts:** the Approve button on a Needs you approval item (overview), and Approve merge on the PR card in task detail when the PR is ready and the person may approve.
- **Phone:** the step-up opens as a **full-screen sheet** (`role="dialog"`, `aria-modal`), not a modal. Top: Cancel (44, `x`) and "Confirm it's you". Then a summary card of what is being approved ("Approve merge of PR #45 into main", project, evidence criteria, checks, diff size), "Enter the 6-digit code from your authenticator app.", the `OtpInput`, and "Use a recovery code". The footer, pinned above the keyboard, holds "Approve and merge" (primary, full width, shield icon), disabled until six digits are in.
- **OtpInput on touch:** six 48×56 boxes with the 8px spacer after digit 3 (fits 360 wide). One real input underneath with `inputmode="numeric"`, `autocomplete="one-time-code"` and `pattern="[0-9]*"`, so the number pad opens and iOS and Android offer the code from the authenticator or a message. Pasting six digits fills all boxes. The focused box gets the focus ring.
- **States:** wrong code: all boxes `status-failed`, "Wrong code. 4 attempts left." under them, the input cleared and focused. Lockout: the a4 lockout copy inside the sheet. Success: the sheet closes and the Needs you item turns into "Merged by you · just now".
- **Tablet:** the same content as a centred 420-wide dialog over the scrim, Cancel and "Approve and merge" side by side in the footer.
- The memory review approvals (f) need no step-up, as on desktop.

### c · Live task tree  [`tree.html`]

**Phone: the treegrid becomes a list of two-line rows.** The `role="treegrid"` semantics stay; only the layout changes.

- Line 1: indent guides (12px per depth level, 1px `border-subtle` lines), the expand chevron (44 hit area), the harness logo 16, the title (`body-sm` 500, one line, ellipsis), and tokens on the right (mono-sm, `fg-tertiary`).
- Line 2, under the title: the status pill, a progress bar (4 high, `radius-full`) and the % (mono-sm).
- Role (Captain / Worker) shows as a micro label after the title only for depth 0.
- The whole row (≥ 56 high) opens task detail.
- Header: the LIN key chip and status on one row, title (`h1`) below, caption below that, then Message captain as the one visible action. Pause tree and Stop tree move into the overflow sheet ("More tree actions"); Stop stays `danger` there.
- Tree / Timeline / Graph segmented control full width.
- Summary: one strip of four counts (Running, Needs you, Done, Nodes), then the budget bar and "1.42M of 5M", then one caption line for depth and API / notional cost.
- Tree events go below the list: four rows, then "Show all events". Event rows are two-line: time and kind as a mono-sm prefix, the message below at `body-sm`.
- Timeline view uses the same two-line event row, so the message gets the full width.

**Tablet:** keep the table. Columns: Task (flex), Status 136, Progress 112, Usage 84 (tokens only; the `$` part moves into the row's `title`). Header actions all visible. Events below the table, full width, six rows.

### d · Task detail  [`task.html`]

**Bug fix at every width below 1280:** the activity card gets an explicit height, `clamp(420px, 68dvh, 720px)`, instead of relying on `flex-1` inside a grid that is no longer a column. The log scrolls inside it. This is the change that brings the log back at 1100 and on phones.

- Header (phone): the harness badge and status ("Running · turn 5") on one row, title below, then Open workspace (primary) and the overflow button holding Pop out desktop, Pause and Stop.
- Meta: a two-column key/value grid (Branch, Parent, Workspace, Elapsed, Usage, Budget), mono values break anywhere instead of overflowing.
- Tabs: one scrolling row (Log, Desktop, Messages, Errors, Tool calls, Files), counts kept. 44 high.
- Log bar: the filter input fills the row, Following toggle on the right.
- **Log lines on phone are two lines:** a mono-sm prefix "14:04:31 · error" coloured by kind, the message below at `body-sm`. Line numbers are hidden on phone. On tablet the grid is `44px 64px 44px 1fr` (number, time, kind, message).
- Message box: 16px input, Queue button 44 high, the hint below ("Queues for the next turn. Cursor CLI can't be steered mid-turn.").
- The PR card shows Approve merge when the PR is ready and the person may approve; it opens the step-up above.
- PR and Evidence go below the activity card: stacked on phone, side by side on tablet. Evidence thumbs are a 2-up grid with a fixed 16:10 aspect, never full width.

### Workspace  [`workspace.html`, `workspace-control.html`]

Everything the workspace does on desktop works on phone and tablet: typing in the terminal, chat, recording controls, Save as memory, and taking control of the desktop. Role gating is unchanged.

**Panes.** Below 1024 one pane shows at a time (SPEC §7.1). A full-width tab row under the top bar switches it: Terminal (REC chip), Chat (rose unread pill), Desktop (live dot: `status-succeeded` while the agent drives, `status-waiting` while a human has control). Tabs are 44 high and split the width in three. On phone the tab icons are dropped, so each label and its chip fit the ~130px slot. The default pane is Terminal. Swiping sideways on the pane does **not** switch tabs, because the terminal and the desktop need horizontal drags. The chosen pane is saved with the layout (`workspace.layout.v1`, as SPEC §7.1's narrow primary pane). On tablet (768–1023) it is the same tab row inside the rail shell; at 1024 and up, SPEC §7.1's two- and three-pane rules apply.

**Header.** Phone: back-button top bar ("Workspace", back to the task), then the pane tabs. The task title, status, recording pill, Pause and Stop move into the overflow sheet on the top bar, except the recording pill, which stays visible as the REC chip on the Terminal tab and as the pane's first row when recording is paused or a pause is requested. No bottom nav on this route. Tablet: the topbar crumbs end "LIN-142 / Web: 2FA screens / Workspace"; the header row shows title, status, recording pill and the overflow.

**Terminal pane (phone and tablet).**
- Output at `--text-mono` (12/18), wrapping, scrolling vertically. Pinch zooms the text locally between 10 and 16px.
- PTY size: the PTY has one size, set by whoever is typing. When this device types, the PTY is resized to this pane (about 48×30 at 390). When someone else is typing at a wider size, this pane keeps their column count and scrolls sideways instead of wrapping. A meta line shows "ws-rakuen-01 · zsh · 48×30" and Read-write or Read-only.
- Tapping the output focuses the terminal and opens the on-screen keyboard. An **extra-keys row** sits on top of the keyboard: esc, tab, ctrl, alt, ↑ ↓ ← →, ~, |, /, -. 44 high, scrolls sideways. ctrl and alt latch for one key on a tap (accent outline, `aria-pressed="true"`) and lock on a double tap (accent fill) until tapped again. With a hardware keyboard attached the row hides.
- The typing attribution line stays: "Typing as Simon N. · every keystroke is recorded".
- Copy and Save as memory: long-press selects; the selection menu adds "Save as memory", which opens the save dialog as a full-screen sheet on phone.
- **Docked composer** (SPEC §7.1) under the terminal: "To Cursor CLI worker · queues for next turn", a 16px input and Queue. It hides while the terminal keyboard is open and comes back when it closes.

**Chat pane.** The chat as on desktop, full width, the composer pinned at the bottom with a 16px input. Steer now and Queue keep their capability rules.

**Desktop pane and Take control (touch).**
- Top: the View | Control segmented control (full width on its own row on phone, 200 wide on tablet), then "who" (avatar or harness logo plus "You have control" / "Agent driving · Cursor CLI"), latency "38 ms · 24 fps".
- The frame is full width, 16:10 (358×224 at 390, 672×420 at 768). In landscape on a phone the frame fills the screen height and the input bar floats over its bottom edge.
- Take control, Waiting for safe point…, Release control and Hand back to agent are the same actions as desktop. In control they sit in a bar pinned to the bottom of the pane: Release control (secondary) and Hand back to agent (primary).
- **Touch input in control** (`touch-action: none` on the frame so the page doesn't scroll under a gesture):
  - **Touchpad mode** (default): the frame acts as a trackpad and a pointer is drawn. Tap = click, two-finger tap = right-click, drag = move the pointer, long-press then drag = press-and-drag (select, move windows), two-finger drag = scroll, pinch = zoom your own view only (never sent). Double-tap = double-click.
  - **Direct touch mode**: a tap clicks exactly where the finger lands. Good for big targets; worse for small ones. A segmented "Touchpad | Direct touch" under the frame picks it; the choice is saved per user.
  - **Input bar** under the frame, one sideways-scrolling row of 44-high keys: **Keyboard** (opens the on-screen keyboard; typed text is sent as key events), **Right-click** (one-shot: the next tap is a right-click, shown in the capture pill as "right-click next"), the modifiers **ctrl, alt, shift, super** (latch on tap, lock on double tap, as in the terminal; a latched modifier applies to the next click or key, so shift + tap is shift-click), **esc**, **tab**, and **Keys…**, a sheet of combinations (Ctrl C, Ctrl V, Ctrl Z, Alt Tab, Super, F1–F12, Ctrl Alt Del is not offered).
  - **Capture pill** on the frame: "Touchpad" or "Direct touch", plus any pending one-shot ("right-click next"). It replaces "Keyboard + mouse captured · Ctrl Alt Esc to release", because a touch screen isn't captured: only touches inside the frame go to the desktop, and everything outside it (tabs, the input bar, the back button, system gestures) stays local.
  - **Releasing without a keyboard:** Release control in the bottom bar is always visible while in control and does what Ctrl Alt Esc does on desktop. The phone's back gesture and switching to another tab also release input locally (control stays yours; the agent stays paused) and show "Input paused · tap the desktop to continue". With a hardware keyboard, Ctrl Alt Esc works as on desktop and is never forwarded.
  - A gesture legend card under the bar lists the gestures the first three times a person takes control on touch, then collapses to a "Gestures" link.
- The control footer and audit line are unchanged ("Agent paused at turn 5 after…", "audit · desktop.control.take · 14:07:12").
- Accessibility: the frame is `role="application"` with a label that names the mode; the input bar is a `toolbar`; latched modifiers use `aria-pressed`. Announce "You have control. Touchpad mode." once via `aria-live` on capture.

### e · Memory & code graph

- Header stacks (§2.5).
- Tabs Notes / Decisions / Recaps / Review as one scrolling row; Review carries the count pill.
- Search is a full-width 44 input on its own row; the scope and filter controls go on the row below as chips (Mine, Scope, Kind), 36 high.
- Split stays disabled below 1024, as B-38 said; Code graph is full width with pinch-zoom on the SVG.

### f · Memory review  [`review.html`, `review-detail.html`]

- Phone, queue: header stacks, then the tabs row, then the "Oldest waiting 2 h · median decision 14 min" caption on its own line (it overlaps the tabs today), then the reason chips as one scrolling row.
- Queue items: 44 checkbox hit area, a 20 avatar or harness logo, name (one line, ellipsis) and age on line 1, meta on line 2, the note text up to three lines, then at most two trigger chips and a "+N" chip.
- Selecting several shows the bulk bar (Reject N…, Approve N) pinned above the bottom nav.
- **Phone, detail:** tapping an item pushes a detail page with a back button ("Back to queue"), no bottom nav. Order: author row, why it's held (each trigger chip with its one-line reason below it), the conflict diff with the two "If approved" choices as 44-high radio rows, the redaction preview (captured, then what agents will read, stacked), the editable note (16px text) with the scope control, then a **sticky action bar** at the bottom: Reject… (danger) and Approve (primary), with Edit and approve in the overflow. Keyboard hints (J/K, A, E, R) are hidden on touch.
- Reject opens the reason picker as a bottom sheet; the reason text field is 16px.
- **Tablet:** split view, queue `minmax(280px, 320px)` and detail `1fr`. At 768 the detail pane is only ~334px wide, so it uses the phone layout's internals in a card, including the phone action bar: Reject… and Approve share the width, and Edit and approve stays in the overflow. The bar sits at the card's foot (not sticky). Nothing in the pane may be wider than the pane.

### s1 · Settings

- Phone: the sub-nav becomes one scrolling tab row above the content (8 items). Each setting row stacks: label and help text on top, the control below, full width.
- Tablet: same tab row; rows keep label left / control right when the control is a toggle, and stack otherwise.

### Not found / empty / error states

Centred block, max 320 wide, 16px sides; the illustration (if any) 96 wide; actions full width on phone.

---

## 5. Accessibility

- Touch targets ≥ 44 everywhere below 1024 (§2.3). Spacing between adjacent targets ≥ 8.
- Bottom nav: `<nav aria-label="Primary">`, the active item has `aria-current="page"`, count pills are in the accessible name ("Needs you, 2 waiting").
- Focus order on phone: skip link, top bar, main, bottom nav. The sticky action bar in review detail comes after the note editor in the DOM.
- Sheets: `role="dialog"`, `aria-modal`, focus trap, Escape closes, focus returns to the trigger.
- Tree rows keep `role="row"` / `treegrid` with `aria-level`, `aria-expanded`; the two-line layout is CSS only.
- Horizontal scroll rows stay keyboard reachable (arrow keys between tabs, per the Tabs pattern) and the fade is decorative.
- Respect `prefers-reduced-motion` for the sheet and drawer slide (fade only).
- Body text never goes below 12px (caption); reading text on phone is 14px.

---

## 6. Decisions (product scope)

All five are decided.

1. **Bottom nav destinations.** Decided 12 Dec: Overview, Trees, Needs you, Memory, More. Memory's count shows for owners and admins only.
2. **Approving on a phone.** **Simon decided 12 Dec: full parity.** Memory review approvals and PR merge approvals both work on phone and tablet, including the 2FA step-up as a full-screen sheet (§4, Approve merge).
3. **Pause and Stop a tree from a phone.** **Simon decided 12 Dec: yes.** From the overflow sheet ("More tree actions"), with the same confirm as desktop.
4. **The workspace on a phone.** **Simon decided 12 Dec: full parity.** Terminal input, chat, recording controls and Take control on the desktop all work on touch (§4, Workspace).
5. **EXAMPLE DATA tag on phone.** Decided 12 Dec: hidden from the top bar, shown in the More sheet's footer (it costs a whole line at 390).

Simon's words: "what desktop can do also can do on mobile view as well". This replaces the SPEC's earlier note that approving on mobile was left undesigned.

---

## 7. Build order and what's not done

**Suggested order:** (1) the task activity height fix (a one-line change, worth shipping alone); (2) tokens and touch sizing; (3) `PageHeader` stacking and the horizontal scroll rows; (4) the phone shell and the More sheet; (5) the tree's two-line rows; (6) task detail log lines; (7) review queue and detail; (8) the step-up sheet; (9) the workspace pane tabs, extra-keys row and touch control; (10) tablet rail, drawer and split; (11) sign-in, memory and settings.

**Not done in this PR:**

- **PNG renders.** The design container has no browser. QA rendered every page at 390×844 and 768×1024, dark and light, into `docs/design/responsive/screens/` (commit b4471b9). The six mismatches QA found are fixed in the mockups, and the workspace and step-up pages are new, so the renders need one more pass.
- Sign-in, memory and settings are specified here but not mocked; they reuse patterns that are mocked (header stacking, scroll rows, stacked rows).
- No `apps/**` changes. The build is a separate PR against B-51.
