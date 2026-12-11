import { describe, expect, it } from "vitest";
import {
  buildChildEnv,
  isApiKeyVar,
  parseJsonLine,
  readJsonLines,
  readLines,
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
