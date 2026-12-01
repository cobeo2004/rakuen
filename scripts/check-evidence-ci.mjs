import { readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { evaluateEvidence, formatEvidenceFailure } from "./check-evidence.mjs";

function main() {
  if (!process.env.GITHUB_EVENT_PATH) {
    console.log("evidence gate: no pull request event; skipping");
    return;
  }
  const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"));
  const pull = event.pull_request;
  if (!pull) {
    console.log("evidence gate: no pull request event; skipping");
    return;
  }
  const result = evaluateEvidence({
    body: pull.body ?? "",
    labels: (pull.labels ?? []).map((label) => label.name),
  });
  if (result.ok) {
    console.log(`evidence gate: ok (${result.reason})`);
    return;
  }
  console.error(formatEvidenceFailure(result));
  process.exit(1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main();
}
