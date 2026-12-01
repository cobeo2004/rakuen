# Memory API

Implemented in `packages/memory` (`MemoryService`) and `packages/core` (`RecordingController`). yardd exposes both over `/api/memory` and `/api/recording`. yard-mcp reads go through `visibleToYardMcp`, which keeps only `active` notes.

Related work: live terminal [B-45](https://github.com/cobeo2004/rakuen/issues/46) and session recording [B-47](https://github.com/cobeo2004/rakuen/issues/48).

## Note record

A memory note carries:

| Field             | Values                                                     |
| ----------------- | ---------------------------------------------------------- |
| `status`          | `active`, `pending_review`, or `rejected`                  |
| `source`          | `agent`, `terminal`, `user`, or `chat`                     |
| `author`          | Who wrote it, plus `authorRole`                            |
| `taskId`          | The task it came from                                      |
| `scope`           | `subtree` (default) or `project`                           |
| classifier result | The triggers that fired, the confidence, and any redaction |

`packages/core` `Note.status` uses the same three values.

## Who is auto-approved

Notes from members and from agents are `active` unless a review trigger fires. Owners and admins save live directly. If a secret or personal-information trigger fires for them, they must confirm with `confirmSecret` first.

Triggers, with the org defaults:

- secrets: a high-entropy value that is not a known token pattern. Known patterns (`ghp_`, API-key assignments, bearer tokens) are redacted and do not queue the note. This check is always on.
- personal information: an email address or a phone number. Always on.
- a conflict with an existing `active` note (same body)
- an org- or project-wide rule: `scope=project`, or phrasing such as "always" or "everyone must"
- security, auth, or permission guidance
- confidence under **0.6**
- a note over **600** characters or a snippet over **40** lines

An org can change the numeric limits and can switch off every trigger except secrets and personal information. Those two stay on. The switches live on Org settings › Recording & memory.

## Review

Pending notes are invisible to yard-mcp reads until an owner or admin approves them. The author can still see their own pending and rejected notes. Reject sets `rejected` and stores the reason. Approve and reject are audit-logged (`memory.note.approved`, `memory.note.rejected`). The review queue is `GET /api/memory/review` and is owner or admin only.

## Terminal and desktop recording

Owners and admins can pause and resume terminal and desktop recording on any tree. Chat chunks are stored even while that pause is on. A pause drops terminal and desktop content until resume. Secret redaction still runs whenever a chunk is stored.

Members can request a pause on a tree they started, while the org setting is on (it is on by default). An owner or admin approves or declines. The first decision wins. A request expires after **2 minutes** (configurable). The requester can cancel it before that.

Forgotten pause, when auto-resume is on (the default):

- at **5 minutes**, a reminder for the person who paused
- at **15 minutes**, a Needs-you reminder for owners and admins
- at **30 minutes**, a **60 second** countdown, then `recording.auto_resumed`
- extend adds **15 minutes** and clears the countdown

When auto-resume is off, the 5- and 15-minute reminders still fire, and the 15-minute reminder repeats. Gaps are on `snapshot().gaps` and on the recording timeline in the web bar.

Every `recording.*` event is a task event and an audit entry. `settings.recording_memory.updated` is audit only. The events are `recording.paused`, `recording.resumed`, `recording.pause_reminder`, `recording.auto_resumed`, `recording.pause_extended`, `recording.pause_requested`, `recording.pause_request_approved`, `recording.pause_request_declined`, `recording.pause_request_cancelled`, and `recording.pause_request_expired`.

Desktop pixels are not captured yet. The same pause gate accepts `stream: "desktop"` chunks from whoever captures them. cua still has no `openPty`.
