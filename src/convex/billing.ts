import { v } from "convex/values";
import { Doc, Id } from "./_generated/dataModel";
import { internalMutation, mutation, query } from "./_generated/server";
import { appError } from "./lib/errors";
import { writeAudit } from "./lib/audit";
import {
  DEFAULT_GRACE_DAYS,
  GRACE_DAYS_SETTING_KEY,
  organizationContext,
  resolveSubscription,
} from "./lib/subscription";
import { code as codeValue, optionalText, text } from "./lib/school";
import { loadPlatformSetting, savePlatformSetting } from "./lib/settings";
import { requirePlatform } from "./platform";

/**
 * Phase 12 — Vidhyanth SaaS subscription billing.
 *
 * This module owns platform-level monetization: plans, organization
 * subscriptions, SaaS invoices and payments. It is deliberately separate from
 * `finance.ts` (school fee collection) and `hr.ts` (payroll): different
 * ledgers, different permissions, different UI. School fee invoices live in
 * the `invoices` table keyed by school/student; SaaS invoices live in
 * `subscriptionInvoices` keyed by organization/subscription.
 *
 * Payment status: **no payment provider is integrated.** Payments recorded
 * here are manual, operator-verified entries. `recordPaymentEvent` is the
 * provider abstraction where a future verified webhook lands; it enforces
 * idempotency today so re-delivered or out-of-order events cannot double-post.
 *
 * Renewals, trial expiry and dunning run on demand through
 * `processRenewals` — there is no scheduler in this deployment, so nothing
 * claims to happen automatically.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const MONTH_MS = 30 * DAY_MS;
const MAX_PAGE = 100;
const INVOICE_SEQUENCE_KEY = "billing.invoice_counter";
const TAX_RATE_SETTING_KEY = "billing.tax_rate_bp";

const subscriptionStatusValidator = v.union(
  v.literal("trial"),
  v.literal("active"),
  v.literal("paused"),
  v.literal("past_due"),
  v.literal("canceled"),
  v.literal("suspended"),
  v.literal("expired"),
);

const intervalValidator = v.union(
  v.literal("monthly"),
  v.literal("yearly"),
);

const entitlementArgs = v.object({
  maxActiveStudents: v.optional(v.number()),
  maxActiveStaff: v.optional(v.number()),
  maxBranches: v.optional(v.number()),
  library: v.boolean(),
  transport: v.boolean(),
  examinations: v.boolean(),
  hrPayroll: v.boolean(),
  exports: v.boolean(),
  advancedReports: v.boolean(),
});

/** Valid lifecycle transitions. Anything else is rejected on the server. */
const ALLOWED_TRANSITIONS: Record<string, string[]> = {
  trial: ["active", "past_due", "canceled", "suspended", "expired"],
  active: ["past_due", "paused", "suspended", "canceled", "expired"],
  past_due: ["active", "paused", "suspended", "canceled"],
  paused: ["active", "canceled", "expired"],
  suspended: ["active", "past_due", "canceled", "expired"],
  canceled: ["active"],
  expired: ["active", "trial"],
};

function assertTransition(from: string, to: string): void {
  if (from === to) return;
  const allowed = ALLOWED_TRANSITIONS[from] ?? [];
  if (!allowed.includes(to)) {
    throw appError(
      "VALIDATION",
      `A subscription cannot move from ${from} to ${to}.`,
    );
  }
}

function intervalEnd(startOn: number, interval: "monthly" | "yearly"): number {
  return interval === "yearly" ? startOn + 365 * DAY_MS : startOn + MONTH_MS;
}

function assertPrice(priceMinor: number): number {
  if (!Number.isSafeInteger(priceMinor) || priceMinor < 0 || priceMinor > 100_000_000) {
    throw appError(
      "VALIDATION",
      "Price must be a whole number of minor units between 0 and 100,000,000.",
    );
  }
  return priceMinor;
}

function assertCurrency(currency: string): string {
  if (!/^[A-Z]{3}$/.test(currency)) {
    throw appError("VALIDATION", "Currency must be a three-letter ISO code.");
  }
  return currency;
}

function assertEntitlements(input: {
  maxActiveStudents?: number;
  maxActiveStaff?: number;
  maxBranches?: number;
  library: boolean;
  transport: boolean;
  examinations: boolean;
  hrPayroll: boolean;
  exports: boolean;
  advancedReports: boolean;
}) {
  for (const [key, value] of Object.entries({
    maxActiveStudents: input.maxActiveStudents,
    maxActiveStaff: input.maxActiveStaff,
    maxBranches: input.maxBranches,
  })) {
    if (value === undefined) continue;
    if (!Number.isSafeInteger(value) || value <= 0 || value > 1_000_000) {
      throw appError(
        "VALIDATION",
        `${key} must be a whole number between 1 and 1,000,000, or omitted for unlimited.`,
      );
    }
  }
  return {
    maxActiveStudents: input.maxActiveStudents,
    maxActiveStaff: input.maxActiveStaff,
    maxBranches: input.maxBranches,
    library: input.library,
    transport: input.transport,
    examinations: input.examinations,
    hrPayroll: input.hrPayroll,
    exports: input.exports,
    advancedReports: input.advancedReports,
  };
}

function planSnapshotOf(plan: Doc<"plans">) {
  return {
    planCode: plan.code,
    planName: plan.name,
    billingInterval: plan.billingInterval,
    priceMinor: plan.priceMinor,
    currency: plan.currency,
    trialDays: plan.trialDays,
    entitlements: { ...plan.entitlements },
  };
}

async function requirePlan(
  ctx: Parameters<typeof requirePlatform>[0],
  planId: Id<"plans">,
): Promise<Doc<"plans">> {
  const plan = await ctx.db.get(planId);
  if (!plan) {
    throw appError("NOT_FOUND", "That plan is not available.");
  }
  return plan;
}

async function requireSubscriptionFor(
  ctx: Parameters<typeof requirePlatform>[0],
  organizationId: Id<"organizations">,
): Promise<Doc<"subscriptions">> {
  const subscription = await ctx.db
    .query("subscriptions")
    .withIndex("by_organization", (q) =>
      q.eq("organizationId", organizationId),
    )
    .first();
  if (!subscription) {
    throw appError(
      "NOT_FOUND",
      "That organization has no subscription record yet.",
    );
  }
  return subscription;
}

async function recordEvent(
  ctx: Parameters<typeof writeAudit>[0],
  input: {
    organizationId: Id<"organizations">;
    subscriptionId?: Id<"subscriptions">;
    type: string;
    fromStatus?: string;
    toStatus?: string;
    planCode?: string;
    reason?: string;
    actorUserId?: Id<"users">;
    actorScope?: string;
  },
) {
  await ctx.db.insert("subscriptionEvents", {
    organizationId: input.organizationId,
    subscriptionId: input.subscriptionId,
    type: input.type,
    fromStatus: input.fromStatus,
    toStatus: input.toStatus,
    planCode: input.planCode,
    reason: optionalText(input.reason, "Reason", 300),
    actorUserId: input.actorUserId,
    actorScope: input.actorScope,
    effectiveAt: Date.now(),
    createdAt: Date.now(),
  });
}

/** Monotonic, collision-free invoice number (transaction-serialized). */
export async function nextInvoiceNumber(
  ctx: Parameters<typeof writeAudit>[0],
): Promise<string> {
  const current = await loadPlatformSetting(ctx, INVOICE_SEQUENCE_KEY);
  const next = (current ? Number.parseInt(current.value, 10) || 0 : 0) + 1;
  await savePlatformSetting(ctx, {
    key: INVOICE_SEQUENCE_KEY,
    value: String(next),
    type: "number",
  });
  const year = new Date().getUTCFullYear();
  return `VYT-${year}-${String(next).padStart(6, "0")}`;
}

function paginate<T>(rows: T[], page: number, limit: number) {
  const safeLimit = Math.min(Math.max(limit, 1), MAX_PAGE);
  const safePage = Math.max(page, 1);
  const start = (safePage - 1) * safeLimit;
  return {
    items: rows.slice(start, start + safeLimit),
    total: rows.length,
    page: safePage,
    limit: safeLimit,
    totalPages: Math.max(1, Math.ceil(rows.length / safeLimit)),
  };
}

/* -------------------------------------------------------------------------- */
/* Plans (platform administration)                                            */
/* -------------------------------------------------------------------------- */

export const plans = query({
  args: {},
  handler: async (ctx) => {
    await requirePlatform(ctx, "billing.read");

    const rows = await ctx.db.query("plans").collect();
    const subscriptions = await ctx.db.query("subscriptions").collect();
    const counts = new Map<string, number>();
    for (const sub of subscriptions) {
      counts.set(sub.plan, (counts.get(sub.plan) ?? 0) + 1);
    }

    return rows
      .map((plan) => ({
        id: plan._id,
        code: plan.code,
        name: plan.name,
        description: plan.description ?? null,
        status: plan.status,
        billingInterval: plan.billingInterval,
        priceMinor: plan.priceMinor,
        currency: plan.currency,
        trialDays: plan.trialDays,
        version: plan.version,
        entitlements: plan.entitlements,
        subscriberCount: counts.get(plan.code) ?? 0,
        updatedAt: plan.updatedAt,
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  },
});

export const createPlan = mutation({
  args: {
    code: v.string(),
    name: v.string(),
    description: v.optional(v.string()),
    billingInterval: intervalValidator,
    priceMinor: v.number(),
    currency: v.string(),
    trialDays: v.number(),
    entitlements: entitlementArgs,
  },
  handler: async (ctx, args) => {
    const platform = await requirePlatform(ctx, "billing.manage");

    const planCode = codeValue(args.code, "Plan code", 24);
    const name = text(args.name, "Plan name", 2, 80);
    if (!Number.isSafeInteger(args.trialDays) || args.trialDays < 0 || args.trialDays > 90) {
      throw appError("VALIDATION", "Trial days must be a whole number from 0 to 90.");
    }

    const existing = await ctx.db
      .query("plans")
      .withIndex("by_code", (q) => q.eq("code", planCode))
      .first();
    if (existing) {
      throw appError("CONFLICT", "A plan with that code already exists.");
    }

    const now = Date.now();
    const planId = await ctx.db.insert("plans", {
      code: planCode,
      name,
      description: optionalText(args.description, "Description", 400),
      status: "active",
      billingInterval: args.billingInterval,
      priceMinor: assertPrice(args.priceMinor),
      currency: assertCurrency(args.currency),
      trialDays: args.trialDays,
      version: 1,
      entitlements: assertEntitlements(args.entitlements),
      effectiveFrom: now,
      createdByUserId: platform.access.userId,
      createdAt: now,
      updatedAt: now,
    });

    await writeAudit(ctx, {
      actorUserId: platform.access.userId,
      actorEmail: platform.access.user.email,
      action: "billing.plan.created",
      resourceType: "plan",
      resourceId: planId,
      metadata: {
        code: planCode,
        priceMinor: args.priceMinor,
        currency: args.currency,
        billingInterval: args.billingInterval,
      },
    });

    return { planId };
  },
});

export const updatePlan = mutation({
  args: {
    planId: v.id("plans"),
    name: v.optional(v.string()),
    description: v.optional(v.string()),
    billingInterval: v.optional(intervalValidator),
    priceMinor: v.optional(v.number()),
    currency: v.optional(v.string()),
    trialDays: v.optional(v.number()),
    entitlements: v.optional(entitlementArgs),
  },
  handler: async (ctx, args) => {
    const platform = await requirePlatform(ctx, "billing.manage");
    const plan = await requirePlan(ctx, args.planId);

    if (plan.status === "archived") {
      throw appError("VALIDATION", "Archived plans cannot be edited.");
    }

    const patch: Record<string, unknown> = {};
    if (args.name !== undefined) patch.name = text(args.name, "Plan name", 2, 80);
    if (args.description !== undefined) {
      patch.description = optionalText(args.description, "Description", 400);
    }
    if (args.billingInterval !== undefined) patch.billingInterval = args.billingInterval;
    if (args.priceMinor !== undefined) patch.priceMinor = assertPrice(args.priceMinor);
    if (args.currency !== undefined) patch.currency = assertCurrency(args.currency);
    if (args.trialDays !== undefined) {
      if (!Number.isSafeInteger(args.trialDays) || args.trialDays < 0 || args.trialDays > 90) {
        throw appError("VALIDATION", "Trial days must be a whole number from 0 to 90.");
      }
      patch.trialDays = args.trialDays;
    }
    if (args.entitlements !== undefined) {
      patch.entitlements = assertEntitlements(args.entitlements);
    }

    const changed = Object.keys(patch);
    if (changed.length === 0) {
      throw appError("VALIDATION", "Nothing to update.");
    }

    // Version bump: subscribers keep the snapshot they agreed to.
    await ctx.db.patch(args.planId, {
      ...patch,
      version: plan.version + 1,
      updatedAt: Date.now(),
    });

    await writeAudit(ctx, {
      actorUserId: platform.access.userId,
      actorEmail: platform.access.user.email,
      action: "billing.plan.updated",
      resourceType: "plan",
      resourceId: args.planId,
      metadata: {
        code: plan.code,
        fields: changed.join(","),
        version: plan.version + 1,
        priceMinor: typeof args.priceMinor === "number" ? args.priceMinor : plan.priceMinor,
      },
    });

    return { planId: args.planId, version: plan.version + 1 };
  },
});

export const archivePlan = mutation({
  args: { planId: v.id("plans") },
  handler: async (ctx, args) => {
    const platform = await requirePlatform(ctx, "billing.manage");
    const plan = await requirePlan(ctx, args.planId);

    if (plan.status === "archived") {
      throw appError("VALIDATION", "That plan is already archived.");
    }

    await ctx.db.patch(args.planId, { status: "archived", updatedAt: Date.now() });

    await writeAudit(ctx, {
      actorUserId: platform.access.userId,
      actorEmail: platform.access.user.email,
      action: "billing.plan.archived",
      resourceType: "plan",
      resourceId: args.planId,
      metadata: { code: plan.code },
    });

    return { planId: args.planId };
  },
});

/* -------------------------------------------------------------------------- */
/* Invoice issuance (shared)                                                   */
/* -------------------------------------------------------------------------- */

async function issueInvoiceForSubscription(
  ctx: Parameters<typeof writeAudit>[0],
  input: {
    subscription: Doc<"subscriptions">;
    snapshot: NonNullable<Doc<"subscriptions">["planSnapshot"]>;
    periodStart: number;
    periodEnd: number;
    dueInDays: number;
    actorUserId: Id<"users">;
    actorEmail: string | undefined;
  },
): Promise<{ invoiceId: Id<"subscriptionInvoices">; created: boolean }> {
  const idempotencyKey = `${input.subscription._id}:${input.periodStart}:${input.periodEnd}`;
  const existing = await ctx.db
    .query("subscriptionInvoices")
    .withIndex("by_idempotency", (q) => q.eq("idempotencyKey", idempotencyKey))
    .first();
  if (existing) {
    return { invoiceId: existing._id, created: false };
  }

  const snapshot = input.snapshot;
  const subtotalMinor = snapshot.priceMinor;
  const taxSetting = await ctx.db
    .query("platformSettings")
    .withIndex("by_key", (q) => q.eq("key", TAX_RATE_SETTING_KEY))
    .first();
  const parsedRate = taxSetting ? Number.parseInt(taxSetting.value, 10) : NaN;
  const taxRateBp =
    Number.isFinite(parsedRate) && parsedRate >= 0 && parsedRate <= 10000
      ? parsedRate
      : undefined;
  // Integer minor units only; rounding is half-away-from-zero via Math.round.
  const taxMinor = taxRateBp
    ? Math.round((subtotalMinor * taxRateBp) / 10000)
    : 0;
  const now = Date.now();
  const number = await nextInvoiceNumber(ctx);

  const invoiceId = await ctx.db.insert("subscriptionInvoices", {
    organizationId: input.subscription.organizationId,
    subscriptionId: input.subscription._id,
    idempotencyKey,
    number,
    planCode: snapshot.planCode,
    planName: snapshot.planName,
    billingInterval: snapshot.billingInterval,
    currency: snapshot.currency,
    periodStart: input.periodStart,
    periodEnd: input.periodEnd,
    lines: [
      {
        name: `${snapshot.planName} (${snapshot.billingInterval})`,
        code: snapshot.planCode,
        amountMinor: snapshot.priceMinor,
      },
    ],
    subtotalMinor,
    taxRateBp,
    taxMinor,
    totalMinor: subtotalMinor + taxMinor,
    paidMinor: 0,
    dueDate: input.periodStart + input.dueInDays * DAY_MS,
    status: "issued",
    issuedAt: now,
    createdByUserId: input.actorUserId,
    createdAt: now,
    updatedAt: now,
  });

  await writeAudit(ctx, {
    actorUserId: input.actorUserId,
    actorEmail: input.actorEmail,
    organizationId: input.subscription.organizationId,
    action: "billing.invoice.issued",
    resourceType: "subscriptionInvoice",
    resourceId: invoiceId,
    metadata: {
      number,
      totalMinor: subtotalMinor + taxMinor,
      currency: snapshot.currency,
      periodStart: input.periodStart,
      periodEnd: input.periodEnd,
    },
  });

  return { invoiceId, created: true };
}

/* -------------------------------------------------------------------------- */
/* Subscription lifecycle (platform administration)                           */
/* -------------------------------------------------------------------------- */

export const subscriptionsAdminList = query({
  args: {
    status: v.optional(v.string()),
    search: v.optional(v.string()),
    page: v.optional(v.number()),
    pageSize: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await requirePlatform(ctx, "billing.read");

    const subscriptions = await ctx.db.query("subscriptions").collect();
    const organizations = await ctx.db.query("organizations").collect();
    const orgById = new Map(organizations.map((org) => [org._id, org]));

    let rows = subscriptions.map((sub) => ({
      id: sub._id,
      organizationId: sub.organizationId,
      organizationName: orgById.get(sub.organizationId)?.name ?? "Unknown",
      plan: sub.plan,
      status: sub.status,
      billingInterval: sub.billingInterval,
      priceMinor: sub.planSnapshot?.priceMinor ?? null,
      currency: sub.planSnapshot?.currency ?? null,
      startDate: sub.startDate,
      trialEndsAt: sub.trialEndsAt ?? null,
      renewalDate: sub.renewalDate ?? null,
      periodEnd: sub.currentPeriodEnd ?? null,
      cancelAtPeriodEnd: sub.cancelAtPeriodEnd ?? false,
      endsAt: sub.endsAt ?? null,
      graceUntil: sub.graceUntil ?? null,
      updatedAt: sub.updatedAt,
    }));

    if (args.status && args.status !== "all") {
      rows = rows.filter((row) => row.status === args.status);
    }
    if (args.search) {
      const term = args.search.trim().toLowerCase();
      rows = rows.filter(
        (row) =>
          row.organizationName.toLowerCase().includes(term) ||
          row.plan.toLowerCase().includes(term),
      );
    }
    rows.sort((a, b) => b.updatedAt - a.updatedAt);

    const page = Math.max(1, Math.trunc(args.page ?? 1) || 1);
    const pageSize = Math.min(50, Math.max(1, Math.trunc(args.pageSize ?? 20) || 20));
    return paginate(rows, page, pageSize);
  },
});

export const assignPlan = mutation({
  args: {
    organizationId: v.id("organizations"),
    planId: v.id("plans"),
    startTrial: v.optional(v.boolean()),
    reason: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const platform = await requirePlatform(ctx, "billing.manage");
    const plan = await requirePlan(ctx, args.planId);
    const organization = await ctx.db.get(args.organizationId);
    if (!organization) {
      throw appError("NOT_FOUND", "That organization is not available.");
    }
    if (plan.status !== "active") {
      throw appError("VALIDATION", "Archived plans cannot be assigned.");
    }

    const existing = await ctx.db
      .query("subscriptions")
      .withIndex("by_organization", (q) =>
        q.eq("organizationId", args.organizationId),
      )
      .first();

    const now = Date.now();
    const startTrial = Boolean(args.startTrial) && plan.trialDays > 0;
    const nextStatus: "trial" | "active" = startTrial ? "trial" : "active";
    if (existing) assertTransition(existing.status, nextStatus);

    const periodStart = now;
    const periodEnd = startTrial
      ? now + plan.trialDays * DAY_MS
      : intervalEnd(now, plan.billingInterval);
    const snapshot = planSnapshotOf(plan);

    const fields = {
      plan: plan.code,
      planId: plan._id,
      status: nextStatus,
      billingInterval: plan.billingInterval,
      startDate: existing?.startDate ?? now,
      trialEndsAt: startTrial ? periodEnd : undefined,
      currentPeriodStart: periodStart,
      currentPeriodEnd: periodEnd,
      renewalDate: periodEnd,
      cancelAtPeriodEnd: false,
      canceledAt: undefined,
      endsAt: undefined,
      graceUntil: undefined,
      planSnapshot: snapshot,
      updatedAt: now,
    };

    let subscriptionId: Id<"subscriptions">;
    if (existing) {
      subscriptionId = existing._id;
      await ctx.db.patch(subscriptionId, fields);
    } else {
      subscriptionId = await ctx.db.insert("subscriptions", {
        organizationId: args.organizationId,
        ...fields,
        createdAt: now,
      });
    }

    await recordEvent(ctx, {
      organizationId: args.organizationId,
      subscriptionId,
      type: existing ? "plan_changed" : "created",
      fromStatus: existing?.status,
      toStatus: nextStatus,
      planCode: plan.code,
      reason: args.reason,
      actorUserId: platform.access.userId,
      actorScope: "platform",
    });

    await writeAudit(ctx, {
      actorUserId: platform.access.userId,
      actorEmail: platform.access.user.email,
      organizationId: args.organizationId,
      action: existing ? "billing.subscription.plan_changed" : "billing.subscription.created",
      resourceType: "subscription",
      resourceId: subscriptionId,
      metadata: {
        planCode: plan.code,
        previousPlan: existing?.plan ?? null,
        status: nextStatus,
        priceMinor: plan.priceMinor,
        currency: plan.currency,
        reason: args.reason ?? null,
      },
    });

    // A paid, non-trial subscription is invoiced for its first period.
    let invoiceId: Id<"subscriptionInvoices"> | null = null;
    if (!startTrial && snapshot.priceMinor > 0) {
      const saved = await ctx.db.get(subscriptionId);
      if (saved) {
        const issued = await issueInvoiceForSubscription(ctx, {
          subscription: saved,
          snapshot,
          periodStart,
          periodEnd,
          dueInDays: 14,
          actorUserId: platform.access.userId,
          actorEmail: platform.access.user.email,
        });
        invoiceId = issued.invoiceId;
      }
    }

    return { subscriptionId, status: nextStatus, invoiceId };
  },
});

export const cancelSubscription = mutation({
  args: {
    organizationId: v.id("organizations"),
    atPeriodEnd: v.boolean(),
    reason: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const platform = await requirePlatform(ctx, "billing.manage");
    const subscription = await requireSubscriptionFor(ctx, args.organizationId);
    const now = Date.now();

    if (subscription.status === "canceled") {
      throw appError("VALIDATION", "That subscription is already cancelled.");
    }
    assertTransition(subscription.status, "canceled");

    if (args.atPeriodEnd) {
      const endsAt = subscription.currentPeriodEnd ?? now;
      await ctx.db.patch(subscription._id, {
        cancelAtPeriodEnd: true,
        canceledAt: now,
        endsAt,
        updatedAt: now,
      });
    } else {
      await ctx.db.patch(subscription._id, {
        status: "canceled",
        cancelAtPeriodEnd: false,
        canceledAt: now,
        endsAt: now,
        renewalDate: undefined,
        updatedAt: now,
      });
    }

    await recordEvent(ctx, {
      organizationId: args.organizationId,
      subscriptionId: subscription._id,
      type: args.atPeriodEnd ? "cancel_scheduled" : "canceled",
      fromStatus: subscription.status,
      toStatus: args.atPeriodEnd ? subscription.status : "canceled",
      planCode: subscription.plan,
      reason: args.reason,
      actorUserId: platform.access.userId,
      actorScope: "platform",
    });

    await writeAudit(ctx, {
      actorUserId: platform.access.userId,
      actorEmail: platform.access.user.email,
      organizationId: args.organizationId,
      action: "billing.subscription.canceled",
      resourceType: "subscription",
      resourceId: subscription._id,
      metadata: {
        atPeriodEnd: args.atPeriodEnd,
        reason: args.reason ?? null,
      },
    });

    return { organizationId: args.organizationId, atPeriodEnd: args.atPeriodEnd };
  },
});

export const overrideSubscriptionStatus = mutation({
  args: {
    organizationId: v.id("organizations"),
    status: subscriptionStatusValidator,
    reason: v.string(),
  },
  handler: async (ctx, args) => {
    const platform = await requirePlatform(ctx, "billing.manage");
    const subscription = await requireSubscriptionFor(ctx, args.organizationId);
    const reason = text(args.reason, "Reason", 5, 300);

    assertTransition(subscription.status, args.status);

    const now = Date.now();
    await ctx.db.patch(subscription._id, {
      status: args.status,
      ...(args.status === "active" || args.status === "trial"
        ? { graceUntil: undefined }
        : {}),
      updatedAt: now,
    });

    await recordEvent(ctx, {
      organizationId: args.organizationId,
      subscriptionId: subscription._id,
      type: "status_override",
      fromStatus: subscription.status,
      toStatus: args.status,
      planCode: subscription.plan,
      reason,
      actorUserId: platform.access.userId,
      actorScope: "platform",
    });

    await writeAudit(ctx, {
      actorUserId: platform.access.userId,
      actorEmail: platform.access.user.email,
      organizationId: args.organizationId,
      action: "billing.subscription.override",
      resourceType: "subscription",
      resourceId: subscription._id,
      metadata: {
        fromStatus: subscription.status,
        toStatus: args.status,
        reason,
      },
    });

    return { status: args.status };
  },
});

/**
 * On-demand lifecycle processing. This deployment has no scheduler, so trial
 * expiry, grace-period expiry, cancellation and paid renewals happen only when
 * an authorized operator runs this — never automatically.
 */
export const processRenewals = mutation({
  args: {},
  handler: async (ctx) => {
    const platform = await requirePlatform(ctx, "billing.manage");
    const now = Date.now();
    const subscriptions = await ctx.db.query("subscriptions").collect();
    const invoices = await ctx.db.query("subscriptionInvoices").collect();

    const graceSetting = await loadPlatformSetting(ctx, GRACE_DAYS_SETTING_KEY);
    const graceDays = graceSetting
      ? Number.parseInt(graceSetting.value, 10) || DEFAULT_GRACE_DAYS
      : DEFAULT_GRACE_DAYS;

    const summary = {
      trialsExpired: 0,
      suspendedForGrace: 0,
      cancelledAtPeriodEnd: 0,
      periodsRenewed: 0,
      invoicesIssued: 0,
    };

    for (const subscription of subscriptions) {
      // 1. Trial expiry.
      if (
        subscription.status === "trial" &&
        subscription.trialEndsAt !== undefined &&
        now > subscription.trialEndsAt
      ) {
        await ctx.db.patch(subscription._id, { status: "expired", updatedAt: now });
        await recordEvent(ctx, {
          organizationId: subscription.organizationId,
          subscriptionId: subscription._id,
          type: "trial_expired",
          fromStatus: "trial",
          toStatus: "expired",
          planCode: subscription.plan,
          actorUserId: platform.access.userId,
          actorScope: "platform",
        });
        summary.trialsExpired += 1;
        continue;
      }

      // 2. Past due beyond the configured grace window → suspended.
      if (subscription.status === "past_due") {
        const until =
          subscription.graceUntil ??
          (subscription.renewalDate ?? subscription.startDate) +
            graceDays * DAY_MS;
        if (now > until) {
          await ctx.db.patch(subscription._id, {
            status: "suspended",
            updatedAt: now,
          });
          await recordEvent(ctx, {
            organizationId: subscription.organizationId,
            subscriptionId: subscription._id,
            type: "grace_expired",
            fromStatus: "past_due",
            toStatus: "suspended",
            planCode: subscription.plan,
            actorUserId: platform.access.userId,
            actorScope: "platform",
          });
          summary.suspendedForGrace += 1;
        }
        continue;
      }

      // 3. Scheduled cancellation once the paid period ends.
      if (
        subscription.status === "active" &&
        subscription.cancelAtPeriodEnd &&
        subscription.endsAt !== undefined &&
        now >= subscription.endsAt
      ) {
        await ctx.db.patch(subscription._id, {
          status: "canceled",
          updatedAt: now,
        });
        await recordEvent(ctx, {
          organizationId: subscription.organizationId,
          subscriptionId: subscription._id,
          type: "canceled",
          fromStatus: "active",
          toStatus: "canceled",
          planCode: subscription.plan,
          actorUserId: platform.access.userId,
          actorScope: "platform",
        });
        summary.cancelledAtPeriodEnd += 1;
        continue;
      }

      // 4. Renewal: only a paid period rolls forward.
      if (
        subscription.status === "active" &&
        subscription.currentPeriodEnd !== undefined &&
        now >= subscription.currentPeriodEnd &&
        !subscription.cancelAtPeriodEnd
      ) {
        const periodStart = subscription.currentPeriodStart ?? subscription.startDate;
        const periodEnd = subscription.currentPeriodEnd;
        const periodInvoice = invoices.find(
          (invoice) =>
            invoice.subscriptionId === subscription._id &&
            invoice.periodStart === periodStart &&
            invoice.periodEnd === periodEnd &&
            invoice.status !== "void",
        );
        const paid =
          periodInvoice === undefined || periodInvoice.status === "paid";
        if (!paid) {
          await ctx.db.patch(subscription._id, {
            status: "past_due",
            graceUntil: now + graceDays * DAY_MS,
            updatedAt: now,
          });
          await recordEvent(ctx, {
            organizationId: subscription.organizationId,
            subscriptionId: subscription._id,
            type: "renewal_past_due",
            fromStatus: "active",
            toStatus: "past_due",
            planCode: subscription.plan,
            actorUserId: platform.access.userId,
            actorScope: "platform",
          });
          summary.suspendedForGrace += 1;
          continue;
        }

        const snapshot = subscription.planSnapshot;
        if (!snapshot) continue;
        const nextEnd = intervalEnd(periodEnd, snapshot.billingInterval);
        await ctx.db.patch(subscription._id, {
          currentPeriodStart: periodEnd,
          currentPeriodEnd: nextEnd,
          renewalDate: nextEnd,
          graceUntil: undefined,
          updatedAt: now,
        });
        await recordEvent(ctx, {
          organizationId: subscription.organizationId,
          subscriptionId: subscription._id,
          type: "renewal_processed",
          fromStatus: "active",
          toStatus: "active",
          planCode: subscription.plan,
          actorUserId: platform.access.userId,
          actorScope: "platform",
        });
        summary.periodsRenewed += 1;

        if (snapshot.priceMinor > 0) {
          const refreshed = await ctx.db.get(subscription._id);
          if (refreshed) {
            const issued = await issueInvoiceForSubscription(ctx, {
              subscription: refreshed,
              snapshot,
              periodStart: periodEnd,
              periodEnd: nextEnd,
              dueInDays: 14,
              actorUserId: platform.access.userId,
              actorEmail: platform.access.user.email,
            });
            if (issued.created) summary.invoicesIssued += 1;
          }
        }
      }
    }

    await writeAudit(ctx, {
      actorUserId: platform.access.userId,
      actorEmail: platform.access.user.email,
      action: "billing.renewals.processed",
      resourceType: "subscription",
      metadata: {
        trialsExpired: summary.trialsExpired,
        suspendedForGrace: summary.suspendedForGrace,
        cancelledAtPeriodEnd: summary.cancelledAtPeriodEnd,
        periodsRenewed: summary.periodsRenewed,
        invoicesIssued: summary.invoicesIssued,
        scanned: subscriptions.length,
      },
    });

    return summary;
  },
});

export const subscriptionHistory = query({
  args: {
    organizationId: v.optional(v.id("organizations")),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await requirePlatform(ctx, "billing.read");
    const limit = Math.min(100, Math.max(1, Math.trunc(args.limit ?? 50) || 50));

    const organizations = await ctx.db.query("organizations").collect();
    const names = new Map(organizations.map((org) => [org._id, org.name]));

    let rows: Doc<"subscriptionEvents">[];
    if (args.organizationId) {
      rows = await ctx.db
        .query("subscriptionEvents")
        .withIndex("by_organization", (q) =>
          q.eq("organizationId", args.organizationId!),
        )
        .collect();
    } else {
      rows = await ctx.db.query("subscriptionEvents").collect();
    }

    return rows
      .sort((a, b) => b.effectiveAt - a.effectiveAt)
      .slice(0, limit)
      .map((row) => ({
        id: row._id,
        organizationId: row.organizationId,
        organizationName: names.get(row.organizationId) ?? "Unknown",
        type: row.type,
        fromStatus: row.fromStatus ?? null,
        toStatus: row.toStatus ?? null,
        planCode: row.planCode ?? null,
        reason: row.reason ?? null,
        actorScope: row.actorScope ?? null,
        effectiveAt: row.effectiveAt,
      }));
  },
});

/* -------------------------------------------------------------------------- */
/* SaaS invoices (platform) — separate from school fee invoices                */
/* -------------------------------------------------------------------------- */

export const invoicesList = query({
  args: {
    organizationId: v.optional(v.id("organizations")),
    status: v.optional(v.string()),
    page: v.optional(v.number()),
    pageSize: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await requirePlatform(ctx, "billing.read");

    const organizations = await ctx.db.query("organizations").collect();
    const names = new Map(organizations.map((org) => [org._id, org.name]));

    let rows = args.organizationId
      ? await ctx.db
          .query("subscriptionInvoices")
          .withIndex("by_organization", (q) =>
            q.eq("organizationId", args.organizationId!),
          )
          .collect()
      : await ctx.db.query("subscriptionInvoices").collect();

    if (args.status && args.status !== "all") {
      rows = rows.filter((row) => row.status === args.status);
    }
    rows.sort((a, b) => b.createdAt - a.createdAt);

    const page = Math.max(1, Math.trunc(args.page ?? 1) || 1);
    const pageSize = Math.min(50, Math.max(1, Math.trunc(args.pageSize ?? 20) || 20));
    const result = paginate(
      rows.map((row) => ({
        id: row._id,
        organizationId: row.organizationId,
        organizationName: names.get(row.organizationId) ?? "Unknown",
        subscriptionId: row.subscriptionId,
        number: row.number,
        planCode: row.planCode,
        planName: row.planName,
        currency: row.currency,
        billingInterval: row.billingInterval,
        periodStart: row.periodStart,
        periodEnd: row.periodEnd,
        subtotalMinor: row.subtotalMinor,
        taxRateBp: row.taxRateBp ?? null,
        taxMinor: row.taxMinor,
        totalMinor: row.totalMinor,
        paidMinor: row.paidMinor,
        outstandingMinor: Math.max(0, row.totalMinor - row.paidMinor),
        dueDate: row.dueDate,
        status: row.status,
        issuedAt: row.issuedAt ?? null,
        createdAt: row.createdAt,
      })),
      page,
      pageSize,
    );

    return result;
  },
});

export const issueInvoice = mutation({
  args: {
    organizationId: v.id("organizations"),
    periodStart: v.number(),
    periodEnd: v.number(),
    dueInDays: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const platform = await requirePlatform(ctx, "billing.manage");
    const subscription = await requireSubscriptionFor(ctx, args.organizationId);
    const snapshot = subscription.planSnapshot;
    if (!snapshot) {
      throw appError(
        "VALIDATION",
        "That subscription has no plan snapshot to bill from. Assign a plan first.",
      );
    }
    if (args.periodEnd <= args.periodStart) {
      throw appError("VALIDATION", "The billing period must end after it starts.");
    }
    if (snapshot.priceMinor <= 0) {
      throw appError("VALIDATION", "That plan is free, so there is nothing to invoice.");
    }
    const dueInDays = Math.min(
      90,
      Math.max(0, Math.trunc(args.dueInDays ?? 14) || 0),
    );

    const issued = await issueInvoiceForSubscription(ctx, {
      subscription,
      snapshot,
      periodStart: args.periodStart,
      periodEnd: args.periodEnd,
      dueInDays,
      actorUserId: platform.access.userId,
      actorEmail: platform.access.user.email,
    });

    return issued;
  },
});

export const voidInvoice = mutation({
  args: { invoiceId: v.id("subscriptionInvoices"), reason: v.string() },
  handler: async (ctx, args) => {
    const platform = await requirePlatform(ctx, "billing.manage");
    const invoice = await ctx.db.get(args.invoiceId);
    if (!invoice) {
      throw appError("NOT_FOUND", "That invoice is not available.");
    }
    if (invoice.status === "void") {
      throw appError("VALIDATION", "That invoice is already void.");
    }
    if (invoice.paidMinor > 0) {
      throw appError(
        "VALIDATION",
        "An invoice with recorded payments cannot be voided. Record a refund first.",
      );
    }
    const reason = text(args.reason, "Reason", 5, 300);
    const now = Date.now();
    await ctx.db.patch(args.invoiceId, {
      status: "void",
      voidedAt: now,
      voidReason: reason,
      updatedAt: now,
    });

    await writeAudit(ctx, {
      actorUserId: platform.access.userId,
      actorEmail: platform.access.user.email,
      organizationId: invoice.organizationId,
      action: "billing.invoice.voided",
      resourceType: "subscriptionInvoice",
      resourceId: args.invoiceId,
      metadata: { number: invoice.number, reason },
    });

    return { invoiceId: args.invoiceId, status: "void" };
  },
});

/** Bounded CSV export of SaaS invoices (never school fee invoices). */
export const exportInvoices = query({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    await requirePlatform(ctx, "billing.read");
    const limit = Math.min(500, Math.max(1, Math.trunc(args.limit ?? 200) || 200));

    const organizations = await ctx.db.query("organizations").collect();
    const names = new Map(organizations.map((org) => [org._id, org.name]));
    const rows = (await ctx.db.query("subscriptionInvoices").collect())
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, limit);

    const escape = (value: string) =>
      /[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
    const header = [
      "number",
      "organization",
      "plan",
      "interval",
      "currency",
      "period_start",
      "period_end",
      "subtotal_minor",
      "tax_minor",
      "total_minor",
      "paid_minor",
      "status",
      "due_date",
    ];
    const lines = rows.map((row) =>
      [
        row.number,
        names.get(row.organizationId) ?? "Unknown",
        row.planCode,
        row.billingInterval,
        row.currency,
        new Date(row.periodStart).toISOString().slice(0, 10),
        new Date(row.periodEnd).toISOString().slice(0, 10),
        String(row.subtotalMinor),
        String(row.taxMinor),
        String(row.totalMinor),
        String(row.paidMinor),
        row.status,
        new Date(row.dueDate).toISOString().slice(0, 10),
      ]
        .map(escape)
        .join(","),
    );

    return {
      csv: [header.join(","), ...lines].join("\n"),
      count: rows.length,
      truncated: rows.length === limit,
    };
  },
});

/* -------------------------------------------------------------------------- */
/* Payments — manual, operator-verified (no provider integrated)               */
/* -------------------------------------------------------------------------- */

export const paymentsList = query({
  args: {
    organizationId: v.optional(v.id("organizations")),
    status: v.optional(v.string()),
    page: v.optional(v.number()),
    pageSize: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await requirePlatform(ctx, "billing.read");

    let rows = args.organizationId
      ? await ctx.db
          .query("subscriptionPayments")
          .withIndex("by_organization", (q) =>
            q.eq("organizationId", args.organizationId!),
          )
          .collect()
      : await ctx.db.query("subscriptionPayments").collect();

    if (args.status && args.status !== "all") {
      rows = rows.filter((row) => row.status === args.status);
    }
    rows.sort((a, b) => b.createdAt - a.createdAt);

    const [invoices, organizations] = await Promise.all([
      ctx.db.query("subscriptionInvoices").collect(),
      ctx.db.query("organizations").collect(),
    ]);
    const invoiceById = new Map(invoices.map((invoice) => [invoice._id, invoice]));
    const orgNames = new Map(organizations.map((org) => [org._id, org.name]));

    const page = Math.max(1, Math.trunc(args.page ?? 1) || 1);
    const pageSize = Math.min(50, Math.max(1, Math.trunc(args.pageSize ?? 20) || 20));
    return paginate(
      rows.map((row) => ({
        id: row._id,
        organizationId: row.organizationId,
        organizationName: orgNames.get(row.organizationId) ?? "Unknown",
        invoiceId: row.invoiceId,
        invoiceNumber: invoiceById.get(row.invoiceId)?.number ?? "Unknown",
        amountMinor: row.amountMinor,
        currency: row.currency,
        method: row.method,
        provider: row.provider,
        status: row.status,
        providerReference: row.providerReference ?? null,
        note: row.note ?? null,
        createdAt: row.createdAt,
      })),
      page,
      pageSize,
    );
  },
});

export const recordPayment = mutation({
  args: {
    invoiceId: v.id("subscriptionInvoices"),
    amountMinor: v.number(),
    reference: v.optional(v.string()),
    note: v.optional(v.string()),
    externalEventId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const platform = await requirePlatform(ctx, "billing.manage");
    const invoice = await ctx.db.get(args.invoiceId);
    if (!invoice) {
      throw appError("NOT_FOUND", "That invoice is not available.");
    }
    if (invoice.status === "void") {
      throw appError("VALIDATION", "Payments cannot be recorded against a void invoice.");
    }
    if (
      !Number.isSafeInteger(args.amountMinor) ||
      args.amountMinor <= 0 ||
      args.amountMinor > 100_000_000
    ) {
      throw appError(
        "VALIDATION",
        "Amount must be a positive whole number of minor units.",
      );
    }

    // Idempotency: the same provider/operator reference never posts twice.
    if (args.externalEventId) {
      const existingPayment = (
        await ctx.db
          .query("subscriptionPayments")
          .withIndex("by_invoice", (q) => q.eq("invoiceId", args.invoiceId))
          .collect()
      ).find((row) => row.externalEventId === args.externalEventId);
      if (existingPayment) {
        return {
          paymentId: existingPayment._id,
          duplicate: true,
          invoiceStatus: invoice.status,
        };
      }
    }

    const now = Date.now();
    const paymentId = await ctx.db.insert("subscriptionPayments", {
      organizationId: invoice.organizationId,
      invoiceId: invoice._id,
      amountMinor: args.amountMinor,
      currency: invoice.currency,
      method: "manual",
      provider: "manual",
      status: "succeeded",
      providerReference: optionalText(args.reference, "Reference", 80),
      externalEventId: optionalText(args.externalEventId, "External event id", 120),
      note: optionalText(args.note, "Note", 300),
      recordedByUserId: platform.access.userId,
      receivedAt: now,
      createdAt: now,
      updatedAt: now,
    });

    const newPaidMinor = invoice.paidMinor + args.amountMinor;
    const nowFullyPaid = newPaidMinor >= invoice.totalMinor;
    await ctx.db.patch(invoice._id, {
      paidMinor: newPaidMinor,
      status: nowFullyPaid ? "paid" : invoice.status === "draft" ? "issued" : invoice.status,
      updatedAt: now,
    });

    // Settling the outstanding invoice restores a suspended/past-due tenant.
    let subscriptionRestored = false;
    if (nowFullyPaid) {
      const subscription = await ctx.db.get(invoice.subscriptionId);
      if (
        subscription &&
        (subscription.status === "past_due" || subscription.status === "suspended")
      ) {
        assertTransition(subscription.status, "active");
        await ctx.db.patch(subscription._id, {
          status: "active",
          graceUntil: undefined,
          updatedAt: now,
        });
        await recordEvent(ctx, {
          organizationId: subscription.organizationId,
          subscriptionId: subscription._id,
          type: "payment_received",
          fromStatus: subscription.status,
          toStatus: "active",
          planCode: subscription.plan,
          actorUserId: platform.access.userId,
          actorScope: "platform",
        });
        subscriptionRestored = true;
      }
    }

    await writeAudit(ctx, {
      actorUserId: platform.access.userId,
      actorEmail: platform.access.user.email,
      organizationId: invoice.organizationId,
      action: "billing.payment.recorded",
      resourceType: "subscriptionPayment",
      resourceId: paymentId,
      metadata: {
        invoiceNumber: invoice.number,
        amountMinor: args.amountMinor,
        currency: invoice.currency,
        method: "manual",
        reference: args.reference ?? null,
        invoiceStatus: nowFullyPaid ? "paid" : invoice.status,
      },
    });

    return {
      paymentId,
      duplicate: false,
      invoiceStatus: nowFullyPaid ? "paid" : invoice.status,
      subscriptionRestored,
    };
  },
});

/**
 * Phase 16 — provider-verified SaaS payment intake.
 *
 * Only the platform gateway verification action and the platform webhook
 * processor may call this, and both have already validated the provider
 * signature. Idempotent on the provider payment id, so replayed webhooks and
 * duplicate verification calls cannot double-post revenue.
 */
export const applyProviderPayment = internalMutation({
  args: {
    invoiceId: v.id("subscriptionInvoices"),
    amountMinor: v.number(),
    provider: v.string(),
    providerOrderId: v.string(),
    providerPaymentId: v.string(),
    receivedAt: v.number(),
  },
  handler: async (ctx, args) => {
    const invoice = await ctx.db.get(args.invoiceId);
    if (!invoice) {
      throw appError("NOT_FOUND", "That invoice is not available.");
    }
    if (invoice.status === "void") {
      throw appError("VALIDATION", "Payments cannot be recorded against a void invoice.");
    }
    if (!Number.isSafeInteger(args.amountMinor) || args.amountMinor <= 0) {
      throw appError(
        "VALIDATION",
        "Amount must be a positive whole number of minor units.",
      );
    }

    const invoicePayments = await ctx.db
      .query("subscriptionPayments")
      .withIndex("by_invoice", (q) => q.eq("invoiceId", invoice._id))
      .collect();
    const existing = invoicePayments.find(
      (row) => row.externalEventId === args.providerPaymentId,
    );
    if (existing) {
      return {
        duplicate: true as const,
        paymentId: existing._id,
        invoiceStatus: invoice.status,
        subscriptionRestored: false,
      };
    }

    const outstanding = invoice.totalMinor - invoice.paidMinor;
    if (args.amountMinor > outstanding) {
      throw appError(
        "VALIDATION",
        "The verified payment exceeds the outstanding invoice amount.",
      );
    }

    const now = Date.now();
    const paymentId = await ctx.db.insert("subscriptionPayments", {
      organizationId: invoice.organizationId,
      invoiceId: invoice._id,
      amountMinor: args.amountMinor,
      currency: invoice.currency,
      method: "provider",
      provider: args.provider,
      providerOrderId: args.providerOrderId,
      status: "succeeded",
      providerReference: args.providerPaymentId,
      externalEventId: args.providerPaymentId,
      receivedAt: args.receivedAt || now,
      createdAt: now,
      updatedAt: now,
    });

    const newPaidMinor = invoice.paidMinor + args.amountMinor;
    const nowFullyPaid = newPaidMinor >= invoice.totalMinor;
    const nextStatus: Doc<"subscriptionInvoices">["status"] = nowFullyPaid
      ? "paid"
      : newPaidMinor > 0
        ? "partially_paid"
        : invoice.status;
    await ctx.db.patch(invoice._id, {
      paidMinor: newPaidMinor,
      status: nextStatus,
      updatedAt: now,
    });

    // Settling the outstanding invoice restores a suspended/past-due tenant,
    // using the same lifecycle rules as the manual path.
    let subscriptionRestored = false;
    if (nowFullyPaid) {
      const subscription = await ctx.db.get(invoice.subscriptionId);
      if (
        subscription &&
        (subscription.status === "past_due" || subscription.status === "suspended")
      ) {
        assertTransition(subscription.status, "active");
        await ctx.db.patch(subscription._id, {
          status: "active",
          graceUntil: undefined,
          updatedAt: now,
        });
        await recordEvent(ctx, {
          organizationId: subscription.organizationId,
          subscriptionId: subscription._id,
          type: "payment_received",
          fromStatus: subscription.status,
          toStatus: "active",
          planCode: subscription.plan,
          actorScope: "platform",
        });
        subscriptionRestored = true;
      }
    }

    await writeAudit(ctx, {
      organizationId: invoice.organizationId,
      action: "billing.payment.provider_recorded",
      resourceType: "subscriptionPayment",
      resourceId: paymentId,
      metadata: {
        invoiceNumber: invoice.number,
        amountMinor: args.amountMinor,
        currency: invoice.currency,
        provider: args.provider,
        invoiceStatus: nextStatus,
      },
    });

    return {
      duplicate: false as const,
      paymentId,
      invoiceStatus: nextStatus,
      subscriptionRestored,
    };
  },
});

/**
 * Provider event intake — the abstraction a real payment provider's webhook
 * would call. Events are keyed by (provider, externalEventId): replays return
 * the original outcome without re-posting, and unverified signatures are
 * rejected as `failed`.
 */
export const recordPaymentEvent = mutation({
  args: {
    provider: v.string(),
    externalEventId: v.string(),
    type: v.string(),
    signatureValidated: v.boolean(),
    paymentId: v.optional(v.id("subscriptionPayments")),
    invoiceId: v.optional(v.id("subscriptionInvoices")),
    error: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const platform = await requirePlatform(ctx, "billing.manage");
    const provider = text(args.provider, "Provider", 2, 40);
    const externalEventId = text(args.externalEventId, "External event id", 4, 120);

    const seen = await ctx.db
      .query("paymentEvents")
      .withIndex("by_provider_event", (q) =>
        q.eq("provider", provider).eq("externalEventId", externalEventId),
      )
      .first();
    if (seen) {
      // Out-of-order or replayed delivery: acknowledge, never reprocess.
      return {
        eventId: seen._id,
        duplicate: true,
        status: seen.status,
      };
    }

    const invoice = args.invoiceId ? await ctx.db.get(args.invoiceId) : null;
    const now = Date.now();
    const status = args.signatureValidated ? "processed" : "failed";
    const eventId = await ctx.db.insert("paymentEvents", {
      provider,
      externalEventId,
      type: text(args.type, "Event type", 2, 60),
      status,
      signatureValidated: args.signatureValidated,
      paymentId: args.paymentId,
      invoiceId: args.invoiceId,
      organizationId: invoice?.organizationId,
      error: args.signatureValidated
        ? undefined
        : optionalText(args.error, "Error", 300) ?? "Signature was not validated.",
      receivedAt: now,
      processedAt: status === "processed" ? now : undefined,
      createdAt: now,
    });

    await writeAudit(ctx, {
      actorUserId: platform.access.userId,
      actorEmail: platform.access.user.email,
      organizationId: invoice?.organizationId,
      action: "billing.payment_event.received",
      resourceType: "paymentEvent",
      resourceId: eventId,
      outcome: status === "processed" ? "success" : "failure",
      metadata: {
        provider,
        externalEventId,
        type: args.type,
        signatureValidated: args.signatureValidated,
      },
    });

    return { eventId, duplicate: false, status };
  },
});

/* -------------------------------------------------------------------------- */
/* Cancellation (shared by platform and tenant paths)                          */
/* -------------------------------------------------------------------------- */

async function applyCancellation(
  ctx: Parameters<typeof writeAudit>[0],
  input: {
    subscription: Doc<"subscriptions">;
    atPeriodEnd: boolean;
    reason?: string;
    actorUserId: Id<"users">;
    actorEmail?: string;
    actorScope: "platform" | "organization";
  },
): Promise<void> {
  const subscription = input.subscription;
  if (subscription.status === "canceled") {
    throw appError("VALIDATION", "That subscription is already cancelled.");
  }
  assertTransition(subscription.status, "canceled");
  const now = Date.now();

  if (input.atPeriodEnd) {
    const endsAt = subscription.currentPeriodEnd ?? now;
    await ctx.db.patch(subscription._id, {
      cancelAtPeriodEnd: true,
      canceledAt: now,
      endsAt,
      updatedAt: now,
    });
  } else {
    await ctx.db.patch(subscription._id, {
      status: "canceled",
      cancelAtPeriodEnd: false,
      canceledAt: now,
      endsAt: now,
      renewalDate: undefined,
      updatedAt: now,
    });
  }

  await recordEvent(ctx, {
    organizationId: subscription.organizationId,
    subscriptionId: subscription._id,
    type: input.atPeriodEnd ? "cancel_scheduled" : "canceled",
    fromStatus: subscription.status,
    toStatus: input.atPeriodEnd ? subscription.status : "canceled",
    planCode: subscription.plan,
    reason: input.reason,
    actorUserId: input.actorUserId,
    actorScope: input.actorScope,
  });

  await writeAudit(ctx, {
    actorUserId: input.actorUserId,
    actorEmail: input.actorEmail,
    organizationId: subscription.organizationId,
    action: "billing.subscription.canceled",
    resourceType: "subscription",
    resourceId: subscription._id,
    metadata: {
      atPeriodEnd: input.atPeriodEnd,
      reason: input.reason ?? null,
      actorScope: input.actorScope,
    },
  });
}

/* -------------------------------------------------------------------------- */
/* Platform billing dashboard                                                  */
/* -------------------------------------------------------------------------- */

export const billingDashboard = query({
  args: { days: v.optional(v.number()) },
  handler: async (ctx, args) => {
    await requirePlatform(ctx, "billing.read");

    const days = Math.min(365, Math.max(1, Math.trunc(args.days ?? 30) || 30));
    const now = Date.now();
    const rangeStart = now - days * DAY_MS;

    const [subscriptions, organizations, planRows, invoices, payments, events, subEvents] =
      await Promise.all([
        ctx.db.query("subscriptions").collect(),
        ctx.db.query("organizations").collect(),
        ctx.db.query("plans").collect(),
        ctx.db.query("subscriptionInvoices").collect(),
        ctx.db.query("subscriptionPayments").collect(),
        ctx.db.query("paymentEvents").collect(),
        ctx.db.query("subscriptionEvents").collect(),
      ]);

    const orgNames = new Map(organizations.map((org) => [org._id, org.name]));
    const planByCode = new Map(planRows.map((plan) => [plan.code, plan]));

    const statusCounts: Record<string, number> = {
      trial: 0,
      active: 0,
      paused: 0,
      past_due: 0,
      canceled: 0,
      suspended: 0,
      expired: 0,
    };
    for (const sub of subscriptions) {
      statusCounts[sub.status] = (statusCounts[sub.status] ?? 0) + 1;
    }

    // Revenue: invoiced ≠ collected. Outstanding = invoiced − collected.
    const liveInvoices = invoices.filter((invoice) => invoice.status !== "void");
    const succeeded = payments.filter((payment) => payment.status === "succeeded");
    const refunded = payments.filter((payment) => payment.status === "refunded");
    const invoicedMinor = liveInvoices.reduce((total, row) => total + row.totalMinor, 0);
    const collectedMinor = succeeded.reduce((total, row) => total + row.amountMinor, 0);
    const refundedMinor = refunded.reduce((total, row) => total + row.amountMinor, 0);
    const outstandingMinor = Math.max(0, invoicedMinor - collectedMinor);

    const planDistribution = new Map<string, { plan: string; subscriptions: number; priceMinor: number; currency: string }>();
    for (const sub of subscriptions) {
      const plan = planByCode.get(sub.plan);
      const entry = planDistribution.get(sub.plan) ?? {
        plan: sub.plan,
        subscriptions: 0,
        priceMinor: sub.planSnapshot?.priceMinor ?? plan?.priceMinor ?? 0,
        currency: sub.planSnapshot?.currency ?? plan?.currency ?? "",
      };
      entry.subscriptions += 1;
      planDistribution.set(sub.plan, entry);
    }

    const renewWindowEnd = now + 30 * DAY_MS;
    const upcomingRenewals = subscriptions
      .filter(
        (sub) =>
          (sub.status === "trial" ||
            sub.status === "active" ||
            sub.status === "past_due") &&
          sub.renewalDate !== undefined &&
          sub.renewalDate >= now &&
          sub.renewalDate <= renewWindowEnd,
      )
      .sort((a, b) => (a.renewalDate ?? 0) - (b.renewalDate ?? 0))
      .map((sub) => ({
        organizationId: sub.organizationId,
        organizationName: orgNames.get(sub.organizationId) ?? "Unknown",
        plan: sub.plan,
        status: sub.status,
        renewalDate: sub.renewalDate ?? null,
      }));

    // Entitlement violations: over-limit usage or blocked access, measured now.
    const violations: Array<{
      organizationId: Id<"organizations">;
      organizationName: string;
      kind: "usage" | "access";
      detail: string;
      used?: number;
      limit?: number;
    }> = [];
    for (const sub of subscriptions) {
      const resolved = await resolveSubscription(ctx, sub.organizationId, {
        includeUsage: true,
      });
      const usage = resolved.usage;
      if (usage) {
        const checks: Array<[string, number | undefined, number]> = [
          ["active students", resolved.entitlements.maxActiveStudents, usage.students],
          ["staff accounts", resolved.entitlements.maxActiveStaff, usage.staff],
          ["branches", resolved.entitlements.maxBranches, usage.branches],
        ];
        for (const [label, limit, used] of checks) {
          if (typeof limit === "number" && used > limit) {
            violations.push({
              organizationId: sub.organizationId,
              organizationName: orgNames.get(sub.organizationId) ?? "Unknown",
              kind: "usage",
              detail: `${used} ${label} exceeds the limit of ${limit}`,
              used,
              limit,
            });
          }
        }
      }
      if (!resolved.accessGranted) {
        violations.push({
          organizationId: sub.organizationId,
          organizationName: orgNames.get(sub.organizationId) ?? "Unknown",
          kind: "access",
          detail: resolved.blockedReason ?? "Access blocked",
        });
      }
    }

    const failedEvents = events
      .filter((event) => event.status === "failed")
      .sort((a, b) => b.receivedAt - a.receivedAt)
      .slice(0, 20)
      .map((event) => ({
        id: event._id,
        provider: event.provider,
        externalEventId: event.externalEventId,
        type: event.type,
        organizationId: event.organizationId ?? null,
        organizationName: event.organizationId
          ? (orgNames.get(event.organizationId) ?? "Unknown")
          : null,
        error: event.error ?? null,
        receivedAt: event.receivedAt,
      }));

    const recentEvents = subEvents
      .sort((a, b) => b.effectiveAt - a.effectiveAt)
      .slice(0, 20)
      .map((event) => ({
        id: event._id,
        organizationId: event.organizationId,
        organizationName: orgNames.get(event.organizationId) ?? "Unknown",
        type: event.type,
        fromStatus: event.fromStatus ?? null,
        toStatus: event.toStatus ?? null,
        planCode: event.planCode ?? null,
        reason: event.reason ?? null,
        effectiveAt: event.effectiveAt,
      }));

    return {
      reportingPeriod: { days, from: rangeStart, to: now },
      organizationsTotal: organizations.length,
      organizationsWithSubscription: subscriptions.length,
      statusCounts,
      planDistribution: Array.from(planDistribution.values()).sort(
        (a, b) => b.subscriptions - a.subscriptions,
      ),
      upcomingRenewals,
      revenue: {
        periodDays: days,
        /** Lifetime issued SaaS invoices (void invoices excluded). */
        invoicedMinor,
        /** Money actually recorded as received. */
        collectedMinor,
        /** Receivables still open (invoiced − collected, never negative). */
        outstandingMinor,
        refundedMinor,
        invoicedInPeriodMinor: liveInvoices
          .filter((row) => row.createdAt >= rangeStart)
          .reduce((total, row) => total + row.totalMinor, 0),
        collectedInPeriodMinor: succeeded
          .filter((row) => row.createdAt >= rangeStart)
          .reduce((total, row) => total + row.amountMinor, 0),
        invoiceCount: liveInvoices.length,
        paymentCount: succeeded.length,
      },
      outstandingInvoices: liveInvoices
        .filter((row) => row.totalMinor - row.paidMinor > 0)
        .sort((a, b) => a.dueDate - b.dueDate)
        .slice(0, 20)
        .map((row) => ({
          id: row._id,
          number: row.number,
          organizationId: row.organizationId,
          organizationName: orgNames.get(row.organizationId) ?? "Unknown",
          totalMinor: row.totalMinor,
          paidMinor: row.paidMinor,
          outstandingMinor: row.totalMinor - row.paidMinor,
          currency: row.currency,
          dueDate: row.dueDate,
          status: row.status,
        })),
      failedPaymentEvents: failedEvents,
      entitlementViolations: violations.slice(0, 50),
      recentSubscriptionEvents: recentEvents,
    };
  },
});

/* -------------------------------------------------------------------------- */
/* Organization billing portal (tenant-facing)                                 */
/* -------------------------------------------------------------------------- */

export const mySubscription = query({
  args: { organizationId: v.id("organizations") },
  handler: async (ctx, args) => {
    await organizationContext(ctx, args.organizationId, "billing.read");
    const resolved = await resolveSubscription(ctx, args.organizationId, {
      includeUsage: true,
    });
    const snapshot = resolved.snapshot;

    return {
      organizationId: args.organizationId,
      policy: resolved.policy,
      state: resolved.state,
      status: resolved.subscription?.status ?? null,
      accessGranted: resolved.accessGranted,
      blockedReason: resolved.blockedReason,
      plan: snapshot
        ? {
            code: snapshot.planCode,
            name: snapshot.planName,
            priceMinor: snapshot.priceMinor,
            currency: snapshot.currency,
            billingInterval: snapshot.billingInterval,
            trialDays: snapshot.trialDays,
          }
        : null,
      entitlements: resolved.entitlements,
      usage: resolved.usage,
      startDate: resolved.subscription?.startDate ?? null,
      trialEndsAt: resolved.trialEndsAt,
      renewalDate: resolved.renewalDate,
      periodStart: resolved.subscription?.currentPeriodStart ?? null,
      periodEnd: resolved.subscription?.currentPeriodEnd ?? null,
      cancelAtPeriodEnd: resolved.subscription?.cancelAtPeriodEnd ?? false,
      endsAt: resolved.subscription?.endsAt ?? null,
      graceUntil: resolved.graceUntil,
      canCancel:
        resolved.subscription !== null && resolved.subscription.status !== "canceled",
      /** No provider is integrated: only the manual workflow is offered. */
      paymentProvider: "manual" as const,
    };
  },
});

export const myInvoices = query({
  args: {
    organizationId: v.id("organizations"),
    page: v.optional(v.number()),
    pageSize: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await organizationContext(ctx, args.organizationId, "billing.read");

    const rows = (
      await ctx.db
        .query("subscriptionInvoices")
        .withIndex("by_organization", (q) =>
          q.eq("organizationId", args.organizationId),
        )
        .collect()
    ).sort((a, b) => b.createdAt - a.createdAt);

    const page = Math.max(1, Math.trunc(args.page ?? 1) || 1);
    const pageSize = Math.min(50, Math.max(1, Math.trunc(args.pageSize ?? 20) || 20));
    return paginate(
      rows.map((row) => ({
        id: row._id,
        number: row.number,
        planCode: row.planCode,
        planName: row.planName,
        currency: row.currency,
        billingInterval: row.billingInterval,
        periodStart: row.periodStart,
        periodEnd: row.periodEnd,
        lines: row.lines,
        subtotalMinor: row.subtotalMinor,
        taxRateBp: row.taxRateBp ?? null,
        taxMinor: row.taxMinor,
        totalMinor: row.totalMinor,
        paidMinor: row.paidMinor,
        outstandingMinor: Math.max(0, row.totalMinor - row.paidMinor),
        dueDate: row.dueDate,
        status: row.status,
        issuedAt: row.issuedAt ?? null,
        createdAt: row.createdAt,
      })),
      page,
      pageSize,
    );
  },
});

export const myPayments = query({
  args: {
    organizationId: v.id("organizations"),
    page: v.optional(v.number()),
    pageSize: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await organizationContext(ctx, args.organizationId, "billing.read");

    const [rows, invoices] = await Promise.all([
      ctx.db
        .query("subscriptionPayments")
        .withIndex("by_organization", (q) =>
          q.eq("organizationId", args.organizationId),
        )
        .collect(),
      ctx.db
        .query("subscriptionInvoices")
        .withIndex("by_organization", (q) =>
          q.eq("organizationId", args.organizationId),
        )
        .collect(),
    ]);
    const invoiceNumbers = new Map(invoices.map((row) => [row._id, row.number]));
    rows.sort((a, b) => b.createdAt - a.createdAt);

    const page = Math.max(1, Math.trunc(args.page ?? 1) || 1);
    const pageSize = Math.min(50, Math.max(1, Math.trunc(args.pageSize ?? 20) || 20));
    return paginate(
      rows.map((row) => ({
        id: row._id,
        invoiceId: row.invoiceId,
        invoiceNumber: invoiceNumbers.get(row.invoiceId) ?? "Unknown",
        amountMinor: row.amountMinor,
        currency: row.currency,
        method: row.method,
        provider: row.provider,
        status: row.status,
        note: row.note ?? null,
        createdAt: row.createdAt,
      })),
      page,
      pageSize,
    );
  },
});

export const mySubscriptionEvents = query({
  args: {
    organizationId: v.id("organizations"),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await organizationContext(ctx, args.organizationId, "billing.read");
    const limit = Math.min(50, Math.max(1, Math.trunc(args.limit ?? 20) || 20));

    const rows = await ctx.db
      .query("subscriptionEvents")
      .withIndex("by_organization", (q) =>
        q.eq("organizationId", args.organizationId),
      )
      .collect();

    return rows
      .sort((a, b) => b.effectiveAt - a.effectiveAt)
      .slice(0, limit)
      .map((row) => ({
        id: row._id,
        type: row.type,
        fromStatus: row.fromStatus ?? null,
        toStatus: row.toStatus ?? null,
        planCode: row.planCode ?? null,
        reason: row.reason ?? null,
        effectiveAt: row.effectiveAt,
      }));
  },
});

export const cancelMySubscription = mutation({
  args: {
    organizationId: v.id("organizations"),
    atPeriodEnd: v.boolean(),
    reason: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { access } = await organizationContext(
      ctx,
      args.organizationId,
      "billing.manage",
    );
    const subscription = await requireSubscriptionFor(ctx, args.organizationId);

    await applyCancellation(ctx, {
      subscription,
      atPeriodEnd: args.atPeriodEnd,
      reason: args.reason,
      actorUserId: access.userId,
      actorEmail: access.user.email,
      actorScope: "organization",
    });

    return {
      organizationId: args.organizationId,
      atPeriodEnd: args.atPeriodEnd,
    };
  },
});

/** A tenant can ask for a plan change; only platform billing can approve it. */
export const requestPlanChange = mutation({
  args: {
    organizationId: v.id("organizations"),
    targetPlanId: v.id("plans"),
    reason: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { access } = await organizationContext(
      ctx,
      args.organizationId,
      "billing.manage",
    );
    const target = await requirePlan(ctx, args.targetPlanId);
    if (target.status !== "active") {
      throw appError("VALIDATION", "That plan is not accepting subscribers.");
    }
    const subscription = await ctx.db
      .query("subscriptions")
      .withIndex("by_organization", (q) =>
        q.eq("organizationId", args.organizationId),
      )
      .first();

    const eventId = await ctx.db.insert("subscriptionEvents", {
      organizationId: args.organizationId,
      ...(subscription ? { subscriptionId: subscription._id } : {}),
      type: "plan_change_requested",
      ...(subscription
        ? { fromStatus: subscription.status, toStatus: subscription.status }
        : {}),
      planCode: target.code,
      reason: optionalText(args.reason, "Reason", 300),
      actorUserId: access.userId,
      actorScope: "organization",
      effectiveAt: Date.now(),
      createdAt: Date.now(),
    });

    await writeAudit(ctx, {
      actorUserId: access.userId,
      actorEmail: access.user.email,
      organizationId: args.organizationId,
      action: "billing.plan_change.requested",
      resourceType: "subscription",
      ...(subscription ? { resourceId: subscription._id } : {}),
      metadata: {
        fromPlan: subscription?.plan ?? null,
        targetPlan: target.code,
        reason: args.reason ?? null,
      },
    });

    return { eventId, targetPlan: target.code };
  },
});

/** Active plans a subscribed organization may request. Tenant-safe: no
 * platform-only fields, scoped to the caller's organization. */
export const myAvailablePlans = query({
  args: { organizationId: v.id("organizations") },
  handler: async (ctx, args) => {
    await organizationContext(ctx, args.organizationId, "billing.read");
    const rows = await ctx.db.query("plans").collect();
    const current = await ctx.db
      .query("subscriptions")
      .withIndex("by_organization", (q) =>
        q.eq("organizationId", args.organizationId),
      )
      .first();

    return rows
      .filter((plan) => plan.status === "active")
      .map((plan) => ({
        id: plan._id,
        code: plan.code,
        name: plan.name,
        description: plan.description ?? null,
        billingInterval: plan.billingInterval,
        priceMinor: plan.priceMinor,
        currency: plan.currency,
        trialDays: plan.trialDays,
        entitlements: plan.entitlements,
        isCurrent: current?.plan === plan.code,
      }))
      .sort((a, b) => a.priceMinor - b.priceMinor);
  },
});
