import { useEffect, useState } from "react";
import { type YardActor, yardJson } from "./api";

interface QueueNote {
  id: string;
  author: string;
  source: string;
  body: string;
  triggers: { id: string; reason: string }[];
  status: string;
}

/** Owner and admin review queue. Members receive 403 from the API. */
export function ReviewQueue({ actor }: { actor: YardActor }) {
  const [notes, setNotes] = useState<QueueNote[]>([]);
  const [error, setError] = useState("");
  const [reason, setReason] = useState("inaccurate");

  async function load() {
    try {
      const body = await yardJson<{ notes: QueueNote[] }>(actor, "/api/memory/review");
      setNotes(body.notes);
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "review unavailable");
    }
  }

  useEffect(() => {
    let stopped = false;
    void yardJson<{ notes: QueueNote[] }>(actor, "/api/memory/review")
      .then((body) => {
        if (!stopped) {
          setNotes(body.notes);
          setError("");
        }
      })
      .catch((cause: unknown) => {
        if (!stopped) setError(cause instanceof Error ? cause.message : "review unavailable");
      });
    return () => {
      stopped = true;
    };
  }, [actor]);

  async function decide(id: string, decision: "approve" | "reject") {
    await yardJson(actor, `/api/memory/review/${id}/${decision}`, {
      method: "POST",
      body: JSON.stringify({ reason, resolution: "keep_both" }),
    });
    await load();
  }

  return (
    <section className="mx-auto flex w-full max-w-3xl flex-col gap-4 p-6">
      <header>
        <h1 className="text-h1">Memory review</h1>
        <p className="text-caption text-fg-tertiary">Pending notes stay hidden from yard-mcp.</p>
      </header>
      {error ? <p className="text-caption text-status-failed">{error}</p> : null}
      {notes.length === 0 && !error ? (
        <p className="text-body text-fg-secondary">Nothing to review.</p>
      ) : null}
      {notes.map((note) => (
        <article
          key={note.id}
          className="flex flex-col gap-2 rounded-lg border border-border-subtle bg-bg-surface p-4"
        >
          <p className="text-caption text-fg-tertiary">
            {note.author} · {note.source} · Needs review
          </p>
          <p className="text-body">{note.body}</p>
          <div className="flex flex-wrap gap-2">
            {note.triggers.map((trigger) => (
              <span
                key={trigger.id}
                className="rounded-full bg-bg-overlay px-2 py-0-5 text-micro text-status-waiting"
              >
                {trigger.reason}
              </span>
            ))}
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              className="rounded-sm bg-accent px-3 py-1-5 text-body-sm text-accent-fg"
              onClick={() => void decide(note.id, "approve")}
            >
              Approve
            </button>
            <button
              type="button"
              className="rounded-sm bg-bg-overlay px-3 py-1-5 text-body-sm"
              onClick={() => void decide(note.id, "reject")}
            >
              Reject
            </button>
            <input
              className="rounded-sm border border-border-default bg-bg-inset px-2 text-caption"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
          </div>
        </article>
      ))}
    </section>
  );
}
