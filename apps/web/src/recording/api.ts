export interface YardActor {
  endpoint: string;
  role: "owner" | "admin" | "member" | "viewer";
  userId: string;
  startedBy?: string;
}

export function yardHeaders(actor: YardActor, json = false): HeadersInit {
  return {
    ...(json ? { "content-type": "application/json" } : {}),
    "x-rakuen-role": actor.role,
    "x-rakuen-user": actor.userId,
    ...(actor.startedBy ? { "x-rakuen-started-by": actor.startedBy } : {}),
  };
}

export async function yardJson<T>(actor: YardActor, path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${actor.endpoint}${path}`, {
    ...init,
    headers: { ...yardHeaders(actor, init?.body !== undefined), ...init?.headers },
  });
  const body = (await response.json()) as T & { error?: string };
  if (!response.ok) throw new Error(body.error ?? response.statusText);
  return body;
}
