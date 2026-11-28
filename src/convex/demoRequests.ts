import { v } from "convex/values";
import { mutation } from "./_generated/server";
import { appError } from "./lib/errors";
import { consumeRateLimit } from "./lib/rateLimit";
import { assertValidEmail } from "./lib/tokens";

const PHONE_PATTERN = /^[0-9\s+-]{7,20}$/;

function requiredText(value: string, label: string, max = 120): string {
  const text = value.trim().replace(/\s+/g, " ");
  if (text.length < 2 || text.length > max) {
    throw appError("VALIDATION", `Enter a valid ${label.toLowerCase()}.`);
  }
  return text;
}

/**
 * Public demo request intake. Only the fields needed to follow up are stored —
 * no tenant, account or session data. Email-keyed throttling limits abuse.
 */
export const submit = mutation({
  args: {
    schoolName: v.string(),
    contactName: v.string(),
    email: v.string(),
    phone: v.string(),
    message: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const email = assertValidEmail(args.email);
    const phone = args.phone.trim();
    if (!PHONE_PATTERN.test(phone)) {
      throw appError("VALIDATION", "Enter a valid phone number.");
    }

    const schoolName = requiredText(args.schoolName, "School name");
    const contactName = requiredText(args.contactName, "Contact person");
    const message = args.message?.trim().slice(0, 2000) || undefined;

    const limit = await consumeRateLimit(
      ctx,
      `demo_request:${email}`,
      5,
      60 * 60 * 1000,
    );
    if (!limit.allowed) {
      throw appError(
        "RATE_LIMITED",
        "Too many requests. Please try again later.",
      );
    }

    await ctx.db.insert("demoRequests", {
      schoolName,
      contactName,
      email,
      phone,
      message,
      status: "new",
      createdAt: Date.now(),
    });

    return { ok: true };
  },
});
