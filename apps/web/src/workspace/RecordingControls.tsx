import { useEffect, useState } from "react";
import { yardJson } from "../recording/api";
import { workspaceActor } from "./api";
import { Icon } from "./icons";

interface RecordingSnapshot {
  paused: boolean;
  pausedBy?: string;
  requestedBy?: string;
  elapsedMs: number;
  countdownMsRemaining: number | null;
  request?: { id: string; by: string; reason?: string; expiresInMs: number; status: string };
}

function clock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

/**
 * Header pill and the pause banner. Actions go to the recording routes from #59.
 */
export function RecordingControls({
  taskId,
  canPause,
  canRequest,
}: {
  taskId: string;
  canPause: boolean;
  canRequest: boolean;
}) {
  const [snap, setSnap] = useState<RecordingSnapshot | null>(null);
  const [reason, setReason] = useState("");
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let stopped = false;
    const load = () => {
      const actor = workspaceActor();
      void yardJson<RecordingSnapshot>(actor, `/api/recording/${taskId}`)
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
  }, [taskId]);

  async function post(action: string, body?: unknown) {
    setError("");
    const actor = workspaceActor();
    const caller = canRequest ? { ...actor, startedBy: actor.startedBy ?? actor.userId } : actor;
    try {
      await yardJson(caller, `/api/recording/${taskId}/${action}`, {
        method: "POST",
        body: JSON.stringify(body ?? {}),
      });
      setSnap(await yardJson<RecordingSnapshot>(actor, `/api/recording/${taskId}`));
      setAsking(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "request failed");
    }
  }

  const paused = snap?.paused === true;
  const pending = snap?.request?.status === "pending" ? snap.request : undefined;
  return (
    <>
      <span
        className={paused ? "rec-pill paused" : "rec-pill"}
        title="Recording terminal and desktop as task evidence. Secrets are redacted before storage. Chat stays recorded."
      >
        {paused ? (
          <>
            <Icon name="pause" className="icon icon-sm" />
            <b>Recording paused</b>
            by {snap?.pausedBy ?? "unknown"}
            {snap?.requestedBy ? ` at ${snap.requestedBy}'s request` : ""}
            <span className="mono">{clock(snap?.elapsedMs ?? 0)}</span>
          </>
        ) : (
          <>
            <span className="rd" />
            <b>REC</b>
            terminal + desktop
            {canPause ? (
              <button
                type="button"
                className="pill-act"
                title="Pause recording"
                onClick={() => void post("pause")}
              >
                <Icon name="pause" className="icon icon-sm" />
              </button>
            ) : null}
          </>
        )}
      </span>
      {canPause && paused ? (
        <button type="button" className="btn sm" onClick={() => void post("resume")}>
          Resume recording
        </button>
      ) : null}
      {canRequest && !paused && !pending ? (
        asking ? (
          <form
            className="row2"
            onSubmit={(event) => {
              event.preventDefault();
              void post("request", { reason });
            }}
          >
            <input
              className="reason"
              value={reason}
              placeholder="Reason (optional)"
              aria-label="Pause request reason"
              onChange={(event) => setReason(event.target.value)}
            />
            <button type="submit" className="btn sm">
              Send request
            </button>
          </form>
        ) : (
          <button type="button" className="btn sm" onClick={() => setAsking(true)}>
            Request pause
          </button>
        )
      ) : null}
      {canPause && pending ? (
        <>
          <button
            type="button"
            className="btn sm primary"
            onClick={() => void post("decide", { requestId: pending.id, decision: "approve" })}
          >
            Approve pause
          </button>
          <button
            type="button"
            className="btn sm"
            onClick={() => void post("decide", { requestId: pending.id, decision: "decline" })}
          >
            Decline
          </button>
        </>
      ) : null}
      {pending ? (
        <p className="banner pause" role="status">
          Pause requested by {pending.by}. Recording continues until an owner or admin approves.
          Expires in {clock(pending.expiresInMs)}.{pending.reason ? ` ${pending.reason}` : ""}
        </p>
      ) : null}
      {paused ? (
        <p className="banner pause" role="status">
          Paused by {snap?.pausedBy ?? "unknown"}. Terminal and desktop from here are not saved.
          Watchers still see them live.
          {snap?.countdownMsRemaining != null
            ? ` Auto-resume in ${clock(snap.countdownMsRemaining)}.`
            : ""}
        </p>
      ) : null}
      {error ? (
        <p className="banner" role="alert">
          {error}
        </p>
      ) : null}
    </>
  );
}
