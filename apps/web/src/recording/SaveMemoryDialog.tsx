import { useState } from "react";
import { type YardActor, yardJson } from "./api";

interface SavedNote {
  status?: string;
  id?: string;
  triggers?: { id: string; reason: string }[];
  error?: string;
}

/** Save a terminal snippet through the same memory API yard-mcp reads. */
export function SaveMemoryDialog({
  actor,
  taskId,
  snippet,
}: {
  actor: YardActor;
  taskId: string;
  snippet: string;
}) {
  const [body, setBody] = useState("");
  const [scope, setScope] = useState<"subtree" | "project">("subtree");
  const [result, setResult] = useState<SavedNote | null>(null);
  const [error, setError] = useState("");

  async function save(confirmSecret = false) {
    setError("");
    try {
      const saved = await yardJson<SavedNote>(actor, "/api/memory/notes", {
        method: "POST",
        body: JSON.stringify({
          projectId: "proj",
          taskId,
          body,
          snippet,
          source: "terminal",
          author: actor.userId,
          authorRole: actor.role,
          scope,
          confidence: 0.9,
          confirmSecret,
        }),
      });
      setResult(saved);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "save failed");
    }
  }

  return (
    <form
      className="flex w-full max-w-sm flex-col gap-3 rounded-lg border border-border-subtle bg-bg-raised p-4"
      onSubmit={(event) => {
        event.preventDefault();
        void save(false);
      }}
    >
      <h2 className="text-h3">Save as memory</h2>
      <pre className="overflow-auto rounded-sm bg-bg-inset p-2 text-mono text-fg-secondary">
        {snippet}
      </pre>
      <label className="flex flex-col gap-1 text-caption text-fg-tertiary">
        What agents should remember
        <textarea
          className="min-h-20 rounded-sm border border-border-default bg-bg-inset p-2 text-body text-fg-primary"
          value={body}
          onChange={(event) => setBody(event.target.value)}
          required
        />
      </label>
      <div className="flex gap-2 text-caption">
        <button
          type="button"
          className={scope === "subtree" ? "text-accent-text" : "text-fg-secondary"}
          onClick={() => setScope("subtree")}
        >
          Subtree
        </button>
        <button
          type="button"
          className={scope === "project" ? "text-accent-text" : "text-fg-secondary"}
          onClick={() => setScope("project")}
        >
          Project
        </button>
      </div>
      <p className="text-caption text-fg-tertiary">source=terminal · by {actor.userId}</p>
      {result?.status === "needs_confirm" ? (
        <button
          type="button"
          className="rounded-sm bg-status-waiting px-3 py-2 text-caption"
          onClick={() => void save(true)}
        >
          Save anyway
        </button>
      ) : (
        <button
          type="submit"
          className="rounded-sm bg-accent px-3 py-2 text-body-sm text-accent-fg"
        >
          Save note
        </button>
      )}
      {result?.status === "active" ? (
        <p className="text-caption text-status-succeeded">Auto-saved. Live now.</p>
      ) : null}
      {result?.status === "pending_review" ? (
        <p className="text-caption text-status-waiting">
          Needs review. Agents do not read it until an owner or admin approves it.
          {result.triggers?.map((trigger) => trigger.id).join(", ")}
        </p>
      ) : null}
      {error ? <p className="text-caption text-status-failed">{error}</p> : null}
    </form>
  );
}
