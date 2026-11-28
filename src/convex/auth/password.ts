import { ConvexCredentials } from "@convex-dev/auth/providers/ConvexCredentials";
import { createAccount, retrieveAccount } from "@convex-dev/auth/server";
import { Scrypt } from "lucia";
import { internal } from "../_generated/api";
import { appError } from "../lib/errors";
import {
  assertValidEmail,
  assertValidPassword,
  hashIdentifier,
  normalizeEmail,
} from "../lib/tokens";

const scrypt = new Scrypt();

/**
 * Password authentication built on Convex Auth's credentials provider.
 *
 * Using a custom provider (instead of the stock Password provider) lets us:
 * - normalize emails before account lookup,
 * - reject suspended/deactivated accounts before a session is issued,
 * - throttle failed attempts inside the same server-side flow,
 * - audit attempts without logging credentials.
 *
 * Passwords are hashed with Scrypt (Lucia's memory-hard implementation).
 * Plaintext passwords never touch the database or logs.
 */
export const passwordProvider = ConvexCredentials({
  id: "password",
  authorize: async (params, ctx) => {
    const flow = typeof params.flow === "string" ? params.flow : "";

    if (flow === "signUp") {
      const email = assertValidEmail(params.email);
      const password = assertValidPassword(params.password);
      const rawName = typeof params.name === "string" ? params.name.trim() : "";
      const name = rawName.slice(0, 80);
      if (name.length < 2) {
        throw appError("VALIDATION", "Enter your full name.");
      }

      const signUpLimit = await ctx.runMutation(
        internal.security.consumePublicLimit,
        { scope: "sign_up", subject: email, limit: 5, windowMs: 60 * 60 * 1000 },
      );
      if (!signUpLimit.allowed) {
        throw appError(
          "RATE_LIMITED",
          "Too many accounts created from this address. Try again later.",
        );
      }

      let created;
      try {
        created = await createAccount(ctx, {
          provider: "password",
          account: { id: email, secret: password },
          profile: {
            name,
            email,
            status: "active",
            updatedAt: Date.now(),
          },
        });
      } catch {
        throw appError(
          "CONFLICT",
          "An account with this email already exists. Sign in instead.",
        );
      }

      await ctx.runMutation(internal.lib.audit.record, {
        actorUserId: created.user._id,
        action: "auth.signup.success",
        resourceType: "user",
        resourceId: created.user._id,
        outcome: "success",
      });

      return { userId: created.user._id };
    }

    if (flow === "signIn") {
      const email = normalizeEmail(params.email);
      const password =
        typeof params.password === "string" ? params.password : "";

      if (!email || !password) {
        throw appError("UNAUTHENTICATED", "Email or password is incorrect.");
      }

      const allowed = await ctx.runQuery(internal.security.loginAllowed, {
        email,
      });
      if (!allowed) {
        throw appError(
          "RATE_LIMITED",
          "Too many sign-in attempts. Please wait 15 minutes and try again.",
        );
      }

      let retrieved;
      try {
        retrieved = await retrieveAccount(ctx, {
          provider: "password",
          account: { id: email, secret: password },
        });
      } catch {
        // Spend comparable work for unknown accounts to blunt timing tells.
        await scrypt.hash(`invalid:${password.slice(0, 64)}`);
        await ctx.runMutation(internal.security.recordLoginFailure, { email });
        await ctx.runMutation(internal.lib.audit.record, {
          action: "auth.login.failure",
          resourceType: "user",
          outcome: "failure",
          metadata: {
            reason: "invalid_credentials",
            subjectRef: hashIdentifier(email).slice(0, 24),
          },
        });
        throw appError("UNAUTHENTICATED", "Email or password is incorrect.");
      }

      const user = retrieved.user;
      const status = user.status ?? "active";

      if (status !== "active") {
        await ctx.runMutation(internal.security.recordLoginFailure, { email });
        await ctx.runMutation(internal.lib.audit.record, {
          actorUserId: user._id,
          action: "auth.login.denied",
          resourceType: "user",
          resourceId: user._id,
          outcome: "denied",
          metadata: { reason: "account_inactive", status: String(status) },
        });
        throw appError(
          "ACCOUNT_INACTIVE",
          "This account is not active. Contact your school administrator.",
        );
      }

      await ctx.runMutation(internal.security.clearLoginFailures, { email });
      await ctx.runMutation(internal.accountState.touchLogin, {
        userId: user._id,
      });
      await ctx.runMutation(internal.lib.audit.record, {
        actorUserId: user._id,
        action: "auth.login.success",
        resourceType: "user",
        resourceId: user._id,
        outcome: "success",
      });

      return { userId: user._id };
    }

    throw appError("VALIDATION", "Unsupported sign-in flow.");
  },
  crypto: {
    async hashSecret(password: string) {
      return await scrypt.hash(password);
    },
    async verifySecret(password: string, hash: string) {
      return await scrypt.verify(hash, password);
    },
  },
});
