import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { appError } from "./lib/errors";
import { loadAccess, requirePermission } from "./lib/authz";
import { consumeRateLimit } from "./lib/rateLimit";
import { provisionOrganization } from "./lib/provision";

/**
 * Self-serve workspace creation. Any signed-in, active person may create a new
 * tenant and becomes its School Owner; they gain authority only over the
 * organization they just created. This is not platform access and does not
 * touch any existing tenant. Creation is rate limited per account.
 */
export const createOrganization = mutation({
  args: {
    organizationName: v.string(),
    schoolName: v.string(),
    branchName: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const access = await loadAccess(ctx);

    const limit = await consumeRateLimit(
      ctx,
      `organization_create:${access.userId}`,
      3,
      24 * 60 * 60 * 1000,
    );
    if (!limit.allowed) {
      throw appError(
        "RATE_LIMITED",
        "You have created the maximum number of workspaces today.",
      );
    }

    return await provisionOrganization(ctx, {
      ownerUserId: access.userId,
      organizationName: args.organizationName,
      schoolName: args.schoolName,
      branchName: args.branchName,
    });
  },
});

export const organizationDetails = query({
  args: { organizationId: v.id("organizations") },
  handler: async (ctx, args) => {
    const access = await requirePermission(ctx, {
      permission: "organization.read",
      organizationId: args.organizationId,
    });

    const organization = await ctx.db.get(args.organizationId);
    if (!organization) {
      throw appError("NOT_FOUND", "That organization is not available.");
    }

    const schools = await ctx.db
      .query("schools")
      .withIndex("by_organization", (q) =>
        q.eq("organizationId", args.organizationId),
      )
      .collect();

    const schoolSummaries = [];
    for (const school of schools) {
      const branches = await ctx.db
        .query("branches")
        .withIndex("by_school", (q) => q.eq("schoolId", school._id))
        .collect();
      schoolSummaries.push({
        id: school._id,
        name: school.name,
        slug: school.slug,
        status: school.status,
        branches: branches.map((branch) => ({
          id: branch._id,
          name: branch.name,
          code: branch.code,
          status: branch.status,
        })),
      });
    }

    return {
      organization: {
        id: organization._id,
        name: organization.name,
        slug: organization.slug,
        status: organization.status,
        createdAt: organization.createdAt,
      },
      schools: schoolSummaries,
      roleKeys: access.roleKeys,
    };
  },
});

export const schoolDetails = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
  },
  handler: async (ctx, args) => {
    const access = await requirePermission(ctx, {
      permission: "school.read",
      organizationId: args.organizationId,
      schoolId: args.schoolId,
    });

    const school = await ctx.db.get(args.schoolId);
    if (!school || school.organizationId !== args.organizationId) {
      throw appError("NOT_FOUND", "That school is not available.");
    }

    const organization = await ctx.db.get(args.organizationId);
    if (!organization) {
      throw appError("NOT_FOUND", "That school is not available.");
    }

    const branches = await ctx.db
      .query("branches")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();

    return {
      organization: {
        id: organization._id,
        name: organization.name,
        slug: organization.slug,
      },
      school: {
        id: school._id,
        name: school.name,
        slug: school.slug,
        status: school.status,
        createdAt: school.createdAt,
      },
      branches: branches.map((branch) => ({
        id: branch._id,
        name: branch.name,
        code: branch.code,
        status: branch.status,
      })),
      roleKeys: access.roleKeys,
      permissions: Array.from(
        new Set(access.matched.flatMap((entry) => entry.permissions)),
      ),
    };
  },
});
