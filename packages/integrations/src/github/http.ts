/** The `fetch` this package calls. Tests inject a scripted one. */
export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export const DEFAULT_API_URL = "https://api.github.com";

/** A GitHub REST call that did not return the status it needed. Never holds a token. */
export class GitHubApiError extends Error {
  readonly status: number;
  readonly method: string;
  readonly route: string;

  constructor(method: string, route: string, status: number, detail: string) {
    super(`GitHub ${method} ${route} returned ${status}${detail ? `: ${detail}` : ""}`);
    this.name = "GitHubApiError";
    this.status = status;
    this.method = method;
    this.route = route;
  }
}

export interface GitHubCall {
  method: "GET" | "POST" | "PATCH" | "DELETE";
  /** Path with the values filled in, for the request. */
  path: string;
  /** Path with placeholders, for errors and logs. */
  route: string;
  /** `Bearer` credential: an app JWT or an installation token. */
  bearer: string;
  body?: unknown;
  /** Statuses that count as success. Default 200. */
  ok?: readonly number[];
}

export interface HttpOptions {
  apiUrl: string;
  fetch: FetchLike;
}

/** One REST call. Returns the parsed JSON body, or `undefined` for an empty one. */
export async function githubRequest(http: HttpOptions, call: GitHubCall): Promise<unknown> {
  const headers: Record<string, string> = {
    accept: "application/vnd.github+json",
    authorization: `Bearer ${call.bearer}`,
    "user-agent": "rakuen",
    "x-github-api-version": "2022-11-28",
  };
  const init: RequestInit = { method: call.method, headers, redirect: "error" };
  if (call.body !== undefined) {
    headers["content-type"] = "application/json";
    init.body = JSON.stringify(call.body);
  }
  const response = await http.fetch(`${http.apiUrl.replace(/\/+$/, "")}${call.path}`, init);
  const text = await response.text();
  let parsed: unknown;
  if (text.length > 0) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = undefined;
    }
  }
  if (!(call.ok ?? [200]).includes(response.status)) {
    throw new GitHubApiError(call.method, call.route, response.status, errorDetail(parsed));
  }
  return parsed;
}

/** GitHub's `message` plus the first validation error, trimmed. */
function errorDetail(body: unknown): string {
  if (!isRecord(body)) return "";
  const parts: string[] = [];
  if (typeof body.message === "string") parts.push(body.message);
  const errors = body.errors;
  if (Array.isArray(errors) && isRecord(errors[0]) && typeof errors[0].message === "string") {
    parts.push(errors[0].message);
  }
  return parts.join("; ").slice(0, 300);
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** `encodeURIComponent` for one path segment. */
export const seg = (value: string | number): string => encodeURIComponent(String(value));
