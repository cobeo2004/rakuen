# Memory API

This is the intended memory and terminal-recording policy. `packages/memory` is still `UnimplementedMemory`. yard-mcp lists `memory.*` and returns not-implemented. Nothing here is enforced in code yet.

Related work: live terminal [B-45](https://github.com/cobeo2004/rakuen/issues/46) and session recording [B-47](https://github.com/cobeo2004/rakuen/issues/48).

## Note record

A memory note carries:

| Field             | Values                                                     |
| ----------------- | ---------------------------------------------------------- |
| `status`          | `active`, `pending_review`, or `rejected`                  |
| `source`          | `agent`, `terminal`, or `user`                             |
| `author`          | Who wrote it                                               |
| `taskId`          | The task it came from, when it has one                     |
| classifier result | Why it was approved or held, including the rule that fired |

## Who is auto-approved

Notes from members are `active` by default. A classifier moves a note to `pending_review` when it may:

- contain secrets or PII
- conflict with or overwrite existing memory
- set an org-wide or project-wide rule
- give security, auth, or permission guidance
- be low-confidence or oversized

## Review

Pending notes are invisible to yard-mcp reads until an owner or admin accepts them. Reject sets `rejected`. Accept and reject are audit-logged (who, when, and the note). Agents cannot accept their own notes through yard-mcp.

## Terminal recording

Task owners can pause terminal recording on their task. Pause and resume are task events. Secret masking still runs whenever recording is on. A paused task does not store new terminal input or output until recording resumes. Snippets saved as notes from a recording use `source=terminal` and go through the same classifier.
