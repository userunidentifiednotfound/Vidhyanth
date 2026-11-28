import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useAction } from "convex/react";
import { useState } from "react";
import { toast } from "sonner";

interface RazorpaySuccess {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
}

interface RazorpayOptions {
  key: string;
  order_id: string;
  amount: number;
  currency: string;
  name: string;
  description?: string;
  handler: (response: RazorpaySuccess) => void;
  modal?: { ondismiss?: () => void };
  theme?: { color?: string };
}

declare global {
  interface Window {
    Razorpay?: new (options: RazorpayOptions) => { open: () => void };
  }
}

let checkoutLoader: Promise<void> | null = null;

/** Razorpay Checkout is loaded on demand — never bundled. */
function loadCheckout(): Promise<void> {
  if (typeof window === "undefined") return Promise.reject(new Error("no window"));
  if (window.Razorpay) return Promise.resolve();
  if (!checkoutLoader) {
    checkoutLoader = new Promise<void>((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "https://checkout.razorpay.com/v1/checkout.js";
      script.async = true;
      script.onload = () => resolve();
      script.onerror = () => {
        checkoutLoader = null;
        reject(new Error("Could not load the payment window."));
      };
      document.body.appendChild(script);
    });
  }
  return checkoutLoader;
}

function readableError(error: unknown, fallback: string): string {
  if (error && typeof error === "object" && "data" in error) {
    const data = (error as { data?: { message?: unknown } }).data;
    if (data && typeof data.message === "string") return data.message;
  }
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}

type Props = {
  kind: "school" | "platform";
  organizationId: Id<"organizations">;
  schoolId?: Id<"schools">;
  invoiceId?: Id<"invoices">;
  subscriptionInvoiceId?: Id<"subscriptionInvoices">;
  amountMinor: number;
  currency: string;
  payeeName: string;
  brandColor?: string;
  label?: string;
  onPaid?: () => void;
};

/**
 * Starts a backend-created payment order and opens Razorpay Checkout.
 * The amount shown here is only display: the backend order carries the
 * authoritative invoice amount, and payment success is confirmed server-side by
 * signature verification plus a provider fetch before anything is recorded.
 */
export default function PayNowButton({
  kind,
  organizationId,
  schoolId,
  invoiceId,
  subscriptionInvoiceId,
  amountMinor,
  currency,
  payeeName,
  brandColor,
  label = "Pay now",
  onPaid,
}: Props) {
  const createSchoolOrder = useAction(api.paymentActions.createSchoolPaymentOrder);
  const verifySchoolPayment = useAction(api.paymentActions.verifySchoolPayment);
  const createPlatformOrder = useAction(
    api.paymentActions.createSubscriptionPaymentOrder,
  );
  const verifyPlatformPayment = useAction(
    api.paymentActions.verifySubscriptionPayment,
  );
  const [busy, setBusy] = useState(false);

  async function start() {
    if (busy) return;
    setBusy(true);
    try {
      await loadCheckout();
      const idempotencyKey = crypto.randomUUID();

      if (kind === "school") {
        if (!schoolId || !invoiceId) throw new Error("Missing invoice reference.");
        const order = await createSchoolOrder({
          organizationId,
          schoolId,
          invoiceId,
          idempotencyKey,
        });
        const checkout = new window.Razorpay!({
          key: order.keyId,
          order_id: order.orderId,
          amount: order.amountMinor,
          currency: order.currency,
          name: payeeName,
          description: "School fee payment",
          theme: brandColor ? { color: brandColor } : undefined,
          handler: (response) => {
            void (async () => {
              try {
                const result = await verifySchoolPayment({
                  paymentOrderId: order.paymentOrderId,
                  providerPaymentId: response.razorpay_payment_id,
                  signature: response.razorpay_signature,
                });
                toast.success(
                  result.receiptNumber
                    ? `Payment received. Receipt ${result.receiptNumber}.`
                    : "Payment already recorded.",
                );
                onPaid?.();
              } catch (error) {
                toast.error(
                  readableError(
                    error,
                    "Payment could not be confirmed. The school can verify it from Razorpay.",
                  ),
                );
              }
            })();
          },
          modal: {
            ondismiss: () => toast.message("Payment cancelled. Nothing was charged."),
          },
        });
        checkout.open();
        return;
      }

      if (!subscriptionInvoiceId) throw new Error("Missing invoice reference.");
      const order = await createPlatformOrder({
        organizationId,
        invoiceId: subscriptionInvoiceId,
        idempotencyKey,
      });
      const checkout = new window.Razorpay!({
        key: order.keyId,
        order_id: order.orderId,
        amount: order.amountMinor,
        currency: order.currency,
        name: "Vidhyanth",
        description: "Subscription payment",
        theme: brandColor ? { color: brandColor } : undefined,
        handler: (response) => {
          void (async () => {
            try {
              const result = await verifyPlatformPayment({
                paymentOrderId: order.paymentOrderId,
                providerPaymentId: response.razorpay_payment_id,
                signature: response.razorpay_signature,
              });
              toast.success(
                result.invoiceStatus === "paid"
                  ? "Subscription payment received. Invoice marked paid."
                  : "Payment received. Your invoice has been updated.",
              );
              onPaid?.();
            } catch (error) {
              toast.error(
                readableError(
                  error,
                  "Payment could not be confirmed. Contact Vidhyanth support.",
                ),
              );
            }
          })();
        },
        modal: {
          ondismiss: () => toast.message("Payment cancelled. Nothing was charged."),
        },
      });
      checkout.open();
    } catch (error) {
      toast.error(readableError(error, "Online payment is unavailable right now."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <button
      type="button"
      className="btn btn--primary btn--sm"
      onClick={start}
      disabled={busy || amountMinor <= 0}
      aria-busy={busy}
    >
      {busy ? "Opening…" : label}
    </button>
  );
}
