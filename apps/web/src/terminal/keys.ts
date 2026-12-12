/**
 * The extra-keys row a touch keyboard lacks (B-51 handoff, Workspace).
 * Pure helpers: what each key sends to the PTY, and how the ctrl and alt
 * latches change what the next key sends.
 */

export type ExtraKey = "esc" | "tab" | "up" | "down" | "left" | "right" | "~" | "|" | "/" | "-";
export type Modifier = "ctrl" | "alt";

/** Off, on for the next key only, or on until tapped again. */
export type Latch = "off" | "once" | "locked";

export interface KeyDef {
  id: ExtraKey | Modifier;
  label: string;
  aria: string;
}

export const KEY_ROW: readonly KeyDef[] = [
  { id: "esc", label: "esc", aria: "Escape" },
  { id: "tab", label: "tab", aria: "Tab" },
  { id: "ctrl", label: "ctrl", aria: "Control" },
  { id: "alt", label: "alt", aria: "Alt" },
  { id: "left", label: "←", aria: "Left arrow" },
  { id: "up", label: "↑", aria: "Up arrow" },
  { id: "down", label: "↓", aria: "Down arrow" },
  { id: "right", label: "→", aria: "Right arrow" },
  { id: "~", label: "~", aria: "Tilde" },
  { id: "|", label: "|", aria: "Pipe" },
  { id: "/", label: "/", aria: "Slash" },
  { id: "-", label: "-", aria: "Hyphen" },
];

const ARROW: Record<"up" | "down" | "right" | "left", string> = {
  up: "A",
  down: "B",
  right: "C",
  left: "D",
};

/** Tap: off → once; tap again: once → locked; tap a locked key: off. */
export function nextLatch(latch: Latch): Latch {
  return latch === "off" ? "once" : latch === "once" ? "locked" : "off";
}

/** A `once` latch is spent by the key it modified; a lock stays. */
export function afterKey(latch: Latch): Latch {
  return latch === "once" ? "off" : latch;
}

export interface Mods {
  ctrl: boolean;
  alt: boolean;
}

/** Ctrl and alt applied to typed text (one character), as xterm would. */
export function applyMods(data: string, mods: Mods): string {
  let out = data;
  if (mods.ctrl && out.length === 1) {
    const code = out.toUpperCase().charCodeAt(0);
    if (code >= 64 && code <= 95) out = String.fromCharCode(code - 64);
    else if (out === " " || out === "2") out = "\x00";
    else if (out === "?") out = "\x7f";
  }
  if (mods.alt && out.length > 0) out = `\x1b${out}`;
  return out;
}

/** The bytes one extra key sends, with the latched modifiers. */
export function keyData(key: ExtraKey, mods: Mods): string {
  if (key === "up" || key === "down" || key === "left" || key === "right") {
    // xterm modifier codes: 3 alt, 5 ctrl, 7 ctrl+alt.
    const code = (mods.alt ? 2 : 0) + (mods.ctrl ? 4 : 0) + 1;
    return code === 1 ? `\x1b[${ARROW[key]}` : `\x1b[1;${code}${ARROW[key]}`;
  }
  if (key === "esc") return mods.alt ? "\x1b\x1b" : "\x1b";
  if (key === "tab") return mods.alt ? "\x1b\t" : "\t";
  return applyMods(key, mods);
}
