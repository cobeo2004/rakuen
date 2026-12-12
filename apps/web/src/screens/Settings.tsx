import { type ReactNode, useEffect, useState } from "react";
import { useRecordingSettings } from "../data/DashboardData";
import { isOwnerOrAdmin } from "../data/status";
import type { RecordingSettings } from "../data/types";
import { useLocationState } from "../router/Router";
import { AppShell } from "../shell/AppShell";
import { principalFrom } from "../shell/principal";
import {
  Banner,
  Card,
  CardHead,
  DefaultTag,
  Loading,
  NumberField,
  PageHeader,
  Toggle,
} from "../ui/primitives";
import { useScrollRow } from "../ui/responsive";
import { Icon } from "../workspace/icons";
import { NotFoundScreen } from "./NotFound";

const SECTIONS = [
  "General",
  "Members & roles",
  "Security & 2FA",
  "Recording & memory",
  "Integrations",
  "Harnesses",
];

function Row({
  title,
  body,
  children,
  locked,
}: {
  title: string;
  body?: string;
  children?: ReactNode;
  locked?: boolean;
}) {
  return (
    <div className="set-row flex items-center gap-4 border-b border-border-subtle px-4 py-3 last:border-b-0">
      <div className="flex min-w-0 flex-1 flex-col gap-0-5">
        <p className="flex items-center gap-1-5 text-body-sm font-medium">
          {title}
          {locked ? <Icon name="lock" className="icon icon-sm text-fg-tertiary" /> : null}
        </p>
        {body ? <p className="text-caption text-fg-tertiary">{body}</p> : null}
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2 max-md:justify-start">
        {children}
      </div>
    </div>
  );
}

function Check({
  label,
  checked,
  locked,
  onChange,
}: {
  label: string;
  checked: boolean;
  locked?: boolean;
  onChange?: (next: boolean) => void;
}) {
  return (
    <label className={`flex items-center gap-2 text-body-sm ${locked ? "text-fg-secondary" : ""}`}>
      <input
        type="checkbox"
        className="accent-accent"
        checked={checked}
        disabled={locked}
        onChange={(event) => onChange?.(event.target.checked)}
      />
      {label}
      {locked ? <Icon name="lock" className="icon icon-sm text-fg-tertiary" /> : null}
    </label>
  );
}

export function SettingsScreen({ org }: { org: string }) {
  const { search, pathname } = useLocationState();
  const principal = principalFrom(search);
  const query = useRecordingSettings(org);
  const [draft, setDraft] = useState<RecordingSettings | null>(null);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const navRow = useScrollRow("settings");
  useEffect(() => {
    if (query.data) setDraft(query.data);
  }, [query.data]);
  if (!isOwnerOrAdmin(principal.role)) return <NotFoundScreen path={pathname} />;
  const dirty =
    draft !== null &&
    query.data !== undefined &&
    JSON.stringify(draft) !== JSON.stringify(query.data) &&
    savedAt === null;
  const set = (patch: Partial<RecordingSettings>) => {
    setSavedAt(null);
    setDraft((current) => (current ? { ...current, ...patch } : current));
  };
  const setReview = (patch: Partial<RecordingSettings["review"]>) => {
    setSavedAt(null);
    setDraft((current) =>
      current ? { ...current, review: { ...current.review, ...patch } } : current,
    );
  };
  return (
    <AppShell
      org={org}
      crumbs={[
        { label: "Acme Labs", to: `/o/${org}` },
        { label: "Settings" },
        { label: "Recording & memory" },
      ]}
    >
      <div className="flex flex-col gap-4">
        <PageHeader
          title="Org settings"
          sub="Acme Labs (example org) · owners and admins can change these; members and viewers can't see this page."
        />
        {query.isError ? (
          <Banner onRetry={() => void query.refetch()}>Couldn't load settings.</Banner>
        ) : null}
        <div className="grid gap-4 lg:grid-cols-[180px_minmax(0,1fr)]">
          <nav
            ref={navRow}
            aria-label="Settings sections"
            className="set-nav hscroll gap-1 lg:flex-col"
          >
            {SECTIONS.map((section) =>
              section === "Recording & memory" ? (
                <span key={section} className="nav-item active" aria-current="page">
                  <Icon name="record" />
                  {section}
                </span>
              ) : (
                <button
                  type="button"
                  key={section}
                  className="nav-item border-0 bg-transparent text-left"
                  aria-disabled="true"
                  title="Not designed yet"
                >
                  {section}
                </button>
              ),
            )}
            {principal.role === "owner" ? (
              <>
                <p className="mt-3 px-2 text-micro uppercase text-fg-tertiary max-lg:mt-0 max-lg:self-center">
                  Owner only
                </p>
                <button
                  type="button"
                  className="nav-item border-0 bg-transparent text-left"
                  aria-disabled="true"
                  title="Not designed yet"
                >
                  Billing
                </button>
              </>
            ) : null}
          </nav>
          {!draft ? (
            <Loading rows={6} height={56} />
          ) : (
            <div className="flex flex-col gap-4">
              <div className="grid items-start gap-4 xl:grid-cols-2">
                <Card label="Recording">
                  <CardHead
                    title="Recording"
                    icon="record"
                    right={
                      <span className="text-caption text-fg-tertiary">
                        Terminal + desktop evidence
                      </span>
                    }
                  />
                  <Row
                    title="Record terminal and desktop while a workspace is live"
                    body="Always on. Owners and admins can pause and resume on any tree (role table)."
                    locked
                  >
                    <Toggle checked locked label="Record terminal and desktop" />
                  </Row>
                  <Row
                    title="Members can request a pause on trees they started"
                    body="An owner or admin approves or declines. Unanswered requests expire."
                  >
                    <NumberField
                      label="Request expiry"
                      value={draft.requestExpiryMin}
                      unit="min expiry"
                      onChange={(value) => set({ requestExpiryMin: value })}
                    />
                    <Toggle
                      checked={draft.memberRequestsEnabled}
                      label="Members can request a pause"
                      onChange={(value) => set({ memberRequestsEnabled: value })}
                    />
                  </Row>
                  <Row
                    title="Remind the person who paused"
                    body="Toast with Resume and Keep paused 10 min."
                  >
                    <DefaultTag />
                    <NumberField
                      label="Remind after"
                      value={draft.remindAfterMin}
                      unit="min"
                      onChange={(value) => set({ remindAfterMin: value })}
                    />
                  </Row>
                  <Row
                    title="Alert every owner and admin on the tree"
                    body="A Needs you item until someone resumes."
                  >
                    <DefaultTag />
                    <NumberField
                      label="Alert after"
                      value={draft.alertAfterMin}
                      unit="min"
                      onChange={(value) => set({ alertAfterMin: value })}
                    />
                  </Row>
                  <Row
                    title="Auto-resume a forgotten pause"
                    body="Resumes after a visible countdown; any owner or admin can extend."
                  >
                    <DefaultTag>On by default</DefaultTag>
                    <Toggle
                      checked={draft.autoResumeEnabled}
                      label="Auto-resume a forgotten pause"
                      onChange={(value) => set({ autoResumeEnabled: value })}
                    />
                  </Row>
                  <Row title="Resume after">
                    <NumberField
                      label="Resume after"
                      value={draft.autoResumeAfterMin}
                      unit="min"
                      disabled={!draft.autoResumeEnabled}
                      onChange={(value) => set({ autoResumeAfterMin: value })}
                    />
                    <NumberField
                      label="Countdown"
                      value={draft.countdownSec}
                      unit="s countdown"
                      disabled={!draft.autoResumeEnabled}
                      onChange={(value) => set({ countdownSec: value })}
                    />
                    <NumberField
                      label="Extend by"
                      value={draft.extendMin}
                      unit="min per extend"
                      disabled={!draft.autoResumeEnabled}
                      onChange={(value) => set({ extendMin: value })}
                    />
                  </Row>
                </Card>
                <Card label="Memory review check">
                  <CardHead
                    title="Memory review check"
                    icon="notes"
                    right={
                      <span className="text-caption text-fg-tertiary">Member and agent saves</span>
                    }
                  />
                  <Row
                    title="Auto-approve saves unless a trigger fires"
                    body="Applies to members and agents. Owner and admin saves go live directly (they confirm if a secret or PII trigger fires)."
                    locked
                  >
                    <Toggle checked locked label="Auto-approve saves" />
                  </Row>
                  <div className="flex flex-col gap-2 border-b border-border-subtle px-4 py-3">
                    <p className="text-body-sm font-medium">Hold for review when the note has</p>
                    <div className="flex flex-wrap gap-x-5 gap-y-2">
                      <Check label="Possible secret" checked locked />
                      <Check label="Possible PII" checked locked />
                      <Check
                        label="Contradicts or overwrites a note"
                        checked={draft.review.conflict}
                        onChange={(value) => setReview({ conflict: value })}
                      />
                      <Check
                        label="Org- or project-wide rule"
                        checked={draft.review.orgRule}
                        onChange={(value) => setReview({ orgRule: value })}
                      />
                      <Check
                        label="Security, auth or permission guidance"
                        checked={draft.review.security}
                        onChange={(value) => setReview({ security: value })}
                      />
                    </div>
                  </div>
                  <Row title="Low confidence" body="Classifier confidence below this value.">
                    <DefaultTag />
                    <NumberField
                      label="Minimum confidence"
                      value={draft.review.minConfidence}
                      step={0.05}
                      unit="confidence"
                      onChange={(value) => setReview({ minConfidence: value })}
                    />
                    <Toggle
                      checked={draft.review.lowConfidence}
                      label="Hold low-confidence notes"
                      onChange={(value) => setReview({ lowConfidence: value })}
                    />
                  </Row>
                  <Row
                    title="Very large note"
                    body="Note text over the character limit, or a snippet over the line limit."
                  >
                    <DefaultTag />
                    <NumberField
                      label="Character limit"
                      value={draft.review.maxChars}
                      unit="chars"
                      onChange={(value) => setReview({ maxChars: value })}
                    />
                    <NumberField
                      label="Line limit"
                      value={draft.review.maxLines}
                      unit="lines"
                      onChange={(value) => setReview({ maxLines: value })}
                    />
                    <Toggle
                      checked={draft.review.oversized}
                      label="Hold very large notes"
                      onChange={(value) => setReview({ oversized: value })}
                    />
                  </Row>
                </Card>
              </div>
              <footer className="flex flex-wrap items-center gap-3 text-body-sm text-fg-secondary">
                <Icon name="clock" className="icon icon-sm" />
                Changes apply to new pauses and saves.
                <span className="text-mono-sm text-fg-tertiary">{draft.audit}</span>
                <span className="grow" />
                <button
                  type="button"
                  className="btn sm"
                  onClick={() => {
                    if (query.data) setDraft(query.data);
                    setSavedAt(null);
                  }}
                >
                  Reset to defaults
                </button>
                <button
                  type="button"
                  className="btn sm primary"
                  disabled={!dirty}
                  onClick={() => setSavedAt(new Date().toISOString())}
                >
                  {dirty ? "Save changes" : "Saved"}
                </button>
              </footer>
            </div>
          )}
        </div>
      </div>
    </AppShell>
  );
}
