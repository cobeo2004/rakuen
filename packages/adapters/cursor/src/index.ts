import { HARNESS_CAPABILITIES, UnimplementedHarnessAdapter } from "@rakuen/core";

/** Direct CLI only: `cursor-agent -p --output-format stream-json --resume`. Not in cua's ACP list. Needs CURSOR_API_KEY inside the container. No steering. */
export class CursorCliAdapter extends UnimplementedHarnessAdapter {
  readonly id = "cursor" as const;
  readonly capabilities = HARNESS_CAPABILITIES.cursor;
}
