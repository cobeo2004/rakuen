import { HARNESS_CAPABILITIES, UnimplementedHarnessAdapter } from "@rakuen/core";

/** Direct CLI (`opencode run` or server mode) or later cua ACP `opencode`. API-key login only, not OAuth. Not a manager yet. */
export class OpenCodeAdapter extends UnimplementedHarnessAdapter {
  readonly id = "opencode" as const;
  readonly capabilities = HARNESS_CAPABILITIES.opencode;
}
