import { v } from "convex/values";
import { internalMutation, MutationCtx, QueryCtx } from "../_generated/server";

export interface RateLimitResult {
  allowed: boolean;
  retryAfterMs: number;
  remaining: number;
}

/**
 * Fixed-window counter evaluated inside a Convex transaction, so concurrent
 * attempts cannot all slip through the same window.
 */
export async function consumeRateLimit(
  ctx: MutationCtx,
  key: string,
  limit: number,
  windowMs: number,
): Promise<RateLimitResult> {
  const now = Date.now();
  const existing = await ctx.db
    .query("rateLimits")
    .withIndex("by_key", (q) => q.eq("key", key))
    .unique();

  if (!existing || now - existing.windowStart >= windowMs) {
    if (existing) {
      await ctx.db.patch(existing._id, {
        count: 1,
        windowStart: now,
        updatedAt: now,
      });
    } else {
      await ctx.db.insert("rateLimits", {
        key,
        count: 1,
        windowStart: now,
        updatedAt: now,
      });
    }
    return { allowed: true, retryAfterMs: 0, remaining: Math.max(0, limit - 1) };
  }

  if (existing.count >= limit) {
    return {
      allowed: false,
      retryAfterMs: windowMs - (now - existing.windowStart),
      remaining: 0,
    };
  }

  await ctx.db.patch(existing._id, {
    count: existing.count + 1,
    updatedAt: now,
  });
  return {
    allowed: true,
    retryAfterMs: 0,
    remaining: Math.max(0, limit - existing.count - 1),
  };
}

/** Read-only check without consuming an attempt (used before credential checks). */
export async function rateLimitExceeded(
  ctx: QueryCtx,
  key: string,
  limit: number,
  windowMs: number,
): Promise<boolean> {
  const now = Date.now();
  const existing = await ctx.db
    .query("rateLimits")
    .withIndex("by_key", (q) => q.eq("key", key))
    .unique();
  if (!existing) return false;
  if (now - existing.windowStart >= windowMs) return false;
  return existing.count >= limit;
}

export async function clearRateLimit(
  ctx: MutationCtx,
  key: string,
): Promise<void> {
  const existing = await ctx.db
    .query("rateLimits")
    .withIndex("by_key", (q) => q.eq("key", key))
    .unique();
  if (existing) await ctx.db.delete(existing._id);
}

/** Action-callable counter for endpoints outside the auth provider. */
export const consume = internalMutation({
  args: {
    key: v.string(),
    limit: v.number(),
    windowMs: v.number(),
  },
  handler: async (ctx, args): Promise<RateLimitResult> => {
    return await consumeRateLimit(ctx, args.key, args.limit, args.windowMs);
  },
});
