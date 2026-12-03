import type { TaskEvent } from "@rakuen/core";

export interface ChatMessageView {
  id: string;
  seq: number;
  speaker: "user" | "captain" | "worker";
  author: string;
  harness: string | null;
  targetTitle: string | null;
  text: string;
  turn: number | null;
  queued: boolean;
  reason: string | null;
  deliveryLabel: string;
}

export function harnessLabel(id: string): string {
  switch (id) {
    case "claude-code":
      return "Claude Code";
    case "codex":
      return "Codex";
    case "cursor":
      return "Cursor CLI";
    case "gemini":
      return "Gemini CLI";
    case "opencode":
      return "OpenCode";
    default:
      return id;
  }
}

export function formatSeq(seq: number): string {
  return seq.toLocaleString("en-US");
}

function readString(payload: Readonly<Record<string, unknown>>, key: string): string | null {
  const value = payload[key];
  return typeof value === "string" && value.length > 0 ? value : null;
}

function readTurn(payload: Readonly<Record<string, unknown>>): number | null {
  const value = payload.turn;
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function deliveryLabel(input: {
  speaker: ChatMessageView["speaker"];
  queued: boolean;
  turn: number | null;
  seq: number;
  reason: string | null;
}): string {
  const seq = formatSeq(input.seq);
  if (input.queued) {
    const turn = input.turn === null ? "the next turn" : `turn ${input.turn}`;
    const why = input.reason ? ` · ${input.reason}` : "";
    return `Queued for ${turn}${why}`;
  }
  if (input.speaker === "user" && input.turn !== null) {
    return `Delivered at turn ${input.turn} · seq ${seq}`;
  }
  if (input.turn !== null) return `turn ${input.turn} · seq ${seq}`;
  return `seq ${seq}`;
}

/**
 * Pane rows from the task log. `chat.message` is a person or the captain.
 * `turn.delta` is the worker's reply. Other event types stay in the log only.
 */
export function projectChat(
  events: readonly TaskEvent[],
  task: { title: string; harness: string },
): ChatMessageView[] {
  const views: ChatMessageView[] = [];
  for (const event of events) {
    if (event.type === "chat.message") {
      const speakerRaw = readString(event.payload, "speaker");
      const speaker =
        speakerRaw === "user" || speakerRaw === "captain" || speakerRaw === "worker"
          ? speakerRaw
          : "worker";
      const text = readString(event.payload, "text");
      if (!text) continue;
      const queued = event.payload.delivery === "queued";
      const turn = readTurn(event.payload);
      const reason = readString(event.payload, "reason");
      views.push({
        id: event.id,
        seq: event.seq,
        speaker,
        author: readString(event.payload, "actorName") ?? (speaker === "user" ? "You" : task.title),
        harness: readString(event.payload, "harness"),
        targetTitle: readString(event.payload, "targetTitle"),
        text,
        turn,
        queued,
        reason,
        deliveryLabel: deliveryLabel({ speaker, queued, turn, seq: event.seq, reason }),
      });
      continue;
    }
    if (event.type === "turn.delta") {
      const text = readString(event.payload, "text");
      if (!text) continue;
      const turn = readTurn(event.payload);
      views.push({
        id: event.id,
        seq: event.seq,
        speaker: "worker",
        author: task.title,
        harness: task.harness,
        targetTitle: null,
        text,
        turn,
        queued: false,
        reason: null,
        deliveryLabel: deliveryLabel({
          speaker: "worker",
          queued: false,
          turn,
          seq: event.seq,
          reason: null,
        }),
      });
      continue;
    }
    if (event.type === "turn.failed") {
      const reason = readString(event.payload, "reason") ?? "error";
      const turn = readTurn(event.payload);
      views.push({
        id: event.id,
        seq: event.seq,
        speaker: "worker",
        author: task.title,
        harness: task.harness,
        targetTitle: null,
        text: `Turn failed (${reason}).`,
        turn,
        queued: false,
        reason: null,
        deliveryLabel: deliveryLabel({
          speaker: "worker",
          queued: false,
          turn,
          seq: event.seq,
          reason: null,
        }),
      });
    }
  }
  return views;
}
