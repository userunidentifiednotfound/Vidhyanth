import {
  createAccount,
  invalidateSessions,
  modifyAccountCredentials,
} from "@convex-dev/auth/server";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import { Id } from "./_generated/dataModel";
import {
  internalAction,
  internalMutation,
  internalQuery,
} from "./_generated/server";
import { appError } from "./lib/errors";
import type { ProvisionResult } from "./lib/provision";
import { ensureRbacSeeded } from "./lib/rbacSeed";
import { writeAudit } from "./lib/audit";
import {
  assertValidEmail,
  assertValidPassword,
  normalizeEmail,
} from "./lib/tokens";

interface BootstrapResult extends ProvisionResult {
  userId: Id<"users">;
}

/** Operator-only bootstrap for a fresh deployment. Run from a trusted terminal
 * with deployment access. Never ship credentials in source control or client
 * code.
 */
export const createFirstOwner = internalAction({
  args: {
    email: v.string(),
    password: v.string(),
    name: v.string(),
    organizationName: v.string(),
    schoolName: v.string(),
    branchName: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<BootstrapResult> => {
    const email = assertValidEmail(args.email);
    const password = assertValidPassword(args.password);
    const name = args.name.trim().slice(0, 80);
    if (name.length < 2) {
      throw appError("VALIDATION", "Enter the owner's full name.");
    }

    const existing = await ctx.runQuery(internal.foundation.findUserByEmail, {
      email,
    });
    if (existing) {
      throw appError(
        "CONFLICT",
        "An account with this email already exists.",
      );
    }

    let createdUserId: Id<"users">;
    try {
      const created = await createAccount(ctx, {
        provider: "password",
        account: { id: email, secret: password },
        profile: {
          name,
          email,
          status: "active",
          emailVerificationTime: Date.now(),
          updatedAt: Date.now(),
        },
      });
      createdUserId = created.user._id;
    } catch {
      throw appError(
        "CONFLICT",
        "The owner account could not be created. The provider hash settings may be unavailable.",
      );
    }

    const provisioned: ProvisionResult = await ctx.runMutation(
      internal.foundation.provisionForOwner,
      {
        userId: createdUserId,
        organizationName: args.organizationName,
        schoolName: args.schoolName,
        branchName: args.branchName,
      },
    );

    await ctx.runMutation(internal.lib.audit.record, {
      actorUserId: createdUserId,
      action: "platform.owner.bootstrap",
      resourceType: "organization",
      resourceId: provisioned.organizationId,
      outcome: "success",
      metadata: { scope: "organization", via: "operator" },
    });

    return { ...provisioned, userId: createdUserId };
  },
});

/** Operator-only helper for creating additional password accounts in a
 * development or QA environment. The password is validated and hashed by
 * Convex Auth; it is never stored or logged in plaintext.
 */
export const createPlatformUser = internalAction({
  args: {
    email: v.string(),
    password: v.string(),
    name: v.string(),
    roleKeys: v.optional(v.array(v.string())),
  },
  handler: async (
    ctx,
    args,
  ): Promise<{
    userId: Id<"users">;
    email: string;
    accountCreated: boolean;
    membershipId: Id<"memberships"> | null;
    roleKeys: string[];
  }> => {
    const email = normalizeEmail(args.email);
    assertValidEmail(email);
    const password = assertValidPassword(args.password);
    const name = args.name.trim().slice(0, 80);
    if (name.length < 2) {
      throw appError("VALIDATION", "Enter the user's full name.");
    }

    const existing = await ctx.runQuery(internal.bootstrap.findAccount, {
      email,
    });

    let userId: Id<"users">;
    let created = false;

    if (existing) {
      userId = existing.userId;
      try {
        await modifyAccountCredentials(ctx, {
          provider: "password",
          account: { id: email, secret: password },
        });
      } catch {
        throw appError(
          "CONFLICT",
          "The existing account could not be updated. Check the auth provider configuration.",
        );
      }
      await ctx.runMutation(internal.bootstrap.reactivateAccount, { userId });
      await invalidateSessions(ctx, { userId });
    } else {
      try {
        const account = await createAccount(ctx, {
          provider: "password",
          account: { id: email, secret: password },
          profile: {
            name,
            email,
            status: "active",
            emailVerificationTime: Date.now(),
            updatedAt: Date.now(),
          },
        });
        userId = account.user._id;
        created = true;
      } catch {
        throw appError(
          "CONFLICT",
          "The account could not be created. The password provider may be unavailable.",
        );
      }
    }

    let membershipId: Id<"memberships"> | null = null;
    const roleKeys = args.roleKeys?.length ? args.roleKeys : [];

    if (roleKeys.length > 0) {
      const membership = await ctx.runMutation(
        internal.bootstrap.grantPlatformMembership,
        { userId, roleKeys, jobTitle: name },
      );
      membershipId = membership.membershipId;
    }

    return {
      userId,
      email,
      accountCreated: created,
      membershipId,
      roleKeys,
    };
  },
});

/* -------------------------------------------------------------------------- */
/* Platform (business owner) bootstrap                                        */
/* -------------------------------------------------------------------------- */

export const findAccount = internalQuery({
  args: { email: v.string() },
  handler: async (ctx, args) => {
    const user = await ctx.db
      .query("users")
      .withIndex("by_email", (q) => q.eq("email", args.email))
      .unique();
    return user ? { userId: user._id } : null;
  },
});

/** Grants a platform-scoped membership with a platform role. Internal only. */
export const grantPlatformMembership = internalMutation({
  args: {
    userId: v.id("users"),
    roleKeys: v.array(v.string()),
    jobTitle: v.optional(v.string()),
  },
  handler: async (
    ctx,
    args,
  ): Promise<{ membershipId: Id<"memberships"> }> => {
    const seeded = await ensureRbacSeeded(ctx);
    const now = Date.now();

    const existing = await ctx.db
      .query("memberships")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .collect();

    const current = existing.find((entry) => entry.scope === "platform");

    let membershipId: Id<"memberships">;
    if (current) {
      membershipId = current._id;
      if (current.status !== "active") {
        await ctx.db.patch(current._id, {
          status: "active",
          updatedAt: now,
        });
      }
    } else {
      membershipId = await ctx.db.insert("memberships", {
        userId: args.userId,
        scope: "platform",
        status: "active",
        jobTitle: args.jobTitle ?? "Platform owner",
        createdAt: now,
        updatedAt: now,
      });
    }

    const previous = await ctx.db
      .query("membershipRoles")
      .withIndex("by_membership", (q) => q.eq("membershipId", membershipId))
      .collect();
    for (const grant of previous) {
      await ctx.db.delete(grant._id);
    }

    for (const roleKey of args.roleKeys) {
      const role = seeded.roles.get(roleKey);
      if (!role) {
        throw appError("VALIDATION", `Unknown role: ${roleKey}`);
      }
      await ctx.db.insert("membershipRoles", {
        membershipId,
        roleId: role._id,
        roleKey,
        assignedAt: now,
      });
    }

    await writeAudit(ctx, {
      actorUserId: args.userId,
      action: "platform.staff.bootstrap",
      resourceType: "membership",
      resourceId: membershipId,
      outcome: "success",
      metadata: { roles: args.roleKeys.join(","), via: "operator" },
    });

    return { membershipId };
  },
});

/** Operator-only: reactivate an account before re-granting platform access. */
export const reactivateAccount = internalMutation({
  args: { userId: v.id("users") },
  handler: async (ctx, args): Promise<{ ok: true }> => {
    const user = await ctx.db.get(args.userId);
    if (!user)
      throw appError("NOT_FOUND", "That account is not available.");
    await ctx.db.patch(user._id, {
      status: "active",
      updatedAt: Date.now(),
      deactivatedAt: undefined,
    });
    return { ok: true };
  },
});

/* -------------------------------------------------------------------------- */
/* School-scoped test accounts (operator only)                                */
/* -------------------------------------------------------------------------- */

/**
 * Removed in Phase 13: the source-controlled DEV_USERS default-account
 * fixture and its shared DEV_PASSWORD are not shipped. If a development
 * environment needs disposable accounts, create them per deployment through
 * the operator bootstrap path (`createPlatformUser` / `createSchoolMember`)
 * with real credentials, never a stable default password.
 */

/** Operator-only helper for one-off browser-automation logins in a
 * school-scoped test tenant. Emails were deliberately stable so QA scripts
 * could reuse the same credentials across replays.
 *
 * Removed in Phase 13: it shared a source-controlled default password across
 * all created accounts, so it is replaced by the per-deployment operator
 * bootstrap helpers above.
 */
export const createWorkspaceTestAccounts = internalAction({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
  },
  handler: async () => {
    throw appError(
      "NOT_IMPLEMENTED",
      "CreateWorkspaceTestAccounts was removed in Phase 13. Use per-deployment operator bootstrap with real credentials instead of a source-controlled default password.",
    );
  },
});

/**
 * Resolves the first active school in the deployment plus a short summary of
 * its sections, so an operator can create a school-scoped test account
 * without hunting for ids by hand.
 */
export const findSchoolForSetup = internalQuery({
  args: { schoolId: v.optional(v.id("schools")) },
  handler: async (
    ctx,
    args,
  ): Promise<{
    schoolId: Id<"schools">;
    organizationId: Id<"organizations">;
    schoolName: string;
    unassignedSectionIds: Id<"sections">[];
    totalSections: number;
  } | null> => {
    let school;
    if (args.schoolId) {
      school = await ctx.db.get(args.schoolId);
      if (!school) return null;
    } else {
      const schools = await ctx.db.query("schools").order("asc").take(50);
      school =
        schools.find((entry) => entry.status === "active") ?? schools[0];
    }
    if (!school) return null;

    const sections = await ctx.db
      .query("sections")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    return {
      schoolId: school._id,
      organizationId: school.organizationId,
      schoolName: school.name,
      totalSections: sections.length,
      unassignedSectionIds: sections
        .filter(
          (section) =>
            section.status === "active" && !section.classTeacherMembershipId,
        )
        .map((section) => section._id),
    };
  },
});

/**
 * Grants (or refreshes) a school-scoped membership with the given school
 * roles — the shape `schoolContext` requires for every workspace page.
 * `classTeacherSectionIds` only fills sections that have no class teacher;
 * an existing teacher is never overwritten.
 */
export const grantSchoolMembership = internalMutation({
  args: {
    userId: v.id("users"),
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    roleKeys: v.array(v.string()),
    jobTitle: v.optional(v.string()),
    classTeacherSectionIds: v.optional(v.array(v.id("sections"))),
  },
  handler: async (
    ctx,
    args,
  ): Promise<{
    membershipId: Id<"memberships">;
    assignedSectionIds: Id<"sections">[];
    skippedSectionIds: Id<"sections">[];
  }> => {
    const school = await ctx.db.get(args.schoolId);
    const organization = await ctx.db.get(args.organizationId);
    if (
      !school ||
      !organization ||
      school.organizationId !== args.organizationId
    ) {
      throw appError("NOT_FOUND", "That school is not available.");
    }
    const seeded = await ensureRbacSeeded(ctx);
    const now = Date.now();

    const existing = await ctx.db
      .query("memberships")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .collect();
    const current = existing.find(
      (entry) =>
        entry.scope === "school" &&
        entry.organizationId === args.organizationId &&
        entry.schoolId === args.schoolId,
    );

    let membershipId: Id<"memberships">;
    if (current) {
      membershipId = current._id;
      if (current.status !== "active") {
        await ctx.db.patch(current._id, { status: "active", updatedAt: now });
      }
    } else {
      membershipId = await ctx.db.insert("memberships", {
        userId: args.userId,
        scope: "school",
        organizationId: args.organizationId,
        schoolId: args.schoolId,
        status: "active",
        jobTitle: args.jobTitle ?? "Faculty",
        createdAt: now,
        updatedAt: now,
      });
    }

    // Idempotent role sync: add what is missing, remove what was revoked.
    const previous = await ctx.db
      .query("membershipRoles")
      .withIndex("by_membership", (q) => q.eq("membershipId", membershipId))
      .collect();
    const wanted = new Set(args.roleKeys);
    for (const grant of previous) {
      if (!wanted.has(grant.roleKey)) await ctx.db.delete(grant._id);
    }
    const held = new Set(previous.map((grant) => grant.roleKey));
    for (const roleKey of args.roleKeys) {
      if (held.has(roleKey)) continue;
      const role = seeded.roles.get(roleKey);
      if (!role) throw appError("VALIDATION", `Unknown role: ${roleKey}`);
      if (role.scope !== "school") {
        throw appError("VALIDATION", `Role ${roleKey} is not school-scoped.`);
      }
      await ctx.db.insert("membershipRoles", {
        membershipId,
        roleId: role._id,
        roleKey,
        organizationId: args.organizationId,
        schoolId: args.schoolId,
        assignedAt: now,
      });
    }

    const assignedSectionIds: Id<"sections">[] = [];
    const skippedSectionIds: Id<"sections">[] = [];
    for (const sectionId of args.classTeacherSectionIds ?? []) {
      const section = await ctx.db.get(sectionId);
      if (!section || section.schoolId !== args.schoolId) continue;
      if (
        section.classTeacherMembershipId &&
        section.classTeacherMembershipId !== membershipId
      ) {
        skippedSectionIds.push(sectionId);
        continue;
      }
      if (!section.classTeacherMembershipId) {
        await ctx.db.patch(sectionId, {
          classTeacherMembershipId: membershipId,
        });
      }
      assignedSectionIds.push(sectionId);
    }

    await writeAudit(ctx, {
      actorUserId: args.userId,
      action: "platform.staff.bootstrap",
      resourceType: "membership",
      resourceId: membershipId,
      outcome: "success",
      metadata: {
        roles: args.roleKeys.join(","),
        scope: "school",
        schoolId: args.schoolId,
        classTeacherSections: assignedSectionIds.length,
        via: "operator",
      },
    });

    return { membershipId, assignedSectionIds, skippedSectionIds };
  },
});

/**
 * Operator-only: create (or reset) a password account and grant it a
 * school-scoped membership so a workspace can be tested end to end.
 *
 *   bunx convex run bootstrap:createSchoolMember \
 *     '{"email":"teacher@…","password":"…","name":"…","roleKeys":["teacher"]}'
 *
 * The password is validated and hashed by Convex Auth; it is never logged.
 * Without explicit ids it targets the first active school in the deployment
 * and makes the member class teacher of every section that has none, so the
 * Faculty Workspace has real scope on first login.
 *
 * This helper is operator-only and intentionally requires an operator to supply
 * a real password on each deployment. There is no source-controlled default
 * password (the Phase 13 DEV_USERS / DEV_PASSWORD fixtures were removed).
 */
export const createSchoolMember = internalAction({
  args: {
    email: v.string(),
    password: v.string(),
    name: v.string(),
    roleKeys: v.optional(v.array(v.string())),
    organizationId: v.optional(v.id("organizations")),
    schoolId: v.optional(v.id("schools")),
    makeClassTeacher: v.optional(v.boolean()),
  },
  handler: async (ctx, args): Promise<{
    userId: Id<"users">;
    email: string;
    accountCreated: boolean;
    membershipId: Id<"memberships">;
    roleKeys: string[];
    school: { id: Id<"schools">; name: string };
    assignedSectionIds: Id<"sections">[];
    skippedSectionIds: Id<"sections">[];
  }> => {
    const email = normalizeEmail(args.email);
    assertValidEmail(email);
    const password = assertValidPassword(args.password);
    const name = args.name.trim().slice(0, 80);
    if (name.length < 2) {
      throw appError("VALIDATION", "Enter the user's full name.");
    }
    const roleKeys = args.roleKeys?.length ? args.roleKeys : ["teacher"];
    const makeClassTeacher = args.makeClassTeacher ?? true;

    const existing = await ctx.runQuery(internal.bootstrap.findAccount, {
      email,
    });
    let userId: Id<"users">;
    let accountCreated = false;

    if (existing) {
      userId = existing.userId;
      try {
        await modifyAccountCredentials(ctx, {
          provider: "password",
          account: { id: email, secret: password },
        });
      } catch {
        throw appError(
          "CONFLICT",
          "The existing account could not be updated. Check the auth provider configuration.",
        );
      }
      await ctx.runMutation(internal.bootstrap.reactivateAccount, { userId });
      await invalidateSessions(ctx, { userId });
    } else {
      try {
        const account = await createAccount(ctx, {
          provider: "password",
          account: { id: email, secret: password },
          profile: {
            name,
            email,
            status: "active",
            emailVerificationTime: Date.now(),
            updatedAt: Date.now(),
          },
        });
        userId = account.user._id;
        accountCreated = true;
      } catch {
        throw appError(
          "CONFLICT",
          "The account could not be created. The password provider may be unavailable.",
        );
      }
    }

    let organizationId = args.organizationId ?? null;
    const summary = await ctx.runQuery(internal.bootstrap.findSchoolForSetup, {
      schoolId: args.schoolId ?? undefined,
    });
    if (!summary) {
      throw appError(
        "NOT_FOUND",
        args.schoolId
          ? "That school is not available."
          : "This deployment has no school yet.",
      );
    }
    const schoolId = summary.schoolId;
    organizationId = summary.organizationId;

    const classTeacherSectionIds = makeClassTeacher
      ? summary.unassignedSectionIds
      : [];

    const membership = await ctx.runMutation(
      internal.bootstrap.grantSchoolMembership,
      {
        userId,
        organizationId,
        schoolId,
        roleKeys,
        jobTitle: name,
        classTeacherSectionIds,
      },
    );

    return {
      userId,
      email,
      accountCreated,
      membershipId: membership.membershipId,
      roleKeys,
      school: { id: schoolId, name: summary.schoolName },
      assignedSectionIds: membership.assignedSectionIds,
      skippedSectionIds: membership.skippedSectionIds,
    };
  },
});
