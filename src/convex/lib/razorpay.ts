/**
 * Phase 16 — minimal Razorpay REST client.
 *
 * Only the three calls this product needs: verify credentials, create an
 * order, and fetch a payment. Every call uses the *tenant's own* credentials
 * resolved server-side; nothing here accepts a key from the browser.
 *
 * The API base can be overridden with `RAZORPAY_API_BASE_URL` so automated
 * tests can point at a local stub. Live base is https://api.razorpay.com.
 */
import { appError } from "./errors";

const DEFAULT_BASE = "https://api.razorpay.com";

export interface RazorpayOrder {
  id: string;
  amount: number;
  currency: string;
  status: string;
  receipt?: string;
}

export interface RazorpayPayment {
  id: string;
  order_id: string | null;
  amount: number;
  currency: string;
  status: string;
  method?: string;
  captured?: boolean;
  error_description?: string;
}

function baseUrl(): string {
  return (process.env["RAZORPAY_API_BASE_URL"] ?? DEFAULT_BASE).replace(/\/+$/, "");
}

function authHeader(keyId: string, keySecret: string): string {
  return `Basic ${btoa(`${keyId}:${keySecret}`)}`;
}

async function request<T>(
  credentials: { keyId: string; keySecret: string },
  path: string,
  init: { method: "GET" | "POST"; body?: unknown } = { method: "GET" },
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${baseUrl()}${path}`, {
      method: init.method,
      headers: {
        Authorization: authHeader(credentials.keyId, credentials.keySecret),
        "Content-Type": "application/json",
      },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    });
  } catch {
    throw appError(
      "PAYMENT_PROVIDER_UNREACHABLE",
      "The payment provider could not be reached. Try again in a moment.",
    );
  }
  if (!response.ok) {
    // Provider error bodies can contain card/bank fragments: never surface them.
    if (response.status === 401 || response.status === 403) {
      throw appError(
        "PAYMENT_PROVIDER_AUTH_FAILED",
        "The payment provider rejected these credentials. Check the Key ID and Key Secret.",
      );
    }
    throw appError(
      "PAYMENT_PROVIDER_ERROR",
      `The payment provider returned an error (HTTP ${response.status}).`,
    );
  }
  try {
    return (await response.json()) as T;
  } catch {
    throw appError(
      "PAYMENT_PROVIDER_ERROR",
      "The payment provider returned an invalid response.",
    );
  }
}

/** Cheap authenticated read used by "Test connection". */
export async function verifyRazorpayCredentials(credentials: {
  keyId: string;
  keySecret: string;
}): Promise<{ ok: true; message: string }> {
  await request<{ count?: number }>(
    credentials,
    "/v1/orders?count=1",
    { method: "GET" },
  );
  return {
    ok: true,
    message: "Razorpay accepted these credentials.",
  };
}

export async function createRazorpayOrder(
  credentials: { keyId: string; keySecret: string },
  input: {
    amountMinor: number;
    currency: string;
    receipt: string;
    notes: Record<string, string>;
  },
): Promise<RazorpayOrder> {
  const order = await request<RazorpayOrder>(credentials, "/v1/orders", {
    method: "POST",
    body: {
      amount: input.amountMinor,
      currency: input.currency,
      receipt: input.receipt,
      notes: input.notes,
      payment_capture: 1,
    },
  });
  if (!order?.id || typeof order.id !== "string") {
    throw appError(
      "PAYMENT_PROVIDER_ERROR",
      "The payment provider did not return an order id.",
    );
  }
  return order;
}

export async function fetchRazorpayPayment(
  credentials: { keyId: string; keySecret: string },
  paymentId: string,
): Promise<RazorpayPayment> {
  return await request<RazorpayPayment>(
    credentials,
    `/v1/payments/${encodeURIComponent(paymentId)}`,
    { method: "GET" },
  );
}
