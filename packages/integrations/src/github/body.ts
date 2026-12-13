/** Markers around the Evidence section. B-36 replaces what sits between them. */
export const EVIDENCE_START = "<!-- rakuen:evidence -->";
export const EVIDENCE_END = "<!-- /rakuen:evidence -->";
/** The heading B-36 looks for. */
export const EVIDENCE_HEADING = "## Evidence";

const MAX_PROMPT = 4000;
const MAX_TITLE = 200;

export interface PullRequestBodyInput {
  taskId: string;
  prompt: string;
  baseRef: string;
  baseSha: string;
  headSha: string;
}

/**
 * The pull request body for a finished task. The prompt goes in a code
 * fence longer than any backtick run inside it, so `@name` and `#123` in the
 * prompt neither ping anyone nor link anything. The Evidence section is
 * empty until B-36 fills it.
 */
export function pullRequestBody(input: PullRequestBodyInput): string {
  const prompt =
    input.prompt.length > MAX_PROMPT
      ? `${input.prompt.slice(0, MAX_PROMPT)}\n[prompt cut at ${MAX_PROMPT} characters]`
      : input.prompt;
  const longest = Math.max(0, ...[...prompt.matchAll(/`+/g)].map((m) => m[0].length));
  const fence = "`".repeat(Math.max(3, longest + 1));
  return [
    `Opened by Rakuen for task \`${inlineCode(input.taskId)}\`.`,
    "",
    "## Task",
    "",
    `${fence}text`,
    prompt,
    fence,
    "",
    `Base \`${inlineCode(input.baseRef)}\` at ${input.baseSha.slice(0, 12)}. Head ${input.headSha.slice(0, 12)}.`,
    "",
    EVIDENCE_HEADING,
    "",
    EVIDENCE_START,
    "No evidence has been captured for this task yet.",
    EVIDENCE_END,
    "",
  ].join("\n");
}

/** One line, at most 200 characters, never empty. */
export function pullRequestTitle(title: string, fallback: string): string {
  const line = title.replace(/\s+/g, " ").trim();
  const text = line.length > 0 ? line : fallback;
  return text.length > MAX_TITLE ? `${text.slice(0, MAX_TITLE - 1)}…` : text;
}

const inlineCode = (text: string): string => text.replace(/[`\r\n]/g, "");
