import type { Chunk } from "./spawner.js";

export type JsonObject = Readonly<Record<string, unknown>>;

export type JsonLine =
  | { kind: "json"; value: JsonObject }
  /** A non-blank line that is not a JSON object. `raw` is truncated. */
  | { kind: "invalid"; raw: string };

const MAX_INVALID_RAW = 200;

/**
 * Longest line kept, in UTF-16 code units (about 4 MiB of ASCII). A CLI that
 * prints megabytes with no newline would otherwise grow the buffer until the
 * process runs out of memory.
 */
export const DEFAULT_MAX_LINE_CHARS = 4 * 1024 * 1024;

export interface ReadLinesOptions {
  /** Longest line kept. A longer one is cut off and reported, then skipped to its newline. */
  maxLineChars?: number;
}

/** A line longer than the cap. `head` is its first few hundred characters. */
export interface OversizedLine {
  readonly oversized: true;
  readonly head: string;
}

/**
 * Split a chunk stream into lines, or oversized markers. A line may arrive
 * across several chunks, and a multi-byte character may be cut between two
 * byte chunks. CRLF is accepted. Blank lines are dropped. A final line
 * without a newline is kept. A line past `maxLineChars` is reported once as
 * `{ oversized: true }` and the rest of it, up to the next newline, is dropped.
 */
export async function* scanLines(
  chunks: AsyncIterable<Chunk>,
  options: ReadLinesOptions = {},
): AsyncGenerator<string | OversizedLine> {
  const max = options.maxLineChars ?? DEFAULT_MAX_LINE_CHARS;
  const decoder = new TextDecoder();
  let buffer = "";
  let skipping = false;
  const take = (text: string): Array<string | OversizedLine> => {
    const out: Array<string | OversizedLine> = [];
    buffer += text;
    let newline = buffer.indexOf("\n");
    while (newline !== -1) {
      const line = buffer.slice(0, newline).replace(/\r$/, "");
      buffer = buffer.slice(newline + 1);
      if (skipping) skipping = false;
      else if (line.length > max)
        out.push({ oversized: true, head: line.slice(0, MAX_INVALID_RAW) });
      else if (line.trim().length > 0) out.push(line);
      newline = buffer.indexOf("\n");
    }
    if (buffer.length > max) {
      if (!skipping) out.push({ oversized: true, head: buffer.slice(0, MAX_INVALID_RAW) });
      skipping = true;
      buffer = "";
    } else if (skipping) {
      buffer = "";
    }
    return out;
  };
  for await (const chunk of chunks) {
    yield* take(typeof chunk === "string" ? chunk : decoder.decode(chunk, { stream: true }));
  }
  yield* take(decoder.decode());
  const last = buffer.replace(/\r$/, "");
  if (!skipping && last.trim().length > 0) yield last;
}

/**
 * Split a chunk stream into lines (see `scanLines`). A line longer than
 * `maxLineChars` is dropped, along with the rest of it up to its newline.
 */
export async function* readLines(
  chunks: AsyncIterable<Chunk>,
  options: ReadLinesOptions = {},
): AsyncGenerator<string> {
  for await (const line of scanLines(chunks, options)) {
    if (typeof line === "string") yield line;
  }
}

/** Parse one line. Only a JSON object counts; anything else is `invalid`. Never throws. */
export function parseJsonLine(line: string): JsonLine {
  try {
    const value: unknown = JSON.parse(line);
    if (typeof value === "object" && value !== null && !Array.isArray(value)) {
      return { kind: "json", value: value as JsonObject };
    }
  } catch {
    // fall through
  }
  return { kind: "invalid", raw: line.slice(0, MAX_INVALID_RAW) };
}

/** JSON-lines reader: `scanLines` then `parseJsonLine`. An oversized line is `invalid`. */
export async function* readJsonLines(
  chunks: AsyncIterable<Chunk>,
  options: ReadLinesOptions = {},
): AsyncGenerator<JsonLine> {
  for await (const line of scanLines(chunks, options)) {
    yield typeof line === "string" ? parseJsonLine(line) : { kind: "invalid", raw: line.head };
  }
}
