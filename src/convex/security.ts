import { v } from "convex/values";
import { internalMutation, internalQuery } from "./_generated/server";
import { clearRateLimit, rateLimitExceeded, consumeRateLimit } from "./lib/rateLimit";
import { hashIdentifier } from "./lib/tokens";

const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_FAILURES = 10;

export function loginRateKey(email: string): string {
  return `login:${hashIdentifier(email)}`;
}

/**
 * Checked before password verification. Counting happens only on failure, so a
 * legitimate user is never throttled by their own successful sign-ins.
 */
export const loginAllowed = internalQuery({
  args: { email: v.string() },
  handler: async (ctx, args): Promise<boolean> => {
    return !(await rateLimitExceeded(
      ctx,
      loginRateKey(args.email),
      LOGIN_MAX_FAILURES,
      LOGIN_WINDOW_MS,
    ));
  },
});

export const recordLoginFailure = internalMutation({
  args: { email: v.string() },
  handler: async (ctx, args) => {
    await consumeRateLimit(
      ctx,
      loginRateKey(args.email),
      LOGIN_MAX_FAILURES,
      LOGIN_WINDOW_MS,
    );
  },
});

export const clearLoginFailures = internalMutation({
  args: { email: v.string() },
  handler: async (ctx, args) => {
    await clearRateLimit(ctx, loginRateKey(args.email));
  },
});

/**
 * Generic counter for invitation, reset and demo-request endpoints. Callers key
 * it by a hashed subject so raw email addresses never become database keys.
 */
export const consumePublicLimit = internalMutation({
  args: {
    scope: v.string(),
    subject: v.string(),
    limit: v.number(),
    windowMs: v.number(),
  },
  handler: async (ctx, args) => {
    const key = `${args.scope}:${hashIdentifier(args.subject)}`;
    return await consumeRateLimit(ctx, key, args.limit, args.windowMs);
  },
});
