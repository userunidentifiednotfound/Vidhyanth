/**
 * Phase 16 — internal payment functions.
 *
 * These are the trusted, server-only halves of the payment flow: the
 * authorization contexts that actions run before touching credentials, and the
 * idempotent writers that turn verified provider evidence into records.
 *
 * They live in their own module on purpose. Convex actions call them through
 * `internal.paymentInternal.*`; keeping them out of `paymentActions.ts` and
 * `payments.ts` avoids the self-referential `internal` type cycle that makes
 * TypeScript's inference explode on this project's large schema.
 */
import { v } from "convex/values";
import { internalMutation, internalQuery } from "./_generated/server";
import { writeAudit } from "./lib/audit";
import {
  accessForPermission,
  loadAccessForUser,
  membershipMatchesScope,
} from "./lib/authz";
import { appError } from "./lib/errors";
import { PLATFORM_SCOPE_KEY, schoolScopeKey } from "./lib/paymentCrypto";
import { assertTenantWritable } from "./lib/school";
import type { PermissionKey } from "./rbac";

const PROVIDER = "razorpay" as const;
const MAX_AMOUNT_MINOR = 100_000_000_00;

function amountMinor(value: number, label: string): number {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw appError("VALIDATION", `${label} must be greater than zero.`);
  }
  if (value > MAX_AMOUNT_MINOR) {
    throw appError("VALIDATION", `${label} is above the supported range.`);
  }
  return value;
}

/* -------------------------------------------------------------------------- */
/* Authorization contexts                                                      */
/* -------------------------------------------------------------------------- */

export const gatewayActionContext = internalQuery({
  args: {
    userId: v.id("users"),
    scope: v.union(v.literal("platform"), v.literal("school")),
    organizationId: v.optional(v.id("organizations")),
    schoolId: v.optional(v.id("schools")),
    permission: v.union(
      v.literal("payment.gateway.manage"),
      v.literal("platform.gateway.manage"),
    ),
  },
  handler: async (ctx, args) => {
    if (args.scope === "platform") {
      const access = await loadAccessForUser(ctx, args.userId);
      const platformMemberships = access.memberships.filter(
        (entry) => entry.membership.scope === "platform",
      );
      const granted = new Set(
        platformMemberships.flatMap((entry) => entry.permissions),
      );
      if (!granted.has(args.permission)) {
        throw appError(
          "FORBIDDEN",
          "You do not have permission to manage the platform payment gateway.",
        );
      }
      return {
        userId: args.userId,
        actorEmail: access.user.email ?? null,
        scopeKey: PLATFORM_SCOPE_KEY,
      };
    }

    if (!args.organizationId || !args.schoolId) {
      throw appError("VALIDATION", "A school payment gateway needs its school.");
    }
    const access = await accessForPermission(ctx, args.userId, {
      organizationId: args.organizationId,
      schoolId: args.schoolId,
      permission: args.permission as PermissionKey,
    });
    const school = await ctx.db.get(args.schoolId);
    const organization = await ctx.db.get(args.organizationId);
    if (!school || !organization || school.organizationId !== organization._id) {
      throw appError("NOT_FOUND", "That school is not available.");
    }
    assertTenantWritable(organization, school);
    return {
      userId: args.userId,
      actorEmail: access.user.email ?? null,
      scopeKey: schoolScopeKey(school._id),
    };
  },
});

/**
 * Payer context for a school fee invoice. A parent may only pay for a student
 * their guardian link covers; a student may only pay their own invoices.
 */
export const schoolPayerContext = internalQuery({
  args: {
    userId: v.id("users"),
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    invoiceId: v.id("invoices"),
    amountMinor: v.optional(v.number()),
    idempotencyKey: v.string(),
  },
  handler: async (ctx, args) => {
    const access = await loadAccessForUser(ctx, args.userId);
    const matched = access.memberships.filter((entry) =>
      membershipMatchesScope(entry.membership, {
        organizationId: args.organizationId,
        schoolId: args.schoolId,
      }),
    );
    const granted = new Set(matched.flatMap((entry) => entry.permissions));
    const canPayAsParent = granted.has("portal.parent.fees");
    const canPayAsStudent = granted.has("portal.student.fees");
    if (!canPayAsParent && !canPayAsStudent) {
      throw appError(
        "FORBIDDEN",
        "Only a linked student or guardian can pay this invoice.",
      );
    }

    const school = await ctx.db.get(args.schoolId);
    const organization = await ctx.db.get(args.organizationId);
    if (!school || !organization || school.organizationId !== organization._id) {
      throw appError("NOT_FOUND", "That school is not available.");
    }
    assertTenantWritable(organization, school);

    const invoice = await ctx.db.get(args.invoiceId);
    if (!invoice || invoice.schoolId !== school._id) {
      throw appError("NOT_FOUND", "That invoice is not available.");
    }

    // The payer must be linked to the invoice's own student — never a
    // client-chosen student id.
    const links = await ctx.db
      .query("portalLinks")
      .withIndex("by_user_student", (q) =>
        q.eq("userId", args.userId).eq("studentId", invoice.studentId),
      )
      .filter((q) =>
        q.and(
          q.eq(q.field("schoolId"), school._id),
          q.eq(q.field("status"), "active"),
        ),
      )
      .collect();
    if (links.length === 0) {
      throw appError("FORBIDDEN", "This student is not linked to your account.");
    }

    if (invoice.status === "draft") {
      throw appError("CONFLICT", "This invoice has not been issued yet.");
    }
    if (invoice.status === "cancelled") {
      throw appError("CONFLICT", "This invoice has been cancelled.");
    }
    if (invoice.status === "paid") {
      throw appError("CONFLICT", "This invoice is already fully paid.");
    }
    const outstanding = invoice.totalMinor - invoice.paidMinor;
    if (outstanding <= 0) {
      throw appError("CONFLICT", "There is nothing left to pay on this invoice.");
    }
    const requested =
      args.amountMinor === undefined
        ? outstanding
        : amountMinor(args.amountMinor, "Payment amount");
    if (requested > outstanding) {
      throw appError(
        "VALIDATION",
        "The payment cannot exceed the outstanding amount.",
      );
    }
    if (requested < 100) {
      throw appError("VALIDATION", "The minimum online payment is ₹1.00.");
    }

    const settings = await ctx.db
      .query("financeSettings")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .unique();
    const currency = settings?.currency ?? "INR";

    const gateway = await ctx.db
      .query("paymentGatewayConfigs")
      .withIndex("by_scope_key", (q) =>
        q.eq("scopeKey", schoolScopeKey(school._id)),
      )
      .unique();

    const existing = await ctx.db
      .query("paymentOrders")
      .withIndex("by_idempotency", (q) =>
        q.eq(
          "idempotencyKey",
          `${schoolScopeKey(school._id)}:${args.idempotencyKey}`,
        ),
      )
      .first();

    return {
      scopeKey: schoolScopeKey(school._id),
      organizationId: school.organizationId,
      schoolId: school._id,
      schoolName: school.displayName ?? school.name,
      invoiceNumber: invoice.number,
      invoiceId: invoice._id,
      amountMinor: requested,
      currency,
      gateway: gateway
        ? {
            keyId: gateway.keyId,
            status: gateway.status,
            keySecretCipher: gateway.keySecretCipher,
            lastVerificationOk: gateway.lastVerificationOk ?? false,
          }
        : null,
      existingOrder: existing
        ? {
            id: existing._id,
            providerOrderId: existing.providerOrderId,
            status: existing.status,
            amountMinor: existing.amountMinor,
          }
        : null,
    };
  },
});

/** Loads the order + merchant credentials a verification call may use. */
export const verifyOrderContext = internalQuery({
  args: { userId: v.id("users"), paymentOrderId: v.id("paymentOrders") },
  handler: async (ctx, args) => {
    const order = await ctx.db.get(args.paymentOrderId);
    if (!order) {
      throw appError("NOT_FOUND", "That payment attempt is not available.");
    }
    if (order.createdByUserId !== args.userId) {
      // Staff may confirm an order they can read, but only with their own
      // permissions — never by supplying someone else's order id alone.
      if (order.scope === "school" && order.organizationId && order.schoolId) {
        await accessForPermission(ctx, args.userId, {
          organizationId: order.organizationId,
          schoolId: order.schoolId,
          permission: "finance.payment.record",
        });
      } else {
        throw appError(
          "FORBIDDEN",
          "That payment attempt belongs to another user.",
        );
      }
    }
    const gateway = await ctx.db
      .query("paymentGatewayConfigs")
      .withIndex("by_scope_key", (q) => q.eq("scopeKey", order.scopeKey))
      .unique();
    if (!gateway) {
      throw appError(
        "PAYMENT_GATEWAY_NOT_CONFIGURED",
        "The payment gateway is no longer configured.",
      );
    }
    return { order, gateway };
  },
});

/** Organization billing context for platform subscription checkout. */
export const subscriptionPayerContext = internalQuery({
  args: {
    userId: v.id("users"),
    organizationId: v.id("organizations"),
    invoiceId: v.id("subscriptionInvoices"),
    amountMinor: v.optional(v.number()),
    idempotencyKey: v.string(),
  },
  handler: async (ctx, args) => {
    const access = await accessForPermission(ctx, args.userId, {
      organizationId: args.organizationId,
      permission: "billing.manage",
    });
    const organization = await ctx.db.get(args.organizationId);
    if (!organization) {
      throw appError("NOT_FOUND", "That organization is not available.");
    }
    if (organization.status !== "active") {
      throw appError("FORBIDDEN", "This organization is not active.");
    }

    const invoice = await ctx.db.get(args.invoiceId);
    if (!invoice || invoice.organizationId !== args.organizationId) {
      throw appError("NOT_FOUND", "That invoice is not available.");
    }
    if (invoice.status === "void") {
      throw appError("CONFLICT", "This invoice has been voided.");
    }
    if (invoice.status === "paid") {
      throw appError("CONFLICT", "This invoice is already fully paid.");
    }
    const outstanding = invoice.totalMinor - invoice.paidMinor;
    if (outstanding <= 0) {
      throw appError("CONFLICT", "There is nothing left to pay on this invoice.");
    }
    const requested =
      args.amountMinor === undefined
        ? outstanding
        : amountMinor(args.amountMinor, "Payment amount");
    if (requested > outstanding) {
      throw appError(
        "VALIDATION",
        "The payment cannot exceed the outstanding amount.",
      );
    }
    if (requested < 100) {
      throw appError("VALIDATION", "The minimum online payment is ₹1.00.");
    }

    const gateway = await ctx.db
      .query("paymentGatewayConfigs")
      .withIndex("by_scope_key", (q) => q.eq("scopeKey", PLATFORM_SCOPE_KEY))
      .unique();

    const existing = await ctx.db
      .query("paymentOrders")
      .withIndex("by_idempotency", (q) =>
        q.eq("idempotencyKey", `${PLATFORM_SCOPE_KEY}:${args.idempotencyKey}`),
      )
      .first();

    return {
      scopeKey: PLATFORM_SCOPE_KEY,
      organizationId: organization._id,
      organizationName: organization.name,
      invoiceNumber: invoice.number,
      invoiceId: invoice._id,
      amountMinor: requested,
      currency: invoice.currency,
      actorEmail: access.user.email ?? null,
      gateway: gateway
        ? {
            keyId: gateway.keyId,
            status: gateway.status,
            keySecretCipher: gateway.keySecretCipher,
            lastVerificationOk: gateway.lastVerificationOk ?? false,
          }
        : null,
      existingOrder: existing
        ? {
            id: existing._id,
            providerOrderId: existing.providerOrderId,
            status: existing.status,
            amountMinor: existing.amountMinor,
          }
        : null,
    };
  },
});

/** Webhook configuration resolver — used by the HTTP action only. */
export const webhookConfig = internalQuery({
  args: { scopeKey: v.string() },
  handler: async (ctx, args) => {
    const config = await ctx.db
      .query("paymentGatewayConfigs")
      .withIndex("by_scope_key", (q) => q.eq("scopeKey", args.scopeKey))
      .unique();
    if (!config) return null;
    return {
      scope: config.scope,
      scopeKey: config.scopeKey,
      organizationId: config.organizationId ?? null,
      schoolId: config.schoolId ?? null,
      status: config.status,
      keyId: config.keyId,
      webhookSecretCipher: config.webhookSecretCipher,
      keySecretCipher: config.keySecretCipher,
    };
  },
});

/** Order lookup for webhook processing. */
export const orderByProviderOrderId = internalQuery({
  args: { providerOrderId: v.string() },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("paymentOrders")
      .withIndex("by_provider_order", (q) =>
        q.eq("providerOrderId", args.providerOrderId),
      )
      .first();
  },
});

/* -------------------------------------------------------------------------- */
/* Writes                                                                      */
/* -------------------------------------------------------------------------- */

export const saveGatewayConfig = internalMutation({
  args: {
    scope: v.union(v.literal("platform"), v.literal("school")),
    scopeKey: v.string(),
    organizationId: v.optional(v.id("organizations")),
    schoolId: v.optional(v.id("schools")),
    keyId: v.string(),
    keySecretCipher: v.string(),
    webhookSecretCipher: v.string(),
    keyFingerprint: v.string(),
    actorUserId: v.id("users"),
    actorEmail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    if (
      (args.scope === "school" && (!args.organizationId || !args.schoolId)) ||
      (args.scope === "platform" && (args.organizationId || args.schoolId))
    ) {
      throw appError("VALIDATION", "The gateway scope is incomplete.");
    }
    const existing = await ctx.db
      .query("paymentGatewayConfigs")
      .withIndex("by_scope_key", (q) => q.eq("scopeKey", args.scopeKey))
      .unique();
    const now = Date.now();
    const rotated = Boolean(existing);
    if (existing) {
      await ctx.db.patch(existing._id, {
        keyId: args.keyId,
        keySecretCipher: args.keySecretCipher,
        webhookSecretCipher: args.webhookSecretCipher,
        encryptionVersion: 1,
        keyFingerprint: args.keyFingerprint,
        // Rotating credentials always drops back to inactive until re-tested.
        status: "inactive",
        lastVerifiedAt: undefined,
        lastVerificationOk: undefined,
        lastVerificationMessage: undefined,
        updatedByUserId: args.actorUserId,
        updatedAt: now,
      });
    } else {
      await ctx.db.insert("paymentGatewayConfigs", {
        scope: args.scope,
        scopeKey: args.scopeKey,
        organizationId: args.organizationId,
        schoolId: args.schoolId,
        provider: PROVIDER,
        keyId: args.keyId,
        keySecretCipher: args.keySecretCipher,
        webhookSecretCipher: args.webhookSecretCipher,
        encryptionVersion: 1,
        keyFingerprint: args.keyFingerprint,
        status: "inactive",
        updatedByUserId: args.actorUserId,
        createdAt: now,
        updatedAt: now,
      });
    }

    await writeAudit(ctx, {
      actorUserId: args.actorUserId,
      actorEmail: args.actorEmail,
      organizationId: args.organizationId,
      schoolId: args.schoolId,
      action: rotated
        ? "payment.gateway.credentials_rotated"
        : "payment.gateway.credentials_saved",
      resourceType: "paymentGatewayConfig",
      resourceId: args.scopeKey,
      metadata: { provider: PROVIDER, keyId: args.keyId, scope: args.scope },
    });

    return { rotated };
  },
});

export const recordGatewayVerification = internalMutation({
  args: {
    scopeKey: v.string(),
    ok: v.boolean(),
    message: v.string(),
    actorUserId: v.optional(v.id("users")),
    actorEmail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const config = await ctx.db
      .query("paymentGatewayConfigs")
      .withIndex("by_scope_key", (q) => q.eq("scopeKey", args.scopeKey))
      .unique();
    if (!config) {
      throw appError(
        "PAYMENT_GATEWAY_NOT_CONFIGURED",
        "Configure the payment gateway first.",
      );
    }
    const now = Date.now();
    await ctx.db.patch(config._id, {
      lastVerifiedAt: now,
      lastVerificationOk: args.ok,
      lastVerificationMessage: args.message.slice(0, 240),
      updatedAt: now,
    });
    await writeAudit(ctx, {
      actorUserId: args.actorUserId,
      actorEmail: args.actorEmail,
      organizationId: config.organizationId,
      schoolId: config.schoolId,
      action: "payment.gateway.test_connection",
      resourceType: "paymentGatewayConfig",
      resourceId: args.scopeKey,
      outcome: args.ok ? "success" : "failure",
      metadata: { provider: PROVIDER, ok: args.ok },
    });
    return { ok: args.ok };
  },
});

export const insertPaymentOrder = internalMutation({
  args: {
    scope: v.union(v.literal("platform"), v.literal("school")),
    scopeKey: v.string(),
    organizationId: v.id("organizations"),
    schoolId: v.optional(v.id("schools")),
    invoiceId: v.optional(v.id("invoices")),
    subscriptionInvoiceId: v.optional(v.id("subscriptionInvoices")),
    studentId: v.optional(v.id("students")),
    providerOrderId: v.string(),
    receipt: v.string(),
    amountMinor: v.number(),
    currency: v.string(),
    idempotencyKey: v.string(),
    createdByUserId: v.id("users"),
    actorEmail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const key = `${args.scopeKey}:${args.idempotencyKey}`;
    const existing = await ctx.db
      .query("paymentOrders")
      .withIndex("by_idempotency", (q) => q.eq("idempotencyKey", key))
      .first();
    if (existing) {
      return { orderId: existing._id, duplicate: true as const };
    }
    const now = Date.now();
    const orderId = await ctx.db.insert("paymentOrders", {
      scope: args.scope,
      scopeKey: args.scopeKey,
      organizationId: args.organizationId,
      schoolId: args.schoolId,
      invoiceId: args.invoiceId,
      subscriptionInvoiceId: args.subscriptionInvoiceId,
      studentId: args.studentId,
      provider: PROVIDER,
      providerOrderId: args.providerOrderId,
      receipt: args.receipt,
      amountMinor: args.amountMinor,
      currency: args.currency,
      status: "created",
      idempotencyKey: key,
      createdByUserId: args.createdByUserId,
      createdAt: now,
      updatedAt: now,
    });
    await writeAudit(ctx, {
      actorUserId: args.createdByUserId,
      actorEmail: args.actorEmail,
      organizationId: args.organizationId,
      schoolId: args.schoolId,
      action: "payment.order.created",
      resourceType: "paymentOrder",
      resourceId: orderId,
      metadata: {
        provider: PROVIDER,
        scope: args.scope,
        amountMinor: args.amountMinor,
        currency: args.currency,
        invoiceId: args.invoiceId ?? null,
        subscriptionInvoiceId: args.subscriptionInvoiceId ?? null,
      },
    });
    return { orderId, duplicate: false as const };
  },
});

export const markOrderPaid = internalMutation({
  args: {
    orderId: v.id("paymentOrders"),
    providerPaymentId: v.string(),
    paymentId: v.optional(v.id("payments")),
    subscriptionPaymentId: v.optional(v.id("subscriptionPayments")),
  },
  handler: async (ctx, args) => {
    const order = await ctx.db.get(args.orderId);
    if (!order) return { ok: false as const };
    if (order.status === "paid") return { ok: true as const };
    const now = Date.now();
    await ctx.db.patch(order._id, {
      status: "paid",
      providerPaymentId: args.providerPaymentId,
      paymentId: args.paymentId,
      subscriptionPaymentId: args.subscriptionPaymentId,
      paidAt: now,
      updatedAt: now,
    });
    return { ok: true as const };
  },
});

export const markOrderFailed = internalMutation({
  args: {
    orderId: v.id("paymentOrders"),
    reason: v.string(),
  },
  handler: async (ctx, args) => {
    const order = await ctx.db.get(args.orderId);
    if (!order || order.status === "paid") return { ok: false as const };
    const now = Date.now();
    await ctx.db.patch(order._id, {
      status: "failed",
      failureReason: args.reason.slice(0, 200),
      updatedAt: now,
    });
    return { ok: true as const };
  },
});

export const recordGatewayWebhookEvent = internalMutation({
  args: {
    scope: v.union(v.literal("platform"), v.literal("school")),
    scopeKey: v.string(),
    eventId: v.string(),
    type: v.string(),
    status: v.union(
      v.literal("processed"),
      v.literal("ignored"),
      v.literal("failed"),
    ),
    signatureValidated: v.boolean(),
    payloadHash: v.string(),
    orderId: v.optional(v.string()),
    amountMinor: v.optional(v.number()),
    error: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("gatewayWebhookEvents")
      .withIndex("by_scope_event", (q) =>
        q.eq("scopeKey", args.scopeKey).eq("eventId", args.eventId),
      )
      .first();
    if (existing) {
      return { eventId: existing._id, duplicate: true as const };
    }
    const now = Date.now();
    const eventId = await ctx.db.insert("gatewayWebhookEvents", {
      scope: args.scope,
      scopeKey: args.scopeKey,
      provider: PROVIDER,
      eventId: args.eventId,
      type: args.type,
      status: args.status,
      signatureValidated: args.signatureValidated,
      payloadHash: args.payloadHash,
      orderId: args.orderId,
      amountMinor: args.amountMinor,
      error: args.error?.slice(0, 240),
      receivedAt: now,
      processedAt: args.status === "failed" ? undefined : now,
    });
    await writeAudit(ctx, {
      action: "payment.webhook.received",
      resourceType: "gatewayWebhookEvent",
      resourceId: eventId,
      outcome:
        args.status === "failed"
          ? "failure"
          : args.status === "ignored"
            ? "denied"
            : "success",
      metadata: {
        provider: PROVIDER,
        scope: args.scope,
        type: args.type,
        signatureValidated: args.signatureValidated,
        status: args.status,
      },
    });
    return { eventId, duplicate: false as const };
  },
});

/** Explicitly expires stale unpaid orders. Operator-only. */
export const expireStalePaymentOrders = internalMutation({
  args: { olderThanMs: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const cutoff = Date.now() - (args.olderThanMs ?? 24 * 60 * 60 * 1000);
    const orders = await ctx.db
      .query("paymentOrders")
      .filter((q) =>
        q.and(
          q.eq(q.field("status"), "created"),
          q.lt(q.field("createdAt"), cutoff),
        ),
      )
      .collect();
    for (const order of orders) {
      await ctx.db.patch(order._id, {
        status: "expired",
        updatedAt: Date.now(),
      });
    }
    return { expired: orders.length };
  },
});
