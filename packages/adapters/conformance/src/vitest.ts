import { describe, expect, it } from "vitest";
import {
  CONFORMANCE_CASE_TITLES,
  CONFORMANCE_CASES,
  type ConformanceRegistration,
  runConformanceCase,
  skipReason,
} from "./cases.js";

/**
 * Register an adapter with the conformance suite. One call per adapter (or per
 * way of running it, such as fixture streams and a live CLI): the cases are
 * shared, not copied.
 *
 * ```ts
 * describeConformance({ name: "fake", create: (caseId) => new FakeHarness(scripts[caseId]) });
 * ```
 */
export function describeConformance(registration: ConformanceRegistration): void {
  describe(`conformance: ${registration.name}`, () => {
    if (registration.skip !== undefined) {
      it.skip(`skipped: ${registration.skip}`, () => {});
      return;
    }
    // One instance to read the capability flags that decide which cases apply.
    const probe = registration.create("capabilities");
    for (const caseId of CONFORMANCE_CASES) {
      const title = CONFORMANCE_CASE_TITLES[caseId];
      const reason = skipReason(registration, probe, caseId);
      if (reason !== undefined) {
        it.skip(`${title} (skipped: ${reason})`, () => {});
        continue;
      }
      it(
        title,
        async () => {
          const outcome = await runConformanceCase(registration, caseId);
          expect(outcome, `${registration.name}: ${caseId}`).toEqual({ status: "passed" });
        },
        registration.timeoutMs ?? 10_000,
      );
    }
  });
}
