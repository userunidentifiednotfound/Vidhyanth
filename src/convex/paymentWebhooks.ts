/**
 * Phase 16 — Razorpay webhook intake for both financial domains.
 *
 * Routes (see http.ts):
 *   POST /payments/webhook/platform
 *   POST /payments/webhook/school/<schoolId>
 *
 * Security model:
 *   - the tenant is identified by the route, and its own webhook secret (sealed
 *     with AES-256-GCM) is opened only on the server;
 *   - every request must carry a valid `X-Razorpay-Signature` HMAC over the raw
 *     body computed with that tenant's secret. An invalid signature is recorded
 *     and rejected with 400 — nothing is written to any ledger;
 *   - event ids are stored per scope, so a replay is acknowledged and ignored;
 *   - payment application itself is idempotent on the provider payment id, so
 *     duplicate or out-of-order deliveries cannot double-post;
 *   - amounts and currencies are re-validated against our own order record.
 *
 * The verification/processing logic lives in an internal action so it is
 * directly testable; the HTTP handlers are thin wrappers around it.
 */
import { v } from "convex/values";
import { internal } from "./_generated/api";
import { internalAction, httpAction } from "./_generated/server";
import {
  openSecret,
  sha256Hex,
  verifyRazorpayWebhookSignature,
} from "./lib/paymentCrypto";

const PROVIDER = "razorpay";

interface WebhookPaymentEntity {
  id?: string;
  order_id?: string;
  amount?: number;
  currency?: string;
  status?: string;
  method?: string;
  captured?: boolean;
  error_description?: string;
}

interface WebhookBody {
  event?: string;
  payload?: {
    payment?: { entity?: WebhookPaymentEntity };
  };
}

export interface WebhookResult {
  httpStatus: number;
  body: { ok?: boolean; status?: string; error?: string; duplicate?: boolean };
}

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

export const processWebhook = internalAction({
  args: {
    scopeKey: v.string(),
    rawBody: v.string(),
    signature: v.string(),
    eventId: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<WebhookResult> => {
    const config = await ctx.runQuery(
      internal.paymentInternal.webhookConfig,
      { scopeKey: args.scopeKey },
    );
    if (!config) {
      return { httpStatus: 404, body: { error: "not_configured" } };
    }
    if (!config.webhookSecretCipher) {
      return { httpStatus: 400, body: { error: "no_webhook_secret" } };
    }

    const payloadHash = await sha256Hex(args.rawBody);

    let secret: string;
    try {
      secret = await openSecret(args.scopeKey, config.webhookSecretCipher);
    } catch {
      // Master key missing or rotated: fail closed, never skip verification.
      return { httpStatus: 500, body: { error: "verification_unavailable" } };
    }
    const signatureValid = await verifyRazorpayWebhookSignature(
      secret,
      args.rawBody,
      args.signature,
    );

    if (!signatureValid) {
      await ctx.runMutation(
        internal.paymentInternal.recordGatewayWebhookEvent,
        {
          scope: config.scope as "platform" | "school",
          scopeKey: args.scopeKey,
          eventId: `invalid:${payloadHash.slice(0, 24)}`,
          type: "unknown",
          status: "failed",
          signatureValidated: false,
          payloadHash,
          error: "Invalid webhook signature.",
        },
      );
      return { httpStatus: 400, body: { error: "invalid_signature" } };
    }

    let body: WebhookBody;
    try {
      body = JSON.parse(args.rawBody) as WebhookBody;
    } catch {
      return { httpStatus: 400, body: { error: "invalid_payload" } };
    }

    const type = typeof body.event === "string" ? body.event : "unknown";
    const entity = body.payload?.payment?.entity ?? {};
    const eventId =
      args.eventId && args.eventId.length > 0
        ? args.eventId
        : `${type}:${entity.id ?? payloadHash.slice(0, 24)}`;

    const order = entity.order_id
      ? await ctx.runQuery(
          internal.paymentInternal.orderByProviderOrderId,
          { providerOrderId: entity.order_id },
        )
      : null;

    let status: "processed" | "ignored" | "failed" = "ignored";
    let error: string | undefined;

    try {
      if (!order) {
        status = "ignored";
      } else if (
        (type === "payment.captured" || type === "order.paid") &&
        order.status !== "paid"
      ) {
        if (!entity.id) {
          status = "ignored";
        } else if (
          entity.amount !== order.amountMinor ||
          entity.currency !== order.currency
        ) {
          status = "failed";
          error = "Amount or currency does not match the recorded order.";
        } else if (entity.status !== "captured" && entity.captured !== true) {
          status = "ignored";
        } else if (
          order.scope === "school" &&
          order.invoiceId &&
          order.schoolId
        ) {
          const applied = await ctx.runMutation(
            internal.finance.applyOnlinePayment,
            {
              schoolId: order.schoolId,
              invoiceId: order.invoiceId,
              provider: PROVIDER,
              providerOrderId: order.providerOrderId,
              providerPaymentId: entity.id,
              amountMinor: order.amountMinor,
              method: ledgerMethod(entity.method),
              paymentDate: Date.now(),
            },
          );
          await ctx.runMutation(internal.paymentInternal.markOrderPaid, {
            orderId: order._id,
            providerPaymentId: entity.id,
            paymentId: applied.paymentId,
          });
          status = applied.duplicate ? "ignored" : "processed";
        } else if (
          order.scope === "platform" &&
          order.subscriptionInvoiceId
        ) {
          const applied = await ctx.runMutation(
            internal.billing.applyProviderPayment,
            {
              invoiceId: order.subscriptionInvoiceId,
              amountMinor: order.amountMinor,
              provider: PROVIDER,
              providerOrderId: order.providerOrderId,
              providerPaymentId: entity.id,
              receivedAt: Date.now(),
            },
          );
          await ctx.runMutation(internal.paymentInternal.markOrderPaid, {
            orderId: order._id,
            providerPaymentId: entity.id,
            subscriptionPaymentId: applied.paymentId,
          });
          status = applied.duplicate ? "ignored" : "processed";
        } else {
          status = "ignored";
          error = "Order is missing its invoice reference.";
        }
      } else if (type === "payment.failed" && order.status !== "paid") {
        await ctx.runMutation(internal.paymentInternal.markOrderFailed, {
          orderId: order._id,
          reason:
            entity.error_description?.slice(0, 180) ??
            "Provider reported failure.",
        });
        status = "processed";
      }
    } catch (caught) {
      status = "failed";
      error =
        caught && typeof caught === "object" && "data" in caught
          ? String(
              (caught as { data?: { message?: unknown } }).data?.message ??
                "Webhook processing failed.",
            )
          : "Webhook processing failed.";
    }

    const recorded = await ctx.runMutation(
      internal.paymentInternal.recordGatewayWebhookEvent,
      {
        scope: config.scope as "platform" | "school",
        scopeKey: args.scopeKey,
        eventId,
        type,
        status,
        signatureValidated: true,
        payloadHash,
        ...(entity.order_id ? { orderId: entity.order_id } : {}),
        ...(typeof entity.amount === "number"
          ? { amountMinor: entity.amount }
          : {}),
        ...(error ? { error } : {}),
      },
    );

    return {
      httpStatus: status === "failed" ? 500 : 200,
      body: {
        ok: status !== "failed",
        status,
        ...(recorded.duplicate ? { duplicate: true } : {}),
      },
    };
  },
});

/* -------------------------------------------------------------------------- */
/* HTTP wrappers                                                               */
/* -------------------------------------------------------------------------- */

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

async function dispatch(
  ctx: Parameters<Parameters<typeof httpAction>[0]>[0],
  request: Request,
  scopeKey: string,
): Promise<Response> {
  const rawBody = await request.text();
  const result = await ctx.runAction(internal.paymentWebhooks.processWebhook, {
    scopeKey,
    rawBody,
    signature: request.headers.get("x-razorpay-signature") ?? "",
    ...(request.headers.get("x-razorpay-event-id")
      ? { eventId: request.headers.get("x-razorpay-event-id") as string }
      : {}),
  });
  return json(result.body, result.httpStatus);
}

export const platformWebhook = httpAction(async (ctx, request) => {
  return await dispatch(ctx, request, "platform");
});

export const schoolWebhook = httpAction(async (ctx, request) => {
  const url = new URL(request.url);
  const prefix = "/payments/webhook/school/";
  const schoolId = url.pathname.startsWith(prefix)
    ? url.pathname.slice(prefix.length).split("/")[0]
    : "";
  if (!schoolId || schoolId.length < 8) {
    return json({ error: "unknown_school" }, 404);
  }
  return await dispatch(ctx, request, `school:${schoolId}`);
});
