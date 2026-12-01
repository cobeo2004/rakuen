import { useEffect, useState } from "react";
import { type YardActor, yardJson } from "./api";

interface Settings {
  memberRequestsEnabled: boolean;
  requestExpiryMs: number;
  remindAfterMs: number;
  alertAfterMs: number;
  autoResumeEnabled: boolean;
  autoResumeAfterMs: number;
  countdownMs: number;
  extendMs: number;
  review: {
    minConfidence: number;
    maxChars: number;
    maxLines: number;
    triggers: {
      secret: boolean;
      pii: boolean;
      conflict: boolean;
      orgRule: boolean;
      security: boolean;
      lowConfidence: boolean;
      oversized: boolean;
    };
  };
}

const MINUTE = 60_000;

/** Org settings › Recording & memory. The API rejects members and viewers. */
export function SettingsPage({ actor }: { actor: YardActor }) {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [saved, setSaved] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    void yardJson<Settings>(actor, "/api/settings/recording")
      .then(setSettings)
      .catch((cause: unknown) =>
        setError(cause instanceof Error ? cause.message : "settings unavailable"),
      );
  }, [actor]);

  if (!settings) {
    return (
      <p className="p-6 text-body text-fg-secondary">{error || "Loading recording settings"}</p>
    );
  }

  async function save() {
    setError("");
    try {
      await yardJson(actor, "/api/settings/recording", {
        method: "PUT",
        body: JSON.stringify(settings),
      });
      setSaved("Saved. settings.recording_memory.updated");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "save failed");
    }
  }

  const minutes = (ms: number) => Math.round(ms / MINUTE);
  return (
    <section className="mx-auto flex w-full max-w-3xl flex-col gap-4 p-6">
      <h1 className="text-h1">Recording & memory</h1>
      <p className="text-caption text-fg-tertiary">
        Owners and admins. Changes apply to new pauses and saves. Secret and personal-information
        checks stay on.
      </p>
      <label className="flex items-center justify-between rounded-lg border border-border-subtle bg-bg-surface px-4 py-3 text-body-sm">
        Members can request a pause
        <input
          type="checkbox"
          checked={settings.memberRequestsEnabled}
          onChange={(event) =>
            setSettings({ ...settings, memberRequestsEnabled: event.target.checked })
          }
        />
      </label>
      <label className="flex items-center justify-between rounded-lg border border-border-subtle bg-bg-surface px-4 py-3 text-body-sm">
        Request expiry (minutes)
        <input
          className="w-16 rounded-sm bg-bg-inset px-2 py-1 text-right font-mono"
          type="number"
          value={minutes(settings.requestExpiryMs)}
          onChange={(event) =>
            setSettings({ ...settings, requestExpiryMs: Number(event.target.value) * MINUTE })
          }
        />
      </label>
      <label className="flex items-center justify-between rounded-lg border border-border-subtle bg-bg-surface px-4 py-3 text-body-sm">
        Auto-resume a forgotten pause
        <input
          type="checkbox"
          checked={settings.autoResumeEnabled}
          onChange={(event) =>
            setSettings({ ...settings, autoResumeEnabled: event.target.checked })
          }
        />
      </label>
      <label className="flex items-center justify-between rounded-lg border border-border-subtle bg-bg-surface px-4 py-3 text-body-sm">
        Resume after (minutes)
        <input
          className="w-16 rounded-sm bg-bg-inset px-2 py-1 text-right font-mono"
          type="number"
          value={minutes(settings.autoResumeAfterMs)}
          onChange={(event) =>
            setSettings({ ...settings, autoResumeAfterMs: Number(event.target.value) * MINUTE })
          }
        />
      </label>
      <label className="flex items-center justify-between rounded-lg border border-border-subtle bg-bg-surface px-4 py-3 text-body-sm">
        Hold when confidence is under
        <input
          className="w-16 rounded-sm bg-bg-inset px-2 py-1 text-right font-mono"
          type="number"
          step="0.05"
          value={settings.review.minConfidence}
          onChange={(event) =>
            setSettings({
              ...settings,
              review: { ...settings.review, minConfidence: Number(event.target.value) },
            })
          }
        />
      </label>
      <label className="flex items-center justify-between rounded-lg border border-border-subtle bg-bg-surface px-4 py-3 text-body-sm">
        Org- or project-wide rule
        <input
          type="checkbox"
          checked={settings.review.triggers.orgRule}
          onChange={(event) =>
            setSettings({
              ...settings,
              review: {
                ...settings.review,
                triggers: { ...settings.review.triggers, orgRule: event.target.checked },
              },
            })
          }
        />
      </label>
      <div className="flex items-center gap-3">
        <button
          type="button"
          className="rounded-sm bg-accent px-3 py-2 text-body-sm text-accent-fg"
          onClick={() => void save()}
        >
          Save changes
        </button>
        {saved ? <span className="text-caption text-status-succeeded">{saved}</span> : null}
        {error ? <span className="text-caption text-status-failed">{error}</span> : null}
      </div>
    </section>
  );
}
