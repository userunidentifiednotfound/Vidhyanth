import { invalidateSessions, modifyAccountCredentials } from "@convex-dev/auth/server";
import { v } from "convex/values";
import {
  internalMutation,
  internalQuery,
  mutation,
  query,
  action,
} from "./_generated/server";
import { internal } from "./_generated/api";
import { appError } from "./lib/errors";
import { writeAudit } from "./lib/audit";
import { requireAccountPermission, loadAccess } from "./lib/authz";
import {
  assertValidPassword,
  generateToken,
  hashToken,
  normalizeEmail,
  RESET_TOKEN_TTL_MS,
} from "./lib/tokens";

export const profile = query({
  args: {},
  handler: async (ctx) => {
    const access = await loadAccess(ctx);
    const passwordAccount = await ctx.db
      .query("authAccounts")
      .withIndex("userIdAndProvider", (q) =>
        q.eq("userId", access.userId).eq("provider", "password"),
      )
      .unique();
    const sessions = await ctx.db
      .query("authSessions")
      .withIndex("userId", (q) => q.eq("userId", access.userId))
      .collect();

    return {
      userId: access.userId,
      name: access.user.name ?? "",
      email: access.user.email ?? "",
      status: access.user.status ?? "active",
      emailVerified: Boolean(access.user.emailVerificationTime),
      lastLoginAt: access.user.lastLoginAt ?? null,
      memberSince: access.user._creationTime,
      activeSessionCount: sessions.length,
      hasPassword: Boolean(passwordAccount),
      membershipCount: access.memberships.length,
    };
  },
});

export const updateProfile = mutation({
  args: { name: v.string() },
  handler: async (ctx, args) => {
    const access = await requireAccountPermission(ctx, "account.update");
    const name = args.name.trim();
    if (name.length < 2 || name.length > 80) {
      throw appError("VALIDATION", "Enter a name between 2 and 80 characters.");
    }
    await ctx.db.patch(access.userId, { name, updatedAt: Date.now() });
    await writeAudit(ctx, {
      actorUserId: access.userId,
      action: "account.profile.updated",
      resourceType: "user",
      resourceId: access.userId,
      outcome: "success",
    });
    return { ok: true };
  },
});

/** Best-effort audit before the client ends its session. */
export const recordLogout = mutation({
  args: {},
  handler: async (ctx) => {
    const access = await loadAccess(ctx);
    await writeAudit(ctx, {
      actorUserId: access.userId,
      action: "auth.logout",
      resourceType: "session",
      outcome: "success",
    });
    return { ok: true };
  },
});

export const signOutEverywhere = mutation({
  args: {},
  handler: async (ctx) => {
    const access = await requireAccountPermission(
      ctx,
      "account.manage_sessions",
    );
    const sessions = await ctx.db
      .query("authSessions")
      .withIndex("userId", (q) => q.eq("userId", access.userId))
      .collect();

    for (const session of sessions) {
      const refreshTokens = await ctx.db
        .query("authRefreshTokens")
        .withIndex("sessionId", (q) => q.eq("sessionId", session._id))
        .collect();
      for (const token of refreshTokens) {
        await ctx.db.delete(token._id);
      }
      await ctx.db.delete(session._id);
    }

    await writeAudit(ctx, {
      actorUserId: access.userId,
      action: "account.sessions.revoked",
      resourceType: "session",
      outcome: "success",
      metadata: { count: sessions.length },
    });

    return { revoked: sessions.length };
  },
});

/* -------------------------------------------------------------------------- */
/* Password reset                                                             */
/* -------------------------------------------------------------------------- */

export const findUserForReset = internalQuery({
  args: { email: v.string() },
  handler: async (ctx, args) => {
    const user = await ctx.db
      .query("users")
      .withIndex("by_email", (q) => q.eq("email", args.email))
      .unique();
    if (!user) return null;
    if ((user.status ?? "active") !== "active") return null;
    const account = await ctx.db
      .query("authAccounts")
      .withIndex("userIdAndProvider", (q) =>
        q.eq("userId", user._id).eq("provider", "password"),
      )
      .unique();
    if (!account) return null;
    return { userId: user._id };
  },
});

export const createResetToken = internalMutation({
  args: {
    userId: v.id("users"),
    email: v.string(),
    tokenHash: v.string(),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    const existing = await ctx.db
      .query("passwordResetTokens")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .collect();
    for (const token of existing) {
      if (!token.usedAt) await ctx.db.patch(token._id, { usedAt: now });
    }
    await ctx.db.insert("passwordResetTokens", {
      userId: args.userId,
      email: args.email,
      tokenHash: args.tokenHash,
      expiresAt: now + RESET_TOKEN_TTL_MS,
      createdAt: now,
    });
  },
});

export const validateResetToken = query({
  args: { token: v.string() },
  handler: async (ctx, args) => {
    if (!args.token) return { valid: false };
    const token = await ctx.db
      .query("passwordResetTokens")
      .withIndex("by_token_hash", (q) => q.eq("tokenHash", hashToken(args.token)))
      .unique();
    if (!token || token.usedAt || token.expiresAt <= Date.now()) {
      return { valid: false };
    }
    return { valid: true, expiresAt: token.expiresAt };
  },
});

/**
 * Requests a reset link. The response is identical for unknown, inactive and
 * valid addresses to prevent account enumeration.
 */
export const requestPasswordReset = action({
  args: { email: v.string() },
  handler: async (ctx, args) => {
    const email = normalizeEmail(args.email);
    if (!email) return { ok: true };

    const limit = await ctx.runMutation(internal.security.consumePublicLimit, {
      scope: "password_reset",
      subject: email,
      limit: 3,
      windowMs: 15 * 60 * 1000,
    });
    if (!limit.allowed) {
      throw appError(
        "RATE_LIMITED",
        "Too many reset requests. Please wait a few minutes and try again.",
      );
    }

    const user = await ctx.runQuery(internal.account.findUserForReset, {
      email,
    });
    if (!user) return { ok: true };

    const token = generateToken();
    await ctx.runMutation(internal.account.createResetToken, {
      userId: user.userId,
      email,
      tokenHash: hashToken(token),
    });

    await ctx.runAction(internal.email.sendPasswordReset, {
      to: email,
      token,
    });

    return { ok: true };
  },
});

export const consumeResetToken = internalMutation({
  args: { tokenHash: v.string() },
  handler: async (ctx, args) => {
    const token = await ctx.db
      .query("passwordResetTokens")
      .withIndex("by_token_hash", (q) => q.eq("tokenHash", args.tokenHash))
      .unique();

    if (!token || token.usedAt || token.expiresAt <= Date.now()) {
      throw appError(
        "VALIDATION",
        "This reset link is invalid or has expired. Request a new one.",
      );
    }

    await ctx.db.patch(token._id, { usedAt: Date.now() });
    return { userId: token.userId, email: token.email };
  },
});

export const resetPassword = action({
  args: { token: v.string(), password: v.string() },
  handler: async (ctx, args) => {
    if (!args.token) {
      throw appError("VALIDATION", "This reset link is invalid or has expired.");
    }
    const password = assertValidPassword(args.password);
    const tokenHash = hashToken(args.token);

    const consumed = await ctx.runMutation(internal.account.consumeResetToken, {
      tokenHash,
    });

    try {
      await modifyAccountCredentials(ctx, {
        provider: "password",
        account: { id: consumed.email, secret: password },
      });
    } catch {
      await ctx.runMutation(internal.lib.audit.record, {
        actorUserId: consumed.userId,
        action: "auth.password.reset",
        resourceType: "user",
        resourceId: consumed.userId,
        outcome: "failure",
        metadata: { reason: "credential_update_failed" },
      });
      throw appError(
        "VALIDATION",
        "We could not reset this password. Request a new link.",
      );
    }

    await invalidateSessions(ctx, { userId: consumed.userId });

    await ctx.runMutation(internal.lib.audit.record, {
      actorUserId: consumed.userId,
      action: "auth.password.reset",
      resourceType: "user",
      resourceId: consumed.userId,
      outcome: "success",
    });

    return { ok: true };
  },
});
