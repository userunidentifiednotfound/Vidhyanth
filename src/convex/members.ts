import { v } from "convex/values";
import { Doc, Id } from "./_generated/dataModel";
import { MutationCtx, QueryCtx, mutation, query } from "./_generated/server";
import { appError } from "./lib/errors";
import { writeAudit } from "./lib/audit";
import {
  assertCanGrantRoles,
  loadAccess,
  requirePermission,
} from "./lib/authz";
import { ensureRbacSeeded } from "./lib/rbacSeed";
import { ROLE_DEFINITIONS, isRoleKey, roleLabel } from "./rbac";

/**
 * Membership administration used by the school Staff screen and the platform
 * console.
 *
 * Every function resolves the caller through `loadAccess` (Convex Auth →
 * active account → active memberships), re-checks the permission against the
 * membership's own scope, refuses self-editing, and audits the change. Role
 * grants are validated against the code-defined catalogue, never against
 * client-supplied labels.
 */

type MembershipStatus = "active" | "suspended" | "revoked";

interface MembershipView {
  membershipId: Id<"memberships">;
  userId: Id<"users">;
  name: string;
  email: string;
  scope: Doc<"memberships">["scope"];
  organizationId: Id<"organizations"> | null;
  schoolId: Id<"schools"> | null;
  branchId: Id<"branches"> | null;
  status: Doc<"memberships">["status"];
  jobTitle: string | null;
  createdAt: number;
  updatedAt: number;
  roleKeys: string[];
  roles: Array<{
    roleKey: string;
    roleName: string;
    roleDescription: string;
    assignedAt: number;
  }>;
}

async function toView(
  ctx: QueryCtx | MutationCtx,
  membership: Doc<"memberships">,
): Promise<MembershipView> {
  const user = await ctx.db.get(membership.userId);
  const grants = await ctx.db
    .query("membershipRoles")
    .withIndex("by_membership", (q) => q.eq("membershipId", membership._id))
    .collect();

  return {
    membershipId: membership._id,
    userId: membership.userId,
    name: user?.name ?? user?.email ?? "Unnamed member",
    email: user?.email ?? "",
    scope: membership.scope,
    organizationId: membership.organizationId ?? null,
    schoolId: membership.schoolId ?? null,
    branchId: membership.branchId ?? null,
    status: membership.status,
    jobTitle: membership.jobTitle ?? null,
    createdAt: membership.createdAt,
    updatedAt: membership.updatedAt,
    roleKeys: grants.map((grant) => grant.roleKey),
    roles: grants.map((grant) => ({
      roleKey: grant.roleKey,
      roleName: isRoleKey(grant.roleKey) ? roleLabel(grant.roleKey) : grant.roleKey,
      roleDescription: isRoleKey(grant.roleKey)
        ? ROLE_DEFINITIONS[grant.roleKey].description
        : "",
      assignedAt: grant.assignedAt,
    })),
  };
}

async function requireMembership(
  ctx: QueryCtx | MutationCtx,
  membershipId: Id<"memberships">,
): Promise<Doc<"memberships">> {
  const membership = await ctx.db.get(membershipId);
  if (!membership) {
    throw appError("NOT_FOUND", "That member is not available.");
  }
  return membership;
}

/**
 * Re-checks the caller's authority over a specific membership on the server.
 * Platform memberships are governed by the platform scope; tenant memberships
 * by their own organization/school scope.
 */
async function requireMembershipAuthority(
  ctx: QueryCtx | MutationCtx,
  membership: Doc<"memberships">,
  permission: "membership.assign_role" | "membership.suspend" | "membership.read",
) {
  if (membership.scope === "platform") {
    return await requirePermission(ctx, { permission });
  }
  if (!membership.organizationId) {
    throw appError("FORBIDDEN", "This membership has no tenant scope.");
  }
  return await requirePermission(ctx, {
    organizationId: membership.organizationId,
    schoolId: membership.schoolId ?? undefined,
    permission,
  });
}

async function replaceRoles(
  ctx: MutationCtx,
  membership: Doc<"memberships">,
  roleKeys: string[],
  actorUserId: Id<"users">,
) {
  const unique = Array.from(new Set(roleKeys.map((key) => key.trim())));
  if (unique.length === 0) {
    throw appError("VALIDATION", "A member must keep at least one role.");
  }

  for (const key of unique) {
    if (!isRoleKey(key)) {
      throw appError("VALIDATION", "That role does not exist.");
    }
  }

  const targetScope =
    membership.scope === "platform"
      ? "platform"
      : membership.scope === "organization"
        ? "organization"
        : "school";

  let actorRoleKeys: string[];
  if (membership.scope === "platform") {
    const access = await loadAccess(ctx);
    actorRoleKeys = access.memberships
      .filter((entry) => entry.membership.scope === "platform")
      .flatMap((entry) => entry.roleKeys);
  } else {
    const access = await requirePermission(ctx, {
      organizationId: membership.organizationId!,
      schoolId: membership.schoolId ?? undefined,
      permission: "membership.assign_role",
    });
    actorRoleKeys = access.roleKeys;
  }

  assertCanGrantRoles(actorRoleKeys, unique, targetScope);

  const existing = await ctx.db
    .query("membershipRoles")
    .withIndex("by_membership", (q) => q.eq("membershipId", membership._id))
    .collect();

  const desired = new Set(unique);
  let changed = false;

  for (const grant of existing) {
    if (!desired.has(grant.roleKey)) {
      await ctx.db.delete(grant._id);
      changed = true;
      continue;
    }
    if (
      grant.organizationId !== (membership.organizationId ?? undefined) ||
      grant.schoolId !== (membership.schoolId ?? undefined) ||
      grant.branchId !== (membership.branchId ?? undefined)
    ) {
      await ctx.db.patch(grant._id, {
        organizationId: membership.organizationId,
        schoolId: membership.schoolId,
        branchId: membership.branchId,
      });
      changed = true;
    }
  }

  const held = new Set(existing.map((grant) => grant.roleKey));
  const seeded = await ensureRbacSeeded(ctx);
  const now = Date.now();

  for (const key of unique) {
    if (held.has(key)) continue;
    const role = seeded.roles.get(key);
    if (!role) {
      throw appError("VALIDATION", "That role is not available in this deployment.");
    }
    await ctx.db.insert("membershipRoles", {
      membershipId: membership._id,
      roleId: role._id,
      roleKey: key,
      organizationId: membership.organizationId,
      schoolId: membership.schoolId,
      branchId: membership.branchId,
      assignedByUserId: actorUserId,
      assignedAt: now,
    });
    changed = true;
  }

  const added = unique.filter((key) => !held.has(key));
  const removed = existing
    .map((grant) => grant.roleKey)
    .filter((key) => !desired.has(key));

  return { changed, added, removed };
}

/* -------------------------------------------------------------------------- */
/* Reads                                                                      */
/* -------------------------------------------------------------------------- */

export const getMembership = query({
  args: { membershipId: v.id("memberships") },
  handler: async (ctx, args) => {
    const membership = await requireMembership(ctx, args.membershipId);
    await requireMembershipAuthority(ctx, membership, "membership.read");
    return await toView(ctx, membership);
  },
});

/**
 * Lists memberships within the caller's authorized scopes. A request for a
 * tenant the caller cannot access returns an empty list rather than leaking
 * whether that tenant exists. With no filter, only the caller's own
 * memberships are returned.
 */
export const listMembers = query({
  args: {
    organizationId: v.optional(v.id("organizations")),
    schoolId: v.optional(v.id("schools")),
  },
  handler: async (ctx, args) => {
    const access = await loadAccess(ctx);
    // An organization-scoped membership covers every school in that
    // organization; a school-scoped membership covers only its own school.
    const organizationWide = new Set<string>();
    const schoolScoped = new Set<string>();

    for (const entry of access.memberships) {
      if (entry.membership.scope === "platform") continue;
      if (entry.membership.scope === "organization" && entry.membership.organizationId) {
        organizationWide.add(entry.membership.organizationId);
      }
      if (entry.membership.schoolId) {
        schoolScoped.add(entry.membership.schoolId);
      }
    }

    let memberships: Doc<"memberships">[];

    if (args.schoolId) {
      const school = await ctx.db.get(args.schoolId);
      if (!school) return [];
      if (
        !organizationWide.has(school.organizationId) &&
        !schoolScoped.has(args.schoolId)
      ) {
        return [];
      }
      const withinOrganization = await ctx.db
        .query("memberships")
        .withIndex("by_organization_status", (q) =>
          q.eq("organizationId", school.organizationId),
        )
        .collect();
      memberships = withinOrganization.filter(
        (membership) =>
          !membership.schoolId || membership.schoolId === args.schoolId,
      );
    } else if (args.organizationId) {
      if (!organizationWide.has(args.organizationId)) return [];
      memberships = await ctx.db
        .query("memberships")
        .withIndex("by_organization_status", (q) =>
          q.eq("organizationId", args.organizationId),
        )
        .collect();
    } else {
      memberships = access.memberships.map((entry) => entry.membership);
    }

    const views = [];
    for (const membership of memberships) {
      views.push(await toView(ctx, membership));
    }

    return views.sort((a, b) => a.name.localeCompare(b.name));
  },
});

export const getCurrentUserMemberships = query({
  args: {},
  handler: async (ctx) => {
    const access = await loadAccess(ctx);
    const views = [];
    for (const entry of access.memberships) {
      views.push(await toView(ctx, entry.membership));
    }
    return views;
  },
});

/* -------------------------------------------------------------------------- */
/* Status                                                                     */
/* -------------------------------------------------------------------------- */

async function changeStatus(
  ctx: MutationCtx,
  membershipId: Id<"memberships">,
  status: MembershipStatus,
): Promise<MembershipView> {
  const access = await loadAccess(ctx);
  const membership = await requireMembership(ctx, membershipId);

  if (membership.userId === access.userId) {
    throw appError(
      "FORBIDDEN",
      "You cannot change your own membership status.",
    );
  }

  await requireMembershipAuthority(ctx, membership, "membership.suspend");

  if (membership.status === status) {
    return await toView(ctx, membership);
  }

  const now = Date.now();
  await ctx.db.patch(membership._id, { status, updatedAt: now });

  await writeAudit(ctx, {
    actorUserId: access.userId,
    organizationId: membership.organizationId,
    schoolId: membership.schoolId,
    branchId: membership.branchId,
    action: `membership.${status}`,
    resourceType: "membership",
    resourceId: membership._id,
    outcome: "success",
    metadata: {
      previousStatus: membership.status,
      scope: membership.scope,
    },
  });

  const updated = await ctx.db.get(membership._id);
  return await toView(ctx, updated ?? membership);
}

export const updateMembershipStatus = mutation({
  args: {
    membershipId: v.id("memberships"),
    status: v.union(
      v.literal("active"),
      v.literal("suspended"),
      v.literal("revoked"),
    ),
    reason: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const view = await changeStatus(ctx, args.membershipId, args.status);
    const reason = args.reason?.trim().slice(0, 500);
    if (reason) {
      await writeAudit(ctx, {
        actorUserId: view.userId,
        organizationId: view.organizationId ?? undefined,
        schoolId: view.schoolId ?? undefined,
        action: "membership.status.reason",
        resourceType: "membership",
        resourceId: args.membershipId,
        outcome: "success",
        metadata: { reason, status: args.status },
      });
    }
    return view;
  },
});

export const setMembershipStatus = mutation({
  args: {
    membershipId: v.id("memberships"),
    status: v.union(v.literal("active"), v.literal("suspended")),
  },
  handler: async (ctx, args) => {
    return await changeStatus(ctx, args.membershipId, args.status);
  },
});

/* -------------------------------------------------------------------------- */
/* Roles                                                                      */
/* -------------------------------------------------------------------------- */

async function applyRoles(
  ctx: MutationCtx,
  membershipId: Id<"memberships">,
  roleKeys: string[],
): Promise<MembershipView> {
  const access = await loadAccess(ctx);
  const membership = await requireMembership(ctx, membershipId);

  if (membership.userId === access.userId) {
    throw appError("FORBIDDEN", "You cannot change your own roles.");
  }

  await requireMembershipAuthority(ctx, membership, "membership.assign_role");

  const result = await replaceRoles(ctx, membership, roleKeys, access.userId);

  if (result.changed) {
    await writeAudit(ctx, {
      actorUserId: access.userId,
      organizationId: membership.organizationId,
      schoolId: membership.schoolId,
      branchId: membership.branchId,
      action: "membership.roles.updated",
      resourceType: "membership",
      resourceId: membership._id,
      outcome: "success",
      metadata: {
        scope: membership.scope,
        added: result.added.join(","),
        removed: result.removed.join(","),
      },
    });
  }

  const updated = await ctx.db.get(membership._id);
  return await toView(ctx, updated ?? membership);
}

export const assignRoles = mutation({
  args: {
    membershipId: v.id("memberships"),
    roleKeys: v.array(v.string()),
  },
  handler: async (ctx, args) => {
    return await applyRoles(ctx, args.membershipId, args.roleKeys);
  },
});

export const assignRoleToMembership = mutation({
  args: {
    membershipId: v.id("memberships"),
    roleKey: v.string(),
  },
  handler: async (ctx, args) => {
    const membership = await requireMembership(ctx, args.membershipId);
    const existing = await ctx.db
      .query("membershipRoles")
      .withIndex("by_membership", (q) => q.eq("membershipId", membership._id))
      .collect();
    const keys = new Set(existing.map((grant) => grant.roleKey));
    keys.add(args.roleKey);
    return await applyRoles(ctx, args.membershipId, Array.from(keys));
  },
});

export const removeRoleFromMembership = mutation({
  args: {
    membershipId: v.id("memberships"),
    roleKey: v.string(),
  },
  handler: async (ctx, args) => {
    const membership = await requireMembership(ctx, args.membershipId);
    const existing = await ctx.db
      .query("membershipRoles")
      .withIndex("by_membership", (q) => q.eq("membershipId", membership._id))
      .collect();
    const keys = existing
      .map((grant) => grant.roleKey)
      .filter((key) => key !== args.roleKey);
    if (keys.length === 0) {
      throw appError("VALIDATION", "A member must keep at least one role.");
    }
    return await applyRoles(ctx, args.membershipId, keys);
  },
});

export const updateMembershipJobTitle = mutation({
  args: {
    membershipId: v.id("memberships"),
    jobTitle: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const access = await loadAccess(ctx);
    const membership = await requireMembership(ctx, args.membershipId);

    if (membership.userId === access.userId) {
      throw appError(
        "FORBIDDEN",
        "You cannot change your own membership details.",
      );
    }

    await requireMembershipAuthority(ctx, membership, "membership.assign_role");

    const jobTitle = args.jobTitle?.trim().slice(0, 120) || undefined;
    await ctx.db.patch(membership._id, {
      jobTitle,
      updatedAt: Date.now(),
    });

    await writeAudit(ctx, {
      actorUserId: access.userId,
      organizationId: membership.organizationId,
      schoolId: membership.schoolId,
      branchId: membership.branchId,
      action: "membership.jobTitle.updated",
      resourceType: "membership",
      resourceId: membership._id,
      outcome: "success",
    });

    const updated = await ctx.db.get(membership._id);
    return await toView(ctx, updated ?? membership);
  },
});
