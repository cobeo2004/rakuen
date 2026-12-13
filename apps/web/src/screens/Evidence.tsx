import {
  type FocusEvent,
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  useDashboardData,
  useDeleteEvidence,
  useEvidence,
  useEvidenceItem,
  useRecaptureEvidence,
} from "../data/DashboardData";
import { isNoAccess } from "../data/errors";
import {
  agoText,
  canCopyEvidenceLink,
  canDeleteEvidence,
  canRecapture,
  criteriaMet,
  duration,
  evidenceBucket,
  httpsUrl,
  nextAfterDelete,
  shortSha256,
} from "../data/lists";
import type { EvidenceGroup, EvidenceKind, EvidenceSummary, PrState } from "../data/types";
import {
  currentLocation,
  forgetPushedView,
  Link,
  rememberPushedView,
  searchHas,
  setQueries,
  setQuery,
  stepBackFromPushedView,
  useLocationState,
} from "../router/Router";
import { type EvidenceKindFilter, enc, listPath, type Role, type Route } from "../router/routes";
import { AppShell, type Crumb } from "../shell/AppShell";
import { principalFrom } from "../shell/principal";
import { MenuButton } from "../ui/MenuButton";
import { NoAccessState } from "../ui/NoAccess";
import {
  Banner,
  HarnessBadge,
  PageHeader,
  Segmented,
  Skeleton,
  StatusPill,
} from "../ui/primitives";
import { Icon, type IconName } from "../workspace/icons";

type EvidenceRoute = Extract<Route, { name: "evidence" }>;

const KIND: Record<EvidenceKind, { label: string; icon: IconName; tile: IconName }> = {
  screenshot: { label: "Screenshot", icon: "camera", tile: "camera" },
  recording: { label: "Recording", icon: "video", tile: "video" },
  "test-log": { label: "Test log", icon: "file", tile: "terminal" },
  coverage: { label: "Coverage", icon: "file", tile: "file" },
  trace: { label: "Trace", icon: "file", tile: "file" },
  har: { label: "HAR", icon: "file", tile: "file" },
};

const PR_PILL: Record<PrState, { label: string; tone: "cancelled" | "succeeded" | "review" }> = {
  draft: { label: "Draft", tone: "cancelled" },
  open: { label: "Open", tone: "succeeded" },
  review: { label: "In review", tone: "review" },
  merged: { label: "Merged", tone: "review" },
};

const BY: Record<EvidenceSummary["createdBy"], string> = {
  worker: "by the worker",
  verifier: "by the verifier",
  person: "by a person",
};

const NO_SELECTION = "Select a screenshot, recording or log to see what it proves.";

function isVisual(item: EvidenceSummary): boolean {
  return item.kind === "screenshot" || item.kind === "recording";
}

/** "AC1 AC2", or the kind for a file with no claims ("trace"), or "none". */
function claimText(item: EvidenceSummary): string {
  if (item.claims.length) return item.claims.map((claim) => claim.id).join(" ");
  return evidenceBucket(item.kind) === "other" ? item.kind : "none";
}

function thumbName(item: EvidenceSummary): string {
  const proves = item.claims.length
    ? `proves ${item.claims.map((claim) => claim.id).join(" and ")}`
    : "proves no criteria";
  return [item.label, KIND[item.kind].label.toLowerCase(), proves, item.stale ? "stale" : null]
    .filter(Boolean)
    .join(", ");
}

function staleLine(item: EvidenceSummary) {
  const behind = item.behind ?? 0;
  return {
    short: `${item.commitSha} · ${behind} behind`,
    long: `Captured on ${item.commitSha}, ${behind} ${behind === 1 ? "commit" : "commits"} behind the pull request head`,
  };
}

/** The drawn stand-in for an image in example data, or the real thumbnail. */
function Sketch({ item }: { item: EvidenceSummary }) {
  if (item.thumbUrl && !item.previewFailed) {
    return <img src={item.thumbUrl} alt={`${item.label}, screenshot of ${item.taskTitle}`} />;
  }
  if (item.previewFailed) {
    return (
      <div className="ev-tile">
        <Icon name="image" className="icon" />
        <span>Preview unavailable</span>
      </div>
    );
  }
  const sketch = item.sketch ?? "form";
  return (
    <>
      <div className="chrome" />
      {sketch === "doc" || sketch === "doc-error" ? (
        <div className="ev-sketch doc">
          <i style={{ width: "40%" }} />
          {sketch === "doc-error" ? <i className="err" /> : <i />}
          <i />
          <i style={{ width: "80%" }} />
          <i className="acc" style={{ width: "30%" }} />
        </div>
      ) : sketch === "phone" ? (
        <div className="ev-sketch phone">
          <i />
          <i />
          <i style={{ width: "70%" }} />
          <i className="acc" />
        </div>
      ) : (
        <div className="ev-sketch">
          <i style={{ width: "60%" }} />
          <div className={`boxes ${sketch === "form-error" ? "err" : ""}`}>
            <i />
            <i />
            <i />
            <i />
            <i />
            <i />
          </div>
          {sketch === "form-error" ? <i className="err" /> : null}
          <i className="acc" />
        </div>
      )}
    </>
  );
}

function FrameBody({ item }: { item: EvidenceSummary }) {
  if (isVisual(item)) {
    return (
      <>
        <Sketch item={item} />
        {item.recording ? (
          <>
            <span className="ev-play">
              <span>
                <Icon name="play" className="icon icon-sm" />
              </span>
            </span>
            <span className="ev-dur">{duration(item.recording.durationSec)}</span>
          </>
        ) : null}
      </>
    );
  }
  const stale = item.stale ? staleLine(item) : null;
  if (item.testLog) {
    const log = item.testLog;
    const failed = log.failed > 0;
    const rest = failed
      ? [`${log.passed} passed`, log.pending ? `${log.pending} pending` : null]
      : [log.pending ? `${log.pending} pending` : null, `${log.failed} failed`];
    return (
      <div className="ev-tile">
        <Icon name="terminal" className="icon" />
        <span className={`big ${failed ? "lst-bad" : "lst-ok"}`}>
          {failed ? `${log.failed} failed` : `${log.passed} passed`}
        </span>
        {stale ? (
          <span className="line" title={stale.long}>
            {stale.short}
          </span>
        ) : (
          <span className="line">{rest.filter(Boolean).join(" · ")}</span>
        )}
        <span className="line">{log.file}</span>
      </div>
    );
  }
  return (
    <div className="ev-tile">
      <Icon name="file" className="icon" />
      <span className="big">{item.other?.headline ?? item.label}</span>
      {stale ? (
        <span className="line" title={stale.long}>
          {stale.short}
        </span>
      ) : (
        <span className="line">{item.other?.detail ?? KIND[item.kind].label}</span>
      )}
    </div>
  );
}

function Thumb({
  item,
  selected,
  focusable,
  onSelect,
}: {
  item: EvidenceSummary;
  selected: boolean;
  focusable: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      className={`ev-thumb ${item.stale ? "stale" : ""}`}
      aria-pressed={selected}
      aria-label={thumbName(item)}
      tabIndex={focusable ? 0 : -1}
      data-thumb={item.id}
      onClick={onSelect}
    >
      <span className="ev-frame block">
        <FrameBody item={item} />
        {item.stale ? (
          <span className="ev-stale">
            <StatusPill tone="cancelled">Stale</StatusPill>
          </span>
        ) : null}
      </span>
      <span className="ev-lbl">
        <Icon name={KIND[item.kind].icon} className="icon icon-sm" />
        <span className="name" title={item.label}>
          {item.label}
        </span>
        <span className="claims">{claimText(item)}</span>
      </span>
    </button>
  );
}

/** Arrows move within one group's grid; Tab moves to the next group. */
function onThumbKey(event: KeyboardEvent<HTMLDivElement>) {
  const grid = event.currentTarget;
  const thumbs = [...grid.querySelectorAll<HTMLButtonElement>("[data-thumb]")];
  const index = thumbs.indexOf(document.activeElement as HTMLButtonElement);
  if (index < 0) return;
  const columns = getComputedStyle(grid).gridTemplateColumns.split(" ").filter(Boolean).length || 4;
  const moves: Record<string, number> = {
    ArrowRight: 1,
    ArrowLeft: -1,
    ArrowDown: columns,
    ArrowUp: -columns,
  };
  let next = index + (moves[event.key] ?? 0);
  if (event.key === "Home") next = 0;
  if (event.key === "End") next = thumbs.length - 1;
  if (next === index || next < 0 || next >= thumbs.length) return;
  event.preventDefault();
  for (const thumb of thumbs) thumb.tabIndex = -1;
  const target = thumbs[next];
  if (target) {
    target.tabIndex = 0;
    target.focus();
  }
}

function GroupHeader({ group }: { group: EvidenceGroup }) {
  const met = criteriaMet(group);
  const total = group.criteria.length;
  const crit = (
    <span className={`crit ${met === total ? "lst-ok" : "lst-pend"}`}>
      {met} of {total} criteria
    </span>
  );
  if (!group.pr) {
    return (
      <div className="ev-grp-h">
        <Icon name="branch" className="icon icon-sm text-fg-secondary" />
        <span className="t">No pull request yet</span>
        <span className="grow" />
        <span className="meta">
          {group.project} · {group.treeKey}
        </span>
        {crit}
      </div>
    );
  }
  const pill = PR_PILL[group.pr.state];
  const prUrl = httpsUrl(group.pr.url);
  return (
    <div className="ev-grp-h">
      <Icon name="pr" className="icon icon-sm text-fg-secondary" />
      {prUrl ? (
        <a
          href={prUrl}
          target="_blank"
          rel="noreferrer noopener"
          className="flex min-w-0 items-center gap-2"
          title="Open the pull request on GitHub"
        >
          <span className="num">#{group.pr.number}</span>
          <span className="t">{group.pr.title}</span>
        </a>
      ) : (
        <span className="flex min-w-0 items-center gap-2">
          <span className="num">#{group.pr.number}</span>
          <span className="t">{group.pr.title}</span>
        </span>
      )}
      <StatusPill tone={pill.tone}>{pill.label}</StatusPill>
      <span className="grow" />
      <span className="meta">
        {group.project} · {group.sourceKey} · on <span className="mono">{group.pr.headSha}</span>
      </span>
      {crit}
    </div>
  );
}

function useToast(): [string | null, (message: string) => void] {
  const [message, setMessage] = useState<string | null>(null);
  useEffect(() => {
    if (!message) return;
    const handle = window.setTimeout(() => setMessage(null), 3200);
    return () => window.clearTimeout(handle);
  }, [message]);
  return [message, setMessage];
}

/** Keep Tab and Shift+Tab inside a modal. */
function trapTab(event: KeyboardEvent<HTMLElement>, container: HTMLElement | null) {
  if (event.key !== "Tab" || !container) return;
  const focusables = [
    ...container.querySelectorAll<HTMLElement>("button, textarea, a[href], [tabindex='0']"),
  ].filter((element) => !element.hasAttribute("disabled"));
  const firstEl = focusables[0];
  const lastEl = focusables[focusables.length - 1];
  if (!firstEl || !lastEl) return;
  if (event.shiftKey && document.activeElement === firstEl) {
    event.preventDefault();
    lastEl.focus();
  } else if (!event.shiftKey && document.activeElement === lastEl) {
    event.preventDefault();
    firstEl.focus();
  }
}

function DeleteDialog({
  item,
  group,
  error,
  pending,
  onCancel,
  onConfirm,
}: {
  item: EvidenceSummary;
  group: EvidenceGroup;
  error: string | null;
  pending: boolean;
  onCancel: () => void;
  onConfirm: (reason: string | null) => void;
}) {
  const [reason, setReason] = useState("");
  const dialog = useRef<HTMLDivElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => cancel.current?.focus(), []);
  const claims = item.claims.map((claim) => claim.id).join(" ");
  const where = group.pr ? `#${group.pr.number}` : group.treeKey;
  const unproven = item.claims.map((claim) => claim.id).join(" and ");
  return (
    <div className="ev-scrim">
      <div
        ref={dialog}
        className="ev-dlg"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="ev-del-h"
        aria-describedby="ev-del-b"
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            onCancel();
            return;
          }
          trapTab(event, dialog.current);
        }}
      >
        <h3 id="ev-del-h" className="text-h3 text-fg-primary">
          Delete this evidence?
        </h3>
        <div className="what">
          <Icon name={KIND[item.kind].icon} className="icon icon-sm" />
          <span className="truncate">{item.label}</span>
          <span className="mono">
            {where}
            {claims ? ` · ${claims}` : ""}
          </span>
        </div>
        <p id="ev-del-b" className="body">
          The file is removed from storage and links to it stop working.
          {group.pr && unproven
            ? ` PR #${group.pr.number} will show ${unproven} as unproven until a worker captures it again.`
            : ""}{" "}
          This can't be undone. The audit log keeps who deleted it, when, and why.
        </p>
        <textarea
          className="field area"
          aria-label="Reason (optional)"
          placeholder="Reason (optional), for example: shows a secret"
          value={reason}
          onChange={(event) => setReason(event.target.value)}
        />
        {error ? <Banner>{error}</Banner> : null}
        <div className="acts">
          <button ref={cancel} type="button" className="btn" onClick={onCancel}>
            Cancel
          </button>
          <button
            type="button"
            className="btn danger"
            disabled={pending}
            onClick={() => onConfirm(reason.trim() || null)}
          >
            <Icon name="trash" className="icon icon-sm" />
            Delete evidence
          </button>
        </div>
      </div>
    </div>
  );
}

function Lightbox({
  items,
  index,
  onStep,
  onClose,
}: {
  items: readonly EvidenceSummary[];
  index: number;
  onStep: (next: number) => void;
  onClose: () => void;
}) {
  const close = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => close.current?.focus(), []);
  const item = items[index];
  if (!item) return null;
  return (
    <div
      ref={box}
      className="ev-scrim"
      role="dialog"
      aria-modal="true"
      aria-label={`${item.label}, full size`}
      onKeyDown={(event) => {
        trapTab(event, box.current);
        if (event.key === "Escape") onClose();
        if (event.key === "ArrowRight" && index < items.length - 1) onStep(index + 1);
        if (event.key === "ArrowLeft" && index > 0) onStep(index - 1);
      }}
    >
      <div className="ev-lightbox">
        <div className="bar">
          <Icon name={KIND[item.kind].icon} className="icon" />
          <span className="text-h3">{item.label}</span>
          <span className="text-mono-sm text-fg-tertiary">
            {index + 1} of {items.length}
          </span>
          <span className="grow" />
          <button
            type="button"
            className="btn sm"
            aria-label="Previous"
            disabled={index === 0}
            onClick={() => onStep(index - 1)}
          >
            <Icon name="back" className="icon icon-sm" />
          </button>
          <button
            type="button"
            className="btn sm"
            aria-label="Next"
            disabled={index === items.length - 1}
            onClick={() => onStep(index + 1)}
          >
            <Icon name="chevron-right" className="icon icon-sm" />
          </button>
          <button ref={close} type="button" className="btn sm" aria-label="Close" onClick={onClose}>
            <Icon name="x" className="icon icon-sm" />
          </button>
        </div>
        <div className="ev-frame ev-big">
          <FrameBody item={item} />
        </div>
      </div>
    </div>
  );
}

function Detail({
  org,
  group,
  item,
  role,
  userId,
  userName,
  onClose,
  onDeleted,
  toast,
  live,
}: {
  org: string;
  group: EvidenceGroup;
  item: EvidenceSummary;
  role: Role;
  userId: string;
  userName: string;
  onClose: () => void;
  onDeleted: () => void;
  toast: (message: string) => void;
  live: ReactNode;
}) {
  const data = useDashboardData();
  const viewer = { role, userId };
  const recapture = useRecaptureEvidence({ ...viewer, name: userName });
  const remove = useDeleteEvidence(viewer);
  const [deleting, setDeleting] = useState(false);
  const [lightbox, setLightbox] = useState<number | null>(null);
  const trash = useRef<HTMLButtonElement>(null);
  const openFull = useRef<HTMLButtonElement>(null);
  const [now] = useState(() => Date.now());
  const kind = KIND[item.kind];
  const visuals = group.items.filter(isVisual);
  const project = group.project;
  const taskPath = `/o/${enc(org)}/p/${enc(project)}/tasks/${enc(item.taskId)}`;
  const criterion = (id: string) => group.criteria.find((entry) => entry.id === id);
  const requested = item.recapture ?? (recapture.isSuccess ? recapture.data : undefined);

  async function link(): Promise<string | null> {
    const signed = await data.evidenceLink(item.id);
    return httpsUrl(signed?.url);
  }

  return (
    <>
      <button type="button" className="btn sm ghost ev-back" onClick={onClose}>
        <Icon name="back" className="icon icon-sm" />
        Back to evidence
      </button>
      <div className="ev-det-head">
        <Icon name={kind.tile} className="icon icon-sm text-fg-secondary" />
        <h3 className="text-h3 text-fg-primary" aria-live="polite">
          {item.label}
          {requested ? <span className="sr-only">, re-capture requested</span> : null}
        </h3>
        {item.stale ? <StatusPill tone="cancelled">Stale</StatusPill> : null}
        {canDeleteEvidence(role) ? (
          <button
            ref={trash}
            type="button"
            className="btn sm ghost icon-only danger"
            aria-label="Delete evidence"
            title="Delete evidence"
            onClick={() => {
              remove.reset();
              setDeleting(true);
            }}
          >
            <Icon name="trash" className="icon icon-sm" />
          </button>
        ) : null}
        <button
          type="button"
          className="btn sm ghost icon-only"
          aria-label="Close"
          title="Close"
          onClick={onClose}
        >
          <Icon name="x" className="icon icon-sm" />
        </button>
      </div>
      {live}
      {item.stale ? (
        <div className="dash-banner warn ev-banner">
          <Icon name="alert" className="icon icon-sm" />
          <div className="body grow">
            <span>
              This ran on <span className="ev-mono">{item.commitSha}</span>, {item.behind ?? 0}{" "}
              {item.behind === 1 ? "commit" : "commits"} behind the pull request.
              {item.claims.length
                ? ` It may no longer prove ${item.claims.map((claim) => claim.id).join(" and ")}.`
                : ""}
            </span>
            {canRecapture(role) ? (
              requested ? (
                <>
                  <button type="button" className="btn sm" disabled>
                    <Icon name="refresh" className="icon icon-sm" />
                    Re-capture requested
                  </button>
                  <span className="note">
                    Requested by{" "}
                    {requested.requestedBy === userId ? "you" : requested.requestedByName}{" "}
                    {agoText(requested.requestedAt, Date.now())}
                  </span>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    className="btn sm"
                    disabled={recapture.isPending}
                    onClick={() => recapture.mutate(item.id)}
                  >
                    <Icon name="refresh" className="icon icon-sm" />
                    Request re-capture
                  </button>
                  {recapture.isError ? (
                    <span className="note lst-bad">{recapture.error.message}</span>
                  ) : null}
                </>
              )
            ) : null}
          </div>
        </div>
      ) : null}
      <div className="ev-preview">
        <div className="ev-frame ev-big">
          <FrameBody item={item} />
        </div>
      </div>
      <dl className="ev-kv">
        <dt>Kind</dt>
        <dd>
          {kind.label}
          <span className="mono">
            {item.screenshot
              ? `${item.screenshot.width} × ${item.screenshot.height} · ${item.screenshot.format}`
              : item.recording
                ? `${duration(item.recording.durationSec)} · ${item.recording.format}`
                : item.testLog
                  ? item.testLog.file
                  : (item.other?.headline ?? "")}
          </span>
        </dd>
        {item.testLog ? (
          <>
            <dt>Result</dt>
            <dd>
              <span className={item.testLog.failed ? "lst-bad" : "lst-ok"}>
                {item.testLog.failed
                  ? `${item.testLog.failed} failed`
                  : `${item.testLog.passed} passed`}
              </span>
              <span className="cap">
                {[
                  item.testLog.failed
                    ? `${item.testLog.passed} passed`
                    : `${item.testLog.failed} failed`,
                  item.testLog.pending ? `${item.testLog.pending} pending` : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </dd>
          </>
        ) : null}
        <dt>Task</dt>
        <dd>
          <Link to={taskPath}>{item.taskTitle}</Link>
          <HarnessBadge id={item.taskHarness} short />
        </dd>
        <dt>Tree</dt>
        <dd>
          <Link to={`/o/${enc(org)}/p/${enc(project)}/trees/${enc(group.treeKey)}`}>
            {group.treeKey} · {group.treeTitle}
          </Link>
        </dd>
        <dt>Pull request</dt>
        <dd>
          {group.pr ? (
            <>
              <span className="mono">#{group.pr.number}</span>
              <StatusPill tone={PR_PILL[group.pr.state].tone}>
                {PR_PILL[group.pr.state].label}
              </StatusPill>
            </>
          ) : (
            <span className="cap">No pull request yet</span>
          )}
        </dd>
        <dt>Commit</dt>
        <dd>
          <span className="mono">{item.commitSha}</span>
          {group.pr ? (
            item.stale ? (
              <span className="cap lst-pend">
                {item.behind ?? 0} {item.behind === 1 ? "commit" : "commits"} behind
              </span>
            ) : (
              <span className="cap lst-ok">PR head</span>
            )
          ) : null}
        </dd>
        <dt>Captured</dt>
        <dd title={new Date(item.createdAt).toLocaleString()}>
          {agoText(item.createdAt, now)}
          <span className="cap">{BY[item.createdBy]}</span>
        </dd>
        <dt>sha256</dt>
        <dd>
          <span className="mono" title={item.sha256}>
            {shortSha256(item.sha256)}
          </span>
          <button
            type="button"
            className="btn sm ghost icon-only"
            aria-label="Copy sha256"
            title="Copy sha256"
            onClick={() => {
              void navigator.clipboard?.writeText(item.sha256).then(
                () => toast("sha256 copied"),
                () => toast("Couldn't copy the sha256."),
              );
            }}
          >
            <Icon name="copy" className="icon icon-sm" />
          </button>
        </dd>
      </dl>
      <div className="ev-claims">
        <p className="text-micro uppercase text-fg-tertiary">Proves</p>
        {item.claims.length === 0 ? (
          <p className="text-body-sm text-fg-tertiary">No acceptance criteria.</p>
        ) : (
          item.claims.map((claim) => {
            const counts = claim.met && !item.stale;
            return (
              <div key={claim.id} className="ev-claim">
                <span className="ac">{claim.id}</span>
                <span>{criterion(claim.id)?.text ?? claim.id}</span>
                <span className={counts ? "lst-ok" : "lst-pend"}>
                  <Icon name={counts ? "check" : "clock"} className="icon icon-sm" />
                  <span className="sr-only">{counts ? "met" : "pending"}</span>
                </span>
              </div>
            );
          })
        )}
      </div>
      <div className="ev-det-foot">
        <div className="acts">
          <button
            ref={openFull}
            type="button"
            className="btn primary"
            onClick={() => {
              if (isVisual(item)) {
                setLightbox(
                  Math.max(
                    0,
                    visuals.findIndex((entry) => entry.id === item.id),
                  ),
                );
                return;
              }
              void link().then((url) => {
                if (url) window.open(url, "_blank", "noopener");
                else toast("Example data has no files to open.");
              });
            }}
          >
            <Icon name="maximize" className="icon icon-sm" />
            Open full size
          </button>
          {canCopyEvidenceLink(role) ? (
            <button
              type="button"
              className="btn"
              onClick={() => {
                void link().then((url) => {
                  if (!url) {
                    toast("Example data has no signed links.");
                    return;
                  }
                  void navigator.clipboard?.writeText(url).then(
                    () => toast("Link copied. It stops working after 15 minutes."),
                    () => toast("Couldn't copy the link."),
                  );
                });
              }}
            >
              <Icon name="copy" className="icon icon-sm" />
              Copy link
            </button>
          ) : null}
          <Link to={taskPath} className="btn">
            <Icon name="external" className="icon icon-sm" />
            Open task
          </Link>
        </div>
        <span>Links are signed and stop working after 15 minutes.</span>
      </div>
      {deleting ? (
        <DeleteDialog
          item={item}
          group={group}
          pending={remove.isPending}
          error={remove.isError ? remove.error.message : null}
          onCancel={() => {
            setDeleting(false);
            trash.current?.focus();
          }}
          onConfirm={(reason) =>
            remove.mutate(
              { id: item.id, reason },
              {
                onSuccess: () => {
                  setDeleting(false);
                  onDeleted();
                },
              },
            )
          }
        />
      ) : null}
      {lightbox !== null ? (
        <Lightbox
          items={visuals}
          index={lightbox}
          onStep={setLightbox}
          onClose={() => {
            setLightbox(null);
            openFull.current?.focus();
          }}
        />
      ) : null}
    </>
  );
}

export function EvidenceScreen({ route }: { route: EvidenceRoute }) {
  const { search } = useLocationState();
  const principal = principalFrom(search);
  const role = principal.role;
  const [filterOpen, setFilterOpen] = useState(false);
  const [message, toast] = useToast();
  // After a delete, focus moves to the next item once the gallery has dropped
  // the deleted one, or to the gallery when nothing is left (B-53).
  const [afterDelete, setAfterDelete] = useState<{ deleted: string; next: string | null } | null>(
    null,
  );
  const list = useRef<HTMLElement>(null);
  const clearLanded = (event: FocusEvent<HTMLElement>) => {
    if (event.target === event.currentTarget) delete event.currentTarget.dataset.landed;
  };
  const [text, setText] = useState(route.q ?? "");
  useEffect(() => setText(route.q ?? ""), [route.q]);

  const viewer = useMemo(() => ({ role, userId: principal.userId }), [role, principal.userId]);
  const query = useMemo(
    () => ({
      project: route.project ?? route.projectFilter,
      kind: route.kind,
      pr: route.pr,
      task: route.task,
      unmet: route.unmet,
      stale: route.stale,
      q: route.q,
      viewer,
    }),
    [route, viewer],
  );
  const index = useEvidence(route.org, query);
  const first = index.data?.pages[0];
  const groups = index.data?.pages.flatMap((page) => page.groups) ?? [];

  const onPage = groups
    .flatMap((group) => group.items.map((item) => ({ group, item })))
    .find((entry) => entry.item.id === route.item);
  const lookup = useEvidenceItem(route.org, onPage ? null : route.item, viewer);
  const looked = lookup.data?.items[0];
  const selected = onPage ?? (lookup.data && looked ? { group: lookup.data, item: looked } : null);

  // Opening an item from the gallery pushes a history entry, so the phone's
  // Back (and the browser's) returns to the gallery (handoff §4, <1024). Moving
  // between items replaces it. Closing steps back to that entry when nothing
  // else in the URL changed since; otherwise it replaces, so filters picked
  // while the item was open aren't lost.
  useEffect(() => {
    if (route.item === null) forgetPushedView("item");
  }, [route.item]);
  useEffect(() => () => forgetPushedView("item"), []);
  const openItem = (id: string) => {
    // Read the router's latest location, not `route`: a fast double-click
    // lands before React re-renders, and must not push a second entry.
    const now = currentLocation();
    if (searchHas(now.search, "item")) {
      setQuery("item", id);
      return;
    }
    // The gallery's canonical path, so the top bar's Back (which names
    // `/o/:org/evidence`) can step back from the short `/evidence` alias too.
    rememberPushedView("item", now, listPath(route.org, route.project, "evidence"));
    setQueries({ item: id }, { push: true });
  };
  const closeItem = () => {
    if (!stepBackFromPushedView({ key: "item" })) setQuery("item", null);
  };

  useEffect(() => {
    if (!afterDelete || route.item !== null || index.isFetching) return;
    const ids = groups.flatMap((group) => group.items.map((item) => item.id));
    if (ids.includes(afterDelete.deleted)) return;
    setAfterDelete(null);
    const next =
      afterDelete.next && ids.includes(afterDelete.next)
        ? list.current?.querySelector<HTMLButtonElement>(
            `[data-thumb="${CSS.escape(afterDelete.next)}"]`,
          )
        : null;
    if (next) {
      for (const thumb of list.current?.querySelectorAll<HTMLButtonElement>("[data-thumb]") ?? []) {
        thumb.tabIndex = thumb === next ? 0 : -1;
      }
      next.focus();
    } else if (list.current) {
      // Mark it so the ring shows after a mouse delete too (`:focus-visible`
      // may not match a programmatic focus); cleared on blur.
      list.current.dataset.landed = "";
      list.current.focus();
    }
  }, [afterDelete, route.item, index.isFetching, groups]);

  const unavailable =
    route.item !== null && !onPage && lookup.isSuccess && lookup.data === null && index.isSuccess;

  const filtered =
    route.kind !== "all" ||
    route.unmet ||
    route.stale ||
    route.q !== null ||
    route.pr !== null ||
    route.task !== null ||
    route.projectFilter !== null;
  const emptyOrg = first !== undefined && first.counts.all === 0 && !filtered;
  const denied = isNoAccess(index.error) ? index.error : null;

  const crumbs: Crumb[] = [{ label: "Acme Labs", to: `/o/${enc(route.org)}` }];
  if (route.project)
    crumbs.push({ label: route.project, to: `/o/${enc(route.org)}/p/${enc(route.project)}` });
  crumbs.push({ label: "Evidence" });

  const clearFilters = () =>
    setQueries({
      kind: null,
      unmet: null,
      stale: null,
      q: null,
      pr: null,
      task: null,
      project: null,
    });

  const scope = (
    <>
      {route.project ? null : (
        <MenuButton
          size="md"
          label={`Project: ${route.projectFilter ?? "All"}`}
          menuLabel="Project"
          align="right"
          options={[
            { id: "", label: "All" },
            ...(first?.projects ?? []).map((project) => ({ id: project, label: project })),
          ]}
          value={route.projectFilter ?? ""}
          onChange={(next) => setQuery("project", next || null)}
        />
      )}
      <label className="lst-filter lg">
        <Icon name="search" className="icon icon-sm" />
        <input
          aria-label="Filter by label, task or PR"
          placeholder="Filter by label, task or PR"
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            setQuery("q", event.target.value.trim() || null);
          }}
        />
      </label>
    </>
  );

  const counts = first?.counts;
  const scopeNote =
    route.pr || route.task ? (
      <span className="inline-flex items-center gap-1-5 text-caption text-fg-secondary">
        {route.pr ? `PR #${route.pr.replace(/^#/, "")}` : null}
        {route.pr && route.task ? " · " : null}
        {route.task ? `task ${route.task}` : null}
        <button
          type="button"
          className="btn sm ghost icon-only"
          aria-label="Show all evidence"
          title="Show all evidence"
          onClick={() => setQueries({ pr: null, task: null })}
        >
          <Icon name="x" className="icon icon-sm" />
        </button>
      </span>
    ) : null;

  return (
    <AppShell org={route.org} project={route.project ?? undefined} crumbs={crumbs}>
      <div className="lst-page">
        <PageHeader
          title="Evidence"
          sub="Screenshots, recordings and test logs that workers attach to prove acceptance criteria, grouped by pull request."
          actions={emptyOrg || denied ? null : <div className="ev-scope-lg">{scope}</div>}
        />
        {unavailable ? <Banner tone="info">That evidence isn't available to you.</Banner> : null}
        {denied ? (
          <section className="lst-card flex-1" aria-label="Evidence">
            <NoAccessState
              project={denied.project}
              what="evidence"
              allHref={listPath(route.org, null, "evidence")}
            />
          </section>
        ) : emptyOrg ? (
          <section
            className="lst-card flex-1"
            aria-label="Evidence"
            ref={list}
            tabIndex={-1}
            onBlur={clearLanded}
          >
            <div className="lst-empty">
              <span className="tile">
                <Icon name="camera" />
              </span>
              <h2 className="text-h2 text-fg-primary">No evidence yet</h2>
              <p>
                When a worker proves an acceptance criterion, its screenshots, recordings and test
                logs land here, grouped by pull request. Start a task and its evidence shows up as
                the work runs.
              </p>
              <Link to={listPath(route.org, null, "trees")} className="btn">
                <Icon name="tree" className="icon icon-sm" />
                Go to task trees
              </Link>
            </div>
          </section>
        ) : (
          <div className={`ev-layout ${selected ? "has-item" : ""}`}>
            <section
              className="lst-card ev-gallery"
              aria-label="Evidence gallery"
              ref={list}
              tabIndex={-1}
              onBlur={clearLanded}
            >
              <div className="lst-tbar">
                <div className="ev-kind">
                  <Segmented<EvidenceKindFilter>
                    legend="Kind"
                    value={route.kind}
                    onChange={(next) => setQuery("kind", next === "all" ? null : next)}
                    options={[
                      { id: "all", label: "All", count: counts ? counts.all : null },
                      {
                        id: "screenshot",
                        label: "Screenshots",
                        count: counts ? counts.screenshot : null,
                      },
                      {
                        id: "recording",
                        label: "Recordings",
                        count: counts ? counts.recording : null,
                      },
                      { id: "test-log", label: "Test logs", count: counts ? counts.testLog : null },
                      { id: "other", label: "Other", count: counts ? counts.other : null },
                    ]}
                  />
                </div>
                <button
                  type="button"
                  className="btn sm icon-only lst-filters-btn"
                  aria-label="Filters"
                  aria-expanded={filterOpen}
                  onClick={() => setFilterOpen((open) => !open)}
                >
                  <Icon name="filter" className="icon icon-sm" />
                </button>
                <div className={`lst-sheet ${filterOpen ? "open" : ""}`}>
                  {/* Below 1024 the header's scope controls move into the sheet. */}
                  <div className="ev-scope-sm">{scope}</div>
                  <span className="lst-vr" />
                  <button
                    type="button"
                    className="lst-chip"
                    aria-pressed={route.unmet}
                    onClick={() => setQuery("unmet", route.unmet ? null : "1")}
                  >
                    <span className="dot" style={{ ["--c" as string]: "var(--status-waiting)" }} />
                    Unmet criteria <b>{counts ? counts.unmetGroups : "—"}</b>
                  </button>
                  <button
                    type="button"
                    className="lst-chip"
                    aria-pressed={route.stale}
                    onClick={() => setQuery("stale", route.stale ? null : "1")}
                  >
                    <span
                      className="dot"
                      style={{ ["--c" as string]: "var(--status-cancelled)" }}
                    />
                    Stale <b>{counts ? counts.stale : "—"}</b>
                  </button>
                  {scopeNote}
                </div>
              </div>
              {index.isError ? (
                <div className="p-4">
                  <Banner onRetry={() => void index.refetch()}>
                    Couldn't load evidence. {index.error.message}
                  </Banner>
                </div>
              ) : null}
              <div className="lst-scroll">
                {index.isPending ? (
                  [0, 1].map((key) => (
                    <div key={key} className="ev-grp" aria-busy="true">
                      <div className="ev-grp-h">
                        <Skeleton height={14} className="w-2/5" />
                      </div>
                      <div className="ev-grid">
                        {[0, 1, 2, 3].map((tile) => (
                          <div key={tile} className="ev-frame bg-bg-raised" />
                        ))}
                      </div>
                    </div>
                  ))
                ) : groups.length === 0 && first ? (
                  <div className="lst-empty">
                    <span className="tile">
                      <Icon name="search" />
                    </span>
                    <h2 className="text-h2 text-fg-primary">Nothing matches these filters</h2>
                    <button type="button" className="btn" onClick={clearFilters}>
                      Clear filters
                    </button>
                  </div>
                ) : (
                  groups.map((group) => (
                    <section
                      key={`${group.pr?.number ?? "none"}-${group.treeKey}`}
                      className="ev-grp"
                      aria-label={
                        group.pr ? `Pull request #${group.pr.number}` : "No pull request yet"
                      }
                    >
                      <GroupHeader group={group} />
                      {/* biome-ignore lint/a11y/noStaticElementInteractions: arrow keys move focus between thumbnails */}
                      <div className="ev-grid" onKeyDown={onThumbKey}>
                        <div className="contents">
                          {group.items.map((item, position) => (
                            <Thumb
                              key={item.id}
                              item={item}
                              selected={item.id === route.item}
                              focusable={
                                group.items.some((entry) => entry.id === route.item)
                                  ? item.id === route.item
                                  : position === 0
                              }
                              onSelect={() => openItem(item.id)}
                            />
                          ))}
                        </div>
                      </div>
                    </section>
                  ))
                )}
                {index.hasNextPage ? (
                  <div className="flex justify-center p-3">
                    <button
                      type="button"
                      className="btn sm"
                      disabled={index.isFetchingNextPage}
                      onClick={() => void index.fetchNextPage()}
                    >
                      {index.isFetchingNextPage ? "Loading…" : "Load more"}
                    </button>
                  </div>
                ) : null}
              </div>
            </section>
            <aside className="lst-card ev-det" aria-label="Selected evidence">
              {selected ? (
                <Detail
                  key={selected.item.id}
                  org={route.org}
                  group={selected.group}
                  item={selected.item}
                  role={role}
                  userId={principal.userId}
                  userName={principal.name}
                  onClose={closeItem}
                  onDeleted={() => {
                    const ids = groups.flatMap((group) => group.items.map((item) => item.id));
                    setAfterDelete({
                      deleted: selected.item.id,
                      next: nextAfterDelete(ids, selected.item.id),
                    });
                    closeItem();
                    toast("Evidence deleted");
                  }}
                  toast={toast}
                  live={null}
                />
              ) : (
                <p className="ev-none" aria-live="polite">
                  {NO_SELECTION}
                </p>
              )}
            </aside>
          </div>
        )}
      </div>
      {message ? (
        <div className="ev-toast" role="status">
          {message}
        </div>
      ) : null}
    </AppShell>
  );
}
