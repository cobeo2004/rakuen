import {
  HARNESS_CAPABILITIES,
  NotImplementedError,
  UnimplementedHarnessAdapter,
} from "@rakuen/core";

/** Direct CLI: `codex exec` JSON. Steering uses the app-server path. Also available later via cua ACP (`openai-codex`). Manager-capable. */
export class CodexAdapter extends UnimplementedHarnessAdapter {
  readonly id = "codex" as const;
  readonly capabilities = HARNESS_CAPABILITIES.codex;

  async steer(_runId: string, _message: string): Promise<void> {
    throw new NotImplementedError(`${this.id}.steer`);
  }
}
