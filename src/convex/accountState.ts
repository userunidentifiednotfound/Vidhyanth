import { v } from "convex/values";
import { internalMutation } from "./_generated/server";

export const touchLogin = internalMutation({
  args: { userId: v.id("users") },
  handler: async (ctx, args) => {
    await ctx.db.patch(args.userId, {
      lastLoginAt: Date.now(),
      updatedAt: Date.now(),
    });
  },
});

export const setAccountStatus = internalMutation({
  args: {
    userId: v.id("users"),
    status: v.union(
      v.literal("active"),
      v.literal("invited"),
      v.literal("suspended"),
      v.literal("deactivated"),
    ),
  },
  handler: async (ctx, args) => {
    await ctx.db.patch(args.userId, {
      status: args.status,
      deactivatedAt: args.status === "deactivated" ? Date.now() : undefined,
      updatedAt: Date.now(),
    });
  },
});
