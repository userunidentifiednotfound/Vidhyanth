/**
 * Phase 16 — tenant-scoped payment gateway views and collection reporting.
 *
 * Two strictly separate financial domains are represented here, keyed by an
 * explicit `scopeKey` ("platform" or `school:<id>`):
 *
 *   scope "school"    → the school's own Razorpay merchant account collecting
 *                       student fee invoices (`invoices`).
 *   scope "platform"  → Vidyanth's own Razorpay merchant account collecting
 *                       SaaS invoices (`subscriptionInvoices`).
 *
 * Nothing in this file returns a credential: the Key ID is public metadata, the
 * Key Secret and webhook secret are sealed envelopes that only the trusted
 * actions in `paymentActions.ts` can open.
 *
 * Trust model for money: amounts come from the authoritative invoice, and an
 * invoice becomes paid only through `finance.applyOnlinePayment` or
 * `billing.applyProviderPayment` after signature verification and a
 * provider-side confirmation (or a verified webhook).
 */
import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import { Doc } from "./_generated/dataModel";
import { mutation, query } from "./_generated/server";
import { writeAudit } from "./lib/audit";
import {
  loadAccessForUser,
  membershipMatchesScope,
} from "./lib/authz";
import { appError } from "./lib/errors";
import {
  PLATFORM_SCOPE_KEY,
  paymentCryptoStatus,
  schoolScopeKey,
  type PaymentCryptoStatus,
} from "./lib/paymentCrypto";
import {
  assertTenantWritable,
  auditSchool,
  optionalText,
  schoolContext,
} from "./lib/school";
import { requirePlatform } from "./platform";

const PROVIDER = "razorpay" as const;

function siteBase(): string {
  return (process.env["CONVEX_SITE_URL"] ?? "").replace(/\/+$/, "");
}

function webhookUrlFor(scopeKey: string): string {
  const base = siteBase() || "https://<deployment>.convex.site";
  if (scopeKey === PLATFORM_SCOPE_KEY) {
    return `${base}/payments/webhook/platform`;
  }
  return `${base}/payments/webhook/school/${scopeKey.slice("school:".length)}`;
}

/* -------------------------------------------------------------------------- */
/* Gateway views                                                               */
/* -------------------------------------------------------------------------- */

export interface GatewayView {
  configured: boolean;
  provider: typeof PROVIDER;
  keyId: string | null;
  status: "active" | "inactive" | null;
  webhookConfigured: boolean;
  webhookUrl: string;
  encryption: PaymentCryptoStatus;
  lastVerifiedAt: number | null;
  lastVerificationOk: boolean | null;
  lastVerificationMessage: string | null;
  updatedAt: number | null;
}

function gatewayView(
  config: Doc<"paymentGatewayConfigs"> | null,
  scopeKey: string,
): GatewayView {
  return {
    configured: Boolean(config),
    provider: PROVIDER,
    keyId: config?.keyId ?? null,
    status: (config?.status as "active" | "inactive" | undefined) ?? null,
    webhookConfigured: Boolean(config?.webhookSecretCipher),
    webhookUrl: webhookUrlFor(scopeKey),
    encryption: paymentCryptoStatus(),
    lastVerifiedAt: config?.lastVerifiedAt ?? null,
    lastVerificationOk: config?.lastVerificationOk ?? null,
    lastVerificationMessage: config?.lastVerificationMessage ?? null,
    updatedAt: config?.updatedAt ?? null,
  };
}

export const schoolGateway = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
  },
  handler: async (ctx, args) => {
    await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "payment.gateway.read",
    );
    const scopeKey = schoolScopeKey(args.schoolId);
    const config = await ctx.db
      .query("paymentGatewayConfigs")
      .withIndex("by_scope_key", (q) => q.eq("scopeKey", scopeKey))
      .unique();
    return gatewayView(config, scopeKey);
  },
});

export const platformGateway = query({
  args: {},
  handler: async (ctx) => {
    await requirePlatform(ctx, "platform.gateway.manage");
    const config = await ctx.db
      .query("paymentGatewayConfigs")
      .withIndex("by_scope_key", (q) => q.eq("scopeKey", PLATFORM_SCOPE_KEY))
      .unique();
    return gatewayView(config, PLATFORM_SCOPE_KEY);
  },
});

export const setSchoolGatewayStatus = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    status: v.union(v.literal("active"), v.literal("inactive")),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "payment.gateway.manage",
    );
    assertTenantWritable(context.organization, context.school);
    const scopeKey = schoolScopeKey(args.schoolId);
    const config = await ctx.db
      .query("paymentGatewayConfigs")
      .withIndex("by_scope_key", (q) => q.eq("scopeKey", scopeKey))
      .unique();
    if (!config) {
      throw appError(
        "PAYMENT_GATEWAY_NOT_CONFIGURED",
        "Add the Razorpay credentials before activating online collection.",
      );
    }
    if (args.status === "active" && config.lastVerificationOk !== true) {
      throw appError(
        "CONFLICT",
        "Test the connection successfully before activating online collection.",
      );
    }
    const now = Date.now();
    await ctx.db.patch(config._id, { status: args.status, updatedAt: now });
    await auditSchool(ctx, context, {
      action:
        args.status === "active"
          ? "payment.gateway.activated"
          : "payment.gateway.deactivated",
      resourceType: "paymentGatewayConfig",
      resourceId: scopeKey,
      metadata: { provider: PROVIDER },
    });
    return { status: args.status };
  },
});

export const setPlatformGatewayStatus = mutation({
  args: { status: v.union(v.literal("active"), v.literal("inactive")) },
  handler: async (ctx, args) => {
    const platform = await requirePlatform(ctx, "platform.gateway.manage");
    const config = await ctx.db
      .query("paymentGatewayConfigs")
      .withIndex("by_scope_key", (q) => q.eq("scopeKey", PLATFORM_SCOPE_KEY))
      .unique();
    if (!config) {
      throw appError(
        "PAYMENT_GATEWAY_NOT_CONFIGURED",
        "Add the platform Razorpay credentials first.",
      );
    }
    if (args.status === "active" && config.lastVerificationOk !== true) {
      throw appError(
        "CONFLICT",
        "Test the connection successfully before activating online collection.",
      );
    }
    const now = Date.now();
    await ctx.db.patch(config._id, { status: args.status, updatedAt: now });
    await writeAudit(ctx, {
      actorUserId: platform.access.userId,
      actorEmail: platform.access.user.email,
      action:
        args.status === "active"
          ? "platform.payment_gateway.activated"
          : "platform.payment_gateway.deactivated",
      resourceType: "paymentGatewayConfig",
      resourceId: PLATFORM_SCOPE_KEY,
      metadata: { provider: PROVIDER },
    });
    return { status: args.status };
  },
});

/* -------------------------------------------------------------------------- */
/* Checkout status polling                                                     */
/* -------------------------------------------------------------------------- */

export const paymentOrderStatus = query({
  args: { paymentOrderId: v.id("paymentOrders") },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) {
      throw appError("UNAUTHENTICATED", "Sign in to continue.");
    }
    const order = await ctx.db.get(args.paymentOrderId);
    if (!order) {
      throw appError("NOT_FOUND", "That payment attempt is not available.");
    }
    if (order.createdByUserId !== userId) {
      if (order.scope === "school" && order.organizationId && order.schoolId) {
        await schoolContext(
          ctx,
          order.organizationId,
          order.schoolId,
          "finance.read",
        );
      } else {
        const access = await loadAccessForUser(ctx, userId);
        const granted = new Set(
          access.memberships
            .filter((entry) =>
              membershipMatchesScope(entry.membership, {
                organizationId: order.organizationId,
              }),
            )
            .flatMap((entry) => entry.permissions),
        );
        if (!granted.has("billing.read")) {
          throw appError("FORBIDDEN", "You cannot view this payment attempt.");
        }
      }
    }
    return {
      status: order.status,
      amountMinor: order.amountMinor,
      currency: order.currency,
      providerPaymentId: order.providerPaymentId ?? null,
      paidAt: order.paidAt ?? null,
    };
  },
});

/* -------------------------------------------------------------------------- */
/* School online payments dashboard                                            */
/* -------------------------------------------------------------------------- */

export const onlinePaymentsDashboard = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    from: v.optional(v.number()),
    to: v.optional(v.number()),
    status: v.optional(v.string()),
    method: v.optional(v.string()),
    search: v.optional(v.string()),
    page: v.optional(v.number()),
    pageSize: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "finance.read",
    );
    const school = context.school;
    const scopeKey = schoolScopeKey(school._id);
    const now = Date.now();
    const from = args.from ?? now - 90 * 24 * 60 * 60 * 1000;
    const to = args.to ?? now;
    const status = optionalText(args.status, "Status", 20) ?? "all";
    const method = optionalText(args.method, "Method", 20) ?? "all";
    const search = (optionalText(args.search, "Search", 60) ?? "").toLowerCase();

    const gateway = await ctx.db
      .query("paymentGatewayConfigs")
      .withIndex("by_scope_key", (q) => q.eq("scopeKey", scopeKey))
      .unique();
    const settings = await ctx.db
      .query("financeSettings")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .unique();
    const currency = settings?.currency ?? "INR";

    const payments = await ctx.db
      .query("payments")
      .withIndex("by_school_date", (q) => q.eq("schoolId", school._id))
      .filter((q) =>
        q.and(
          q.gte(q.field("paymentDate"), from),
          q.lte(q.field("paymentDate"), to),
          q.eq(q.field("source"), "online"),
        ),
      )
      .collect();

    const orders = await ctx.db
      .query("paymentOrders")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .filter((q) =>
        q.and(
          q.gte(q.field("createdAt"), from),
          q.lte(q.field("createdAt"), to),
        ),
      )
      .collect();

    const invoiceIds = Array.from(
      new Set(payments.map((payment) => payment.invoiceId)),
    );
    const invoiceById = new Map<
      Doc<"invoices">["_id"],
      Doc<"invoices">
    >();
    for (const invoiceId of invoiceIds) {
      const invoice = await ctx.db.get(invoiceId);
      if (invoice) invoiceById.set(invoiceId, invoice);
    }

    const refunds = await ctx.db
      .query("refundRequests")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const approvedRefunds = refunds.filter((row) => row.status === "approved");

    const filtered = payments
      .filter((row) => (method === "all" ? true : row.method === method))
      .filter((row) => {
        if (status === "all") return true;
        if (status === "succeeded") return row.status === "recorded";
        if (status === "reversed") return row.status === "reversed";
        return true;
      })
      .filter((row) => {
        if (!search) return true;
        const invoice = invoiceById.get(row.invoiceId);
        return [
          invoice?.number ?? "",
          row.reference ?? "",
          row.providerPaymentId ?? "",
          row.providerOrderId ?? "",
        ]
          .join(" ")
          .toLowerCase()
          .includes(search);
      })
      .sort((a, b) => b.paymentDate - a.paymentDate);

    const collectedMinor = payments
      .filter((row) => row.status === "recorded")
      .reduce((sum, row) => sum + row.amountMinor, 0);

    const methodTotals = new Map<
      string,
      { count: number; amountMinor: number }
    >();
    for (const row of payments) {
      if (row.status !== "recorded") continue;
      const current = methodTotals.get(row.method) ?? {
        count: 0,
        amountMinor: 0,
      };
      current.count += 1;
      current.amountMinor += row.amountMinor;
      methodTotals.set(row.method, current);
    }

    const dailyTotals = new Map<
      string,
      { amountMinor: number; count: number }
    >();
    const monthlyTotals = new Map<
      string,
      { amountMinor: number; count: number }
    >();
    for (const row of payments) {
      if (row.status !== "recorded") continue;
      const day = new Date(row.paymentDate).toISOString().slice(0, 10);
      const month = day.slice(0, 7);
      const daily = dailyTotals.get(day) ?? { amountMinor: 0, count: 0 };
      daily.amountMinor += row.amountMinor;
      daily.count += 1;
      dailyTotals.set(day, daily);
      const monthly = monthlyTotals.get(month) ?? {
        amountMinor: 0,
        count: 0,
      };
      monthly.amountMinor += row.amountMinor;
      monthly.count += 1;
      monthlyTotals.set(month, monthly);
    }

    const page = Math.max(1, Math.trunc(args.page ?? 1) || 1);
    const pageSize = Math.min(
      Math.max(1, Math.trunc(args.pageSize ?? 20) || 20),
      50,
    );
    const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
    const currentPage = Math.min(page, totalPages);

    return {
      currency,
      gateway: {
        configured: Boolean(gateway),
        status: gateway?.status ?? null,
        keyId: gateway?.keyId ?? null,
        webhookConfigured: Boolean(gateway?.webhookSecretCipher),
        lastVerifiedAt: gateway?.lastVerifiedAt ?? null,
        lastVerificationOk: gateway?.lastVerificationOk ?? null,
      },
      totals: {
        collectedMinor,
        paymentCount: payments.length,
        pendingCount: orders.filter((row) => row.status === "created").length,
        failedCount: orders.filter((row) => row.status === "failed").length,
        refundCount: approvedRefunds.length,
        refundedMinor: approvedRefunds.reduce(
          (sum, row) => sum + row.amountMinor,
          0,
        ),
      },
      methods: Array.from(methodTotals.entries())
        .map(([key, value]) => ({ method: key, ...value }))
        .sort((a, b) => b.amountMinor - a.amountMinor),
      daily: Array.from(dailyTotals.entries())
        .map(([date, value]) => ({ date, ...value }))
        .sort((a, b) => (a.date < b.date ? 1 : -1))
        .slice(0, 30),
      monthly: Array.from(monthlyTotals.entries())
        .map(([month, value]) => ({ month, ...value }))
        .sort((a, b) => (a.month < b.month ? 1 : -1))
        .slice(0, 12),
      payments: {
        items: filtered
          .slice((currentPage - 1) * pageSize, currentPage * pageSize)
          .map((row) => ({
            id: row._id,
            amountMinor: row.amountMinor,
            method: row.method,
            status: row.status,
            paymentDate: row.paymentDate,
            reference: row.reference ?? null,
            providerPaymentId: row.providerPaymentId ?? null,
            providerOrderId: row.providerOrderId ?? null,
            invoiceId: row.invoiceId,
            invoiceNumber: invoiceById.get(row.invoiceId)?.number ?? null,
            studentId: row.studentId,
          })),
        total: filtered.length,
        page: currentPage,
        pageSize,
        totalPages,
      },
      orders: orders
        .sort((a, b) => b.createdAt - a.createdAt)
        .slice(0, 20)
        .map((row) => ({
          id: row._id,
          status: row.status,
          amountMinor: row.amountMinor,
          currency: row.currency,
          createdAt: row.createdAt,
          paidAt: row.paidAt ?? null,
          providerOrderId: row.providerOrderId,
          failureReason: row.failureReason ?? null,
        })),
    };
  },
});

/* -------------------------------------------------------------------------- */
/* Platform invoice detail (printable invoice / receipt)                       */
/* -------------------------------------------------------------------------- */

const PLATFORM_IDENTITY_KEYS = [
  "platform.legal_name",
  "platform.billing_address",
  "platform.tax_id",
  "platform.invoice_footer",
  "platform.contact_email",
] as const;

export const platformInvoiceDetail = query({
  args: { invoiceId: v.id("subscriptionInvoices") },
  handler: async (ctx, args) => {
    const invoice = await ctx.db.get(args.invoiceId);
    if (!invoice) {
      throw appError("NOT_FOUND", "That invoice is not available.");
    }
    const userId = await getAuthUserId(ctx);
    if (userId === null) {
      throw appError("UNAUTHENTICATED", "Sign in to continue.");
    }
    const access = await loadAccessForUser(ctx, userId);
    const platformGranted = access.memberships
      .filter((entry) => entry.membership.scope === "platform")
      .flatMap((entry) => entry.permissions);
    if (!platformGranted.includes("billing.read")) {
      // Organization billing administrators may read their own invoices.
      const matched = access.memberships.filter((entry) =>
        membershipMatchesScope(entry.membership, {
          organizationId: invoice.organizationId,
        }),
      );
      const granted = new Set(matched.flatMap((entry) => entry.permissions));
      if (!granted.has("billing.read")) {
        throw appError("FORBIDDEN", "You cannot view this invoice.");
      }
    }

    const organization = await ctx.db.get(invoice.organizationId);
    const subscription = await ctx.db.get(invoice.subscriptionId);
    const payments = await ctx.db
      .query("subscriptionPayments")
      .withIndex("by_invoice", (q) => q.eq("invoiceId", invoice._id))
      .collect();
    const identity: Record<string, string | null> = {};
    for (const key of PLATFORM_IDENTITY_KEYS) {
      const row = await ctx.db
        .query("platformSettings")
        .withIndex("by_key", (q) => q.eq("key", key))
        .first();
      identity[key] = row?.value ?? null;
    }
    const orders = await ctx.db
      .query("paymentOrders")
      .withIndex("by_subscription_invoice", (q) =>
        q.eq("subscriptionInvoiceId", invoice._id),
      )
      .collect();
    const gateway = await ctx.db
      .query("paymentGatewayConfigs")
      .withIndex("by_scope_key", (q) => q.eq("scopeKey", PLATFORM_SCOPE_KEY))
      .unique();

    return {
      invoice: {
        id: invoice._id,
        number: invoice.number,
        status: invoice.status,
        planCode: invoice.planCode,
        planName: invoice.planName,
        billingInterval: invoice.billingInterval,
        currency: invoice.currency,
        lines: invoice.lines,
        subtotalMinor: invoice.subtotalMinor,
        taxRateBp: invoice.taxRateBp ?? null,
        taxMinor: invoice.taxMinor,
        totalMinor: invoice.totalMinor,
        paidMinor: invoice.paidMinor,
        outstandingMinor: invoice.totalMinor - invoice.paidMinor,
        dueDate: invoice.dueDate,
        issuedAt: invoice.issuedAt ?? null,
        voidedAt: invoice.voidedAt ?? null,
        periodStart: invoice.periodStart,
        periodEnd: invoice.periodEnd,
        overdue:
          invoice.status !== "paid" &&
          invoice.status !== "void" &&
          invoice.dueDate < Date.now(),
        quotationVersionId: invoice.quotationVersionId ?? null,
      },
      organization: {
        id: invoice.organizationId,
        name: organization?.name ?? "Organization",
      },
      subscriptionPlan: subscription?.plan ?? null,
      payments: payments
        .sort((a, b) => b.createdAt - a.createdAt)
        .map((row) => ({
          id: row._id,
          amountMinor: row.amountMinor,
          currency: row.currency,
          method: row.method,
          provider: row.provider,
          status: row.status,
          reference: row.providerReference ?? null,
          receivedAt: row.receivedAt ?? null,
        })),
      orders: orders
        .sort((a, b) => b.createdAt - a.createdAt)
        .map((row) => ({
          id: row._id,
          status: row.status,
          createdAt: row.createdAt,
          paidAt: row.paidAt ?? null,
          failureReason: row.failureReason ?? null,
        })),
      identity,
      platformGatewayActive: gateway?.status === "active",
    };
  },
});

/** Gateway health summary for the platform payment console. */
export const platformOnlinePayments = query({
  args: { days: v.optional(v.number()) },
  handler: async (ctx, args) => {
    await requirePlatform(ctx, "billing.read");
    const days = Math.min(365, Math.max(1, Math.trunc(args.days ?? 30) || 30));
    const from = Date.now() - days * 24 * 60 * 60 * 1000;

    const orders = await ctx.db
      .query("paymentOrders")
      .withIndex("by_scope_key", (q) => q.eq("scopeKey", PLATFORM_SCOPE_KEY))
      .filter((q) => q.gte(q.field("createdAt"), from))
      .collect();
    const payments = await ctx.db.query("subscriptionPayments").collect();
    const providerPayments = payments.filter(
      (row) => row.method === "provider" && row.createdAt >= from,
    );
    const events = await ctx.db
      .query("gatewayWebhookEvents")
      .withIndex("by_scope_received", (q) =>
        q.eq("scopeKey", PLATFORM_SCOPE_KEY).gte("receivedAt", from),
      )
      .collect();

    return {
      collectedMinor: providerPayments
        .filter((row) => row.status === "succeeded")
        .reduce((sum, row) => sum + row.amountMinor, 0),
      providerPaymentCount: providerPayments.length,
      pendingOrders: orders.filter((row) => row.status === "created").length,
      failedOrders: orders.filter((row) => row.status === "failed").length,
      webhookEvents: events.length,
      failedWebhooks: events.filter((row) => row.status === "failed").length,
      recentOrders: orders
        .sort((a, b) => b.createdAt - a.createdAt)
        .slice(0, 25)
        .map((row) => ({
          id: row._id,
          status: row.status,
          amountMinor: row.amountMinor,
          currency: row.currency,
          createdAt: row.createdAt,
          paidAt: row.paidAt ?? null,
          providerOrderId: row.providerOrderId,
          subscriptionInvoiceId: row.subscriptionInvoiceId ?? null,
          failureReason: row.failureReason ?? null,
        })),
      recentEvents: events
        .sort((a, b) => b.receivedAt - a.receivedAt)
        .slice(0, 25)
        .map((row) => ({
          id: row._id,
          type: row.type,
          status: row.status,
          signatureValidated: row.signatureValidated,
          receivedAt: row.receivedAt,
          error: row.error ?? null,
        })),
    };
  },
});
