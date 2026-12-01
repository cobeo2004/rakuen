import type {
  AuthAction,
  AuthPolicy,
  AuthPrincipal,
  OrgRole,
  ResourceRef,
  UserId,
} from "@rakuen/core";
import { orgId, userId } from "@rakuen/core";

const ROLES = ["owner", "admin", "member", "viewer"] as const;

function isRole(value: string): value is OrgRole {
  return (ROLES as readonly string[]).includes(value);
}

/**
 * Role table for the task workspace until better-auth (B-27, B-28) supplies a session.
 * It trusts `x-rakuen-role`, `x-rakuen-user`, and `x-rakuen-org`. The listening
 * server mounts it only when `YARDD_WORKSPACE_DEV=1`. Tests construct it directly.
 * Steer is `run` on the task: owners and admins on any tree, members only on a
 * tree they started, viewers never.
 */
export class WorkspaceRolePolicy implements AuthPolicy {
  readonly id = "workspace-dev-auth";

  constructor(private readonly treeStarterByTask: ReadonlyMap<string, UserId>) {}

  async authenticate(
    headers: Readonly<Record<string, string | undefined>>,
  ): Promise<AuthPrincipal | null> {
    const role = headers["x-rakuen-role"];
    const user = headers["x-rakuen-user"];
    const org = headers["x-rakuen-org"];
    if (!role || !user || !org || !isRole(role)) return null;
    return {
      kind: "human",
      orgId: orgId(org),
      userId: userId(user),
      roles: [role],
      permissions: [],
    };
  }

  async authorize(
    principal: AuthPrincipal,
    action: AuthAction,
    resource: ResourceRef,
  ): Promise<boolean> {
    if (principal.orgId !== resource.orgId) return false;
    const role = principal.roles[0];
    if (!role) return false;
    if (action === "read") return true;
    if (action !== "run") return false;
    if (role === "owner" || role === "admin") return true;
    if (role === "viewer") return false;
    if (!resource.taskId || !principal.userId) return false;
    return this.treeStarterByTask.get(resource.taskId) === principal.userId;
  }
}

export function accessFlags(role: OrgRole, canSteer: boolean) {
  const staff = role === "owner" || role === "admin";
  return {
    role,
    canSteer,
    canPauseRecording: staff,
    canControlTask: role !== "viewer",
    canTakeDesktop: canSteer,
  };
}
