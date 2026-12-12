import { useEffect, useState } from "react";
import { yardJson } from "../recording/api";
import { workspaceActor } from "./api";
import { Icon } from "./icons";

export interface RecordingSnapshot {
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

export type RecordingState = "unknown" | "recording" | "paused" | "pending";

/** Recording, paused, or still recording while a pause request waits. */
export function recordingState(snap: RecordingSnapshot | null): RecordingState {
  if (!snap) return "unknown";
  if (snap.paused) return "paused";
  return snap.request?.status === "pending" ? "pending" : "recording";
}

/** The Terminal tab's chip below 1024 (handoff, Workspace): REC, or Paused. */
export function recordingChip(state: RecordingState): { label: string; paused: boolean } {
  return state === "paused" ? { label: "Paused", paused: true } : { label: "REC", paused: false };
}

export interface Recording {
  snap: RecordingSnapshot | null;
  error: string;
  post: (action: string, body?: unknown) => Promise<boolean>;
}

/**
 * One poll of the task's recording state, shared by the header pill, the
 * phone's first-row banner and the Terminal tab chip, so they always agree
 * and the banner doesn't depend on a sheet being open.
 */
export function useRecording(taskId: string | null, canRequest: boolean): Recording {
  const [snap, setSnap] = useState<RecordingSnapshot | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!taskId) return;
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

  async function post(action: string, body?: unknown): Promise<boolean> {
    if (!taskId) return false;
    setError("");
    const actor = workspaceActor();
    const caller = canRequest ? { ...actor, startedBy: actor.startedBy ?? actor.userId } : actor;
    try {
      await yardJson(caller, `/api/recording/${taskId}/${action}`, {
        method: "POST",
        body: JSON.stringify(body ?? {}),
      });
      setSnap(await yardJson<RecordingSnapshot>(actor, `/api/recording/${taskId}`));
      return true;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "request failed");
      return false;
    }
  }

  return { snap, error, post };
}

/**
 * Header pill and the pause banner. Actions go to the recording routes from #59.
 * With `banners={false}` (the phone's overflow sheet) the paused and pending
 * banners and the decision buttons are left to `RecordingBanner`. With
 * `compact` (the tablet header) a paused recording reads just "Paused", and
 * Resume is left to the row under the header, so the header keeps its More
 * button on screen (QA, 768 to 840).
 */
export function RecordingControls({
  recording,
  canPause,
  canRequest,
  banners = true,
  compact = false,
}: {
  recording: Recording;
  canPause: boolean;
  canRequest: boolean;
  banners?: boolean;
  compact?: boolean;
}) {
  const { snap, error } = recording;
  const [reason, setReason] = useState("");
  const [asking, setAsking] = useState(false);
  const post = async (action: string, body?: unknown) => {
    if (await recording.post(action, body)) setAsking(false);
  };

  const paused = snap?.paused === true;
  const pending = snap?.request?.status === "pending" ? snap.request : undefined;
  return (
    <>
      <span
        className={paused ? "rec-pill paused" : "rec-pill"}
        title="Recording terminal and desktop as task evidence. Secrets are redacted before storage. Chat stays recorded."
      >
        {paused && compact ? (
          <>
            <Icon name="pause" className="icon icon-sm" />
            <b>Paused</b>
            <span className="mono">{clock(snap?.elapsedMs ?? 0)}</span>
          </>
        ) : paused ? (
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
      {canPause && paused && !compact ? (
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
      {banners && canPause && pending ? (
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
      {banners && pending ? (
        <p className="banner pause" role="status">
          Pause requested by {pending.by}. Recording continues until an owner or admin approves.
          Expires in {clock(pending.expiresInMs)}.{pending.reason ? ` ${pending.reason}` : ""}
        </p>
      ) : null}
      {banners && paused ? (
        <p className="banner pause" role="status">
          Paused by {snap?.pausedBy ?? "unknown"}. Terminal and desktop from here are not saved.
          Watchers still see them live.
          {snap?.countdownMsRemaining != null
            ? ` Auto-resume in ${clock(snap.countdownMsRemaining)}.`
            : ""}
        </p>
      ) : null}
      {/* Below 1024 the row under the header shows the error, so it shows once. */}
      {banners && error ? (
        <p className="banner" role="alert">
          {error}
        </p>
      ) : null}
    </>
  );
}

/**
 * Phone: the paused or pending state as the workspace's first row, outside
 * the overflow sheet, with Resume, or an owner's Approve pause and Decline
 * (handoff, Workspace header). Renders nothing while recording normally.
 */
export function RecordingBanner({
  recording,
  canPause,
}: {
  recording: Recording;
  canPause: boolean;
}) {
  const { snap, error, post } = recording;
  const state = recordingState(snap);
  if (state !== "paused" && state !== "pending") {
    return error ? (
      <p className="banner" role="alert">
        {error}
      </p>
    ) : null;
  }
  const pending = state === "pending" ? snap?.request : undefined;
  return (
    <div className="rec-row flex flex-col gap-2">
      {pending ? (
        <p className="banner pause" role="status">
          Pause requested by {pending.by}. Recording continues until an owner or admin approves.
          Expires in {clock(pending.expiresInMs)}.{pending.reason ? ` ${pending.reason}` : ""}
        </p>
      ) : (
        <p className="banner pause" role="status">
          Recording paused by {snap?.pausedBy ?? "unknown"}
          {snap?.requestedBy ? ` at ${snap.requestedBy}'s request` : ""}. Terminal and desktop from
          here are not saved. Watchers still see them live.
          {snap?.countdownMsRemaining != null
            ? ` Auto-resume in ${clock(snap.countdownMsRemaining)}.`
            : ""}
        </p>
      )}
      {canPause ? (
        <div className="flex gap-2">
          {pending ? (
            <>
              <button
                type="button"
                className="btn primary flex-1"
                onClick={() => void post("decide", { requestId: pending.id, decision: "approve" })}
              >
                Approve pause
              </button>
              <button
                type="button"
                className="btn flex-1"
                onClick={() => void post("decide", { requestId: pending.id, decision: "decline" })}
              >
                Decline
              </button>
            </>
          ) : (
            <button type="button" className="btn flex-1" onClick={() => void post("resume")}>
              Resume recording
            </button>
          )}
        </div>
      ) : null}
      {error ? (
        <p className="banner" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/**
 * Where the recording controls and the paused / pending row go at a viewport
 * width (handoff, Workspace header). Below 1024 the row is its own full-width
 * line in the page, never inside the phone's overflow sheet or the header.
 */
export function recordingSlots(width: number): {
  /** Controls in the phone top bar's overflow sheet (never with the row). */
  sheet: boolean;
  /** Controls in the workspace header. */
  header: boolean;
  /** The header's controls also show the paused / pending row (desktop). */
  headerBanners: boolean;
  /** The row as its own line under the header. */
  pageRow: boolean;
} {
  if (width < 768) return { sheet: true, header: false, headerBanners: false, pageRow: true };
  // Tablet: the header shows a short "Paused" pill (`compact`) and the row has Resume.
  if (width < 1024) return { sheet: false, header: true, headerBanners: false, pageRow: true };
  return { sheet: false, header: true, headerBanners: true, pageRow: false };
}
