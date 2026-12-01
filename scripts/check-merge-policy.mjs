import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { matchGlob } from "./check-docs.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export function loadMergePolicy(policyPath = path.join(root, ".github/merge-policy.json")) {
  return JSON.parse(readFileSync(policyPath, "utf8"));
}

export function sensitiveFiles(files, policy) {
  return files.filter((file) => {
    const ignored = (policy.sensitiveIgnore ?? []).some((glob) => matchGlob(glob, file));
    if (ignored) return false;
    return policy.sensitiveGlobs.some((glob) => matchGlob(glob, file));
  });
}

export function evaluateMergePolicy({ files, policy }) {
  const touched = sensitiveFiles(files, policy);
  if (touched.length === 0) {
    return { ok: true, needsOwner: false, reason: "no sensitive paths", touched };
  }
  return {
    ok: true,
    needsOwner: true,
    reason: "needs-owner-approval",
    touched,
    label: policy.label,
    owner: policy.owner,
  };
}

function changedFiles(base, head) {
  const out = execFileSync("git", ["diff", "--name-only", `${base}...${head}`], {
    cwd: root,
    encoding: "utf8",
  });
  return out
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

function fromGithubEvent() {
  if (!process.env.GITHUB_EVENT_PATH) return null;
  const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"));
  const pull = event.pull_request;
  if (!pull) return null;
  return {
    base: pull.base.sha,
    head: pull.head.sha,
    number: pull.number,
    repo: event.repository?.full_name,
  };
}

function tryAddLabel(repo, number, label) {
  if (!repo || !number) return { applied: false, detail: "no pull request context" };
  try {
    execFileSync(
      "gh",
      [
        "api",
        "--method",
        "POST",
        `repos/${repo}/issues/${number}/labels`,
        "-f",
        `labels[]=${label}`,
      ],
      { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
    );
    return { applied: true, detail: "label applied" };
  } catch (error) {
    const stderr = error instanceof Error && "stderr" in error ? String(error.stderr) : "";
    const detail = (stderr || (error instanceof Error ? error.message : String(error))).trim();
    return { applied: false, detail: detail.slice(0, 400) };
  }
}

function main() {
  const policy = loadMergePolicy();
  const source = fromGithubEvent();
  let files;
  if (source) {
    try {
      files = changedFiles(source.base, source.head);
    } catch (error) {
      console.error("merge policy: git diff failed");
      console.error(error instanceof Error ? error.message : error);
      process.exit(1);
    }
  } else {
    console.log("merge policy: no pull request event; skipping");
    return;
  }

  const result = evaluateMergePolicy({ files, policy });
  if (!result.needsOwner) {
    console.log("merge policy: ok (no sensitive paths)");
    return;
  }

  const listing = result.touched.join(", ");
  console.log(`merge policy: needs-owner-approval`);
  console.log(`owner: @${result.owner}`);
  console.log(`paths: ${listing}`);
  const label = tryAddLabel(source.repo, source.number, result.label);
  if (label.applied) {
    console.log(`merge policy: label ${result.label} applied`);
  } else {
    console.log(`merge policy: label-not-applied`);
    console.log(label.detail);
    console.log(
      `::warning title=needs-owner-approval::${result.label} could not be applied. Simon (@${result.owner}) must approve. Paths: ${listing}`,
    );
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main();
}
