import { v } from "convex/values";
import { internalMutation, mutation, query } from "./_generated/server";
import { Doc } from "./_generated/dataModel";
import { appError } from "./lib/errors";
import { writeAudit } from "./lib/audit";
import {
  assertCanGrantRoles,
  loadAccess,
  membershipMatchesScope,
  requirePermission,
} from "./lib/authz";
import { consumeRateLimit } from "./lib/rateLimit";
import { ensureRbacSeeded } from "./lib/rbacSeed";
import {
  assertValidEmail,
  generateToken,
  hashToken,
  INVITATION_TTL_MS,
  maskEmail,
  normalizeEmail,
} from "./lib/tokens";
import { ROLE_DEFINITIONS, isRoleKey, roleLabel } from "./rbac";
import { requirePlatform } from "./platform";

function invitationScope(invitation: Doc<"invitations">) {
  return {
    organizationId: invitation.organizationId,
    ...(invitation.schoolId ? { schoolId: invitation.schoolId } : {}),
  };
}

/**
 * Authorized preparation step. Returns the raw token to the server action that
 * sends the email; only the SHA-256 hash is stored.
 */
export const prepare = internalMutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.optional(v.id("schools")),
    email: v.string(),
    roleKeys: v.array(v.string()),
    invitedByName: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const email = assertValidEmail(args.email);
    const access = await requirePermission(ctx, {
      permission: "user.invite",
      organizationId: args.organizationId,
      schoolId: args.schoolId,
    });

    const canAssign = access.matched.some((entry) =>
      entry.permissions.includes("membership.assign_role"),
    );
    if (!canAssign) {
      throw appError(
        "FORBIDDEN",
        "You do not have permission to assign roles.",
      );
    }

    const targetScope = args.schoolId ? "school" : "organization";
    assertCanGrantRoles(access.roleKeys, args.roleKeys, targetScope);

    const uniqueRoles = Array.from(new Set(args.roleKeys));
    if (uniqueRoles.length === 0) {
      throw appError("VALIDATION", "Choose at least one role.");
    }

    for (const roleKey of uniqueRoles) {
      const definition = ROLE_DEFINITIONS[roleKey as keyof typeof ROLE_DEFINITIONS];
      if (!isRoleKey(roleKey) || !definition) {
        throw appError("VALIDATION", "That role does not exist.");
      }
      if (targetScope === "school" && definition.scope !== "school") {
        throw appError(
          "VALIDATION",
          "Organization roles can only be granted through organization invitations.",
        );
      }
      if (targetScope === "organization" && definition.scope !== "organization") {
        throw appError(
          "VALIDATION",
          "School roles must be invited directly into a school.",
        );
      }
    }

    const organization = await ctx.db.get(args.organizationId);
    if (!organization || organization.status !== "active") {
      throw appError("NOT_FOUND", "That organization is not available.");
    }

    let school = null;
    if (args.schoolId) {
      school = await ctx.db.get(args.schoolId);
      if (
        !school ||
        school.organizationId !== organization._id ||
        school.status !== "active"
      ) {
        throw appError("NOT_FOUND", "That school is not available.");
      }
    }

    const existingUser = await ctx.db
      .query("users")
      .withIndex("by_email", (q) => q.eq("email", email))
      .unique();
    if (existingUser) {
      const memberships = await ctx.db
        .query("memberships")
        .withIndex("by_user", (q) => q.eq("userId", existingUser._id))
        .collect();
      const alreadyMember = memberships.some(
        (membership) =>
          membership.status === "active" &&
          membershipMatchesScope(membership, {
            organizationId: args.organizationId,
            schoolId: args.schoolId,
          }),
      );
      if (alreadyMember) {
        throw appError("CONFLICT", "This person is already a member here.");
      }
    }

    // One pending invitation per email and scope; re-inviting replaces it.
    const previous = await ctx.db
      .query("invitations")
      .withIndex("by_email", (q) => q.eq("email", email))
      .collect();
    for (const invitation of previous) {
      if (
        invitation.status === "pending" &&
        invitation.organizationId === args.organizationId &&
        (invitation.schoolId ?? null) === (args.schoolId ?? null)
      ) {
        await ctx.db.patch(invitation._id, { status: "revoked" });
      }
    }

    const inviteLimit = await consumeRateLimit(
      ctx,
      `invitation_create:${access.userId}`,
      50,
      24 * 60 * 60 * 1000,
    );
    if (!inviteLimit.allowed) {
      throw appError(
        "RATE_LIMITED",
        "You have sent the maximum number of invitations today.",
      );
    }

    const now = Date.now();
    const token = generateToken();
    const expiresAt = now + INVITATION_TTL_MS;

    const invitationId = await ctx.db.insert("invitations", {
      organizationId: args.organizationId,
      schoolId: args.schoolId,
      branchId: undefined,
      scope: args.schoolId ? "school" : "organization",
      email,
      roleKeys: uniqueRoles,
      tokenHash: hashToken(token),
      status: "pending",
      invitedByUserId: access.userId,
      expiresAt,
      createdAt: now,
    });

    await writeAudit(ctx, {
      actorUserId: access.userId,
      organizationId: args.organizationId,
      schoolId: args.schoolId,
      action: "invitation.created",
      resourceType: "invitation",
      resourceId: invitationId,
      outcome: "success",
      metadata: {
        scope: targetScope,
        roles: uniqueRoles.join(","),
      },
    });

    return {
      invitationId,
      token,
      email,
      organizationName: organization.name,
      schoolName: school?.name,
      roleLabels: uniqueRoles.map(roleLabel),
      expiresAt,
    };
  },
});

/**
 * First-owner invitation for a freshly created organization.
 *
 * A new tenant has no members, so no tenant member can satisfy the normal
 * `user.invite` check. A platform operator with `organization.update` may issue
 * exactly one organization-scoped owner invitation, and only while the tenant
 * has no active member. Once the owner accepts, this path stops working — later
 * invitations must come from the tenant itself.
 */
export const prepareFirstOwner = internalMutation({
  args: {
    organizationId: v.id("organizations"),
    email: v.string(),
    invitedByName: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const platform = await requirePlatform(ctx, "organization.update");
    const email = assertValidEmail(args.email);

    const organization = await ctx.db.get(args.organizationId);
    if (!organization || organization.status !== "active") {
      throw appError("NOT_FOUND", "That organization is not available.");
    }

    const activeMembers = await ctx.db
      .query("memberships")
      .withIndex("by_organization_status", (q) =>
        q.eq("organizationId", organization._id).eq("status", "active"),
      )
      .collect();
    if (activeMembers.length > 0) {
      throw appError(
        "CONFLICT",
        "This organization already has an active member. Invite further people from inside the tenant.",
      );
    }

    const existingUser = await ctx.db
      .query("users")
      .withIndex("by_email", (q) => q.eq("email", email))
      .unique();
    if (existingUser) {
      const memberships = await ctx.db
        .query("memberships")
        .withIndex("by_user", (q) => q.eq("userId", existingUser._id))
        .collect();
      if (
        memberships.some(
          (membership) =>
            membership.status === "active" &&
            membership.organizationId === organization._id,
        )
      ) {
        throw appError("CONFLICT", "This person is already a member here.");
      }
    }

    const previous = await ctx.db
      .query("invitations")
      .withIndex("by_email", (q) => q.eq("email", email))
      .collect();
    for (const invitation of previous) {
      if (
        invitation.status === "pending" &&
        invitation.organizationId === organization._id &&
        invitation.schoolId === undefined
      ) {
        await ctx.db.patch(invitation._id, { status: "revoked" });
      }
    }

    const limit = await consumeRateLimit(
      ctx,
      `first_owner_invite:${platform.access.userId}`,
      20,
      24 * 60 * 60 * 1000,
    );
    if (!limit.allowed) {
      throw appError(
        "RATE_LIMITED",
        "You have issued the maximum number of first-owner invitations today.",
      );
    }

    const seeded = await ensureRbacSeeded(ctx);
    const ownerRole = seeded.roles.get("school_owner");
    if (!ownerRole) {
      throw appError("VALIDATION", "The owner role is not available in this deployment.");
    }

    const now = Date.now();
    const token = generateToken();
    const expiresAt = now + INVITATION_TTL_MS;
    const invitationId = await ctx.db.insert("invitations", {
      organizationId: organization._id,
      scope: "organization",
      email,
      roleKeys: ["school_owner"],
      tokenHash: hashToken(token),
      status: "pending",
      invitedByUserId: platform.access.userId,
      expiresAt,
      createdAt: now,
    });

    await writeAudit(ctx, {
      actorUserId: platform.access.userId,
      organizationId: organization._id,
      action: "invitation.first_owner.created",
      resourceType: "invitation",
      resourceId: invitationId,
      outcome: "success",
      metadata: { scope: "organization", roles: "school_owner" },
    });

    return {
      invitationId,
      token,
      email,
      organizationName: organization.name,
      roleLabels: [roleLabel("school_owner")],
      expiresAt,
    };
  },
});

export const listInvitations = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.optional(v.id("schools")),
  },
  handler: async (ctx, args) => {
    await requirePermission(ctx, {
      permission: "user.invite",
      organizationId: args.organizationId,
      schoolId: args.schoolId,
    });

    const invitations = await ctx.db
      .query("invitations")
      .withIndex("by_organization", (q) =>
        q.eq("organizationId", args.organizationId),
      )
      .collect();

    const now = Date.now();
    return invitations
      .filter((invitation) =>
        args.schoolId
          ? invitation.schoolId === args.schoolId
          : invitation.status === "pending",
      )
      .filter((invitation) => invitation.status !== "revoked")
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, 50)
      .map((invitation) => ({
        id: invitation._id,
        email: invitation.email,
        scope: invitation.scope,
        schoolId: invitation.schoolId ?? null,
        status: invitation.status,
        expired: invitation.expiresAt <= now,
        roleLabels: invitation.roleKeys.map(roleLabel),
        createdAt: invitation.createdAt,
        expiresAt: invitation.expiresAt,
      }));
  },
});

export const revokeInvitation = mutation({
  args: { invitationId: v.id("invitations") },
  handler: async (ctx, args) => {
    const invitation = await ctx.db.get(args.invitationId);
    if (!invitation) {
      throw appError("NOT_FOUND", "That invitation is not available.");
    }

    const access = await requirePermission(ctx, {
      permission: "user.invite",
      ...invitationScope(invitation),
    });

    if (invitation.status !== "pending") {
      throw appError("CONFLICT", "That invitation is no longer pending.");
    }

    await ctx.db.patch(invitation._id, { status: "revoked" });

    await writeAudit(ctx, {
      actorUserId: access.userId,
      organizationId: invitation.organizationId,
      schoolId: invitation.schoolId,
      action: "invitation.revoked",
      resourceType: "invitation",
      resourceId: invitation._id,
      outcome: "success",
    });

    return { ok: true };
  },
});

/** Public preview: the token itself is the capability. Never returns the email. */
export const previewInvitation = query({
  args: { token: v.string() },
  handler: async (ctx, args) => {
    if (!args.token) return { valid: false as const };
    const invitation = await ctx.db
      .query("invitations")
      .withIndex("by_token_hash", (q) =>
        q.eq("tokenHash", hashToken(args.token)),
      )
      .unique();

    if (
      !invitation ||
      invitation.status !== "pending" ||
      invitation.expiresAt <= Date.now()
    ) {
      return { valid: false as const };
    }

    const organization = await ctx.db.get(invitation.organizationId);
    if (!organization || organization.status !== "active") {
      return { valid: false as const };
    }

    const school = invitation.schoolId
      ? await ctx.db.get(invitation.schoolId)
      : null;
    if (invitation.schoolId && (!school || school.status !== "active")) {
      return { valid: false as const };
    }

    return {
      valid: true as const,
      organizationName: organization.name,
      schoolName: school?.name ?? null,
      emailMasked: maskEmail(invitation.email),
      roleLabels: invitation.roleKeys.map(roleLabel),
      scope: invitation.scope,
      expiresAt: invitation.expiresAt,
    };
  },
});

/**
 * Accepting requires an authenticated account whose normalized email matches
 * the invitation. A browser holding the link cannot grant access to a
 * different identity.
 */
export const acceptInvitation = mutation({
  args: { token: v.string() },
  handler: async (ctx, args) => {
    const access = await loadAccess(ctx);
    const invitation = await ctx.db
      .query("invitations")
      .withIndex("by_token_hash", (q) =>
        q.eq("tokenHash", hashToken(args.token)),
      )
      .unique();

    if (
      !invitation ||
      invitation.status !== "pending" ||
      invitation.expiresAt <= Date.now()
    ) {
      throw appError(
        "VALIDATION",
        "This invitation is no longer valid. Ask your school administrator for a new one.",
      );
    }

    const userEmail = normalizeEmail(access.user.email);
    if (!userEmail || userEmail !== invitation.email) {
      throw appError(
        "FORBIDDEN",
        "This invitation was issued to a different email address.",
      );
    }

    const organization = await ctx.db.get(invitation.organizationId);
    if (!organization || organization.status !== "active") {
      throw appError("NOT_FOUND", "That organization is not available.");
    }

    const scope = {
      organizationId: invitation.organizationId,
      ...(invitation.schoolId ? { schoolId: invitation.schoolId } : {}),
    };

    const allMemberships = await ctx.db
      .query("memberships")
      .withIndex("by_user", (q) => q.eq("userId", access.userId))
      .collect();
    const existing = allMemberships.find((membership) =>
      membershipMatchesScope(membership, scope),
    );

    if (existing && existing.status === "suspended") {
      throw appError(
        "FORBIDDEN",
        "Your membership is suspended. Contact your school administrator.",
      );
    }

    const seeded = await ensureRbacSeeded(ctx);
    const now = Date.now();
    let membershipId = existing?._id;

    if (existing) {
      if (existing.status !== "active") {
        await ctx.db.patch(existing._id, { status: "active", updatedAt: now });
      }
    } else {
      membershipId = await ctx.db.insert("memberships", {
        userId: access.userId,
        scope: invitation.scope,
        organizationId: invitation.organizationId,
        schoolId: invitation.schoolId,
        status: "active",
        createdByUserId: invitation.invitedByUserId,
        createdAt: now,
        updatedAt: now,
      });
    }

    if (!membershipId) {
      throw appError("CONFLICT", "Your membership could not be created.");
    }

    const existingGrants = await ctx.db
      .query("membershipRoles")
      .withIndex("by_membership", (q) => q.eq("membershipId", membershipId))
      .collect();
    const existingRoleKeys = new Set(existingGrants.map((grant) => grant.roleKey));

    for (const roleKey of invitation.roleKeys) {
      if (existingRoleKeys.has(roleKey) || !isRoleKey(roleKey)) continue;
      const role = seeded.roles.get(roleKey);
      if (!role) continue;
      await ctx.db.insert("membershipRoles", {
        membershipId,
        roleId: role._id,
        roleKey,
        organizationId: invitation.organizationId,
        schoolId: invitation.schoolId,
        assignedByUserId: invitation.invitedByUserId,
        assignedAt: now,
      });
    }

    await ctx.db.patch(invitation._id, {
      status: "accepted",
      acceptedByUserId: access.userId,
      acceptedAt: now,
    });

    if ((access.user.status ?? "active") === "invited") {
      await ctx.db.patch(access.userId, {
        status: "active",
        updatedAt: now,
      });
    }

    await writeAudit(ctx, {
      actorUserId: access.userId,
      organizationId: invitation.organizationId,
      schoolId: invitation.schoolId,
      action: "invitation.accepted",
      resourceType: "invitation",
      resourceId: invitation._id,
      outcome: "success",
      metadata: { scope: invitation.scope, roles: invitation.roleKeys.join(",") },
    });

    return {
      organizationId: invitation.organizationId,
      schoolId: invitation.schoolId ?? null,
    };
  },
});
