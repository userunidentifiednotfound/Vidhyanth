import type { Id } from "@/convex/_generated/dataModel";
import { useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";

/** Formats integer minor units (paise) as a rupee/currency amount. */
export function formatMinor(
  value: number | null | undefined,
  currency = "INR",
): string {
  if (value === null || value === undefined) return "—";
  const major = value / 100;
  try {
    return new Intl.NumberFormat("en-IN", {
      style: "currency",
      currency,
      minimumFractionDigits: 2,
    }).format(major);
  } catch {
    return `${currency} ${major.toFixed(2)}`;
  }
}

/** Parses a major-unit input (e.g. "1500.50") into integer minor units. */
export function parseMinor(input: string): number | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) return null;
  const [whole, fraction = ""] = trimmed.split(".");
  const minor = Number(whole) * 100 + Number((fraction + "00").slice(0, 2));
  return Number.isSafeInteger(minor) ? minor : null;
}

export const INVOICE_STATUS_LABELS: Record<string, string> = {
  draft: "Draft",
  issued: "Issued",
  partially_paid: "Partly paid",
  paid: "Paid",
  cancelled: "Cancelled",
};

export const PAYMENT_METHOD_LABELS: Record<string, string> = {
  cash: "Cash",
  bank_transfer: "Bank transfer",
  cheque: "Cheque",
  card: "Card",
  upi: "UPI",
  other: "Other",
};

export function useCurrency(organizationId: Id<"organizations"> | null, schoolId: Id<"schools"> | null): string {
  const settings = useQuery(
    api.finance.financeSettings,
    organizationId && schoolId ? { organizationId, schoolId } : "skip",
  );
  return settings?.currency ?? "INR";
}
