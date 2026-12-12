import { useEffect, useMemo, useState } from "react";
import { useMemory, useReview } from "../data/DashboardData";
import { isOwnerOrAdmin } from "../data/status";
import type { ReviewData, ReviewItem } from "../data/types";
import { Link, navigate, setQuery, useLocationState } from "../router/Router";
import { AppShell } from "../shell/AppShell";
import { principalFrom } from "../shell/principal";
import {
  Avatar,
  Banner,
  Card,
  EmptyState,
  HarnessTile,
  Kbd,
  Loading,
  MemoryStatusBadge,
  PageHeader,
  Segmented,
  Toggle,
  TriggerChip,
} from "../ui/primitives";
import { OverflowMenu, Sheet, useScrollRow, useViewport } from "../ui/responsive";
import { Icon } from "../workspace/icons";
import { MemoryTabs } from "./Memory";
import { NotFoundScreen } from "./NotFound";

const GROUPS = [
  { id: "all", label: "All" },
  { id: "secrets", label: "Secrets / PII" },
  { id: "conflicts", label: "Conflicts" },
  { id: "rules", label: "Org / project rules" },
  { id: "security", label: "Security / auth" },
  { id: "low", label: "Low confidence / large" },
] as const;

const REJECT_PRESETS = [
  "Contains a secret or PII",
  "Conflicts with an approved note",
  "Should be task-local, not project-wide",
  "Inaccurate or out of date",
];

function RejectPopover({
  count,
  author,
  onCancel,
  onReject,
}: {
  count: number;
  author: string;
  onCancel: () => void;
  onReject: (reason: string) => void;
}) {
  const phone = useViewport() === "phone";
  // On a phone the reason picker is a bottom sheet (handoff §4 f).
  if (phone) {
    return (
      <Sheet open onClose={onCancel} label="Reject note">
        <RejectForm count={count} author={author} onCancel={onCancel} onReject={onReject} />
      </Sheet>
    );
  }
  return (
    <div
      role="dialog"
      aria-label="Reject note"
      className="absolute bottom-16 left-4 z-30 flex w-96 flex-col gap-3 rounded-md border border-border-default bg-bg-overlay p-4 shadow-md"
    >
      <RejectForm count={count} author={author} onCancel={onCancel} onReject={onReject} />
    </div>
  );
}

function RejectForm({
  count,
  author,
  onCancel,
  onReject,
}: {
  count: number;
  author: string;
  onCancel: () => void;
  onReject: (reason: string) => void;
}) {
  const [preset, setPreset] = useState(REJECT_PRESETS[0] ?? "");
  const [text, setText] = useState("");
  return (
    <div className="flex flex-col gap-3">
      <p className="text-h3">Reject with a reason{count > 1 ? ` (${count} notes)` : ""}</p>
      <fieldset className="flex flex-col gap-1">
        <legend className="sr-only">Reason</legend>
        {REJECT_PRESETS.map((item) => (
          <label key={item} className="flex min-h-7 items-center gap-2 text-body-sm">
            <input
              type="radio"
              name="reject-reason"
              checked={preset === item}
              onChange={() => setPreset(item)}
            />
            {item}
          </label>
        ))}
      </fieldset>
      <textarea
        aria-label="Reason details"
        className="field area"
        placeholder="Credentials belong in the secrets store. Re-save the 2FA part as a Subtree note."
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      <div className="flex items-center gap-2">
        <span className="text-caption text-fg-tertiary">{author} sees this reason</span>
        <span className="grow" />
        <button type="button" className="btn sm" onClick={onCancel}>
          Cancel
        </button>
        <button
          type="button"
          className="btn sm danger"
          onClick={() => onReject(text.trim() || preset)}
        >
          Reject
        </button>
      </div>
    </div>
  );
}

function Detail({
  item,
  onApprove,
  onReject,
  page = false,
}: {
  item: ReviewItem;
  onApprove: () => void;
  onReject: (reason: string) => void;
  /** The note as its own phone page: the action bar spans the screen's bottom edge. */
  page?: boolean;
}) {
  const [keepBoth, setKeepBoth] = useState(true);
  const [redact, setRedact] = useState(true);
  const [scope, setScope] = useState<"project" | "subtree">("subtree");
  const [note, setNote] = useState(item.proposed);
  const [rejecting, setRejecting] = useState(false);
  useEffect(() => {
    setNote(item.proposed);
    setRejecting(false);
  }, [item]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target;
      if (target instanceof HTMLElement && target.closest("input, textarea")) return;
      // Hotkeys stay off while the reject sheet or popover is open.
      if (rejecting || document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      if (event.key === "a") onApprove();
      else if (event.key === "r") setRejecting(true);
      else if (event.key === "e") document.getElementById("review-note")?.focus();
      else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onApprove, rejecting]);
  return (
    <Card label="Note detail" className="relative min-w-0">
      <header className="flex items-center gap-2 border-b border-border-subtle px-4 py-3">
        {item.authorHarness ? (
          <HarnessTile id={item.authorHarness} />
        ) : (
          <Avatar name={item.author} />
        )}
        {/* Below 1024 the name and meta stack, so neither wraps beside the badge. */}
        <span className="flex min-w-0 items-center gap-2 max-lg:flex-col max-lg:items-start max-lg:gap-0">
          <b className="truncate text-body-sm max-lg:max-w-full">{item.author}</b>
          <span className="truncate text-caption text-fg-tertiary max-lg:max-w-full">
            {item.source} · {item.age}
          </span>
        </span>
        <span className="grow" />
        <span className="shrink-0 whitespace-nowrap">
          <MemoryStatusBadge status="review" />
        </span>
      </header>
      <div className="flex flex-col gap-4 p-4">
        {/* Below 1024 each trigger's reason goes under its chip (§4 f). */}
        <ul className="grid grid-cols-[max-content_minmax(0,1fr)] items-center gap-x-3 gap-y-2 max-lg:flex max-lg:flex-col max-lg:items-start max-lg:gap-1">
          {item.triggers.map((trigger) => (
            <li key={trigger.label} className="contents">
              <TriggerChip label={trigger.label} />
              <span className="text-body-sm text-fg-secondary max-lg:mb-2">{trigger.reason}</span>
            </li>
          ))}
        </ul>
        {item.conflict ? (
          <section className="flex flex-col gap-2" aria-label="Conflict">
            <p className="text-body-sm">
              <b>Conflicts with an approved note</b>{" "}
              <span className="text-caption text-fg-tertiary">· {item.conflict.meta}</span>
            </p>
            <div className="overflow-hidden rounded-md border border-border-subtle">
              <p className="flex gap-3 px-3 py-2 text-body-sm tint-failed">
                <span className="text-status-failed">−</span>
                <span className="flex-1">{item.conflict.existing}</span>
                <span className="text-caption text-fg-tertiary">existing</span>
              </p>
              <p className="flex gap-3 px-3 py-2 text-body-sm tint-succeeded">
                <span className="text-status-succeeded">+</span>
                <span className="flex-1">{item.body}</span>
                <span className="text-caption text-fg-tertiary">proposed</span>
              </p>
              <fieldset className="rv-choices flex flex-wrap items-center gap-4 border-t border-border-subtle px-3 py-2 text-body-sm">
                <legend className="sr-only">If approved</legend>
                <span className="text-fg-secondary">If approved:</span>
                <label className="flex items-center gap-1-5">
                  <input
                    type="radio"
                    name="resolution"
                    checked={keepBoth}
                    onChange={() => setKeepBoth(true)}
                  />
                  Keep both (add as a staging exception)
                </label>
                <label className="flex items-center gap-1-5">
                  <input
                    type="radio"
                    name="resolution"
                    checked={!keepBoth}
                    onChange={() => setKeepBoth(false)}
                  />
                  Replace the existing note
                </label>
              </fieldset>
            </div>
          </section>
        ) : null}
        <section className="flex flex-col gap-2" aria-label="Redaction preview">
          <div className="flex items-center gap-2">
            <b className="text-body-sm">Redaction preview</b>
            <span className="grow" />
            <Toggle checked={redact} onChange={setRedact} label="Redact on approve" />
            <span className="text-body-sm text-fg-secondary">Redact on approve</span>
          </div>
          <div className="grid gap-3 md:grid-cols-2">
            <div className="flex flex-col gap-1">
              <span className="text-caption text-fg-tertiary">Snippet as captured</span>
              <pre className="overflow-x-auto rounded-md border border-border-subtle bg-bg-inset p-3 text-mono-sm text-fg-secondary">
                {item.captured.join("\n")}
              </pre>
            </div>
            <div className="flex flex-col gap-1">
              <span className="text-caption text-fg-tertiary">What agents will read</span>
              <pre className="overflow-x-auto rounded-md border border-border-subtle bg-bg-inset p-3 text-mono-sm text-fg-secondary">
                {(redact ? item.redacted : item.captured).join("\n")}
              </pre>
            </div>
          </div>
        </section>
        <section className="flex flex-col gap-2" aria-label="Note">
          <div className="flex items-center gap-2">
            <b className="text-body-sm">Note</b>
            <span className="text-caption text-fg-tertiary">· edit before approving if needed</span>
            <span className="grow" />
            <Segmented
              legend="Note scope"
              value={scope}
              onChange={setScope}
              options={[
                { id: "project", label: "Project" },
                { id: "subtree", label: "Subtree · LIN-142" },
              ]}
            />
          </div>
          <textarea
            id="review-note"
            aria-label="Note text"
            className="field area"
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
        </section>
      </div>
      <footer
        className={`rv-actions${page ? " rv-page-bar" : ""} mt-auto flex items-center gap-2 border-t border-border-subtle px-4 py-3`}
      >
        <button type="button" className="btn sm danger" onClick={() => setRejecting(true)}>
          <Icon name="x" className="icon icon-sm" />
          Reject…
        </button>
        <span className="rv-spacer grow" />
        <span className="hidden items-center gap-1 text-caption text-fg-tertiary 2xl:inline-flex">
          <Kbd>J</Kbd>/<Kbd>K</Kbd> next · <Kbd>A</Kbd> approve · <Kbd>E</Kbd> edit · <Kbd>R</Kbd>{" "}
          reject
        </span>
        <button type="button" className="btn sm max-lg:hidden" onClick={onApprove}>
          Edit and approve
        </button>
        {/* Below 1024: Reject…, the overflow, then Approve, as one full-width bar. */}
        <OverflowMenu
          label="More note actions"
          className="lg:hidden"
          actions={[{ id: "edit-approve", label: "Edit and approve", onSelect: onApprove }]}
        />
        <button type="button" className="btn sm primary" onClick={onApprove}>
          <Icon name="check" className="icon icon-sm" />
          Approve
        </button>
      </footer>
      {rejecting ? (
        <RejectPopover
          count={1}
          author={item.author}
          onCancel={() => setRejecting(false)}
          onReject={(reason) => {
            setRejecting(false);
            onReject(reason);
          }}
        />
      ) : null}
    </Card>
  );
}

function EmptyReview({ data, settingsHref }: { data: ReviewData; settingsHref: string }) {
  return (
    <Card label="Nothing to review" className="lg:col-span-2">
      <EmptyState
        icon={
          <span className="grid h-12 w-12 place-items-center rounded-full tint-succeeded text-status-succeeded">
            <Icon name="check" />
          </span>
        }
        title="Nothing to review"
        body="Members' saves go live automatically. A note waits here only when the review check flags it: possible secrets or PII, a conflict with an existing note, an org- or project-wide rule, security or auth guidance, low confidence or a very large note."
      />
      <div className="mx-auto flex w-full max-w-2xl flex-col gap-2 px-6 pb-6">
        <p className="text-micro uppercase text-fg-tertiary">Recently decided</p>
        <ul className="flex flex-col">
          {data.recentlyDecided.map((row) => (
            <li
              key={row.text}
              className="flex items-center gap-3 border-b border-border-subtle py-2 text-body-sm"
            >
              <span className={`mbadge ${row.badge === "Rejected" ? "rejected" : "approved"}`}>
                {row.badge}
              </span>
              <span className="flex-1">{row.text}</span>
              <span className="text-caption text-fg-tertiary">{row.who}</span>
            </li>
          ))}
        </ul>
        <Link to={settingsHref} className="btn self-center">
          <Icon name="gear" className="icon icon-sm" />
          Review check settings
        </Link>
      </div>
    </Card>
  );
}

export function ReviewScreen({
  org,
  project,
  empty,
  note = null,
}: {
  org: string;
  project: string;
  empty: boolean;
  /** `?note=`: on a phone the note detail is its own page (handoff §4 f). */
  note?: string | null;
}) {
  const { search, pathname } = useLocationState();
  const phone = useViewport() === "phone";
  const principal = principalFrom(search);
  const review = useReview(project, empty);
  const memory = useMemory(project);
  const [decided, setDecided] = useState<Set<string>>(new Set());
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [group, setGroup] = useState<string>("all");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [bulkReject, setBulkReject] = useState(false);
  const items = useMemo(
    () => (review.data?.items ?? []).filter((item) => !decided.has(item.id)),
    [review.data, decided],
  );
  const shown = items.filter(
    (item) => group === "all" || item.triggers.some((trigger) => trigger.group === group),
  );
  const selected = shown.find((item) => item.id === (selectedId ?? note)) ?? shown[0] ?? null;
  // On a phone the queue and the detail are separate pages: `?note=` opens one.
  const phoneDetail = phone ? (items.find((item) => item.id === note) ?? null) : null;
  const chipRow = useScrollRow(group);
  const openNote = (id: string) => {
    if (!phone) {
      setSelectedId(id);
      return;
    }
    const params = new URLSearchParams(search);
    params.set("note", id);
    navigate(`${pathname}?${params.toString()}`);
  };
  const base = `/o/${org}/p/${project}`;
  const settingsHref = `/o/${org}/settings/recording-memory`;
  // An unknown or already-decided `?note=` on a phone shows the queue, so drop
  // it from the URL; otherwise the queue would offer Back to itself.
  const staleNote = phone && note !== null && review.data !== undefined && phoneDetail === null;
  useEffect(() => {
    if (staleNote) setQuery("note", null);
  }, [staleNote]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target;
      if (target instanceof HTMLElement && target.closest("input, textarea")) return;
      if (event.key !== "j" && event.key !== "k") return;
      const index = shown.findIndex((item) => item.id === selected?.id);
      const next = shown[event.key === "j" ? index + 1 : index - 1];
      if (next) {
        event.preventDefault();
        setSelectedId(next.id);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [shown, selected]);

  if (!isOwnerOrAdmin(principal.role)) return <NotFoundScreen path={pathname} />;

  const decide = (ids: string[]) => {
    setDecided((current) => new Set([...current, ...ids]));
    setChecked(new Set());
    setSelectedId(null);
    if (note && ids.includes(note)) setQuery("note", null);
  };
  const counts = memory.data?.counts ?? { notes: 0, decisions: 0, recaps: 0, review: 0 };
  return (
    <AppShell
      org={org}
      project={project}
      bottomNav={!phoneDetail}
      crumbs={[
        { label: "Acme Labs", to: `/o/${org}` },
        { label: project, to: base },
        { label: "Memory", to: `${base}/memory` },
        // On a phone the held note is its own page, titled for the top bar (§4 f).
        { label: phoneDetail ? "Review a note" : "Review" },
      ]}
    >
      <div className="flex flex-col gap-4">
        {phoneDetail ? null : (
          <PageHeader
            title="Memory review"
            sub="Notes the review check held back. Everything else members save goes live automatically. Owners and admins only."
            actions={
              <Link to={settingsHref} className="btn">
                <Icon name="gear" className="icon icon-sm" />
                Review check settings
              </Link>
            }
          />
        )}
        {phoneDetail ? null : (
          <div className="flex flex-wrap items-center rounded-lg border border-border-subtle bg-bg-surface pr-4">
            <MemoryTabs
              value="review"
              counts={{ ...counts, review: items.length }}
              admin
              base={base}
            />
            <span className="grow" />
            <span className="text-caption text-fg-tertiary max-md:px-4 max-md:pb-2">
              {review.data
                ? items.length > 0
                  ? `Oldest waiting: ${review.data.oldest} · median decision ${review.data.median}`
                  : `Last decision ${review.data.lastDecision}`
                : ""}
            </span>
          </div>
        )}
        {review.isError ? (
          <Banner onRetry={() => void review.refetch()}>Couldn't load the review queue.</Banner>
        ) : null}
        {!review.data ? (
          <Loading rows={4} height={96} />
        ) : items.length === 0 ? (
          <EmptyReview data={review.data} settingsHref={settingsHref} />
        ) : phoneDetail ? (
          <Detail
            item={phoneDetail}
            onApprove={() => decide([phoneDetail.id])}
            onReject={() => decide([phoneDetail.id])}
            page
          />
        ) : (
          <div className="grid gap-4 md:grid-cols-[minmax(280px,320px)_minmax(0,1fr)] lg:grid-cols-[420px_minmax(0,1fr)] xl:grid-cols-[520px_minmax(0,1fr)]">
            <Card label="Review queue" className="relative overflow-hidden">
              {checked.size > 0 ? (
                <div className="rv-bulk flex items-center gap-2 border-b border-border-subtle bg-bg-selected px-4 py-2">
                  <input
                    type="checkbox"
                    aria-label="Select all"
                    checked={checked.size === shown.length}
                    onChange={(event) =>
                      setChecked(
                        event.target.checked ? new Set(shown.map((item) => item.id)) : new Set(),
                      )
                    }
                  />
                  <b className="text-body-sm">{checked.size} selected</b>
                  <span className="grow" />
                  <button type="button" className="btn sm" onClick={() => setBulkReject(true)}>
                    <Icon name="x" className="icon icon-sm" />
                    Reject {checked.size}…
                  </button>
                  <button
                    type="button"
                    className="btn sm primary"
                    onClick={() => decide([...checked])}
                  >
                    <Icon name="check" className="icon icon-sm" />
                    Approve {checked.size}
                  </button>
                </div>
              ) : null}
              <fieldset
                ref={chipRow}
                className="hscroll gap-2 border-b border-border-subtle px-4 py-3 lg:flex-wrap"
              >
                <legend className="sr-only">Trigger filter</legend>
                {GROUPS.map((item) => {
                  const count =
                    item.id === "all"
                      ? items.length
                      : items.filter((note) =>
                          note.triggers.some((trigger) => trigger.group === item.id),
                        ).length;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      aria-pressed={group === item.id}
                      onClick={() => setGroup(item.id)}
                      className={`fchip inline-flex h-7 items-center gap-1-5 rounded-sm border px-2 text-caption ${group === item.id ? "border-border-strong bg-bg-overlay text-fg-primary" : "border-border-subtle text-fg-secondary"}`}
                    >
                      {item.label}
                      <span className="text-mono-sm text-fg-tertiary">{count}</span>
                    </button>
                  );
                })}
              </fieldset>
              <ul aria-label="Held notes">
                {shown.map((item) => (
                  <li
                    key={item.id}
                    className={`flex items-start gap-3 border-b border-border-subtle px-4 py-3 ${!phone && selected?.id === item.id ? "bg-bg-selected shadow-[inset_2px_0_0_var(--accent)]" : ""}`}
                  >
                    <input
                      type="checkbox"
                      aria-label={`Select note from ${item.author}`}
                      checked={checked.has(item.id)}
                      onChange={(event) =>
                        setChecked((current) => {
                          const next = new Set(current);
                          if (event.target.checked) next.add(item.id);
                          else next.delete(item.id);
                          return next;
                        })
                      }
                    />
                    <button
                      type="button"
                      className="flex min-w-0 flex-1 cursor-pointer flex-col gap-1-5 border-0 bg-transparent p-0 text-left text-fg-primary"
                      aria-current={!phone && selected?.id === item.id}
                      onClick={() => openNote(item.id)}
                    >
                      <span className="flex items-center gap-2">
                        {item.authorHarness ? (
                          <HarnessTile id={item.authorHarness} />
                        ) : (
                          <Avatar name={item.author} size={20} />
                        )}
                        {/* Below 1024 the source goes under the name, so neither wraps (§4 f). */}
                        <span className="flex min-w-0 flex-1 items-center gap-2 max-lg:flex-col max-lg:items-start max-lg:gap-0">
                          <b className="max-w-full truncate text-body-sm font-medium">
                            {item.author}
                          </b>
                          <span className="max-w-full truncate text-caption text-fg-tertiary">
                            {item.source}
                          </span>
                        </span>
                        <span className="shrink-0 self-start whitespace-nowrap text-caption text-fg-tertiary">
                          {item.age}
                        </span>
                      </span>
                      <span className="rv-note text-body-sm">{item.body}</span>
                      <span className="rv-chips flex flex-wrap gap-1-5">
                        {item.triggers.map((trigger) => (
                          <TriggerChip key={trigger.label} label={trigger.label} />
                        ))}
                        {/* Below 1024 a row shows two chips and a count of the rest (§4 f). */}
                        {item.triggers.length > 2 ? (
                          <span
                            className="chip-more"
                            title={item.triggers
                              .slice(2)
                              .map((trigger) => trigger.label)
                              .join(", ")}
                          >
                            +{item.triggers.length - 2}
                          </span>
                        ) : null}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
              {bulkReject ? (
                <RejectPopover
                  count={checked.size}
                  author="Each author"
                  onCancel={() => setBulkReject(false)}
                  onReject={() => {
                    setBulkReject(false);
                    decide([...checked]);
                  }}
                />
              ) : null}
            </Card>
            {selected && !phone ? (
              <Detail
                item={selected}
                onApprove={() => decide([selected.id])}
                onReject={() => decide([selected.id])}
              />
            ) : null}
          </div>
        )}
      </div>
    </AppShell>
  );
}
