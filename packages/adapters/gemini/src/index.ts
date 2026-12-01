import { HARNESS_CAPABILITIES, UnimplementedHarnessAdapter } from "@rakuen/core";

/** Direct CLI: `gemini -p --output-format stream-json`. No box-yard code to borrow. cua ACP id is `gemini-cli`. Not a manager yet. */
export class GeminiCliAdapter extends UnimplementedHarnessAdapter {
  readonly id = "gemini" as const;
  readonly capabilities = HARNESS_CAPABILITIES.gemini;
}
