import type { Chunk } from "./spawner.js";

export type JsonObject = Readonly<Record<string, unknown>>;

export type JsonLine =
  | { kind: "json"; value: JsonObject }
  /** A non-blank line that is not a JSON object. `raw` is truncated. */
  | { kind: "invalid"; raw: string };

const MAX_INVALID_RAW = 200;

/**
 * Split a chunk stream into lines. A line may arrive across several chunks,
 * and a multi-byte character may be cut between two byte chunks. CRLF is
 * accepted. Blank lines are dropped. A final line without a newline is kept.
 */
export async function* readLines(chunks: AsyncIterable<Chunk>): AsyncGenerator<string> {
  const decoder = new TextDecoder();
  let buffer = "";
  for await (const chunk of chunks) {
    buffer += typeof chunk === "string" ? chunk : decoder.decode(chunk, { stream: true });
    let newline = buffer.indexOf("\n");
    while (newline !== -1) {
      const line = buffer.slice(0, newline).replace(/\r$/, "");
      buffer = buffer.slice(newline + 1);
      if (line.trim().length > 0) yield line;
      newline = buffer.indexOf("\n");
    }
  }
  buffer += decoder.decode();
  const last = buffer.replace(/\r$/, "");
  if (last.trim().length > 0) yield last;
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

/** JSON-lines reader: `readLines` then `parseJsonLine`. */
export async function* readJsonLines(chunks: AsyncIterable<Chunk>): AsyncGenerator<JsonLine> {
  for await (const line of readLines(chunks)) yield parseJsonLine(line);
}
