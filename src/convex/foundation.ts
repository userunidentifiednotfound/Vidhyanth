import { v } from "convex/values";
import { internalMutation, internalQuery } from "./_generated/server";
import { ensureRbacSeeded } from "./lib/rbacSeed";
import {
  provisionOrganization,
  type ProvisionResult,
} from "./lib/provision";

/**
 * Mirrors the code-defined role/permission catalogue into the database.
 *
 * Run after deploying:
 *   bunx convex run foundation:seedCatalogue
 *
 * Normal provisioning also calls this idempotently, so a missed manual run does
 * not break authorization (the backend always reads the code catalogue).
 */
export const seedCatalogue = internalMutation({
  args: {},
  handler: async (ctx) => {
    const seeded = await ensureRbacSeeded(ctx);
    return {
      roles: seeded.roles.size,
      permissions: seeded.permissions.size,
    };
  },
});

export const findUserByEmail = internalQuery({
  args: { email: v.string() },
  handler: async (ctx, args) => {
    const user = await ctx.db
      .query("users")
      .withIndex("by_email", (q) => q.eq("email", args.email))
      .unique();
    return user ? { userId: user._id } : null;
  },
});

/**
 * Operator-only provisioning step used by the bootstrap action after the first
 * account is created. Never exposed to browser clients.
 */
export const provisionForOwner = internalMutation({
  args: {
    userId: v.id("users"),
    organizationName: v.string(),
    schoolName: v.string(),
    branchName: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<ProvisionResult> => {
    return await provisionOrganization(ctx, {
      ownerUserId: args.userId,
      organizationName: args.organizationName,
      schoolName: args.schoolName,
      branchName: args.branchName,
    });
  },
});
