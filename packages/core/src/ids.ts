declare const brand: unique symbol;

type Brand<T extends string> = string & { readonly [brand]: T };

export type OrgId = Brand<"OrgId">;
export type ProjectId = Brand<"ProjectId">;
export type TaskId = Brand<"TaskId">;
export type WorkspaceId = Brand<"WorkspaceId">;
export type UserId = Brand<"UserId">;

function id<T extends string>(kind: string, value: string): Brand<T> {
  if (value.trim().length === 0) {
    throw new Error(`${kind} cannot be empty`);
  }
  return value as Brand<T>;
}

export const orgId = (value: string): OrgId => id("OrgId", value);
export const projectId = (value: string): ProjectId => id("ProjectId", value);
export const taskId = (value: string): TaskId => id("TaskId", value);
export const workspaceId = (value: string): WorkspaceId => id("WorkspaceId", value);
export const userId = (value: string): UserId => id("UserId", value);
