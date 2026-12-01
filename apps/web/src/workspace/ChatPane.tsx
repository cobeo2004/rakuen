import { useEffect, useMemo, useRef, useState } from "react";
import type { ChatMessage, ChatTarget, TaskEventRow, WorkspaceAccess } from "./api";
import { HarnessMark, Icon, initials } from "./icons";

function harnessName(id: string | null): string {
  if (id === "claude-code") return "Claude Code";
  if (id === "codex") return "Codex";
  if (id === "cursor") return "Cursor CLI";
  if (id === "gemini") return "Gemini CLI";
  if (id === "opencode") return "OpenCode";
  return id ?? "worker";
}

function readOnlyCopy(access: WorkspaceAccess): string {
  if (access.role === "viewer") {
    return "Read-only: viewers can read this conversation but can't message the captain or workers. Ask an owner or the task's starter for steer access.";
  }
  return "Read-only: you can read this conversation but can't message it. Steer is limited to owners, admins, and the member who started this tree.";
}

export function TargetPicker({
  targets,
  theme,
  onSelect,
}: {
  targets: readonly ChatTarget[];
  theme: "light" | "dark";
  onSelect: (target: ChatTarget) => void;
}) {
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const visible = targets.filter((target) => target.title.toLowerCase().includes(needle));
  const captains = visible.filter((target) => target.role === "captain");
  const workers = visible.filter((target) => target.role === "worker");

  return (
    <div className="picker" role="listbox" aria-label="Message target">
      <label className="srch">
        <Icon name="search" className="icon icon-sm" />
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Find captain or worker…"
          aria-label="Find captain or worker"
        />
        <span className="kbd">⌘K</span>
      </label>
      <PickerGroup title="Captain" targets={captains} theme={theme} onSelect={onSelect} />
      <PickerGroup
        title="Workers in this tree"
        targets={workers}
        theme={theme}
        onSelect={onSelect}
      />
      <div className="pf">Messages are task events with a seq number, stored with the task.</div>
    </div>
  );
}

function PickerGroup({
  title,
  targets,
  theme,
  onSelect,
}: {
  title: string;
  targets: readonly ChatTarget[];
  theme: "light" | "dark";
  onSelect: (target: ChatTarget) => void;
}) {
  if (targets.length === 0) return null;
  return (
    <>
      <div className="grp">{title}</div>
      {targets.map((target) => (
        <button
          key={target.taskId}
          type="button"
          className={`it${target.current ? " on" : ""}${target.finished ? " off" : ""}`}
          role="option"
          aria-selected={target.current}
          disabled={target.finished}
          title={target.finished ? "Finished workers can be read but not messaged" : undefined}
          onClick={() => onSelect(target)}
        >
          <HarnessMark id={target.harness} theme={theme} />
          <span>
            <div className="n">{target.title}</div>
            <div className="s">{target.subtitle}</div>
          </span>
          {target.current ? (
            <Icon name="check" className="icon icon-sm" />
          ) : (
            <span className={`status ${target.status === "waiting" ? "review" : target.status}`}>
              {target.statusLabel}
            </span>
          )}
        </button>
      ))}
    </>
  );
}

export function TargetButton({
  target,
  theme,
  open,
  onClick,
}: {
  target: ChatTarget | undefined;
  theme: "light" | "dark";
  open: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className={`target${open ? " open" : ""}`}
      aria-expanded={open}
      aria-haspopup="listbox"
      title="Choose who receives your messages"
      onClick={onClick}
    >
      {target ? <HarnessMark id={target.harness} theme={theme} /> : null}
      <b>{target?.title ?? "Choose a target"}</b>
      {target ? <span className="k">{target.role}</span> : null}
      <Icon name="chevron" className="icon icon-sm" />
    </button>
  );
}

export function MessageList({
  messages,
  theme,
}: {
  messages: readonly ChatMessage[];
  theme: "light" | "dark";
}) {
  const rows = useMemo(() => {
    const nodes: { key: string; kind: "sep" | "msg"; message?: ChatMessage; turn?: number }[] = [];
    let lastTurn: number | null = null;
    for (const message of messages) {
      if (message.turn !== null && message.turn !== lastTurn) {
        nodes.push({ key: `turn-${message.turn}-${message.id}`, kind: "sep", turn: message.turn });
        lastTurn = message.turn;
      }
      nodes.push({ key: message.id, kind: "msg", message });
    }
    return nodes;
  }, [messages]);

  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = listRef.current;
    if (!node) return;
    node.scrollTop = node.scrollHeight + Math.min(messages.length, 0);
  }, [messages]);

  return (
    <div className="msgs" aria-live="polite" ref={listRef}>
      {rows.map((row) => {
        if (row.kind === "sep") {
          return (
            <div className="daysep" key={row.key}>
              Turn {row.turn}
            </div>
          );
        }
        const message = row.message;
        if (!message) return null;
        const mine = message.speaker === "user";
        return (
          <article
            key={row.key}
            className={`msg${mine ? " me" : ""}${message.queued ? " queued" : ""}`}
          >
            {mine ? (
              <span className="avatar">{initials(message.author)}</span>
            ) : (
              <HarnessMark id={message.harness ?? "claude-code"} theme={theme} />
            )}
            <div>
              <div className="who-l">
                {message.author}
                {message.speaker === "user" && message.targetTitle ? (
                  <span>→ {message.targetTitle}</span>
                ) : null}
                {message.speaker === "captain" ? (
                  <span>{harnessName(message.harness)} · to this worker</span>
                ) : null}
                {message.speaker === "worker" ? (
                  <span>{harnessName(message.harness)} · worker</span>
                ) : null}
              </div>
              <div className="bubble">{message.text}</div>
              <div className="meta">
                {message.queued ? <Icon name="pause" className="icon icon-sm" /> : null}
                {mine && !message.queued ? <Icon name="check" className="icon icon-sm" /> : null}
                {message.deliveryLabel}
              </div>
            </div>
          </article>
        );
      })}
    </div>
  );
}

export function Composer({
  access,
  target,
  draft,
  busy,
  onDraft,
  onSend,
}: {
  access: WorkspaceAccess;
  target: ChatTarget | undefined;
  draft: string;
  busy: boolean;
  onDraft: (value: string) => void;
  onSend: (mode: "steer" | "queue") => void;
}) {
  if (!access.canSteer) {
    return (
      <div className="chat-ro">
        <Icon name="lock" className="icon icon-sm" />
        <span>{readOnlyCopy(access)}</span>
      </div>
    );
  }
  const steerDisabled = busy || !target || target.finished || !target.canSteer;
  const steerTitle = !target
    ? "Choose a target"
    : target.finished
      ? "Finished workers can be read but not messaged"
      : target.canSteer
        ? "Steer the running turn"
        : `${target.harnessLabel} can't be steered mid-turn`;
  return (
    <form
      className="chat-comp"
      onSubmit={(event) => {
        event.preventDefault();
        onSend("queue");
      }}
    >
      <textarea
        className="box"
        value={draft}
        placeholder={target ? `Message ${target.title}…` : "Choose who to message…"}
        aria-label={target ? `Message ${target.title}` : "Message"}
        onChange={(event) => onDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            onSend("queue");
          }
        }}
      />
      <div className="row2">
        <span className="hint">Enter queues for the next turn</span>
        <button
          type="button"
          className="btn sm"
          disabled={steerDisabled}
          title={steerTitle}
          onClick={() => onSend("steer")}
        >
          Steer now
        </button>
        <button
          type="submit"
          className="btn sm primary"
          disabled={busy || !target || target.finished || draft.trim().length === 0}
        >
          <Icon name="send" className="icon icon-sm" />
          Queue
        </button>
      </div>
    </form>
  );
}

export function EventLog({ events }: { events: readonly TaskEventRow[] }) {
  return (
    <details className="event-log">
      <summary>Event log</summary>
      <ol>
        {events.map((event) => (
          <li key={event.id}>
            <span className="mono">seq {event.seq.toLocaleString("en-US")}</span>
            <span>{event.type}</span>
          </li>
        ))}
      </ol>
    </details>
  );
}
