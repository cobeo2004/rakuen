import { NotImplementedError } from "./errors.js";
import type { NormalizedEvent } from "./events.js";
import type { Workspace } from "./workspace.js";

export const HARNESS_IDS = ["claude-code", "codex", "cursor", "gemini", "opencode"] as const;

export type KnownHarnessId = (typeof HARNESS_IDS)[number];

/** Known harnesses, plus test doubles such as `fake`. */
export type HarnessId = KnownHarnessId | (string & {});

export interface HarnessCapabilities {
  /** Mid-turn steering. Cursor CLI cannot; a follow-up is the next turn. */
  steer: boolean;
  resume: boolean;
  mcp: boolean;
  /** Captain policy. Claude Code and Codex first; Gemini is not a manager yet. */
  manager: boolean;
}

/**
 * Capability matrix from the plan (§10). Adapters must report these flags.
 * `resume: true` on Gemini and OpenCode is the conformance requirement, not
 * a claim that today's CLI flag has already been verified.
 */
export const HARNESS_CAPABILITIES: Record<KnownHarnessId, HarnessCapabilities> = {
  "claude-code": { steer: true, resume: true, mcp: true, manager: true },
  codex: { steer: true, resume: true, mcp: true, manager: true },
  cursor: { steer: false, resume: true, mcp: true, manager: false },
  gemini: { steer: false, resume: true, mcp: true, manager: false },
  opencode: { steer: false, resume: true, mcp: true, manager: false },
};

export interface McpServerSpec {
  name: string;
  transport: "http" | "stdio";
  url?: string;
  command?: string;
  args?: readonly string[];
  env?: Readonly<Record<string, string>>;
}

export interface StartTurnRequest {
  sessionId?: string;
  prompt: string;
  mcp: readonly McpServerSpec[];
  model?: string;
  effort?: string;
  env: Readonly<Record<string, string>>;
}

export interface Usage {
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  model?: string;
}

export interface RunResult {
  runId: string;
  sessionId?: string;
  status: "completed" | "failed" | "interrupted";
}

/**
 * One interface for every harness. Two families will implement it:
 * direct headless CLIs, and (optionally) cua's ACP runner for the four
 * harnesses it already covers. Cursor is direct-CLI only.
 */
export interface HarnessAdapter {
  readonly id: HarnessId;
  readonly capabilities: HarnessCapabilities;
  startTurn(ws: Workspace, req: StartTurnRequest): AsyncIterable<NormalizedEvent>;
  steer?(runId: string, message: string): Promise<void>;
  interrupt(runId: string): Promise<void>;
  usage(run: RunResult): Usage;
}

/** Base class for adapters whose CLI wiring is a later issue. */
export abstract class UnimplementedHarnessAdapter implements HarnessAdapter {
  abstract readonly id: HarnessId;
  abstract readonly capabilities: HarnessCapabilities;

  startTurn(_ws: Workspace, _req: StartTurnRequest): AsyncIterable<NormalizedEvent> {
    throw new NotImplementedError(`${this.id}.startTurn`);
  }

  async interrupt(_runId: string): Promise<void> {
    throw new NotImplementedError(`${this.id}.interrupt`);
  }

  usage(_run: RunResult): Usage {
    return { inputTokens: 0, outputTokens: 0, costUsd: 0 };
  }
}
