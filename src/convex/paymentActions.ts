/**
 * Phase 16 — trusted payment actions.
 *
 * Actions are the only place where a merchant secret is decrypted, because
 * they run outside the transactional database and can reach the provider. Each
 * one resolves the caller's authority from the signed-in identity (never from
 * an argument), then delegates persistence to idempotent internal mutations.
 *
 * An invoice is never marked paid from a browser callback: the checkout
 * callback is only a trigger to verify the signature *and* fetch the payment
 * from Razorpay before `finance.applyOnlinePayment` /
 * `billing.applyProviderPayment` writes anything.
 */
import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import { Id } from "./_generated/dataModel";
import { ActionCtx, action } from "./_generated/server";
import { appError } from "./lib/errors";
import {
  PLATFORM_SCOPE_KEY,
  openSecret,
  schoolScopeKey,
  sealSecret,
  sha256Hex,
  verifyRazorpayPaymentSignature,
} from "./lib/paymentCrypto";
import {
  createRazorpayOrder,
  fetchRazorpayPayment,
  verifyRazorpayCredentials,
} from "./lib/razorpay";
import { text } from "./lib/school";

const PROVIDER = "razorpay" as const;
const MAX_AMOUNT_MINOR = 100_000_000_00;
const KEY_ID_RE = /^[A-Za-z0-9_]{8,64}$/;

/* -------------------------------------------------------------------------- */
/* Validation                                                                  */
/* -------------------------------------------------------------------------- */

function requireKeyId(value: string): string {
  const cleaned = value.trim();
  if (!KEY_ID_RE.test(cleaned)) {
    throw appError(
      "VALIDATION",
      "The Key ID should look like rzp_live_xxxxxxxx or rzp_test_xxxxxxxx.",
    );
  }
  return cleaned;
}

function requireSecret(value: string, label: string): string {
  const cleaned = value.trim();
  if (cleaned.length < 8 || cleaned.length > 200 || /\s/.test(cleaned)) {
    throw appError(
      "VALIDATION",
      `${label} must be 8–200 characters with no spaces.`,
    );
  }
  return cleaned;
}

function assertAmount(value: number, label: string): number {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw appError("VALIDATION", `${label} must be greater than zero.`);
  }
  if (value > MAX_AMOUNT_MINOR) {
    throw appError("VALIDATION", `${label} is above the supported range.`);
  }
  return value;
}

/** Maps provider payment methods onto the school ledger's method union. */
function ledgerMethod(providerMethod: string | undefined): string {
  switch ((providerMethod ?? "").toLowerCase()) {
    case "card":
      return "card";
    case "upi":
      return "upi";
    case "netbanking":
      return "bank_transfer";
    case "cheque":
      return "cheque";
    default:
      return "other";
  }
}

async function actionUserId(ctx: ActionCtx): Promise<Id<"users">> {
  const userId = await getAuthUserId(ctx);
  if (userId === null) {
    throw appError("UNAUTHENTICATED", "Sign in to continue.");
  }
  return userId;
}

async function makeReceiptReference(
  scopeKey: string,
  idempotencyKey: string,
): Promise<string> {
  const digest = await sha256Hex(`${scopeKey}:${idempotencyKey}`);
  return `VYT-${Date.now().toString(36)}-${digest.slice(0, 10)}`;
}

/* -------------------------------------------------------------------------- */
/* Gateway configuration                                                       */
/* -------------------------------------------------------------------------- */

export const saveSchoolGatewayCredentials = action({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    keyId: v.string(),
    keySecret: v.string(),
    webhookSecret: v.string(),
  },
  handler: async (ctx, args): Promise<{ ok: boolean; rotated: boolean }> => {
    const userId = await actionUserId(ctx);
    const scopeKey = schoolScopeKey(args.schoolId);
    const context = await ctx.runQuery(
      internal.paymentInternal.gatewayActionContext,
      {
        userId,
        scope: "school",
        organizationId: args.organizationId,
        schoolId: args.schoolId,
        permission: "payment.gateway.manage",
      },
    );
    const keyId = requireKeyId(args.keyId);
    const keySecret = requireSecret(args.keySecret, "Key Secret");
    const webhookSecret = requireSecret(args.webhookSecret, "Webhook secret");
    const sealedKey = await sealSecret(scopeKey, keySecret);
    const sealedWebhook = await sealSecret(scopeKey, webhookSecret);
    const result = await ctx.runMutation(
      internal.paymentInternal.saveGatewayConfig,
      {
        scope: "school",
        scopeKey,
        organizationId: args.organizationId,
        schoolId: args.schoolId,
        keyId,
        keySecretCipher: sealedKey.cipher,
        webhookSecretCipher: sealedWebhook.cipher,
        keyFingerprint: sealedKey.fingerprint,
        actorUserId: userId,
        ...(context.actorEmail ? { actorEmail: context.actorEmail } : {}),
      },
    );
    return { ok: true, rotated: result.rotated };
  },
});

export const testSchoolGatewayConnection = action({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
  },
  handler: async (ctx, args): Promise<{ ok: boolean; message: string }> => {
    return await testGateway(ctx, {
      scope: "school",
      organizationId: args.organizationId,
      schoolId: args.schoolId,
      permission: "payment.gateway.manage",
    });
  },
});

export const savePlatformGatewayCredentials = action({
  args: {
    keyId: v.string(),
    keySecret: v.string(),
    webhookSecret: v.string(),
  },
  handler: async (ctx, args): Promise<{ ok: boolean; rotated: boolean }> => {
    const userId = await actionUserId(ctx);
    const context = await ctx.runQuery(
      internal.paymentInternal.gatewayActionContext,
      { userId, scope: "platform", permission: "platform.gateway.manage" },
    );
    const keyId = requireKeyId(args.keyId);
    const keySecret = requireSecret(args.keySecret, "Key Secret");
    const webhookSecret = requireSecret(args.webhookSecret, "Webhook secret");
    const sealedKey = await sealSecret(PLATFORM_SCOPE_KEY, keySecret);
    const sealedWebhook = await sealSecret(PLATFORM_SCOPE_KEY, webhookSecret);
    const result = await ctx.runMutation(
      internal.paymentInternal.saveGatewayConfig,
      {
        scope: "platform",
        scopeKey: PLATFORM_SCOPE_KEY,
        keyId,
        keySecretCipher: sealedKey.cipher,
        webhookSecretCipher: sealedWebhook.cipher,
        keyFingerprint: sealedKey.fingerprint,
        actorUserId: userId,
        ...(context.actorEmail ? { actorEmail: context.actorEmail } : {}),
      },
    );
    return { ok: true, rotated: result.rotated };
  },
});

export const testPlatformGatewayConnection = action({
  args: {},
  handler: async (ctx): Promise<{ ok: boolean; message: string }> => {
    return await testGateway(ctx, {
      scope: "platform",
      permission: "platform.gateway.manage",
    });
  },
});

async function testGateway(
  ctx: ActionCtx,
  input: {
    scope: "platform" | "school";
    organizationId?: Id<"organizations">;
    schoolId?: Id<"schools">;
    permission: "payment.gateway.manage" | "platform.gateway.manage";
  },
): Promise<{ ok: boolean; message: string }> {
  const userId = await actionUserId(ctx);
  const context = await ctx.runQuery(
    internal.paymentInternal.gatewayActionContext,
    {
      userId,
      scope: input.scope,
      ...(input.organizationId ? { organizationId: input.organizationId } : {}),
      ...(input.schoolId ? { schoolId: input.schoolId } : {}),
      permission: input.permission,
    },
  );
  const scopeKey = context.scopeKey;
  const config = await ctx.runQuery(internal.paymentInternal.webhookConfig, {
    scopeKey,
  });
  if (!config) {
    throw appError(
      "PAYMENT_GATEWAY_NOT_CONFIGURED",
      "Add the Razorpay credentials first.",
    );
  }
  const keySecret = await openSecret(scopeKey, config.keySecretCipher);
  try {
    const result = await verifyRazorpayCredentials({
      keyId: config.keyId,
      keySecret,
    });
    await ctx.runMutation(
      internal.paymentInternal.recordGatewayVerification,
      {
        scopeKey,
        ok: true,
        message: result.message,
        actorUserId: userId,
        ...(context.actorEmail ? { actorEmail: context.actorEmail } : {}),
      },
    );
    return result;
  } catch (error) {
    const message =
      error && typeof error === "object" && "data" in error
        ? String(
            (error as { data?: { message?: unknown } }).data?.message ??
              "The credentials could not be verified.",
          )
        : "The credentials could not be verified.";
    await ctx.runMutation(
      internal.paymentInternal.recordGatewayVerification,
      {
        scopeKey,
        ok: false,
        message,
        actorUserId: userId,
        ...(context.actorEmail ? { actorEmail: context.actorEmail } : {}),
      },
    );
    throw appError("PAYMENT_PROVIDER_AUTH_FAILED", message);
  }
}

/* -------------------------------------------------------------------------- */
/* School fee checkout                                                         */
/* -------------------------------------------------------------------------- */

export const createSchoolPaymentOrder = action({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    invoiceId: v.id("invoices"),
    amountMinor: v.optional(v.number()),
    idempotencyKey: v.string(),
  },
  handler: async (
    ctx,
    args,
  ): Promise<{
    orderId: string;
    paymentOrderId: Id<"paymentOrders">;
    keyId: string;
    amountMinor: number;
    currency: string;
    schoolName: string;
    receipt: string | null;
    reused: boolean;
  }> => {
    const userId = await actionUserId(ctx);
    const idempotencyKey = text(args.idempotencyKey, "Request reference", 8, 80);
    const context = await ctx.runQuery(
      internal.paymentInternal.schoolPayerContext,
      {
        userId,
        organizationId: args.organizationId,
        schoolId: args.schoolId,
        invoiceId: args.invoiceId,
        ...(args.amountMinor === undefined
          ? {}
          : { amountMinor: assertAmount(args.amountMinor, "Payment amount") }),
        idempotencyKey,
      },
    );

    if (!context.gateway) {
      throw appError(
        "PAYMENT_GATEWAY_NOT_CONFIGURED",
        "This school has not connected a payment gateway yet.",
      );
    }
    if (context.gateway.status !== "active") {
      throw appError(
        "PAYMENT_GATEWAY_INACTIVE",
        "Online payment is not enabled for this school yet.",
      );
    }
    if (context.existingOrder) {
      if (context.existingOrder.status === "created") {
        // Re-use the still-open attempt instead of charging twice.
        return {
          orderId: context.existingOrder.providerOrderId,
          paymentOrderId: context.existingOrder.id,
          keyId: context.gateway.keyId,
          amountMinor: context.existingOrder.amountMinor,
          currency: context.currency,
          schoolName: context.schoolName,
          receipt: null,
          reused: true as const,
        };
      }
      if (context.existingOrder.status === "paid") {
        throw appError("CONFLICT", "This invoice has already been paid.");
      }
    }

    const keySecret = await openSecret(
      context.scopeKey,
      context.gateway.keySecretCipher,
    );
    const receipt = await makeReceiptReference(context.scopeKey, idempotencyKey);
    const order = await createRazorpayOrder(
      { keyId: context.gateway.keyId, keySecret },
      {
        amountMinor: context.amountMinor,
        currency: context.currency,
        receipt,
        notes: {
          scope: "school",
          schoolId: String(args.schoolId),
          invoice: context.invoiceNumber,
        },
      },
    );
    if (order.amount !== context.amountMinor) {
      throw appError(
        "PAYMENT_PROVIDER_ERROR",
        "The provider returned a different amount than requested.",
      );
    }
    if (order.currency !== context.currency) {
      throw appError(
        "PAYMENT_PROVIDER_ERROR",
        "The provider returned a different currency than expected.",
      );
    }

    const inserted = await ctx.runMutation(
      internal.paymentInternal.insertPaymentOrder,
      {
        scope: "school",
        scopeKey: context.scopeKey,
        organizationId: context.organizationId,
        schoolId: context.schoolId,
        invoiceId: context.invoiceId,
        providerOrderId: order.id,
        receipt,
        amountMinor: context.amountMinor,
        currency: context.currency,
        idempotencyKey,
        createdByUserId: userId,
      },
    );

    return {
      orderId: order.id,
      paymentOrderId: inserted.orderId,
      keyId: context.gateway.keyId,
      amountMinor: context.amountMinor,
      currency: context.currency,
      schoolName: context.schoolName,
      receipt,
      reused: false as const,
    };
  },
});

export const verifySchoolPayment = action({
  args: {
    paymentOrderId: v.id("paymentOrders"),
    providerPaymentId: v.string(),
    signature: v.string(),
  },
  handler: async (
    ctx,
    args,
  ): Promise<{
    ok: boolean;
    duplicate: boolean;
    receiptNumber?: string | null;
    invoiceStatus: string;
    paidMinor?: number;
  }> => {
    const userId = await actionUserId(ctx);
    const { order, gateway } = await ctx.runQuery(
      internal.paymentInternal.verifyOrderContext,
      { userId, paymentOrderId: args.paymentOrderId },
    );
    if (order.scope !== "school" || !order.invoiceId || !order.schoolId) {
      throw appError("VALIDATION", "That order is not a school fee payment.");
    }
    if (order.status === "paid") {
      return { ok: true, duplicate: true, invoiceStatus: "paid" };
    }
    const providerPaymentId = text(
      args.providerPaymentId,
      "Payment reference",
      4,
      80,
    );
    const keySecret = await openSecret(gateway.scopeKey, gateway.keySecretCipher);

    const signatureOk = await verifyRazorpayPaymentSignature(
      keySecret,
      order.providerOrderId,
      providerPaymentId,
      args.signature,
    );
    if (!signatureOk) {
      await ctx.runMutation(internal.paymentInternal.markOrderFailed, {
        orderId: order._id,
        reason: "Payment signature did not match.",
      });
      await ctx.runMutation(internal.lib.audit.record, {
        actorUserId: userId,
        organizationId: order.organizationId,
        schoolId: order.schoolId,
        action: "payment.verification.failed",
        resourceType: "paymentOrder",
        resourceId: order._id,
        outcome: "failure",
        metadata: { provider: PROVIDER, reason: "signature_mismatch" },
      });
      throw appError(
        "PAYMENT_VERIFICATION_FAILED",
        "We could not verify this payment. Contact the school if money was debited.",
      );
    }

    // Never trust the checkout callback alone: confirm with the provider.
    const payment = await fetchRazorpayPayment(
      { keyId: gateway.keyId, keySecret },
      providerPaymentId,
    );
    if (payment.order_id !== order.providerOrderId) {
      throw appError(
        "PAYMENT_VERIFICATION_FAILED",
        "That payment does not belong to this order.",
      );
    }
    if (payment.amount !== order.amountMinor) {
      throw appError(
        "PAYMENT_VERIFICATION_FAILED",
        "The paid amount does not match the invoice amount.",
      );
    }
    if (payment.currency !== order.currency) {
      throw appError(
        "PAYMENT_VERIFICATION_FAILED",
        "The paid currency does not match the invoice currency.",
      );
    }
    if (payment.status !== "captured" && payment.captured !== true) {
      throw appError(
        "PAYMENT_VERIFICATION_FAILED",
        "The provider has not captured this payment yet.",
      );
    }

    const applied = await ctx.runMutation(
      internal.finance.applyOnlinePayment,
      {
        schoolId: order.schoolId,
        invoiceId: order.invoiceId,
        provider: PROVIDER,
        providerOrderId: order.providerOrderId,
        providerPaymentId,
        amountMinor: order.amountMinor,
        method: ledgerMethod(payment.method),
        paymentDate: Date.now(),
        recordedByUserId: userId,
      },
    );
    await ctx.runMutation(internal.paymentInternal.markOrderPaid, {
      orderId: order._id,
      providerPaymentId,
      paymentId: applied.paymentId,
    });
    return {
      ok: true,
      duplicate: applied.duplicate,
      receiptNumber: applied.receiptNumber,
      invoiceStatus: applied.invoiceStatus,
      paidMinor: applied.paidMinor,
    };
  },
});

/* -------------------------------------------------------------------------- */
/* Subscription checkout (platform merchant)                                   */
/* -------------------------------------------------------------------------- */

export const createSubscriptionPaymentOrder = action({
  args: {
    organizationId: v.id("organizations"),
    invoiceId: v.id("subscriptionInvoices"),
    amountMinor: v.optional(v.number()),
    idempotencyKey: v.string(),
  },
  handler: async (
    ctx,
    args,
  ): Promise<{
    orderId: string;
    paymentOrderId: Id<"paymentOrders">;
    keyId: string;
    amountMinor: number;
    currency: string;
    organizationName: string;
    reused: boolean;
  }> => {
    const userId = await actionUserId(ctx);
    const idempotencyKey = text(args.idempotencyKey, "Request reference", 8, 80);
    const context = await ctx.runQuery(
      internal.paymentInternal.subscriptionPayerContext,
      {
        userId,
        organizationId: args.organizationId,
        invoiceId: args.invoiceId,
        ...(args.amountMinor === undefined
          ? {}
          : { amountMinor: assertAmount(args.amountMinor, "Payment amount") }),
        idempotencyKey,
      },
    );
    if (!context.gateway) {
      throw appError(
        "PAYMENT_GATEWAY_NOT_CONFIGURED",
        "Online subscription payment is not configured yet.",
      );
    }
    if (context.gateway.status !== "active") {
      throw appError(
        "PAYMENT_GATEWAY_INACTIVE",
        "Online subscription payment is not enabled yet.",
      );
    }
    if (context.existingOrder) {
      if (context.existingOrder.status === "created") {
        return {
          orderId: context.existingOrder.providerOrderId,
          paymentOrderId: context.existingOrder.id,
          keyId: context.gateway.keyId,
          amountMinor: context.existingOrder.amountMinor,
          currency: context.currency,
          organizationName: context.organizationName,
          reused: true as const,
        };
      }
      if (context.existingOrder.status === "paid") {
        throw appError("CONFLICT", "This invoice has already been paid.");
      }
    }

    const keySecret = await openSecret(
      context.scopeKey,
      context.gateway.keySecretCipher,
    );
    const receipt = await makeReceiptReference(context.scopeKey, idempotencyKey);
    const order = await createRazorpayOrder(
      { keyId: context.gateway.keyId, keySecret },
      {
        amountMinor: context.amountMinor,
        currency: context.currency,
        receipt,
        notes: {
          scope: "platform",
          invoice: context.invoiceNumber,
        },
      },
    );
    if (order.amount !== context.amountMinor) {
      throw appError(
        "PAYMENT_PROVIDER_ERROR",
        "The provider returned a different amount than requested.",
      );
    }
    if (order.currency !== context.currency) {
      throw appError(
        "PAYMENT_PROVIDER_ERROR",
        "The provider returned a different currency than expected.",
      );
    }

    const inserted = await ctx.runMutation(
      internal.paymentInternal.insertPaymentOrder,
      {
        scope: "platform",
        scopeKey: context.scopeKey,
        organizationId: context.organizationId,
        subscriptionInvoiceId: context.invoiceId,
        providerOrderId: order.id,
        receipt,
        amountMinor: context.amountMinor,
        currency: context.currency,
        idempotencyKey,
        createdByUserId: userId,
        ...(context.actorEmail ? { actorEmail: context.actorEmail } : {}),
      },
    );

    return {
      orderId: order.id,
      paymentOrderId: inserted.orderId,
      keyId: context.gateway.keyId,
      amountMinor: context.amountMinor,
      currency: context.currency,
      organizationName: context.organizationName,
      reused: false as const,
    };
  },
});

export const verifySubscriptionPayment = action({
  args: {
    paymentOrderId: v.id("paymentOrders"),
    providerPaymentId: v.string(),
    signature: v.string(),
  },
  handler: async (
    ctx,
    args,
  ): Promise<{
    ok: boolean;
    duplicate: boolean;
    invoiceStatus: string;
    subscriptionRestored?: boolean;
  }> => {
    const userId = await actionUserId(ctx);
    const { order, gateway } = await ctx.runQuery(
      internal.paymentInternal.verifyOrderContext,
      { userId, paymentOrderId: args.paymentOrderId },
    );
    if (order.scope !== "platform" || !order.subscriptionInvoiceId) {
      throw appError("VALIDATION", "That order is not a subscription payment.");
    }
    if (order.status === "paid") {
      return { ok: true, duplicate: true, invoiceStatus: "paid" };
    }
    const providerPaymentId = text(
      args.providerPaymentId,
      "Payment reference",
      4,
      80,
    );
    const keySecret = await openSecret(gateway.scopeKey, gateway.keySecretCipher);
    const signatureOk = await verifyRazorpayPaymentSignature(
      keySecret,
      order.providerOrderId,
      providerPaymentId,
      args.signature,
    );
    if (!signatureOk) {
      await ctx.runMutation(internal.paymentInternal.markOrderFailed, {
        orderId: order._id,
        reason: "Payment signature did not match.",
      });
      await ctx.runMutation(internal.lib.audit.record, {
        actorUserId: userId,
        organizationId: order.organizationId,
        action: "payment.verification.failed",
        resourceType: "paymentOrder",
        resourceId: order._id,
        outcome: "failure",
        metadata: {
          provider: PROVIDER,
          scope: "platform",
          reason: "signature_mismatch",
        },
      });
      throw appError(
        "PAYMENT_VERIFICATION_FAILED",
        "We could not verify this payment. Contact Vidhyanth support if money was debited.",
      );
    }

    const payment = await fetchRazorpayPayment(
      { keyId: gateway.keyId, keySecret },
      providerPaymentId,
    );
    if (payment.order_id !== order.providerOrderId) {
      throw appError(
        "PAYMENT_VERIFICATION_FAILED",
        "That payment does not belong to this order.",
      );
    }
    if (payment.amount !== order.amountMinor) {
      throw appError(
        "PAYMENT_VERIFICATION_FAILED",
        "The paid amount does not match the invoice amount.",
      );
    }
    if (payment.currency !== order.currency) {
      throw appError(
        "PAYMENT_VERIFICATION_FAILED",
        "The paid currency does not match the invoice currency.",
      );
    }
    if (payment.status !== "captured" && payment.captured !== true) {
      throw appError(
        "PAYMENT_VERIFICATION_FAILED",
        "The provider has not captured this payment yet.",
      );
    }

    const applied = await ctx.runMutation(
      internal.billing.applyProviderPayment,
      {
        invoiceId: order.subscriptionInvoiceId,
        amountMinor: order.amountMinor,
        provider: PROVIDER,
        providerOrderId: order.providerOrderId,
        providerPaymentId,
        receivedAt: Date.now(),
      },
    );
    await ctx.runMutation(internal.paymentInternal.markOrderPaid, {
      orderId: order._id,
      providerPaymentId,
      subscriptionPaymentId: applied.paymentId,
    });
    return {
      ok: true,
      duplicate: applied.duplicate,
      invoiceStatus: applied.invoiceStatus,
      subscriptionRestored: applied.subscriptionRestored,
    };
  },
});
