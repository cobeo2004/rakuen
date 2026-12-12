import type { Usage } from "./types";

/** 0 → "0", 950 → "950", 41_000 → "41k", 212_400 → "212k", 1_420_000 → "1.42M", 4_000_000 → "4M". */
export function formatTokens(tokens: number): string {
  const n = Math.max(0, Math.round(tokens));
  if (n < 1000) return String(n);
  if (n < 1_000_000) {
    const k = n / 1000;
    return `${k < 10 ? trim(k.toFixed(1)) : Math.round(k)}k`;
  }
  const m = n / 1_000_000;
  return `${trim(m < 10 ? m.toFixed(2) : m.toFixed(1))}M`;
}

function trim(value: string): string {
  return value.includes(".") ? value.replace(/0+$/, "").replace(/\.$/, "") : value;
}

/** Always two decimals. `$` is real spend; `≈$` marks notional subscription usage. */
export function formatUsd(usd: number, kind: Usage["kind"]): string {
  return `${kind === "notional" ? "≈$" : "$"}${usd.toFixed(2)}`;
}

export interface UsageParts {
  tokens: string;
  money: string | null;
  notional: boolean;
}

export function usageParts(usage: Usage): UsageParts {
  return {
    tokens: formatTokens(usage.tokens),
    money: usage.usd === null || usage.tokens === 0 ? null : formatUsd(usage.usd, usage.kind),
    notional: usage.kind === "notional",
  };
}

export function sumUsage(items: readonly Usage[]): {
  tokens: number;
  api: number;
  notional: number;
} {
  let tokens = 0;
  let api = 0;
  let notional = 0;
  for (const usage of items) {
    tokens += usage.tokens;
    if (usage.usd === null) continue;
    if (usage.kind === "api") api += usage.usd;
    else notional += usage.usd;
  }
  return { tokens, api: round2(api), notional: round2(notional) };
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}
