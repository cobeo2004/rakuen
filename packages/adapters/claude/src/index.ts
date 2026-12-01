import {
  HARNESS_CAPABILITIES,
  NotImplementedError,
  UnimplementedHarnessAdapter,
} from "@rakuen/core";

/** Direct CLI: `claude -p --session-id` the first turn, `--resume` after, stream-json. Also available later via cua ACP (`claude-code`). Manager-capable. */
export class ClaudeCodeAdapter extends UnimplementedHarnessAdapter {
  readonly id = "claude-code" as const;
  readonly capabilities = HARNESS_CAPABILITIES["claude-code"];

  async steer(_runId: string, _message: string): Promise<void> {
    throw new NotImplementedError(`${this.id}.steer`);
  }
}
