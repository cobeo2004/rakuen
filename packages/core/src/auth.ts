import { NotImplementedError } from "./errors.js";
import type { OrgId, ProjectId, TaskId, UserId } from "./ids.js";

/** Org roles. Project-level grants are a `project_member` check on top of these. */
export type OrgRole = "owner" | "admin" | "member" | "viewer";

export const AUTH_RESOURCES = ["project", "task", "evidence", "settings", "secrets"] as const;
export type AuthResource = (typeof AUTH_RESOURCES)[number];

export const AUTH_ACTIONS = ["read", "run", "approve", "merge", "admin"] as const;
export type AuthAction = (typeof AUTH_ACTIONS)[number];

export interface Permission {
  resource: AuthResource;
  action: AuthAction;
}

export interface ResourceRef {
  resource: AuthResource;
  orgId: OrgId;
  projectId?: ProjectId;
  taskId?: TaskId;
}

export interface AuthPrincipal {
  kind: "human" | "api_key" | "task_token";
  orgId: OrgId;
  userId?: UserId;
  taskId?: TaskId;
  roles: readonly OrgRole[];
  permissions: readonly Permission[];
}

/**
 * The auth port. better-auth is the implementation (OAuth, TOTP, passkeys,
 * organizations, API keys). Harness processes never receive a human session:
 * a turn gets a short-lived task token, and integrations get an org API key.
 */
export interface AuthPolicy {
  readonly id: string;
  authenticate(
    headers: Readonly<Record<string, string | undefined>>,
  ): Promise<AuthPrincipal | null>;
  authorize(principal: AuthPrincipal, action: AuthAction, resource: ResourceRef): Promise<boolean>;
}

export abstract class UnimplementedAuthPolicy implements AuthPolicy {
  abstract readonly id: string;

  async authenticate(
    _headers: Readonly<Record<string, string | undefined>>,
  ): Promise<AuthPrincipal | null> {
    throw new NotImplementedError(`${this.id}.authenticate`);
  }

  async authorize(
    _principal: AuthPrincipal,
    _action: AuthAction,
    _resource: ResourceRef,
  ): Promise<boolean> {
    throw new NotImplementedError(`${this.id}.authorize`);
  }
}
