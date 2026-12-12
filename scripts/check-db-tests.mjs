import { readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

/**
 * Reads a Vitest JSON report from the DB test step and fails when no test passed.
 * The DB suites skip themselves when TEST_DATABASE_URL is unset, and a run where
 * every test skipped still exits 0. This guard turns that silent skip into a failure.
 *
 * A suite whose beforeAll fails (no database) reports its tests as skipped and the suite
 * as failed, so failed suites count as a failure too.
 *
 * @param {{ numTotalTests?: number, numPassedTests?: number, numFailedTests?: number, numPendingTests?: number, numTodoTests?: number, numFailedTestSuites?: number }} report
 * @returns {{ ok: boolean, message: string }}
 */
export function evaluateDbTests(report) {
  const passed = report.numPassedTests ?? 0;
  const failed = report.numFailedTests ?? 0;
  const skipped = (report.numPendingTests ?? 0) + (report.numTodoTests ?? 0);
  const total = report.numTotalTests ?? passed + failed + skipped;
  const failedSuites = report.numFailedTestSuites ?? 0;
  const counts = `${passed} passed, ${failed} failed, ${skipped} skipped, ${total} total`;
  if (failed > 0) return { ok: false, message: `db tests: ${counts}` };
  if (failedSuites > 0) {
    return { ok: false, message: `db tests: ${counts}, ${failedSuites} suite(s) failed to run` };
  }
  if (passed === 0) {
    return {
      ok: false,
      message: `db tests: ${counts}. No DB test ran; is TEST_DATABASE_URL set for this step?`,
    };
  }
  if (skipped > 0) {
    return {
      ok: false,
      message: `db tests: ${counts}. A DB test was skipped; every DB test should run here.`,
    };
  }
  return { ok: true, message: `db tests: ${counts}` };
}

function main() {
  const file = process.argv[2];
  if (!file) {
    console.error("usage: node scripts/check-db-tests.mjs <vitest-json-report>");
    process.exit(2);
  }
  const result = evaluateDbTests(JSON.parse(readFileSync(file, "utf8")));
  if (result.ok) {
    console.log(result.message);
    return;
  }
  console.error(result.message);
  process.exit(1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main();
}
