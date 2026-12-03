import { useEffect, useState } from "react";
import { type YardActor, yardJson } from "./api";

interface Snapshot {
  paused: boolean;
  pausedBy?: string;
  requestedBy?: string;
  elapsedMs: number;
  countdownMsRemaining: number | null;
  request?: { id: string; by: string; reason?: string; expiresInMs: number; status: string };
  gaps: { start: number; by: string; ms: number | null }[];
}

function clock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

/** Header pill, pause request, and the gap timeline. The layout mounts this above the terminal. */
export function RecordingBar({ actor, taskId }: { actor: YardActor; taskId: string }) {
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const operate = actor.role === "owner" || actor.role === "admin";

  useEffect(() => {
    let stopped = false;
    const load = () => {
      void yardJson<Snapshot>(actor, `/api/recording/${taskId}`)
        .then((next) => {
          if (!stopped) setSnap(next);
        })
        .catch((cause: unknown) => {
          if (!stopped) setError(cause instanceof Error ? cause.message : "recording unavailable");
        });
    };
    load();
    const timer = window.setInterval(load, 1000);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [actor, taskId]);

  async function post(action: string, body?: unknown) {
    setError("");
    try {
      await yardJson(actor, `/api/recording/${taskId}/${action}`, {
        method: "POST",
        body: JSON.stringify(body ?? {}),
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "request failed");
    }
  }

  const paused = snap?.paused === true;
  return (
    <section className="flex flex-col gap-2 rounded-lg border border-border-subtle bg-bg-surface p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span
          className="rounded-full px-2 py-0-5 text-micro"
          style={{
            color: paused ? "var(--status-waiting)" : "var(--status-failed)",
            background: paused
              ? "color-mix(in srgb, var(--status-waiting) 10%, transparent)"
              : "color-mix(in srgb, var(--status-failed) 14%, transparent)",
          }}
        >
          {paused
            ? `Recording paused · by ${snap?.pausedBy ?? "unknown"}${snap?.requestedBy ? ` at ${snap.requestedBy}'s request` : ""} · ${clock(snap?.elapsedMs ?? 0)}`
            : "REC · terminal + desktop"}
        </span>
        {operate && !paused ? (
          <button
            type="button"
            className="rounded-sm bg-bg-overlay px-2 py-1 text-caption"
            onClick={() => void post("pause")}
          >
            Pause
          </button>
        ) : null}
        {operate && paused ? (
          <>
            <button
              type="button"
              className="rounded-sm bg-bg-overlay px-2 py-1 text-caption"
              onClick={() => void post("resume")}
            >
              Resume recording
            </button>
            <button
              type="button"
              className="rounded-sm bg-bg-overlay px-2 py-1 text-caption"
              onClick={() => void post("extend")}
            >
              Extend 15 min
            </button>
          </>
        ) : null}
        {actor.role === "member" && !paused ? (
          <form
            className="flex gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              void post("request", { reason });
            }}
          >
            <input
              className="rounded-sm border border-border-default bg-bg-inset px-2 py-1 text-caption"
              placeholder="Reason (optional)"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
            <button type="submit" className="rounded-sm bg-bg-overlay px-2 py-1 text-caption">
              Request pause
            </button>
          </form>
        ) : null}
        {operate && snap?.request?.status === "pending" ? (
          <>
            <button
              type="button"
              className="rounded-sm bg-accent px-2 py-1 text-caption text-accent-fg"
              onClick={() =>
                void post("decide", { requestId: snap.request?.id, decision: "approve" })
              }
            >
              Approve pause
            </button>
            <button
              type="button"
              className="rounded-sm bg-bg-overlay px-2 py-1 text-caption"
              onClick={() =>
                void post("decide", { requestId: snap.request?.id, decision: "decline" })
              }
            >
              Decline
            </button>
          </>
        ) : null}
      </div>
      {snap?.countdownMsRemaining !== null && snap?.countdownMsRemaining !== undefined ? (
        <p className="text-caption text-status-waiting">
          Auto-resume in {clock(snap.countdownMsRemaining)}.
        </p>
      ) : null}
      {snap?.request?.status === "pending" ? (
        <p className="text-caption text-status-waiting">
          Pause requested by {snap.request.by}. Recording continues until an owner or admin
          approves. Expires in {clock(snap.request.expiresInMs)}.
        </p>
      ) : null}
      <div className="flex h-3 overflow-hidden rounded-full bg-bg-inset">
        {(snap?.gaps.length ?? 0) === 0 ? <div className="h-full flex-1 bg-fg-tertiary" /> : null}
        {snap?.gaps.map((gap) => (
          <div
            key={`${gap.by}-${gap.start}`}
            className="h-full flex-1"
            title={`gap ${gap.ms === null ? "open" : clock(gap.ms)} · ${gap.by}`}
            style={{
              background:
                "repeating-linear-gradient(135deg, var(--status-waiting), var(--status-waiting) 4px, transparent 4px, transparent 8px)",
            }}
          />
        ))}
      </div>
      {error ? <p className="text-caption text-status-failed">{error}</p> : null}
    </section>
  );
}
