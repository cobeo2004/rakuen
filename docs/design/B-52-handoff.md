# B-52 Task trees and Evidence screens: implementation handoff

Product design, 12 Dec 2026. Covers backlog B-52. Adds two screens to the B-38 set: **g · Task trees** (the org's list of trees) and **h · Evidence** (the org's evidence index). Built on design pass 5 and the [B-38 handoff](B-38-handoff.md).

**Sources read:** `docs/design/SPEC.md` (pass 5), [B-38 handoff](B-38-handoff.md) with its wave 1 implementation notes, the mockups `docs/design/*.html`, `docs/design/src/{tokens,components}.css`, the renders in `docs/design/screens/`, `docs/backlog.md` (B-33 to B-36, B-38), `docs/areas/web.md`, `apps/web/src` (router, `AppShell`, `data/types.ts`, `fixtures/acme.ts`), and `packages/core/src/store.ts`.

**Mockups:** [`trees.html`](trees.html) and [`evidence.html`](evidence.html), 1440×900. `?theme=light` gives light, `?step=empty` gives the empty state. On `evidence.html`, `?panel=stale` selects the stale test log (with "Request re-capture"), `?delete=1` opens the delete confirmation, and `?role=member` or `?role=viewer` hides what those roles don't get and shows that role under the org name in the switcher. Sources are `src/screens/trees.html` and `src/screens/evidence.html`; rebuild with `python3 docs/design/src/build.py trees evidence` (see §7).

**Ground rules** are the B-38 ones, unchanged:

- **No new visual language.** Every value below is a token (`bg-inset`, `status-waiting`, `text-caption`…). Raw hex appears only in the evidence thumbnail illustrations, which are copied from `task.html` (SPEC §6). In the app those are real images.
- **Copy comes from the mockups.** Example data (Acme Labs, LIN-142, PR #49…) is fixture content. Copy that is new in this pass is **draft** and listed in §9 for Simon.
- **Mockups are 1440×900 only.** Every rule for other widths is marked *(derived)*. QA treats those as proposals Simon can veto.
- **Role gating:** "hidden" means not rendered. "Disabled" means rendered with a tooltip naming the missing permission (SPEC §4). The server enforces roles; the UI mirrors them.

---

## 1. Route map

Add to the B-38 route map (`apps/web/src/router/routes.ts`):

| Route | Screen | Mockup | Gate |
|---|---|---|---|
| `/o/:org/trees` (`?status=active\|finished\|all`, default `all`; not `?state=`, which is the global example-data switch; `&needs=1`, `&project=`, `&by=me`, `&q=`, `&sort=activity\|started\|usage`) | g · Task trees, whole org | `trees.html` | any role; members and viewers only see trees in granted projects |
| `/o/:org/p/:project/trees` (same query keys, no `project`) | g · Task trees, one project | `trees.html` with the project filter set | granted project |
| `/o/:org/p/:project/trees/:treeKey` | c · Live task tree (**unchanged**) | `tree.html` | granted project |
| `/o/:org/evidence` (`?kind=all\|screenshot\|recording\|test-log\|other`, `&project=`, `&pr=`, `&task=`, `&unmet=1`, `&stale=1`, `&q=`, `&item=<evidenceId>`) | h · Evidence, whole org | `evidence.html` | any role; granted projects only |
| `/o/:org/p/:project/evidence` (same keys, no `project`) | h · Evidence, one project | `evidence.html` with the project filter set | granted project |

- `item` selects the evidence shown in the detail panel, so a link to one screenshot is shareable inside the org. It is the evidence id, never a blob URL.
- An `item` the reader can't see (other project, deleted) opens the list with no selection and a `Banner tone="info"` "That evidence isn't available to you." *(draft)*. It never says whether the item exists.
- Short aliases, as wave 1 did for the example org: `/trees` and `/evidence`.
- The project-scoped variants are the org pages with the project filter locked. They exist so the sidebar's per-project links and a project's crumb have a page to land on.

**Sidebar and rail targets** (`useNavEntries` in `shell/AppShell.tsx`):

| Entry | Today | After B-52 |
|---|---|---|
| Task trees | `${base}/trees/${latestTree}`, count = running trees | `/o/:org/trees`, count unchanged (active trees) |
| Evidence | disabled, "Evidence browser: not designed yet" | `/o/:org/evidence`, no count |
| Projects › a project | `/o/:org/p/:project/trees/:latestTree` | `/o/:org/p/:project/trees`, that project's list (decided 12 Dec, §8) |

**Links in from other screens:**

- Overview, Needs you › merge approval "View evidence" → `/o/:org/evidence?pr=45`.
- Overview, Recent activity › a tree → its live tree (unchanged). "View all" on the activity card, if added, → `/o/:org/trees`.
- Task detail, Evidence card header → add a ghost "See all" sm button → `/o/:org/p/:project/evidence?task=:taskId` *(derived; the card has no header link today)*.
- Live tree (c) crumb "Task trees" → `/o/:org/p/:project/trees`.
- Task detail, the parent link in the meta line → `/o/:org/p/:project/trees/:treeKey#task-<taskId>`, which opens the live tree on that row (§3b).

---

## 2. Shell

Both screens use the full shell at ≥1280 and the rail at 1024–1279, exactly as B-38 §2. The active nav entry is Task trees on g and Evidence on h. Crumbs: "Acme Labs / Task trees", "Acme Labs / Evidence"; project-scoped pages insert the project: "Acme Labs / rakuen / Task trees".

Shared states follow B-38 §2.4 (skeletons at real heights, error banner per card with "Retry", no whole-page spinners).

---

## 3. g · Task trees (`/o/:org/trees`) — g-task-trees

**Purpose.** Find any tree in the org: what is running, what needs you, what finished or failed, and what it cost. Today the nav item jumps to one tree, so there is no way to reach a finished or failed tree from the shell.

**Header:**

- h1 "Task trees".
- Caption under it (`text-body-sm`, `fg-secondary`): "7 running across 4 projects · 2 need you · 31 in the last 30 days" *(draft)*. Counts come from the list summary (§5), not from the rows on screen.
- Right: "New task" (primary, play icon). **Hidden for viewers.** Members see it only if they have a granted project. It opens the same new-task flow as the overview's button.

**List card** (`card`, fills the remaining height, scrolls inside).

Toolbar (`space-2 space-4` padding, `border-subtle` bottom):

- `Segmented` (radio group, label "Tree state"): "All 31" · "Active 7" · "Finished 24". The count sits in `text-mono-sm` `fg-tertiary`. Active = any core status other than succeeded, failed or cancelled, which is the same number as the nav count.
- Filter chip "Needs you 2" with a `status-waiting` dot. Same chip style as the review screen's filter chips (`radius-full`, `border-default` ring; on = `bg-overlay` + `border-strong`).
- 1px divider.
- "Project: All" and "Started by: Anyone" (secondary sm buttons with chevron) open menus. Project lists the reader's granted projects. Started by: "Anyone" / "Me".
- Right: filter input "Filter by title or key" (220 wide, as the task detail log filter) and the sort button "Last activity" (sort icon). Sort options: Last activity, Started, Usage.

Table (`role="grid"`, B-38's tree table metrics):

- Header row 36 high, `text-micro` uppercase: "Tree" "Status" "Nodes" "Pull request" "Usage" "Updated". Usage and Updated are right-aligned.
- Rows 52 high, cell padding `0 12`, hover `bg-hover`. The whole row is a link to the live tree (c).
- **Group rows** (32 high, `bg-inset`, `text-micro`): "Needs you 2", "In progress 5", "Finished 24". Groups appear when sort is Last activity and the segment is All, which is the default view. Other sorts drop the groups.
- **Finished is collapsed by default** (decided 12 Dec): its group row is a disclosure button, chevron-right icon + "Finished 24" (`aria-expanded="false"`), with the right-aligned caption "Done, failed and cancelled trees. Last one 4 h ago." *(draft)* in `fg-tertiary`. Expanding turns the chevron down and lists the finished rows in place, 50 at a time. The open or closed state lasts for the session *(derived)*. Choosing the Finished segment shows them ungrouped.
- **Tree** cell: 24 `HarnessLogo` of the Captain; title `text-body-sm` 500; caption line in `fg-tertiary`: source key, project, "Simon N. via Linear", "38 min ago".
  - **Truncation** (chosen over taking width from another column, because the Tree column is the only fluid one and it shrinks further at 1024–1279): the title truncates with an ellipsis and carries the full title in a `title` attribute (and in the row's accessible name). On the caption line the source key, the project and the time never shrink; only "Simon N. via Linear" truncates. The time is always visible.
  - Source key in `text-mono-sm` `fg-secondary` with a 12px icon: Linear icon + "LIN-142", GitHub icon + "#212", or play icon + "Dashboard" for a task started here.
  - A failed tree replaces the caption with its last error in `status-failed` (alert icon): "pnpm test exited 1 · usage.test.ts · rakuen · 4 h ago". Same rule as a failed node in c.
- **Status** cell: `StatusPill` with the tree's label, using the c mapping table: Running, Needs input, Needs approval, Rate-limited, In review, Done, Failed, Cancelled. "Needs approval" (`status-waiting`) is new in this pass *(draft)*: the tree is waiting on a merge or approval from a person, which is the overview's "merge approval" item.
- **Nodes** cell: a 96×6 stacked bar, one segment per status, each segment `radius-full`, 2px gaps, widths by count. Colours: `status-*` per segment, queued = `border-strong`. After it, `text-mono-sm` "9 · d2" (nodes · max depth). The cell's `title` and accessible name read "3 running, 1 needs input, 2 done, 3 queued".
- **Pull request** cell: status pill of the tree's PR (Draft = `status-cancelled`, Open = `status-succeeded`, In review = `status-review`, Merged = `status-review`) plus the number(s) "#48, #49" in mono; under it the criteria line in caption: "2 of 3 criteria" (`status-waiting` when short, `status-succeeded` when all met). No PR: caption `fg-tertiary` "No pull request yet" (active) or "No pull request" (finished).
  - The criteria count links to h filtered to that PR.
- **Usage** cell: `UsageCell`, right-aligned, as in c ("1.42M $2.09 ≈$3.85").
- **Updated** cell: relative time in `text-mono`, `fg-secondary`, right-aligned; `title` carries the absolute time. The column is 96 wide so the "UPDATED" header (micro, tracked) fits inside it and its right edge lines up with the times. Column widths: Status 150, Nodes 176, Pull request 168, Usage 176, Updated 96; Tree takes the rest.

Footer (`border-subtle` top, caption `fg-tertiary`): the c legend "≈$ notional: subscription login (Claude Code, Codex), not billed per token. Plain $ is real API spend." plus "Nodes: count · depth." *(draft)*; right "Showing 7 of 31" (rows rendered, so it grows when Finished is open). The list loads 50 at a time; at the bottom of the scroll a "Load more" secondary sm button *(derived)*.

**Breakpoints:**

- ≥1280: as drawn.
- 1024–1279 *(derived)*: rail shell. The table drops the `$` parts of Usage (tokens stay, `$` moves into the cell's `title`) and the Nodes bar shrinks to 64. The toolbar wraps the filter input to its own row.
- <1024 *(derived)*: each row becomes a card list item (padding `space-3 space-4`, `border-subtle` between): line 1 logo + title + status pill, line 2 the caption, line 3 "9 nodes · #48, #49 · 2 of 3 criteria · 1.42M". Segmented stays; Project, Started by, sort and filter move into a "Filters" sheet (filter icon button, 32×32, `aria-label="Filters"`).

**States** (all drawable from `?step=` in the mockup where noted):

- **Loading:** toolbar renders with counts as "—"; 8 skeleton rows at 52 (`bg-raised` bars in the title, status and usage positions). No group rows.
- **Empty org** (`?step=empty`): the list card holds a centred empty block: 48 round tile (`bg-overlay`, tree icon), h2 "No task trees yet", body "Hand Rakuen an issue from Linear or GitHub, or start a task here. The Captain splits it into workers, and the tree shows up on this page while it runs." *(draft)*, buttons "New task" (primary) and "Connect Linear" (secondary). Viewers: no buttons, body ends after "…while it runs." "Connect Linear" shows only to owner/admin and only when Linear isn't connected *(derived)*. The header caption becomes "Every issue you hand Rakuen becomes a tree: one Captain and the workers it spawns." *(draft)*.
- **Empty filter:** the same block with the search icon, h2 "No trees match these filters" and a "Clear filters" secondary button *(draft)*.
- **Error:** `Banner tone="error"` at the top of the card: "Couldn't load task trees." plus the server message, and "Retry". The toolbar stays usable.
- **Live:** rows on screen update in place from the org stream (B-38 §5). A tree that changes group moves on the next re-sort, not mid-scroll: a "3 trees updated · Refresh" chip appears at the top of the scroll when rows would move *(derived)*. Offline freezes the list (no fake progress), as in c.

**Role gating:**

| Element | Owner/admin | Member | Viewer |
|---|---|---|---|
| Trees listed | all projects | granted projects | granted projects |
| "New task" | shown | shown with a granted project | hidden |
| Row link to the live tree | yes | yes | yes (c applies its own gating) |
| Project filter options | all projects | granted projects | granted projects |
| "Connect Linear" in empty state | shown if not connected | hidden | hidden |

No row-level actions in this pass. Pause and Stop stay on the live tree, where the reader can see what they would stop.

**Data:**

| Need | Today | Gap |
|---|---|---|
| Tree rows | `Store` has `getTask` and `listChildTasks` only; there is no list of root tasks. Web `ProjectSummary.latestTree` gives one key per project | **needs** `GET /api/orgs/:org/trees?status=&project=&by=&q=&sort=&cursor=` → `{ items: TreeSummary[], nextCursor, counts: { all, active, finished, needsYou } }` and a `Store.listRootTasks({ orgId, projectIds, status, cursor })` |
| `TreeSummary` | — | `{ treeKey, rootTaskId, project, title, source: { kind: "linear"\|"github"\|"dashboard", key? }, captainHarness, status, statusLabel, nodeCounts: Record<status, number>, depth, pr?: { number, state, criteriaMet, criteriaTotal }[], usage: Usage, startedBy, startedAt, updatedAt, lastError? }` |
| Started/updated times | core `Task` has no `createdAt` or `updatedAt` | **needs** both on `Task` (or derive from the first and last task event) |
| Status label | c's `statusLabel` mapping | add "Needs approval" for a tree waiting on a person's merge or approval |
| Fixtures | one tree (LIN-142) in `fixtures/acme.ts`; every project's `latestTree` is LIN-142 | **fixture** the nine rows in the mockup (plus 22 finished rows to make "31"), across all four projects. Keep LIN-142 identical to c's fixture |

---

## 3b. Live tree row anchors (c · `/o/:org/p/:project/trees/:treeKey`)

This fixes the known bug filed under B-38 in the [backlog](../backlog.md#b-38--dashboard-screens): the task page links to its own row in the tree, but the tree renders no element with that id, so the link does nothing. The live tree's look is unchanged; this only says how a row is found and shown.

- **Row id.** Each `TaskTreeTable` row (`role="row"`) gets `id="task-<taskId>"`, from the task id, which is stable for the life of the tree. Never use the row index or the title. Escape the id with `encodeURIComponent` so a UUID or any other id stays a valid fragment. Fixture ids already start with `task-` (`task-api`), so the fixture row is `task-task-api`. That is fine: the prefix is the rule, not the fixture.
- **Link in.** Task detail's tree link (the parent title in the meta line, `TaskDetail.tsx`) changes from `…/trees/:treeKey#<taskId>` to `…/trees/:treeKey#task-<taskId>`. Keep reading the bare `#<taskId>` form too, so links already shared still land.
- **On load, and when the hash changes:**
  1. Find the task in the tree data, not in the DOM, because a collapsed branch has no rendered rows.
  2. Expand every ancestor of that row, so it renders.
  3. Scroll it into view with `scrollIntoView({ block: "start" })`, after the expand has rendered. The row has `scroll-margin-top` equal to whatever sticks at the top of the scroll container above the rows (a sticky table header row is 36), plus `space-4`, so the row is never hidden under it. With `prefers-reduced-motion: reduce` the scroll is instant; otherwise it may be smooth.
  4. Give it the existing selected state: `bg-selected` + 2px `accent` left bar and `aria-selected="true"` (B-38 §3 c). No new highlight or flash.
  5. Move focus to it through the treegrid's roving tabindex: that row becomes the one `tabIndex={0}` row and gets `focus({ preventScroll: true })`, so ↑/↓ continue from there and the scroll from step 3 is kept.
- **Unknown id.** A hash that names no task in this tree, or one the reader can't see, opens the tree at the top with nothing selected and no message. It never says whether the task exists.
- **Live updates.** A row that appears later through the event stream does not steal focus or scroll. The anchor applies once per navigation.

---

## 4. h · Evidence (`/o/:org/evidence`) — h-evidence

**Purpose.** One place to see what proves what: every screenshot, recording and test log, grouped by the pull request it supports, with the criteria it meets. Reviewers use it before approving a merge; the overview's "evidence 3/3 criteria" and the task detail's evidence card both link here.

**Header:**

- h1 "Evidence", caption "Screenshots, recordings and test logs that workers attach to prove acceptance criteria, grouped by pull request." *(draft)*.
- Right, the scope controls for the whole page: "Project: All" (secondary, chevron) and the filter input "Filter by label, task or PR" (240 wide, 32 high, `bg-inset`, `radius-md`, search icon). They sit in the header so the gallery toolbar fits on one row at 1440.

**Body grid:** `1fr 400px`, `space-5` gap (task detail's grid).

**Gallery card** (left, scrolls inside). Toolbar, styled as on g, **one row at ≥1280**:

- `Segmented` (label "Kind"): "All 13" · "Screenshots 4" · "Recordings 2" · "Test logs 5" · "Other 2". Other = coverage, trace and HAR.
- 1px divider, then the chips "Unmet criteria 2" (`status-waiting` dot; counts groups) and "Stale 1" (`status-cancelled` dot).
- Nothing else goes in this row: at 1440 it takes about 600 of the card's 708 inner width. A new control here goes in the page header instead.

Groups (`role="list"`, each group a `listitem` section, `border-subtle` between):

- **Group header** (`space-3 space-4` padding, `text-body-sm`): PR icon, number in `text-mono-sm`, title 500 (ellipsis), PR status pill, then right-aligned caption "rakuen · LIN-142 · on a41c9e2" (sha in mono) and the criteria count "2 of 3 criteria" (`status-waiting` short / `status-succeeded` met). The number and title link to the PR on GitHub (external icon on hover) *(derived)*.
- Evidence with no PR yet goes in a last group "No pull request yet" (branch icon), with the tree key in the caption.
- Order: groups with unmet criteria first, then by newest evidence *(draft rule)*.
- **Thumbs:** a 4-up grid (`space-3` gap, `space-3 space-4 space-4` padding), each 16:10 at `radius-md` with a `border-default` ring, label row under it (`text-caption`): kind icon, label (ellipsis), and on the right the criteria it proves in `text-mono-sm` `fg-tertiary` ("AC1", "AC1 AC2", "none").
  - Screenshot: the image (`object-fit: cover`, top-aligned).
  - Recording: the poster frame, play disc (scrim, 32) and duration chip "0:42" bottom right, as task detail.
  - Test log: a `bg-inset` tile with the terminal icon top left and, bottom-aligned in mono: the result line in `text-mono` ("4 passed" `status-succeeded`, or "2 failed" `status-failed`), the other counts ("1 pending · 0 failed"), and the file name.
  - Other (coverage, trace, HAR): the same tile with the file icon, the headline value ("87.4%", "trace.zip") and a one-line description ("lines · auth/totp", "Playwright trace · 3.1 MB"). Decided 12 Dec: simple file tiles only. Selecting one shows the facts and "Open full size" downloads the file through a signed link. A trace or HAR viewer is a later backlog item, not part of B-52.
  - **Stale:** evidence whose commit is not the PR head. The thumb drops to 60% opacity and carries a `status-cancelled` "Stale" pill top right; the tile's second line says "9f1c0d2 · 2 behind" *(draft)* on one line, ellipsized if it still doesn't fit, with the full "Captured on 9f1c0d2, 2 commits behind the pull request head" in its `title`. The tile is 142 wide at 1440, so the longer wording wrapped.
  - **Selected:** 2px `accent` ring (`box-shadow`, no layout shift); `aria-selected="true"`.

**Detail panel** (right card, `aside` labelled "Selected evidence"):

- Head: kind icon, label as h3, a "Stale" pill when the item is stale, then two ghost icon-only buttons: delete (trash icon, `danger` tone, `aria-label="Delete evidence"`, owners and admins only, see below) and close (`aria-label="Close"`), which clears `item`.
- Preview: the item at 16:10 inside `space-4` padding. Recording: an inline player with controls. Test log: the log tail in a `bg-inset` mono block (max 12 lines, "Open full log" link) *(derived; only the screenshot is drawn)*.
- Facts (`dl`, 88px label column, `text-caption` labels, `text-body-sm` values):
  - "Kind": "Screenshot" + "1440 × 900 · PNG" in mono.
  - "Task": link to task detail + short harness badge.
  - "Tree": link "LIN-142 · Add two-factor sign-in".
  - "Pull request": "#49" + status pill.
  - "Commit": "a41c9e2" + caption "PR head" (`status-succeeded`), or "2 commits behind" (`status-waiting`).
  - "Captured": "22 min ago" + "by the worker" *(draft)*.
  - "sha256": first 8 and last 4 characters in mono + a copy button (`aria-label="Copy sha256"`), full value in `title`.
- "Proves" (`micro` label) then one claim row per criterion, the task detail claim grid: "AC2", "Wrong code shows attempts left", check icon. A pending claim uses the clock icon and `status-waiting`.
- Footer: "Open full size" (primary, maximize icon), "Copy link" (secondary, copy icon), "Open task" (secondary, external icon); caption "Links are signed and stop working after 15 minutes." *(draft; the 15 minutes is the artifact store's signed-URL lifetime, to be confirmed in B-33)*.
- For a screenshot or recording, "Open full size" opens a lightbox (`role="dialog"`, Esc closes, ←/→ step through the group) *(derived)*.

**Stale item and "Request re-capture"** (decided 12 Dec, §8; drawn at `?panel=stale`):

- Under the head, a `Banner tone="warn"` (alert icon): "This ran on 9f1c0d2, 2 commits behind the pull request. It may no longer prove AC3." *(draft)*, with a secondary sm button "Request re-capture" (refresh icon) under the text.
- The "Commit" fact shows "2 commits behind" in `status-waiting`, and the claim row uses the clock icon, because a stale item no longer counts toward "n of m criteria".
- Pressing it calls `POST /api/evidence/:id/recapture`. If the task's worker is still running, yardd sends it a message to capture the same claim again on the PR head. If the task has finished, yardd starts a short follow-up task in the same tree to do that *(derived; the eng lead owns how)*. The button then reads "Re-capture requested" (disabled) with the caption "Requested by you just now" *(draft)*. A second request for the same item while one is pending is refused by the server.
- When the new item lands, it joins the group as usual and the stale one stays, still marked stale, until someone deletes it.
- Owners, admins and members see it. Viewers don't (hidden), since it starts work.

**Delete** (decided 12 Dec, §8; drawn at `?delete=1`):

- Owners and admins only. For members and viewers the trash button is **hidden**, not disabled. The server enforces it.
- The button opens a confirmation, centred over a `scrim`: `role="alertdialog"`, `aria-modal="true"`, 420 wide, `bg-raised`, `radius-lg`, `shadow-md`.
  - Title (h3): "Delete this evidence?"
  - The item: kind icon, label, and "#49 · AC2" in mono, in a `bg-inset` row.
  - Body: "The file is removed from storage and links to it stop working. PR #49 will show AC2 as unproven until a worker captures it again. This can't be undone. The audit log keeps who deleted it, when, and why." *(draft)*
  - An optional reason field, placeholder "Reason (optional), for example: shows a secret" *(draft)*.
  - "Cancel" (secondary, gets focus first) and "Delete evidence" (`danger`, trash icon).
- On confirm: `DELETE /api/evidence/:id` with `{ reason? }`. The thumb leaves the grid, the panel clears `item`, the group's criteria count updates, and a toast says "Evidence deleted" *(draft)*. There is no undo, because the file is gone.
- Esc or Cancel closes the dialog and returns focus to the trash button.

**Breakpoints:**

- ≥1280: as drawn.
- 1024–1279 *(derived)*: rail shell; grid `1fr 340px`; thumbs 3-up. This is the one width where the gallery toolbar may wrap: the chips drop to a second row under the segmented control. The header keeps Project and the filter; below about 1120 the filter shrinks to 180.
- <1024 *(derived)*: one column, thumbs 2-up. Selecting a thumb opens the detail as its own view with a "Back to evidence" ghost button at the top; `item` stays in the URL so Back works. The kind segmented scrolls sideways; Project, the filter and the two chips move into a "Filters" sheet (filter icon button, 32×32, `aria-label="Filters"`), as on g.

**States:**

- **Loading:** toolbar with "—" counts; two skeleton groups, each a header bar and four 16:10 `bg-raised` tiles. The detail panel shows "Select a screenshot, recording or log to see what it proves." *(draft)* in `fg-tertiary`.
- **No selection:** the same empty detail text.
- **Empty org** (`?step=empty`): the gallery card takes the full width with a centred block: camera tile, h2 "No evidence yet", body "When a worker proves an acceptance criterion, its screenshots, recordings and test logs land here, grouped by pull request. Start a task and its evidence shows up as the work runs." *(draft)*, "Go to task trees" (secondary). No detail panel.
- **Empty filter:** "Nothing matches these filters" + "Clear filters" *(draft)*.
- **Error:** banner in the gallery card, "Couldn't load evidence." + "Retry". A failed blob load shows the tile in `bg-inset` with the image icon and "Preview unavailable" *(draft)*; the facts still render.
- **Live:** new evidence for a group on screen fades in at the end of its grid (`duration-base`, `ease-enter`); counts update in place.

**Role gating:**

| Element | Owner/admin | Member | Viewer |
|---|---|---|---|
| Evidence listed | all projects | granted projects | granted projects |
| Preview, facts, "Open full size" | yes | yes | yes |
| "Copy link" (signed URL) | yes | yes | yes (decided 12 Dec, §8) |
| "Open task" | yes | yes | yes (d applies its own gating) |
| "Request re-capture" (stale items) | yes | yes | hidden |
| Delete (trash button and confirmation) | yes | hidden | hidden |

A signed URL is issued per request by yardd, for one reader; it is never stored in the page's data or the `item` param. A viewer may copy one; it still stops working after 15 minutes.

**Data:**

| Need | Today | Gap |
|---|---|---|
| Evidence across tasks | `Store.listEvidence(taskId)` only; yardd has no org or project listing | **needs** `GET /api/orgs/:org/evidence?kind=&project=&pr=&task=&unmet=&stale=&q=&cursor=` → `{ groups: EvidenceGroup[], counts: { all, screenshot, recording, testLog, other, unmetGroups, stale }, nextCursor }` and `Store.listEvidence({ orgId, projectIds, … })` |
| `EvidenceGroup` | — | `{ pr?: { number, title, state, headSha, url }, project, treeKey, criteriaMet, criteriaTotal, items: EvidenceSummary[] }` |
| `EvidenceSummary` | core `Evidence` has `id, taskId, commitSha, kind, label, uri, sha256, createdBy, claims[]`; web `EvidenceItem` has `id, kind, label, duration?, passed?, failed?, stale?` | add `createdAt` (core has none), `stale` (commit ≠ PR head, computed server-side), `thumbUrl` (signed, short-lived), test-log `passed/failed/pending` and file name, recording `durationSec`, screenshot `width/height`, other-kind `headline` + `detail` |
| PR link per evidence | none on `Evidence`; the PR comes from the task's branch (B-20, B-36) | yardd joins task → PR; **fixture** until B-36 |
| Signed link | `ArtifactStore.signedUrl` (B-33) | `POST /api/evidence/:id/link` → `{ url, expiresAt }`, called on "Copy link" and "Open full size", gated by project grant |
| Re-capture | none | `POST /api/evidence/:id/recapture` (owner, admin, member; project grant) → `{ requestedAt, requestedBy }`; `EvidenceSummary.recapture?: { requestedAt, requestedBy }` so the button shows "Re-capture requested" after a reload |
| Delete | none | `DELETE /api/evidence/:id` with `{ reason? }`, owner or admin only. Removes the blob from the artifact store and keeps the row as a tombstone (`deletedAt`, `deletedBy`, `reason`) that the listing leaves out, plus an `evidence.deleted` audit event |
| Kinds | core `EvidenceKind` = screenshot, recording, test-log, coverage, trace, har; web adds `desktop` | the "desktop" live tile stays task-detail only and is never listed here |
| Fixtures | evidence exists only for "Web: 2FA screens" (desktop, shot_31, shot_32, rec_7, log_12) | **fixture** the 13 items in the mockup: keep the existing ids, add trace_4, PR #45's three, PR #48's three (one stale), and LIN-139's two |

---

## 5. Live transport

Both screens read the org stream that B-38 §5 already asks for (overview). Add event types:

- `tree.summary` (a `TreeSummary` patch) for g.
- `evidence.created` and `evidence.stale` (when a PR head moves) for h.

Same rules as B-38: dedupe by `seq`, no per-tree EventSources, freeze on Offline.

---

## 6. Accessibility

On top of B-38 §6:

- **Focus order, g:** header "New task" → segmented → chip → Project → Started by → filter → sort → grid → footer "Load more".
- **Grid, g:** `role="grid"` with roving tabindex on rows. ↑/↓ move rows, Home/End first/last, Enter opens the live tree. Group rows are `role="row"` with one `rowheader` cell and are skipped by ↑/↓. The Nodes bar is `role="img"` with the counts as its name. The row's accessible name is "LIN-142, Add two-factor sign-in, Needs input, rakuen, updated 1 minute ago".
- **Focus order, h:** header (Project → filter) → kind segmented → chips → first group's thumbs (one tab stop per group; arrows move inside the grid) → next group → detail panel (delete → close → "Request re-capture" → links → copy → footer buttons).
- **Thumbs, h:** each thumb is a `button` named "totp-error-state, screenshot, proves AC2, stale" (stale only when it is). ←/→/↑/↓ move within a group's grid, Enter or Space selects, and selection moves focus to nothing (the panel updates; `aria-live="polite"` on the panel head announces the new label).
- **Images:** screenshots get `alt` = label + "screenshot of" the task title; recordings get a text alternative from the label and duration. Test-log tiles are text already.
- **Status is never colour-only:** "Stale" carries its word; criteria counts are words ("2 of 3 criteria"); the selected ring is paired with `aria-selected`.
- **Contrast:** the stale thumb's 60% opacity applies to the image only, never to its label or pill.
- **Delete confirmation, h:** `role="alertdialog"`, `aria-modal="true"`, labelled by its title and described by its body. Focus goes to "Cancel" first and stays inside the dialog; Esc cancels; focus returns to the trash button.
- **Re-capture, h:** after the press the button is disabled and its new name ("Re-capture requested") is announced through the panel head's `aria-live="polite"`.
- Chips are toggle buttons (`aria-pressed`). Segmented controls follow wave 1 (`fieldset` + `legend`, `aria-pressed`).

---

## 7. Build order (suggested) and mockup build

1. Routes and nav targets (§1), with g and h on fixtures.
2. g · Task trees, table and states.
3. h · Evidence, gallery, detail panel and states.
4. yardd endpoints (§3, §4 data tables) and swap the fixtures out behind `DashboardData`.
5. Live tree row anchors (§3b). Small and separate, so it can ship before the rest.

Each PR carries dark and light screenshots at 1440, 1100 and 390 as evidence and updates `docs/areas/web.md`.

**Mockup build.** The pass 5 build script was not in the repo, so this pass adds `docs/design/src/build.py` and `src/icons.py`. They expand the source macros (`{{SIDEBAR:key}}`, `{{TOPBAR:a|b}}`, `{{ICON:name}}`, `{{H:}}`/`{{HC:}}`/`{{HL:}}` harness, `{{U:tokens|usd|api|sub}}` usage) and inline `tokens.css` and `components.css`. Rebuilding `src/screens/tree.html` with it reproduces the committed `tree.html` byte for byte (apart from the two new nav links). The sidebar and rail links in every built mockup now point Task trees and the project items at `trees.html`, and Evidence at `evidence.html`.

---

## 8. Choices for Simon (product scope)

Nothing is open.

Decided by Simon, 12 Dec 2026 ("Go with design's picks"), applied to the mockups and this handoff:

1. **Viewers and signed links.** Viewers can copy a signed link. It lets the file leave Rakuen for 15 minutes.
2. **Re-capture.** A stale item offers "Request re-capture" (§4, stale item). Viewers don't see it.
3. **Delete.** Owners and admins can delete evidence, after a confirmation, with an audit event (§4, delete). Members and viewers don't see the button.

Decided in design review, 12 Dec (applied to the mockups and this handoff):

- Sidebar project links go to that project's list of trees, `/o/:org/p/:project/trees`, not its latest tree.
- Task trees shows all trees, grouped, with Finished collapsed by default.
- Evidence has no "Saved views" button.
- No cross-org list: both screens are per org.
- Coverage, trace and HAR are simple file tiles. A viewer for trace and HAR is a later backlog item.

---

## 9. Draft copy (new in this pass)

| Where | Copy |
|---|---|
| g header caption | "7 running across 4 projects · 2 need you · 31 in the last 30 days" |
| g empty caption | "Every issue you hand Rakuen becomes a tree: one Captain and the workers it spawns." |
| g empty | "No task trees yet" / "Hand Rakuen an issue from Linear or GitHub, or start a task here. The Captain splits it into workers, and the tree shows up on this page while it runs." / "New task" / "Connect Linear" |
| g group rows | "Needs you", "In progress", "Finished", "Done, failed and cancelled trees. Last one 4 h ago." |
| g status | "Needs approval" |
| g filters | "Project: All", "Started by: Anyone", "Me", "Filter by title or key", "Last activity", "Started", "Usage" |
| g empty filter | "No trees match these filters" / "Clear filters" |
| g PR cell | "No pull request yet", "No pull request", "2 of 3 criteria" |
| g footer | "Nodes: count · depth.", "Showing 7 of 31", "Load more" |
| g error | "Couldn't load task trees." |
| g live | "3 trees updated · Refresh" |
| h header | "Screenshots, recordings and test logs that workers attach to prove acceptance criteria, grouped by pull request." |
| h filters | "All", "Screenshots", "Recordings", "Test logs", "Other", "Unmet criteria", "Stale", "Filter by label, task or PR" |
| h groups | "No pull request yet", "on a41c9e2" |
| h stale | "Stale", "9f1c0d2 · 2 behind", "Captured on 9f1c0d2, 2 commits behind the pull request head" |
| h detail | "Kind", "Task", "Tree", "Pull request", "Commit", "PR head", "2 commits behind", "Captured", "by the worker", "sha256", "Proves", "Open full size", "Copy link", "Open task", "Links are signed and stop working after 15 minutes." |
| h no selection | "Select a screenshot, recording or log to see what it proves." |
| h empty | "No evidence yet" / "When a worker proves an acceptance criterion, its screenshots, recordings and test logs land here, grouped by pull request. Start a task and its evidence shows up as the work runs." / "Go to task trees" |
| h empty filter | "Nothing matches these filters" |
| h stale detail | "This ran on 9f1c0d2, 2 commits behind the pull request. It may no longer prove AC3.", "Request re-capture", "Re-capture requested", "Requested by you just now" |
| h delete | "Delete evidence", "Delete this evidence?", "The file is removed from storage and links to it stop working. PR #49 will show AC2 as unproven until a worker captures it again. This can't be undone. The audit log keeps who deleted it, when, and why.", "Reason (optional), for example: shows a secret", "Cancel", "Evidence deleted" |
| h errors | "Couldn't load evidence.", "Preview unavailable", "That evidence isn't available to you." |
| Task detail | "See all" on the Evidence card |
