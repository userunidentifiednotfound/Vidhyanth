import { getAuthUserId } from "@convex-dev/auth/server";
import { Doc, Id } from "../_generated/dataModel";
import { MutationCtx, QueryCtx } from "../_generated/server";
import {
  ACCOUNT_PERMISSIONS,
  PermissionKey,
  permissionsForRoles,
  ROLE_DEFINITIONS,
  RoleKey,
  isRoleKey,
  canGrantRole,
} from "../rbac";
import { appError } from "./errors";

type DbCtx = QueryCtx | MutationCtx;

export interface MembershipAccess {
  membership: Doc<"memberships">;
  roleKeys: string[];
  permissions: PermissionKey[];
}

export interface Access {
  user: Doc<"users">;
  userId: Id<"users">;
  memberships: MembershipAccess[];
}

export interface ScopeRequest {
  organizationId?: Id<"organizations">;
  schoolId?: Id<"schools">;
  branchId?: Id<"branches">;
}

/**
 * Resolves the signed-in user and every active membership. Nothing here trusts
 * client-supplied role names or organization IDs.
 */
export async function loadAccess(ctx: DbCtx): Promise<Access> {
  const userId = await getAuthUserId(ctx);
  if (userId === null) {
    throw appError("UNAUTHENTICATED", "Sign in to continue.");
  }
  return await loadAccessForUser(ctx, userId);
}

/**
 * Same resolution as `loadAccess`, for callers that already know the user id
 * (Phase 16 actions hand the id to internal queries, which have no identity).
 */
export async function loadAccessForUser(
  ctx: DbCtx,
  userId: Id<"users">,
): Promise<Access> {
  const user = await ctx.db.get(userId);
  if (!user) {
    throw appError("UNAUTHENTICATED", "Sign in to continue.");
  }
  const status = user.status ?? "active";
  if (status !== "active") {
    throw appError(
      "ACCOUNT_INACTIVE",
      "This account is not active. Contact your school administrator.",
    );
  }

  const memberships = await ctx.db
    .query("memberships")
    .withIndex("by_user_status", (q) =>
      q.eq("userId", userId).eq("status", "active"),
    )
    .collect();

  const resolved: MembershipAccess[] = [];
  for (const membership of memberships) {
    const grants = await ctx.db
      .query("membershipRoles")
      .withIndex("by_membership", (q) => q.eq("membershipId", membership._id))
      .collect();
    const roleKeys = grants
      .map((grant) => grant.roleKey)
      .filter((key) => isRoleKey(key));
    resolved.push({
      membership,
      roleKeys,
      permissions: permissionsForRoles(roleKeys),
    });
  }

  return { user, userId, memberships: resolved };
}

/**
 * A membership is scoped to one level. Broader memberships cover narrower
 * contexts; a narrower membership never covers a broader one, and a platform
 * membership never satisfies a tenant context.
 */
export function membershipMatchesScope(
  membership: Doc<"memberships">,
  scope: ScopeRequest,
): boolean {
  const hasTenantScope = Boolean(
    scope.organizationId || scope.schoolId || scope.branchId,
  );

  if (membership.scope === "platform") {
    return !hasTenantScope;
  }
  if (!scope.organizationId) return false;
  if (!membership.organizationId) return false;
  if (membership.organizationId !== scope.organizationId) return false;
  if (
    scope.schoolId &&
    membership.schoolId &&
    membership.schoolId !== scope.schoolId
  ) {
    return false;
  }
  if (
    scope.branchId &&
    membership.branchId &&
    membership.branchId !== scope.branchId
  ) {
    return false;
  }
  return true;
}

export interface AuthorizedAccess extends Access {
  matched: MembershipAccess[];
  roleKeys: string[];
}

/**
 * Authoritative backend check:
 * authenticated → active account → active membership in the requested scope →
 * required permission.
 */
export async function requirePermission(
  ctx: DbCtx,
  scope: ScopeRequest & { permission: PermissionKey },
): Promise<AuthorizedAccess> {
  const userId = await getAuthUserId(ctx);
  if (userId === null) {
    throw appError("UNAUTHENTICATED", "Sign in to continue.");
  }
  return await accessForPermission(ctx, userId, scope);
}

/**
 * Authorization for a known user id. Used by internal queries that actions call
 * after resolving the caller with `getAuthUserId(actionCtx)`.
 */
export async function accessForPermission(
  ctx: DbCtx,
  userId: Id<"users">,
  scope: ScopeRequest & { permission: PermissionKey },
): Promise<AuthorizedAccess> {
  const access = await loadAccessForUser(ctx, userId);
  const matched = access.memberships.filter((entry) =>
    membershipMatchesScope(entry.membership, scope),
  );

  if (matched.length === 0) {
    throw appError(
      "FORBIDDEN",
      "You do not have access to this workspace.",
    );
  }

  const granted = new Set<PermissionKey>();
  for (const entry of matched) {
    for (const permission of entry.permissions) granted.add(permission);
  }

  if (!granted.has(scope.permission)) {
    throw appError(
      "FORBIDDEN",
      "You do not have permission to perform this action.",
    );
  }

  return {
    ...access,
    matched,
    roleKeys: Array.from(new Set(matched.flatMap((entry) => entry.roleKeys))),
  };
}

/** Account-level rights belong to the person, not to a tenant role. */
export async function requireAccountPermission(
  ctx: DbCtx,
  permission: (typeof ACCOUNT_PERMISSIONS)[number],
): Promise<Access> {
  const access = await loadAccess(ctx);
  if (!ACCOUNT_PERMISSIONS.includes(permission)) {
    throw appError("FORBIDDEN", "You do not have permission for this action.");
  }
  return access;
}

/**
 * Role grants require the assign-role permission (checked by the caller), a
 * strictly higher actor rank, and a role scope that fits the target context.
 */
export function assertCanGrantRoles(
  actorRoleKeys: readonly string[],
  targetRoleKeys: readonly string[],
  targetScope: "platform" | "organization" | "school",
): void {
  for (const key of targetRoleKeys) {
    if (!isRoleKey(key)) {
      throw appError("VALIDATION", "That role does not exist.");
    }
    const role = ROLE_DEFINITIONS[key as RoleKey];
    if (targetScope === "platform" && role.scope !== "platform") {
      throw appError("VALIDATION", "Platform access requires a platform role.");
    }
    if (targetScope !== "platform" && role.scope === "platform") {
      throw appError("VALIDATION", "Platform roles cannot be granted to a school.");
    }
    if (!canGrantRole(actorRoleKeys, key)) {
      throw appError(
        "FORBIDDEN",
        "You cannot grant a role at or above your own authority.",
      );
    }
  }
}

export function assertMembershipTenant(
  membership: Doc<"memberships">,
  scope: ScopeRequest,
): void {
  if (!membershipMatchesScope(membership, scope)) {
    throw appError("FORBIDDEN", "This membership is outside the requested scope.");
  }
}
