import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** True when `file` matches a gitignore-like glob (`**` crosses slashes). */
export function matchGlob(pattern, file) {
  const normalized = file.replace(/\\/g, "/");
  const candidates = pattern.startsWith("**/") ? [pattern, pattern.slice(3)] : [pattern];
  return candidates.some((candidate) => globToRegExp(candidate).test(normalized));
}

function globToRegExp(pattern) {
  const body = pattern
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*\*/g, "\0")
    .replace(/\*/g, "[^/]*")
    .replace(/\0/g, ".*");
  return new RegExp(`^${body}$`);
}

/**
 * A body line is an override only when it is `Docs: N/A`, not the template
 * sentence that merely mentions N/A as a choice.
 */
export function hasDocsNaLine(body) {
  return (body ?? "").split(/\r?\n/).some((line) => {
    return /^\s*(?:[-*]\s*)?(?:\[[ xX]\]\s*)?Docs:\s*N\/A\b/i.test(line);
  });
}

export function loadDocsMap(mapPath = path.join(root, "docs/docs-map.json")) {
  return JSON.parse(readFileSync(mapPath, "utf8"));
}

export function expectedPage(file, config) {
  const hit = config.pages.find((entry) => matchGlob(entry.glob, file));
  return hit ? hit.page : config.fallbackPage;
}

/**
 * @param {{ files: string[], body?: string, labels?: string[], config: ReturnType<typeof loadDocsMap> }} input
 */
export function evaluateDocsGate({ files, body = "", labels = [], config }) {
  const behaviour = files.filter((file) =>
    config.behaviourGlobs.some((glob) => matchGlob(glob, file)),
  );
  if (behaviour.length === 0) {
    return { ok: true, reason: "no behaviour-bearing changes" };
  }

  const documented = files.some((file) => config.satisfiedBy.some((glob) => matchGlob(glob, file)));
  if (documented) {
    return { ok: true, reason: "docs or AGENTS.md changed in the same pull request" };
  }
  if (labels.includes("docs:not-needed")) {
    return { ok: true, reason: "label docs:not-needed" };
  }
  if (hasDocsNaLine(body)) {
    return { ok: true, reason: "pull request body contains a Docs: N/A line" };
  }

  const expected = [];
  for (const file of behaviour) {
    const page = expectedPage(file, config);
    if (!expected.some((item) => item.page === page)) {
      expected.push({ page, example: file });
    }
  }
  return { ok: false, reason: "behaviour changed without a docs update", behaviour, expected };
}

export function formatFailure(result) {
  const lines = [
    "Docs gate failed.",
    "Behaviour-bearing files changed, and neither docs/ nor AGENTS.md did:",
    ...result.behaviour.map((file) => `  ${file}`),
    "Expected wiki page(s):",
    ...result.expected.map((item) => `  ${item.page}  (for example ${item.example})`),
    "Update those pages and docs/index.md.",
    "Override: add the label docs:not-needed, or a pull request body line `Docs: N/A <reason>`.",
    "The template checklist line does not count as the override.",
  ];
  return lines.join("\n");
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
    body: pull.body ?? "",
    labels: (pull.labels ?? []).map((label) => label.name),
  };
}

function localRange() {
  const candidates = [process.env.DOCS_BASE, "origin/main", "main"].filter(Boolean);
  for (const base of candidates) {
    try {
      execFileSync("git", ["rev-parse", "--verify", base], { cwd: root, stdio: "ignore" });
      return { base, head: "HEAD", body: process.env.PR_BODY ?? "", labels: [] };
    } catch {
      // try the next ref
    }
  }
  return null;
}

function main() {
  const config = loadDocsMap();
  const source = fromGithubEvent() ?? localRange();
  if (!source) {
    const message = "docs gate: no base ref to diff against";
    if (process.env.GITHUB_ACTIONS === "true") {
      console.error(message);
      process.exit(1);
    }
    console.log(`${message}; skipping`);
    return;
  }

  let files;
  try {
    files = changedFiles(source.base, source.head);
  } catch (error) {
    console.error(`docs gate: git diff failed (${source.base}...${source.head})`);
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }

  const result = evaluateDocsGate({
    files,
    body: source.body,
    labels: source.labels,
    config,
  });
  if (result.ok) {
    console.log(`docs gate: ok (${result.reason})`);
    return;
  }
  console.error(formatFailure(result));
  process.exit(1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main();
}
