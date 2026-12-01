import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  type ChatTarget,
  loadChat,
  loadWorkspace,
  openEventStream,
  sendChat,
  sessionKey,
  taskIdFromLocation,
} from "./api";
import { Composer, EventLog, MessageList, TargetButton, TargetPicker } from "./ChatPane";
import { HarnessMark, Icon, initials } from "./icons";
import {
  breakpointFor,
  collapsePane,
  DEFAULT_LAYOUT,
  expandPane,
  fractionFromPixels,
  HANDLE_WIDTH,
  LAYOUT_STORAGE_KEY,
  PANE_MIN,
  type PaneId,
  paneTitle,
  readLayout,
  resolvePanes,
  STRIP_WIDTH,
  shouldSnapCollapsed,
  type WorkspaceLayoutV1,
  widthsFor,
  writeLayout,
} from "./layout";

function clock(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
}

function useViewportWidth(): number {
  const [width, setWidth] = useState(() => window.innerWidth);
  useEffect(() => {
    const onResize = () => setWidth(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  return width;
}

export function Workspace() {
  const taskId = taskIdFromLocation();
  const who = sessionKey();
  const queryClient = useQueryClient();
  const viewport = useViewportWidth();
  const breakpoint = breakpointFor(viewport);
  const [theme, setTheme] = useState<"light" | "dark">(() =>
    document.documentElement.dataset.theme === "light" ? "light" : "dark",
  );
  const [layout, setLayout] = useState<WorkspaceLayoutV1>(() => {
    try {
      return readLayout(localStorage.getItem(LAYOUT_STORAGE_KEY));
    } catch {
      return DEFAULT_LAYOUT;
    }
  });
  const [saved, setSaved] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [pickerOpen, setPickerOpen] = useState(
    () => new URLSearchParams(window.location.search).get("picker") === "1",
  );
  const [targetId, setTargetId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [hotHandle, setHotHandle] = useState<PaneId | null>(null);
  const [seenSeq, setSeenSeq] = useState(0);
  const panesRef = useRef<HTMLDivElement>(null);
  const [rowWidth, setRowWidth] = useState(0);

  const workspace = useQuery({
    queryKey: ["workspace", taskId, who],
    queryFn: () => loadWorkspace(taskId),
  });
  const chat = useQuery({
    queryKey: ["chat", taskId, who],
    queryFn: () => loadChat(taskId),
    enabled: workspace.isSuccess,
  });

  useEffect(() => {
    const timer = window.setInterval(() => setElapsed((value) => value + 1), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(LAYOUT_STORAGE_KEY, writeLayout(layout));
      setSaved(true);
    } catch {
      setSaved(false);
    }
  }, [layout]);

  useEffect(() => {
    const node = panesRef.current;
    if (!node) return;
    const observer = new ResizeObserver(() => setRowWidth(node.clientWidth));
    observer.observe(node);
    setRowWidth(node.clientWidth);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!workspace.isSuccess) return;
    return openEventStream(taskId, () => {
      void queryClient.invalidateQueries({ queryKey: ["chat", taskId, who] });
    });
  }, [workspace.isSuccess, taskId, who, queryClient]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.closest("input, textarea") !== null || target.isContentEditable)
      ) {
        return;
      }
      if (!event.metaKey && !event.ctrlKey) return;
      const index = event.key === "1" ? 0 : event.key === "2" ? 1 : event.key === "3" ? 2 : -1;
      if (index >= 0) {
        const id = layout.order[index];
        if (!id) return;
        event.preventDefault();
        setLayout((current) => expandPane(current, id, breakpoint));
      } else if (event.key === "\\") {
        event.preventDefault();
        setLayout((current) => collapsePane(current, current.focused, breakpoint));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [breakpoint, layout.order]);

  const resolved = useMemo(() => resolvePanes(layout, breakpoint), [layout, breakpoint]);
  const openPanes = resolved.filter((pane) => pane.mode === "open").map((pane) => pane.id);
  const stripCount = resolved.filter((pane) => pane.mode === "strip").length;
  const handleCount = Math.max(0, openPanes.length - 1);
  const available = Math.max(0, rowWidth - stripCount * STRIP_WIDTH - handleCount * HANDLE_WIDTH);
  const widths = widthsFor(openPanes, layout.fractions, available);

  const targets = workspace.data?.targets ?? [];
  const selected =
    targets.find((target) => target.taskId === targetId) ??
    targets.find((target) => target.current && !target.finished) ??
    targets.find((target) => !target.finished);

  const chatOpen =
    breakpoint === "narrow"
      ? layout.narrowPrimary === "chat"
      : resolved.some((pane) => pane.id === "chat" && pane.mode === "open");
  useEffect(() => {
    if (!chatOpen) return;
    const max = (chat.data?.messages ?? []).reduce(
      (maxSeq, message) => Math.max(maxSeq, message.seq),
      0,
    );
    setSeenSeq(max);
  }, [chatOpen, chat.data]);
  const unread = (chat.data?.messages ?? []).filter(
    (message) => message.seq > seenSeq && message.speaker !== "user",
  ).length;

  const send = useMutation({
    mutationFn: (mode: "steer" | "queue") => {
      if (!selected) throw new Error("Choose who to message");
      return sendChat(taskId, { text: draft, targetTaskId: selected.taskId, mode });
    },
    onSuccess: (result) => {
      setDraft("");
      queryClient.setQueryData(["chat", taskId, who], (current: unknown) => {
        if (!current || typeof current !== "object") return current;
        return { ...current, messages: result.messages, events: result.events };
      });
    },
  });

  function applyTheme(next: "light" | "dark") {
    setTheme(next);
    if (next === "light") document.documentElement.dataset.theme = "light";
    else delete document.documentElement.dataset.theme;
    try {
      localStorage.setItem("rakuen.theme", next);
    } catch {
      // Private mode can reject the write. The attribute still applies.
    }
  }

  function chooseTarget(target: ChatTarget) {
    setTargetId(target.taskId);
    setPickerOpen(false);
    if (breakpoint === "two" && (target.role === "worker" || target.role === "captain")) {
      setLayout((current) => ({ ...current, lastCompanion: "chat" }));
    }
  }

  function resizeHandle(id: "terminal" | "chat") {
    const pixels = widths[id];
    return (
      <div key={`handle-${id}`} className="handle-wrap">
        <hr
          className={`handle${hotHandle === id ? " hot" : ""}`}
          aria-orientation="vertical"
          aria-label={`${paneTitle(id)} width`}
          aria-valuemin={PANE_MIN[id]}
          aria-valuemax={Math.max(PANE_MIN[id], available)}
          aria-valuenow={pixels}
          tabIndex={0}
          onPointerDown={(event) => {
            const handle = event.currentTarget;
            const startX = event.clientX;
            const startPx = widths[id];
            handle.setPointerCapture(event.pointerId);
            setHotHandle(id);
            const move = (ev: PointerEvent) => {
              const next = startPx + (ev.clientX - startX);
              setLayout((current) => ({
                ...current,
                fractions: fractionFromPixels(current.fractions, id, next, available),
              }));
            };
            const up = (ev: PointerEvent) => {
              const next = startPx + (ev.clientX - startX);
              if (shouldSnapCollapsed(next, id)) {
                setLayout((current) => collapsePane(current, id, breakpoint));
              }
              setHotHandle(null);
              handle.removeEventListener("pointermove", move);
              handle.removeEventListener("pointerup", up);
            };
            handle.addEventListener("pointermove", move);
            handle.addEventListener("pointerup", up);
          }}
          onDoubleClick={() => {
            setLayout((current) => ({ ...current, fractions: { ...DEFAULT_LAYOUT.fractions } }));
          }}
          onKeyDown={(event) => {
            const delta = event.key === "ArrowLeft" ? -16 : event.key === "ArrowRight" ? 16 : 0;
            if (delta !== 0) {
              event.preventDefault();
              setLayout((current) => ({
                ...current,
                fractions: fractionFromPixels(current.fractions, id, widths[id] + delta, available),
              }));
            } else if (event.key === "Home") {
              event.preventDefault();
              setLayout((current) => ({
                ...current,
                fractions: fractionFromPixels(current.fractions, id, PANE_MIN[id], available),
              }));
            } else if (event.key === "End") {
              event.preventDefault();
              setLayout((current) => ({
                ...current,
                fractions: fractionFromPixels(current.fractions, id, available * 0.8, available),
              }));
            }
          }}
          onFocus={() => setHotHandle(id)}
          onBlur={() => setHotHandle((current) => (current === id ? null : current))}
        />
        {hotHandle === id ? (
          <span className="tip">
            {paneTitle(id)} {pixels} px · min {PANE_MIN[id]} · double-click resets
          </span>
        ) : null}
      </div>
    );
  }

  const access = workspace.data?.access;
  const task = workspace.data?.task;
  const actorName =
    new URLSearchParams(window.location.search).get("name") ??
    (access?.role === "viewer" ? "Avery Q." : "Simon N.");
  const crumbs = workspace.data
    ? [
        workspace.data.orgName,
        workspace.data.projectName,
        workspace.data.treeKey,
        task?.title ?? "",
        "Workspace",
      ]
    : ["Rakuen"];
  const shownCrumbs = breakpoint === "narrow" ? crumbs.slice(-3) : crumbs;

  const messages = chat.data?.messages ?? [];
  const events = chat.data?.events ?? [];

  function submit(mode: "steer" | "queue") {
    if (!access?.canSteer || draft.trim().length === 0) return;
    send.mutate(mode);
  }

  return (
    <div className="shell has-rail" data-breakpoint={breakpoint} data-theme-shown={theme}>
      <aside className="rail" aria-label="Primary">
        <img className="brand-icon brand-on-dark" src="/brand/rakuen-icon-dark.svg" alt="Rakuen" />
        <img className="brand-icon brand-on-light" src="/brand/rakuen-icon.svg" alt="" />
        <span className="rail-org" title="Acme Labs (example org)">
          AL
        </span>
        <button type="button" className="rail-item" title="Overview">
          <Icon name="home" />
        </button>
        <button type="button" className="rail-item active" title="Task trees" aria-current="page">
          <Icon name="tree" />
        </button>
        <button type="button" className="rail-item" title="Needs you">
          <Icon name="inbox" />
          <span className="rail-dot" />
        </button>
        <button type="button" className="rail-item" title="Evidence">
          <Icon name="image" />
        </button>
        <button
          type="button"
          className="rail-item theme"
          title={theme === "dark" ? "Switch to light" : "Switch to dark"}
          onClick={() => applyTheme(theme === "dark" ? "light" : "dark")}
        >
          <Icon name={theme === "dark" ? "sun" : "moon"} />
        </button>
        <div className="rail-foot">
          <span className="avatar" title={actorName}>
            {initials(actorName)}
          </span>
        </div>
      </aside>
      <header className="topbar">
        <nav className="crumbs" aria-label="Breadcrumb">
          {shownCrumbs.map((crumb, index) => (
            <span key={crumb}>
              {index > 0 ? <span className="sep"> / </span> : null}
              {index === shownCrumbs.length - 1 ? <b>{crumb}</b> : crumb}
            </span>
          ))}
        </nav>
      </header>
      <main className="ws-main">
        {workspace.isError ? (
          <p className="banner" role="alert">
            The workspace API is not reachable ({workspace.error.message}). Start yardd with{" "}
            <span className="mono">YARDD_WORKSPACE_DEV=1</span>.
          </p>
        ) : null}
        <div className="ws-head">
          {task ? <HarnessMark id={task.harness} theme={theme} /> : null}
          {task ? (
            <span className={`status ${task.status}`}>{task.statusLabel}</span>
          ) : (
            <span className="status">Loading</span>
          )}
          <h1 className="h1">{task?.title ?? "Task workspace"}</h1>
          {task && breakpoint !== "narrow" ? (
            <span className="sub">
              {task.role === "captain" ? "Captain" : "Worker"} · depth {task.depth} ·{" "}
              {task.workspaceName}
            </span>
          ) : null}
          <span className="grow" />
          <span
            className="rec-pill"
            title="Recording terminal (asciinema cast) and desktop as task evidence. Secrets are redacted before storage. The capture itself lands with the terminal pane."
          >
            <span className="rd" />
            <b>REC</b>
            terminal + desktop
            <span className="mono">{clock(elapsed)}</span>
            {access?.canPauseRecording ? (
              <button
                type="button"
                className="pill-act"
                title="Pause recording (owners and admins). Server enforcement lands with the terminal pane."
                onClick={() =>
                  setNotice("Recording pause is enforced on the server with the terminal pane.")
                }
              >
                <Icon name="pause" className="icon icon-sm" />
              </button>
            ) : null}
          </span>
          {access?.role === "viewer" ? (
            <span className="role-chip">
              <Icon name="eye" className="icon icon-sm" />
              Viewer · read-only
            </span>
          ) : null}
          {access && access.role !== "viewer" && breakpoint !== "narrow" ? (
            <>
              <fieldset className="seg">
                <legend className="sr-only">Layout presets</legend>
                <button
                  type="button"
                  className={layout.preset === "three" ? "on" : ""}
                  onClick={() => setLayout((current) => ({ ...current, preset: "three" }))}
                >
                  <Icon name="layout" className="icon icon-sm" />3 panes
                </button>
                <button
                  type="button"
                  className={layout.preset === "focus" ? "on" : ""}
                  onClick={() => setLayout((current) => ({ ...current, preset: "focus" }))}
                >
                  Focus
                </button>
              </fieldset>
              <button
                type="button"
                className="btn sm ghost"
                onClick={() => setLayout(DEFAULT_LAYOUT)}
              >
                Reset layout
              </button>
              {saved ? <span className="saved">Layout saved</span> : null}
              {access.canControlTask ? (
                <button
                  type="button"
                  className="btn sm"
                  onClick={() => setNotice("Task pause waits for the scheduler.")}
                >
                  <Icon name="pause" className="icon icon-sm" />
                  Pause
                </button>
              ) : null}
              {access.canControlTask ? (
                <button
                  type="button"
                  className="btn sm danger"
                  onClick={() => setNotice("Task stop waits for the scheduler.")}
                >
                  <Icon name="stop" className="icon icon-sm" />
                  Stop
                </button>
              ) : null}
            </>
          ) : null}
        </div>
        {notice ? (
          <p className="notice" role="status">
            {notice}
          </p>
        ) : null}
        {send.isError ? (
          <p className="banner" role="alert">
            {send.error.message}
          </p>
        ) : null}

        {breakpoint === "narrow" ? (
          <div className="tabs switcher" role="tablist" aria-label="Workspace panes">
            {(["terminal", "chat", "desktop"] as const).map((id) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={layout.narrowPrimary === id}
                className={`tab${layout.narrowPrimary === id ? " active" : ""}`}
                onClick={() => setLayout((current) => expandPane(current, id, "narrow"))}
              >
                <Icon
                  name={id === "terminal" ? "terminal" : id === "chat" ? "message" : "monitor"}
                  className="icon icon-sm"
                />
                {paneTitle(id)}
                {id === "terminal" ? <span className="mini-chip rec">REC</span> : null}
                {id === "chat" && unread > 0 ? <span className="badge">{unread}</span> : null}
                {id === "desktop" ? <span className="dot live" /> : null}
              </button>
            ))}
            <span className="grow" />
            <span className="saved">Primary: {paneTitle(layout.narrowPrimary)}</span>
          </div>
        ) : null}

        <div className="panes" id="panes" ref={panesRef}>
          {resolved.map((pane, index) => {
            const previous = resolved
              .slice(0, index)
              .reverse()
              .find((item) => item.mode === "open");
            const handle =
              pane.mode === "open" &&
              previous &&
              (previous.id === "terminal" || previous.id === "chat")
                ? resizeHandle(previous.id)
                : null;
            if (pane.mode === "hidden") return null;
            if (pane.mode === "strip") {
              return (
                <span key={pane.id}>
                  <button
                    type="button"
                    className="strip"
                    title={`${paneTitle(pane.id)} (collapsed) · click or ⌘${index + 1} to expand`}
                    onClick={() => setLayout((current) => expandPane(current, pane.id, breakpoint))}
                  >
                    <Icon
                      name={
                        pane.id === "terminal"
                          ? "terminal"
                          : pane.id === "chat"
                            ? "message"
                            : "monitor"
                      }
                      className="icon icon-sm"
                    />
                    <span className="vt">
                      {paneTitle(pane.id)}
                      {pane.id === "desktop" ? " · agent driving" : ""}
                    </span>
                    <span className={`dot${pane.id === "desktop" ? " live" : ""}`} />
                  </button>
                </span>
              );
            }
            const style = { width: widths[pane.id], flex: "none" as const };
            return (
              <span key={pane.id} style={{ display: "contents" }}>
                {handle}
                {pane.id === "terminal" ? (
                  <section
                    className="pane term"
                    style={style}
                    aria-label="Terminal"
                    onMouseDown={() =>
                      setLayout((current) => ({ ...current, focused: "terminal" }))
                    }
                  >
                    <PaneHead
                      icon="terminal"
                      title="Terminal"
                      meta={
                        task
                          ? `${task.workspaceName} · ${task.shell} · ${task.columns}×${task.rows}`
                          : "waiting for yardd"
                      }
                      rec
                      access={access}
                      onMaximise={() =>
                        setLayout((current) => ({
                          ...current,
                          preset: "focus",
                          focused: "terminal",
                        }))
                      }
                      onCollapse={() =>
                        setLayout((current) => collapsePane(current, "terminal", breakpoint))
                      }
                    />
                    <div className="term-body">
                      <div className="gutter" aria-hidden="true" />
                      <div className="term-mount" data-terminal-mount>
                        <p className="mount-note">
                          Terminal mounts here. The live PTY is the terminal pane.
                        </p>
                      </div>
                    </div>
                    <div className={`term-foot${access && !access.canSteer ? " ro" : ""}`}>
                      <Icon
                        name={access && !access.canSteer ? "lock" : "terminal"}
                        className="icon icon-sm"
                      />
                      {!access
                        ? "Connecting…"
                        : access.canSteer
                          ? `Typing as ${actorName} · every keystroke is attributed and recorded`
                          : access.role === "viewer"
                            ? "Read-only: output streams live; yardd rejects input from viewers. Copy still works."
                            : "Read-only: output streams live; yardd rejects input without steer on this tree. Copy still works."}
                    </div>
                  </section>
                ) : null}
                {pane.id === "chat" ? (
                  <section
                    className="pane chat"
                    style={style}
                    aria-label="Chat"
                    onMouseDown={() => setLayout((current) => ({ ...current, focused: "chat" }))}
                  >
                    <div className="pane-head">
                      <Icon name="message" />
                      <span className="t">Chat</span>
                      <TargetButton
                        target={selected}
                        theme={theme}
                        open={pickerOpen}
                        onClick={() => setPickerOpen((open) => !open)}
                      />
                      <span className="grow" />
                      <button
                        type="button"
                        className="ib"
                        title="Collapse (⌘\\)"
                        onClick={() =>
                          setLayout((current) => collapsePane(current, "chat", breakpoint))
                        }
                      >
                        <Icon name="panel" className="icon icon-sm" />
                      </button>
                    </div>
                    {pickerOpen ? (
                      <TargetPicker targets={targets} theme={theme} onSelect={chooseTarget} />
                    ) : null}
                    {chat.isError ? <p className="banner">{chat.error.message}</p> : null}
                    <MessageList messages={messages} theme={theme} />
                    <EventLog events={events} />
                    {access ? (
                      <Composer
                        access={access}
                        target={selected}
                        draft={draft}
                        busy={send.isPending}
                        onDraft={setDraft}
                        onSend={submit}
                      />
                    ) : null}
                  </section>
                ) : null}
                {pane.id === "desktop" ? (
                  <section
                    className="pane desk"
                    style={style}
                    aria-label="Desktop"
                    onMouseDown={() => setLayout((current) => ({ ...current, focused: "desktop" }))}
                  >
                    <PaneHead
                      icon="monitor"
                      title="Desktop"
                      meta={
                        task ? `${task.workspaceName} · ${task.desktopSize}` : "waiting for yardd"
                      }
                      rec
                      access={access}
                      onMaximise={() =>
                        setLayout((current) => ({
                          ...current,
                          preset: "focus",
                          focused: "desktop",
                        }))
                      }
                      onCollapse={() =>
                        setLayout((current) => collapsePane(current, "desktop", breakpoint))
                      }
                    />
                    <div className="dbar2">
                      {access?.canTakeDesktop ? (
                        <fieldset className="seg">
                          <legend className="sr-only">Desktop mode</legend>
                          <span className="on">
                            <Icon name="eye" className="icon icon-sm" />
                            View
                          </span>
                          <span title="Desktop control is a later pane">
                            <Icon name="monitor" className="icon icon-sm" />
                            Control
                          </span>
                        </fieldset>
                      ) : null}
                      <span className="who">
                        {task ? <HarnessMark id={task.harness} theme={theme} /> : null}
                        <b>Agent driving</b>
                      </span>
                      <span className="grow" />
                      {access?.canTakeDesktop ? (
                        <button
                          type="button"
                          className="btn primary sm"
                          disabled
                          title="Desktop control is a later pane"
                        >
                          Take control
                        </button>
                      ) : null}
                    </div>
                    <div className="stage" data-desktop-mount>
                      <div className="frame">
                        <p className="mount-note">Live desktop mounts here.</p>
                        <span className="frame-tag">
                          <Icon name="eye" className="icon icon-sm" />
                          View only
                        </span>
                      </div>
                    </div>
                    <div className="dfoot2">
                      <Icon
                        name={access?.canTakeDesktop ? "eye" : "lock"}
                        className="icon icon-sm"
                      />
                      {!access
                        ? "Connecting…"
                        : access.canTakeDesktop
                          ? "Take control pauses the agent at its next safe point"
                          : access.role === "viewer"
                            ? "Viewers watch only; control is not offered."
                            : "Control is not offered without steer on this tree."}
                    </div>
                  </section>
                ) : null}
              </span>
            );
          })}
        </div>

        {breakpoint === "narrow" && layout.narrowPrimary !== "chat" ? (
          <div className="dock">
            {access?.canSteer ? (
              <>
                <TargetButton
                  target={selected}
                  theme={theme}
                  open={pickerOpen}
                  onClick={() => setPickerOpen((open) => !open)}
                />
                <input
                  className="box"
                  value={draft}
                  placeholder={selected ? `Message ${selected.title}…` : "Message…"}
                  aria-label="Message"
                  onChange={(event) => setDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      submit("queue");
                    }
                  }}
                />
                <button
                  type="button"
                  className="btn primary"
                  disabled={send.isPending || draft.trim().length === 0}
                  onClick={() => submit("queue")}
                >
                  <Icon name="send" className="icon icon-sm" />
                  Queue
                </button>
              </>
            ) : (
              <div className="chat-ro dock-ro">
                <Icon name="lock" className="icon icon-sm" />
                <span>
                  Read-only: viewers can read this conversation but can't message the captain or
                  workers.
                </span>
              </div>
            )}
          </div>
        ) : null}
        {breakpoint === "narrow" && pickerOpen && layout.narrowPrimary !== "chat" ? (
          <div className="dock-picker">
            <TargetPicker targets={targets} theme={theme} onSelect={chooseTarget} />
          </div>
        ) : null}
      </main>
    </div>
  );
}

function PaneHead({
  icon,
  title,
  meta,
  rec,
  access,
  onMaximise,
  onCollapse,
}: {
  icon: "terminal" | "monitor";
  title: string;
  meta: string;
  rec: boolean;
  access: { canSteer: boolean } | undefined;
  onMaximise: () => void;
  onCollapse: () => void;
}) {
  return (
    <div className="pane-head">
      <Icon name={icon} />
      <span className="t">{title}</span>
      <span className="m">{meta}</span>
      {rec ? <span className="mini-chip rec">REC</span> : null}
      {access ? (
        access.canSteer ? (
          <span className="mini-chip rw">Read-write</span>
        ) : (
          <span className="mini-chip ro">
            <Icon name="lock" className="icon icon-sm" />
            Read-only
          </span>
        )
      ) : null}
      <span className="grow" />
      <button type="button" className="ib" title="Maximise" onClick={onMaximise}>
        <Icon name="maximize" className="icon icon-sm" />
      </button>
      <button type="button" className="ib" title="Collapse (⌘\\)" onClick={onCollapse}>
        <Icon name="panel" className="icon icon-sm" />
      </button>
    </div>
  );
}
