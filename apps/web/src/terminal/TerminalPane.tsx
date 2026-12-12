import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import { useEffect, useRef, useState } from "react";
import "@xterm/xterm/css/xterm.css";
import {
  afterKey,
  applyMods,
  canFit,
  type ExtraKey,
  isTypedKey,
  KEY_ROW,
  keyData,
  type Latch,
  type Modifier,
  nextLatch,
  pinchFontSize,
  TERMINAL_FONT_SIZE,
} from "./keys";
import { ptySocketUrl, reconnectDelayMs, type TerminalConnection } from "./protocol";

export interface TerminalPaneProps {
  taskId: string;
  /** yardd origin, `ws://` or `http://`. */
  endpoint: string;
  role: TerminalConnection["role"];
  userId: string;
  startedBy?: string;
  displayName: string;
  /** Shown in the pane header before the live size. */
  workspaceLabel?: string;
}

type PaneMode = "connecting" | "read-write" | "read-only" | "closed";

/**
 * Self-contained terminal. The workspace layout mounts this into its own
 * pane; it does not know about chat or the desktop. Input is also checked
 * on the server.
 */
export function TerminalPane({
  taskId,
  endpoint,
  role,
  userId,
  startedBy,
  displayName,
  workspaceLabel = "ws · sh",
}: TerminalPaneProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useState<PaneMode>("connecting");
  const [size, setSize] = useState({ cols: 80, rows: 24 });
  const [seq, setSeq] = useState(0);
  // The extra-keys row (touch): ctrl and alt latch for one key or lock.
  const [latch, setLatch] = useState<Record<Modifier, Latch>>({ ctrl: "off", alt: "off" });
  const latchRef = useRef(latch);
  latchRef.current = latch;
  const lastTapRef = useRef<Record<Modifier, number>>({ ctrl: 0, alt: 0 });
  const inputRef = useRef<((data: string) => void) | null>(null);
  const focusRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const term = new Terminal({
      cursorBlink: true,
      scrollback: 10_000,
      fontFamily: "JetBrains Mono, ui-monospace, SFMono-Regular, Menlo, monospace",
      fontSize: TERMINAL_FONT_SIZE,
      lineHeight: 1.5,
      theme: themeFromTokens(),
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(host);
    let stopped = false;
    // xterm's fit reads the renderer's cell size, which isn't there while the
    // pane is hidden (a phone tab, a collapsed pane) or after dispose; it then
    // throws "reading 'dimensions'" (QA, 390 and 768). Skip until it can measure.
    const safeFit = (): boolean => {
      if (stopped || !canFit(host)) return false;
      try {
        fit.fit();
        return true;
      } catch {
        return false;
      }
    };
    safeFit();
    let socket: WebSocket | null = null;
    let attempt = 0;
    let timer = 0;
    let sawExit = false;
    const writable = { current: false };

    const send = (message: unknown) => {
      if (socket && socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify(message));
      }
    };

    const connect = () => {
      if (stopped) return;
      const cols = term.cols || 80;
      const rows = term.rows || 24;
      setSize({ cols, rows });
      const url = ptySocketUrl({ taskId, endpoint, role, userId, startedBy, cols, rows });
      const next = new WebSocket(url);
      socket = next;
      next.addEventListener("message", (event) => {
        const message = JSON.parse(String(event.data)) as {
          type?: string;
          data?: string;
          mode?: "read-write" | "read-only";
          scrollback?: string;
          cols?: number;
          rows?: number;
          code?: number | null;
        };
        if (message.type === "ready") {
          attempt = 0;
          const readWrite = message.mode === "read-write";
          writable.current = readWrite;
          term.options.disableStdin = !readWrite;
          term.options.cursorBlink = readWrite;
          setMode(readWrite ? "read-write" : "read-only");
          if (message.scrollback) term.write(message.scrollback);
          return;
        }
        if (message.type === "output" && message.data) {
          term.write(message.data);
          setSeq((value) => value + 1);
          return;
        }
        if (message.type === "resized" && message.cols && message.rows) {
          setSize({ cols: message.cols, rows: message.rows });
        }
        if (message.type === "exit") {
          sawExit = true;
          setMode("closed");
          term.write("\r\n[pty closed]\r\n");
        }
      });
      next.addEventListener("close", () => {
        if (stopped || sawExit) return;
        setMode("connecting");
        timer = window.setTimeout(connect, reconnectDelayMs(attempt));
        attempt += 1;
      });
    };

    const input = (data: string) => {
      if (!writable.current) return;
      send({ type: "input", data });
    };
    inputRef.current = input;
    focusRef.current = () => term.focus();
    const onData = term.onData((data) => {
      const held = latchRef.current;
      if ((held.ctrl !== "off" || held.alt !== "off") && isTypedKey(data)) {
        input(applyMods(data, { ctrl: held.ctrl !== "off", alt: held.alt !== "off" }));
        setLatch({ ctrl: afterKey(held.ctrl), alt: afterKey(held.alt) });
        return;
      }
      input(data);
    });
    const refit = () => {
      if (!safeFit()) return;
      setSize({ cols: term.cols, rows: term.rows });
      send({ type: "resize", cols: term.cols, rows: term.rows });
    };
    const observer = new ResizeObserver(refit);
    observer.observe(host);
    // Pinch zooms this view's text between 10 and 16px (B-51 handoff, Workspace).
    let pinch: { distance: number; size: number } | null = null;
    const spread = (event: TouchEvent) => {
      const [a, b] = [event.touches[0], event.touches[1]];
      return a && b ? Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) : 0;
    };
    const onTouchStart = (event: TouchEvent) => {
      if (event.touches.length !== 2) return;
      pinch = { distance: spread(event), size: term.options.fontSize ?? TERMINAL_FONT_SIZE };
    };
    const onTouchMove = (event: TouchEvent) => {
      if (!pinch || event.touches.length !== 2 || pinch.distance === 0) return;
      event.preventDefault();
      const next = pinchFontSize(pinch.size, spread(event) / pinch.distance);
      if (next !== term.options.fontSize) {
        term.options.fontSize = next;
        refit();
      }
    };
    const onTouchEnd = (event: TouchEvent) => {
      if (event.touches.length < 2) pinch = null;
    };
    host.addEventListener("touchstart", onTouchStart, { passive: true });
    host.addEventListener("touchmove", onTouchMove, { passive: false });
    host.addEventListener("touchend", onTouchEnd);
    host.addEventListener("touchcancel", onTouchEnd);
    connect();

    return () => {
      stopped = true;
      window.clearTimeout(timer);
      observer.disconnect();
      host.removeEventListener("touchstart", onTouchStart);
      host.removeEventListener("touchmove", onTouchMove);
      host.removeEventListener("touchend", onTouchEnd);
      host.removeEventListener("touchcancel", onTouchEnd);
      onData.dispose();
      inputRef.current = null;
      focusRef.current = null;
      socket?.close();
      // xterm's viewport queues a scroll-area sync with setTimeout when it
      // opens; disposing before that runs throws "reading 'dimensions'" (QA, at
      // 390 and 768: a quick remount or tab switch). Detach now, dispose after it.
      term.element?.remove();
      window.setTimeout(() => term.dispose(), 0);
    };
  }, [endpoint, role, startedBy, taskId, userId]);

  const readWrite = mode === "read-write";
  const pressKey = (id: ExtraKey | Modifier) => {
    if (id === "ctrl" || id === "alt") {
      const now = performance.now();
      const since = now - lastTapRef.current[id];
      lastTapRef.current[id] = now;
      setLatch((current) => ({ ...current, [id]: nextLatch(current[id], since) }));
      return;
    }
    const held = latchRef.current;
    inputRef.current?.(keyData(id, { ctrl: held.ctrl !== "off", alt: held.alt !== "off" }));
    setLatch({ ctrl: afterKey(held.ctrl), alt: afterKey(held.alt) });
    focusRef.current?.();
  };
  return (
    <section className="flex h-full min-h-0 flex-col overflow-hidden rounded-lg border border-border-subtle bg-bg-surface">
      <header className="flex h-10 shrink-0 items-center gap-3 border-b border-border-subtle px-3">
        <span className="shrink-0 text-body-sm text-fg-primary">Terminal</span>
        <span className="min-w-0 truncate font-mono text-fg-tertiary">
          {workspaceLabel} · {size.cols}×{size.rows}
        </span>
        <span
          className="ml-auto shrink-0 whitespace-nowrap rounded-sm px-2 py-0-5 text-micro"
          style={{
            color: readWrite ? "var(--status-succeeded)" : "var(--fg-secondary)",
            background: readWrite
              ? "color-mix(in srgb, var(--status-succeeded) 14%, transparent)"
              : "var(--bg-overlay)",
          }}
        >
          {mode === "connecting" ? "Connecting" : readWrite ? "Read-write" : "Read-only"}
        </span>
      </header>
      <div ref={hostRef} className="min-h-0 flex-1 bg-bg-inset px-3 py-2" />
      {readWrite ? (
        <div role="toolbar" aria-label="Extra keys" className="keyrow keys-pad hscroll px-3">
          {KEY_ROW.map((key) => {
            const modifier = key.id === "ctrl" || key.id === "alt" ? latch[key.id] : null;
            return (
              <button
                key={key.id}
                type="button"
                className={`key${modifier === "locked" ? " locked" : ""}`}
                aria-label={modifier === "locked" ? `${key.aria}, locked` : key.aria}
                aria-pressed={modifier === null ? undefined : modifier !== "off"}
                // Keep focus (and the soft keyboard) on the terminal.
                onPointerDown={(event) => event.preventDefault()}
                onClick={() => pressKey(key.id)}
              >
                {key.label}
              </button>
            );
          })}
        </div>
      ) : null}
      <footer className="flex h-8 shrink-0 items-center px-3 text-caption text-fg-tertiary">
        {readWrite
          ? `Typing as ${displayName} · every keystroke is attributed and recorded · seq ${seq}`
          : "Read-only: output streams live; yardd rejects input from viewers. Copy still works."}
      </footer>
    </section>
  );
}

function themeFromTokens(): { background: string; foreground: string; cursor: string } {
  const style = getComputedStyle(document.documentElement);
  const read = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback;
  return {
    background: read("--bg-inset", "#050506"),
    foreground: read("--fg-primary", "#fafafa"),
    cursor: read("--accent", "#e11d48"),
  };
}
