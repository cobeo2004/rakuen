import { describe, expect, it } from "vitest";
import {
  buildChildEnv,
  DEFAULT_MAX_LINE_CHARS,
  isApiKeyVar,
  parseJsonLine,
  readJsonLines,
  readLines,
  scanLines,
  stripApiKeys,
} from "../src/index.ts";

async function* from<T>(items: readonly T[]): AsyncGenerator<T> {
  for (const item of items) yield item;
}

async function all<T>(source: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const item of source) out.push(item);
  return out;
}

describe("readLines", () => {
  it("joins a line split across chunks and drops blank lines", async () => {
    const lines = await all(readLines(from(['{"a":', '1}\n\n  \n{"b"', ":2}\r\n", '{"c":3}'])));
    expect(lines).toEqual(['{"a":1}', '{"b":2}', '{"c":3}']);
  });

  it("decodes a multi-byte character cut between byte chunks", async () => {
    const bytes = new TextEncoder().encode('{"t":"héllo"}\n');
    const cut = bytes.indexOf(0xc3) + 1;
    const lines = await all(readLines(from([bytes.slice(0, cut), bytes.slice(cut)])));
    expect(lines).toEqual(['{"t":"héllo"}']);
  });
});

describe("line cap", () => {
  it("reports an over-long line once and skips to the next newline", async () => {
    const long = "x".repeat(50);
    const lines = await all(
      readJsonLines(from(['{"a":1}\n', long.slice(0, 20), long.slice(20), '"}\n{"b":2}\n']), {
        maxLineChars: 16,
      }),
    );
    expect(lines).toEqual([
      { kind: "json", value: { a: 1 } },
      { kind: "invalid", raw: "x".repeat(20) },
      { kind: "json", value: { b: 2 } },
    ]);
  });

  it("drops a line that never ends and passes the cap", async () => {
    let fed = 0;
    async function* endless(): AsyncGenerator<string> {
      for (let i = 0; i < 1_000; i += 1) {
        fed += 1;
        yield "y".repeat(1_000);
      }
    }
    const lines = await all(readLines(endless(), { maxLineChars: 4_000 }));
    expect(fed).toBe(1_000);
    expect(lines).toEqual([]);
  });

  it("caps a complete line that arrives in one chunk", async () => {
    const lines = await all(scanLines(from([`${"z".repeat(300)}\nok\n`]), { maxLineChars: 100 }));
    expect(lines).toEqual([{ oversized: true, head: "z".repeat(200) }, "ok"]);
  });

  it("keeps lines up to the default cap", () => {
    expect(DEFAULT_MAX_LINE_CHARS).toBe(4 * 1024 * 1024);
  });
});

describe("parseJsonLine", () => {
  it("accepts only JSON objects and never throws", () => {
    expect(parseJsonLine('{"type":"x"}')).toEqual({ kind: "json", value: { type: "x" } });
    expect(parseJsonLine("not json").kind).toBe("invalid");
    expect(parseJsonLine("[1]").kind).toBe("invalid");
    expect(parseJsonLine("null").kind).toBe("invalid");
    const long = parseJsonLine("x".repeat(1000));
    expect(long.kind === "invalid" && long.raw.length).toBe(200);
  });

  it("is what readJsonLines yields per line", async () => {
    const lines = await all(readJsonLines(from(['{"a":1}\nnope\n'])));
    expect(lines.map((line) => line.kind)).toEqual(["json", "invalid"]);
  });
});

describe("env helpers", () => {
  it("recognises API-key variables", () => {
    for (const name of [
      "ANTHROPIC_API_KEY",
      "ANTHROPIC_AUTH_TOKEN",
      "OPENAI_API_KEY",
      "CODEX_API_KEY",
      "GEMINI_API_KEY",
      "GOOGLE_API_KEY",
      "CURSOR_API_KEY",
      "GROK_BUILD_API_KEY",
      "OPENROUTER_API_KEY",
    ]) {
      expect(isApiKeyVar(name)).toBe(true);
    }
    expect(isApiKeyVar("CLAUDE_CODE_OAUTH_TOKEN")).toBe(false);
    expect(isApiKeyVar("PATH")).toBe(false);
  });

  it("strips API keys without touching the input", () => {
    const input = { ANTHROPIC_API_KEY: "a", CLAUDE_CODE_OAUTH_TOKEN: "b", PATH: "/bin" };
    expect(stripApiKeys(input)).toEqual({ CLAUDE_CODE_OAUTH_TOKEN: "b", PATH: "/bin" });
    expect(input.ANTHROPIC_API_KEY).toBe("a");
  });

  it("builds the env from req.env and allowlisted host names only", () => {
    const host = {
      PATH: "/usr/bin",
      HOME: "/home/agent",
      CLAUDE_CONFIG_DIR: "/home/agent/.claude",
      UNLISTED: "x",
      GEMINI_API_KEY: "host",
    };
    expect(
      buildChildEnv(
        { GEMINI_API_KEY: "req", FOO: "1" },
        { host, allow: ["CLAUDE_CONFIG_DIR", "GEMINI_API_KEY"], auth: "subscription" },
      ),
    ).toEqual({
      PATH: "/usr/bin",
      HOME: "/home/agent",
      CLAUDE_CONFIG_DIR: "/home/agent/.claude",
      FOO: "1",
    });
    expect(buildChildEnv({ FOO: "1" }, { host: {}, auth: "api-key" })).toEqual({ FOO: "1" });
  });
});
