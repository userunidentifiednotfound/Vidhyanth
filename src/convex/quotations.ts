/**
 * Phase 16 — custom quotation workflow.
 *
 * A school requests negotiated commercial terms; Vidhyanth platform finance
 * reviews the request, issues versioned quotations, the school accepts one, and
 * an accepted quotation is converted into an immutable SaaS invoice
 * (`subscriptionInvoices`, the same ledger Phase 12 already bills from).
 *
 * Rules enforced here:
 *   - the requesting organization always comes from the caller's membership,
 *     never from a client-supplied id;
 *   - a quotation version is immutable once it leaves `draft` — changes create
 *     a new version, so historical commercial terms never silently change;
 *   - all money is integer minor units and totals are recomputed server-side;
 *   - conversion is idempotent: one invoice per quotation version.
 */
import { v } from "convex/values";
import { Doc, Id } from "./_generated/dataModel";
import { mutation, query } from "./_generated/server";
import { writeAudit } from "./lib/audit";
import { requirePermission } from "./lib/authz";
import { appError } from "./lib/errors";
import { requirePlatform } from "./platform";
import {
  optionalEmail,
  optionalPhone,
  optionalText,
  text,
} from "./lib/school";
import { nextInvoiceNumber } from "./billing";

const MAX_MINOR = 100_000_000_00;
const STATUSES = [
  "submitted",
  "under_review",
  "information_required",
  "approved",
  "rejected",
  "converted",
  "expired",
] as const;
const TERMINAL = ["converted", "rejected", "expired"] as const;

function minor(value: number, label: string, allowZero = true): number {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw appError("VALIDATION", `${label} must be a whole number of minor units.`);
  }
  if (value > MAX_MINOR) {
    throw appError("VALIDATION", `${label} is above the supported range.`);
  }
  if (!allowZero && value === 0) {
    throw appError("VALIDATION", `${label} must be greater than zero.`);
  }
  return value;
}

function dayValue(value: number, label: string): number {
  if (!Number.isFinite(value) || value <= 0) {
    throw appError("VALIDATION", `${label} is required.`);
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw appError("VALIDATION", `${label} is not a valid date.`);
  }
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

interface QuotationTerms {
  subscriptionAmountMinor: number;
  oneTimeAmountMinor: number;
  recurringAmountMinor: number;
  discountMinor: number;
  taxRateBp?: number;
}

export function quotationTotals(terms: QuotationTerms): {
  subtotalMinor: number;
  taxMinor: number;
  totalMinor: number;
} {
  const gross =
    terms.subscriptionAmountMinor +
    terms.oneTimeAmountMinor +
    terms.recurringAmountMinor;
  const subtotalMinor = Math.max(0, gross - terms.discountMinor);
  const rate = terms.taxRateBp ?? 0;
  if (rate < 0 || rate > 10_000) {
    throw appError("VALIDATION", "The tax rate must be between 0% and 100%.");
  }
  // Basis points, integer maths only — never floats on money.
  const taxMinor = Number.isFinite(rate)
    ? Math.floor((subtotalMinor * rate) / 10_000)
    : 0;
  return { subtotalMinor, taxMinor, totalMinor: subtotalMinor + taxMinor };
}

/* -------------------------------------------------------------------------- */
/* School side                                                                 */
/* -------------------------------------------------------------------------- */

export const submitQuotationRequest = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.optional(v.id("schools")),
    contactName: v.string(),
    contactEmail: v.string(),
    contactPhone: v.string(),
    serviceInterest: v.string(),
    studentCount: v.number(),
    staffCount: v.number(),
    branchCount: v.number(),
    billingPeriod: v.string(),
    modules: v.array(v.string()),
    specialRequirements: v.string(),
    expectedBudgetMinor: v.optional(v.number()),
    supportingInfo: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    // Organization identity comes from the membership, not the client id.
    const access = await requirePermission(ctx, {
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
    if (args.schoolId) {
      const school = await ctx.db.get(args.schoolId);
      if (!school || school.organizationId !== organization._id) {
        throw appError("NOT_FOUND", "That school is not available.");
      }
    }

    const contactName = text(args.contactName, "Contact name", 2, 80);
    const contactEmail = (optionalEmail(args.contactEmail, "Contact email") ??
      "") as string;
    if (!contactEmail) {
      throw appError("VALIDATION", "A contact email is required.");
    }
    const contactPhone = optionalPhone(args.contactPhone, "Contact phone") ?? "";
    if (!contactPhone) {
      throw appError("VALIDATION", "A contact phone number is required.");
    }
    const serviceInterest = text(args.serviceInterest, "Plan or service", 2, 120);
    const specialRequirements = text(
      args.specialRequirements,
      "Special requirements",
      2,
      2000,
    );
    const billingPeriod = text(args.billingPeriod, "Billing period", 2, 40);
    const modules = args.modules
      .map((entry) => entry.trim())
      .filter(Boolean)
      .slice(0, 40);
    const expectedBudgetMinor =
      args.expectedBudgetMinor === undefined
        ? undefined
        : minor(args.expectedBudgetMinor, "Expected budget");
    const supportingInfo = optionalText(args.supportingInfo, "Supporting info", 2000);

    const counts = {
      studentCount: Math.max(0, Math.trunc(args.studentCount) || 0),
      staffCount: Math.max(0, Math.trunc(args.staffCount) || 0),
      branchCount: Math.max(1, Math.trunc(args.branchCount) || 1),
    };

    const now = Date.now();
    const requestId = await ctx.db.insert("quotationRequests", {
      organizationId: organization._id,
      ...(args.schoolId ? { schoolId: args.schoolId } : {}),
      requestedByUserId: access.userId,
      contactName,
      contactEmail,
      contactPhone,
      serviceInterest,
      ...counts,
      billingPeriod,
      modules,
      specialRequirements,
      ...(expectedBudgetMinor === undefined ? {} : { expectedBudgetMinor }),
      ...(supportingInfo ? { supportingInfo } : {}),
      status: "submitted",
      createdAt: now,
      updatedAt: now,
    });

    await writeAudit(ctx, {
      actorUserId: access.userId,
      actorEmail: access.user.email,
      organizationId: organization._id,
      action: "billing.quotation.requested",
      resourceType: "quotationRequest",
      resourceId: requestId,
      metadata: {
        serviceInterest,
        billingPeriod,
        ...counts,
        expectedBudgetMinor: expectedBudgetMinor ?? null,
      },
    });

    return { requestId, status: "submitted" as const };
  },
});

export const myQuotationRequests = query({
  args: { organizationId: v.id("organizations") },
  handler: async (ctx, args) => {
    await requirePermission(ctx, {
      organizationId: args.organizationId,
      permission: "billing.read",
    });
    const requests = await ctx.db
      .query("quotationRequests")
      .withIndex("by_organization", (q) =>
        q.eq("organizationId", args.organizationId),
      )
      .collect();
    const rows = [];
    for (const request of requests.sort((a, b) => b.createdAt - a.createdAt)) {
      const versions = await ctx.db
        .query("quotationVersions")
        .withIndex("by_request", (q) => q.eq("quotationRequestId", request._id))
        .collect();
      rows.push({
        id: request._id,
        status: request.status,
        serviceInterest: request.serviceInterest,
        billingPeriod: request.billingPeriod,
        createdAt: request.createdAt,
        decisionReason: request.decisionReason ?? null,
        latestVersion: versions
          .filter((version) => version.status !== "draft")
          .sort((a, b) => b.version - a.version)[0]
          ? {
              id: versions
                .filter((version) => version.status !== "draft")
                .sort((a, b) => b.version - a.version)[0]!._id,
              version: versions
                .filter((version) => version.status !== "draft")
                .sort((a, b) => b.version - a.version)[0]!.version,
              status: versions
                .filter((version) => version.status !== "draft")
                .sort((a, b) => b.version - a.version)[0]!.status,
              currency: versions
                .filter((version) => version.status !== "draft")
                .sort((a, b) => b.version - a.version)[0]!.currency,
              totalMinor: versions
                .filter((version) => version.status !== "draft")
                .sort((a, b) => b.version - a.version)[0]!.totalMinor,
              validUntil: versions
                .filter((version) => version.status !== "draft")
                .sort((a, b) => b.version - a.version)[0]!.validUntil,
              invoiceId: versions
                .filter((version) => version.status !== "draft")
                .sort((a, b) => b.version - a.version)[0]!.invoiceId ?? null,
            }
          : null,
      });
    }
    return rows;
  },
});

/** School accepts or rejects an issued quotation. */
export const respondToQuotation = mutation({
  args: {
    organizationId: v.id("organizations"),
    versionId: v.id("quotationVersions"),
    accept: v.boolean(),
    note: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const access = await requirePermission(ctx, {
      organizationId: args.organizationId,
      permission: "billing.manage",
    });
    const version = await ctx.db.get(args.versionId);
    if (!version || version.organizationId !== args.organizationId) {
      throw appError("NOT_FOUND", "That quotation is not available.");
    }
    if (version.status !== "sent") {
      throw appError("CONFLICT", "Only a sent quotation can be answered.");
    }
    if (version.validUntil < Date.now()) {
      await ctx.db.patch(version._id, {
        status: "expired",
        updatedAt: Date.now(),
      });
      throw appError("CONFLICT", "This quotation has expired.");
    }
    const note = optionalText(args.note, "Note", 500);
    const now = Date.now();
    await ctx.db.patch(version._id, {
      status: args.accept ? "accepted" : "rejected",
      ...(args.accept ? { acceptedAt: now } : { rejectedAt: now }),
      updatedAt: now,
    });
    const request = await ctx.db.get(version.quotationRequestId);
    if (request) {
      await ctx.db.patch(request._id, {
        status: args.accept ? "approved" : "rejected",
        decidedAt: now,
        ...(note ? { decisionReason: note } : {}),
        updatedAt: now,
      });
    }
    await writeAudit(ctx, {
      actorUserId: access.userId,
      actorEmail: access.user.email,
      organizationId: args.organizationId,
      action: args.accept
        ? "billing.quotation.accepted"
        : "billing.quotation.rejected_by_school",
      resourceType: "quotationVersion",
      resourceId: version._id,
      metadata: { version: version.version, totalMinor: version.totalMinor },
    });
    return { ok: true };
  },
});

/* -------------------------------------------------------------------------- */
/* Platform side                                                               */
/* -------------------------------------------------------------------------- */

export const quotationRequestsList = query({
  args: {
    status: v.optional(v.string()),
    organizationId: v.optional(v.id("organizations")),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await requirePlatform(ctx, "platform.quotation.manage");
    const status = optionalText(args.status, "Status", 20);
    const limit = Math.min(200, Math.max(1, Math.trunc(args.limit ?? 100) || 100));
    let rows = await ctx.db.query("quotationRequests").collect();
    if (status) rows = rows.filter((row) => row.status === status);
    if (args.organizationId) {
      rows = rows.filter((row) => row.organizationId === args.organizationId);
    }
    rows.sort((a, b) => b.createdAt - a.createdAt);
    const organizations = new Map<Id<"organizations">, string>();
    const items = [];
    for (const row of rows.slice(0, limit)) {
      if (!organizations.has(row.organizationId)) {
        const organization = await ctx.db.get(row.organizationId);
        organizations.set(row.organizationId, organization?.name ?? "Organization");
      }
      const versions = await ctx.db
        .query("quotationVersions")
        .withIndex("by_request", (q) => q.eq("quotationRequestId", row._id))
        .collect();
      items.push({
        id: row._id,
        organizationId: row.organizationId,
        organizationName: organizations.get(row.organizationId) ?? "",
        contactName: row.contactName,
        contactEmail: row.contactEmail,
        serviceInterest: row.serviceInterest,
        billingPeriod: row.billingPeriod,
        studentCount: row.studentCount,
        status: row.status,
        createdAt: row.createdAt,
        versionCount: versions.length,
        latestVersion: versions.sort((a, b) => b.version - a.version)[0]
          ? {
              status: versions.sort((a, b) => b.version - a.version)[0]!.status,
              totalMinor: versions.sort((a, b) => b.version - a.version)[0]!
                .totalMinor,
              currency: versions.sort((a, b) => b.version - a.version)[0]!
                .currency,
            }
          : null,
      });
    }
    return {
      items,
      total: rows.length,
      statusCounts: STATUSES.reduce<Record<string, number>>((acc, key) => {
        acc[key] = rows.filter((row) => row.status === key).length;
        return acc;
      }, {}),
    };
  },
});

export const quotationDetail = query({
  args: { requestId: v.id("quotationRequests") },
  handler: async (ctx, args) => {
    const request = await ctx.db.get(args.requestId);
    if (!request) {
      throw appError("NOT_FOUND", "That request is not available.");
    }
    // Visible to platform finance, or to the requesting organization's billing
    // administrators (they read their own request only).
    let platform = false;
    try {
      await requirePlatform(ctx, "platform.quotation.manage");
      platform = true;
    } catch {
      platform = false;
    }
    if (!platform) {
      await requirePermission(ctx, {
        organizationId: request.organizationId,
        permission: "billing.read",
      });
    }
    const organization = await ctx.db.get(request.organizationId);
    const school = request.schoolId ? await ctx.db.get(request.schoolId) : null;
    const versions = await ctx.db
      .query("quotationVersions")
      .withIndex("by_request", (q) => q.eq("quotationRequestId", request._id))
      .collect();
    return {
      request: {
        id: request._id,
        organizationId: request.organizationId,
        organizationName: organization?.name ?? "Organization",
        schoolName: school?.name ?? null,
        status: request.status,
        contactName: request.contactName,
        contactEmail: request.contactEmail,
        contactPhone: request.contactPhone,
        serviceInterest: request.serviceInterest,
        studentCount: request.studentCount,
        staffCount: request.staffCount,
        branchCount: request.branchCount,
        billingPeriod: request.billingPeriod,
        modules: request.modules,
        specialRequirements: request.specialRequirements,
        expectedBudgetMinor: request.expectedBudgetMinor ?? null,
        supportingInfo: request.supportingInfo ?? null,
        internalNotes: platform ? (request.internalNotes ?? null) : null,
        decisionReason: request.decisionReason ?? null,
        createdAt: request.createdAt,
        decidedAt: request.decidedAt ?? null,
      },
      versions: versions
        .sort((a, b) => b.version - a.version)
        .filter((version) => platform || version.status !== "draft")
        .map((version) => ({
          id: version._id,
          version: version.version,
          status: version.status,
          currency: version.currency,
          interval: version.interval,
          subscriptionAmountMinor: version.subscriptionAmountMinor,
          oneTimeAmountMinor: version.oneTimeAmountMinor,
          recurringAmountMinor: version.recurringAmountMinor,
          discountMinor: version.discountMinor,
          taxRateBp: version.taxRateBp ?? null,
          taxMinor: version.taxMinor,
          totalMinor: version.totalMinor,
          startDate: version.startDate ?? null,
          endDate: version.endDate ?? null,
          validUntil: version.validUntil,
          paymentTerms: version.paymentTerms,
          includedModules: version.includedModules,
          usageLimits: version.usageLimits ?? null,
          additionalServices: version.additionalServices ?? null,
          notes: version.notes ?? null,
          invoiceId: version.invoiceId ?? null,
          sentAt: version.sentAt ?? null,
          acceptedAt: version.acceptedAt ?? null,
          createdAt: version.createdAt,
        })),
    };
  },
});

export const reviewQuotationRequest = mutation({
  args: {
    requestId: v.id("quotationRequests"),
    status: v.union(
      v.literal("under_review"),
      v.literal("information_required"),
      v.literal("rejected"),
    ),
    internalNotes: v.optional(v.string()),
    reason: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const platform = await requirePlatform(ctx, "platform.quotation.manage");
    const request = await ctx.db.get(args.requestId);
    if (!request) {
      throw appError("NOT_FOUND", "That request is not available.");
    }
    if ((TERMINAL as readonly string[]).includes(request.status)) {
      throw appError("CONFLICT", "This request is already closed.");
    }
    const now = Date.now();
    const internalNotes = optionalText(args.internalNotes, "Internal notes", 2000);
    const reason = optionalText(args.reason, "Reason", 500);
    await ctx.db.patch(request._id, {
      status: args.status,
      ...(internalNotes ? { internalNotes } : {}),
      ...(args.status === "rejected" ? { decidedAt: now } : {}),
      ...(reason ? { decisionReason: reason } : {}),
      updatedAt: now,
    });
    await writeAudit(ctx, {
      actorUserId: platform.access.userId,
      actorEmail: platform.access.user.email,
      organizationId: request.organizationId,
      action: "billing.quotation.reviewed",
      resourceType: "quotationRequest",
      resourceId: request._id,
      metadata: { status: args.status },
    });
    return { ok: true, status: args.status };
  },
});

/** Creates a new draft version, or replaces the current draft in place. */
export const saveQuotationDraft = mutation({
  args: {
    requestId: v.id("quotationRequests"),
    versionId: v.optional(v.id("quotationVersions")),
    currency: v.string(),
    interval: v.union(
      v.literal("monthly"),
      v.literal("yearly"),
      v.literal("one_time"),
    ),
    subscriptionAmountMinor: v.number(),
    oneTimeAmountMinor: v.number(),
    recurringAmountMinor: v.number(),
    discountMinor: v.number(),
    taxRateBp: v.optional(v.number()),
    startDate: v.optional(v.number()),
    endDate: v.optional(v.number()),
    validUntil: v.number(),
    paymentTerms: v.string(),
    includedModules: v.array(v.string()),
    usageLimits: v.optional(v.string()),
    additionalServices: v.optional(v.string()),
    notes: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const platform = await requirePlatform(ctx, "platform.quotation.manage");
    const request = await ctx.db.get(args.requestId);
    if (!request) {
      throw appError("NOT_FOUND", "That request is not available.");
    }
    if (request.status === "converted" || request.status === "expired") {
      throw appError("CONFLICT", "This request can no longer be quoted.");
    }
    const terms = {
      subscriptionAmountMinor: minor(args.subscriptionAmountMinor, "Subscription amount"),
      oneTimeAmountMinor: minor(args.oneTimeAmountMinor, "One-time amount"),
      recurringAmountMinor: minor(args.recurringAmountMinor, "Recurring amount"),
      discountMinor: minor(args.discountMinor, "Discount"),
      taxRateBp: args.taxRateBp,
    };
    const totals = quotationTotals(terms);
    const currency = text(args.currency, "Currency", 3, 3).toUpperCase();
    const validUntil = dayValue(args.validUntil, "Validity date");
    if (validUntil < Date.now()) {
      throw appError("VALIDATION", "The validity date must be in the future.");
    }
    const paymentTerms = text(args.paymentTerms, "Payment terms", 2, 200);
    const includedModules = args.includedModules
      .map((entry) => entry.trim())
      .filter(Boolean)
      .slice(0, 60);
    const usageLimits = optionalText(args.usageLimits, "Usage limits", 500);
    const additionalServices = optionalText(
      args.additionalServices,
      "Additional services",
      1000,
    );
    const notes = optionalText(args.notes, "Notes", 1000);
    const startDate =
      args.startDate === undefined ? undefined : dayValue(args.startDate, "Start date");
    const endDate =
      args.endDate === undefined ? undefined : dayValue(args.endDate, "End date");
    if (startDate !== undefined && endDate !== undefined && endDate <= startDate) {
      throw appError("VALIDATION", "The end date must be after the start date.");
    }

    const now = Date.now();
    const fields = {
      currency,
      interval: args.interval,
      ...terms,
      taxMinor: totals.taxMinor,
      totalMinor: totals.totalMinor,
      ...(startDate === undefined ? {} : { startDate }),
      ...(endDate === undefined ? {} : { endDate }),
      validUntil,
      paymentTerms,
      includedModules,
      ...(usageLimits ? { usageLimits } : {}),
      ...(additionalServices ? { additionalServices } : {}),
      ...(notes ? { notes } : {}),
      updatedAt: now,
    };

    if (args.versionId) {
      const version = await ctx.db.get(args.versionId);
      if (
        !version ||
        version.quotationRequestId !== request._id ||
        version.organizationId !== request.organizationId
      ) {
        throw appError("NOT_FOUND", "That quotation version is not available.");
      }
      if (version.status !== "draft") {
        throw appError(
          "CONFLICT",
          "This quotation has been issued. Create a new version instead of editing it.",
        );
      }
      await ctx.db.patch(version._id, fields);
      return { versionId: version._id, version: version.version, totals };
    }

    const existing = await ctx.db
      .query("quotationVersions")
      .withIndex("by_request", (q) => q.eq("quotationRequestId", request._id))
      .collect();
    const nextVersion =
      existing.reduce((max, row) => Math.max(max, row.version), 0) + 1;
    const versionId = await ctx.db.insert("quotationVersions", {
      quotationRequestId: request._id,
      organizationId: request.organizationId,
      version: nextVersion,
      status: "draft",
      ...fields,
      createdByUserId: platform.access.userId,
      createdAt: now,
    });
    if (request.status === "submitted" || request.status === "information_required") {
      await ctx.db.patch(request._id, {
        status: "under_review",
        updatedAt: now,
      });
    }
    await writeAudit(ctx, {
      actorUserId: platform.access.userId,
      actorEmail: platform.access.user.email,
      organizationId: request.organizationId,
      action: "billing.quotation.drafted",
      resourceType: "quotationVersion",
      resourceId: versionId,
      metadata: { version: nextVersion, totalMinor: totals.totalMinor, currency },
    });
    return { versionId, version: nextVersion, totals };
  },
});

/** Issues a draft to the organization. The version is immutable afterwards. */
export const sendQuotationVersion = mutation({
  args: { versionId: v.id("quotationVersions") },
  handler: async (ctx, args) => {
    const platform = await requirePlatform(ctx, "platform.quotation.manage");
    const version = await ctx.db.get(args.versionId);
    if (!version) {
      throw appError("NOT_FOUND", "That quotation is not available.");
    }
    if (version.status !== "draft") {
      throw appError("CONFLICT", "Only a draft quotation can be sent.");
    }
    if (version.validUntil < Date.now()) {
      throw appError("VALIDATION", "The validity date has already passed.");
    }
    const now = Date.now();
    await ctx.db.patch(version._id, {
      status: "sent",
      sentAt: now,
      updatedAt: now,
    });
    await writeAudit(ctx, {
      actorUserId: platform.access.userId,
      actorEmail: platform.access.user.email,
      organizationId: version.organizationId,
      action: "billing.quotation.sent",
      resourceType: "quotationVersion",
      resourceId: version._id,
      metadata: {
        version: version.version,
        totalMinor: version.totalMinor,
        currency: version.currency,
      },
    });
    return { ok: true };
  },
});

/**
 * Converts an accepted quotation into an immutable SaaS invoice.
 * Idempotent: a version can produce exactly one invoice.
 */
export const convertQuotationToInvoice = mutation({
  args: {
    versionId: v.id("quotationVersions"),
    dueInDays: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const platform = await requirePlatform(ctx, "platform.quotation.manage");
    const version = await ctx.db.get(args.versionId);
    if (!version) {
      throw appError("NOT_FOUND", "That quotation is not available.");
    }
    if (version.status === "converted" && version.invoiceId) {
      return { invoiceId: version.invoiceId, duplicate: true as const };
    }
    if (version.status !== "accepted") {
      throw appError(
        "CONFLICT",
        "Only a quotation the organization has accepted can be invoiced.",
      );
    }
    if (version.validUntil < Date.now()) {
      throw appError("CONFLICT", "This quotation has expired.");
    }

    const subscription = await ctx.db
      .query("subscriptions")
      .withIndex("by_organization", (q) =>
        q.eq("organizationId", version.organizationId),
      )
      .first();
    if (!subscription) {
      throw appError(
        "VALIDATION",
        "The organization has no subscription record. Assign a plan first, then convert the quotation.",
      );
    }

    const request = await ctx.db.get(version.quotationRequestId);
    const now = Date.now();
    const dueInDays = Math.min(
      180,
      Math.max(0, Math.trunc(args.dueInDays ?? 14) || 0),
    );
    const lines: { name: string; code: string; amountMinor: number }[] = [];
    if (version.subscriptionAmountMinor > 0) {
      lines.push({
        name: `${request?.serviceInterest ?? "Custom plan"} — subscription`,
        code: "subscription",
        amountMinor: version.subscriptionAmountMinor,
      });
    }
    if (version.oneTimeAmountMinor > 0) {
      lines.push({
        name: "One-time onboarding / setup",
        code: "one_time",
        amountMinor: version.oneTimeAmountMinor,
      });
    }
    if (version.recurringAmountMinor > 0) {
      lines.push({
        name: version.additionalServices ?? "Recurring services",
        code: "recurring",
        amountMinor: version.recurringAmountMinor,
      });
    }
    if (version.discountMinor > 0) {
      lines.push({
        name: "Negotiated discount",
        code: "discount",
        amountMinor: -version.discountMinor,
      });
    }
    if (lines.length === 0) {
      throw appError("VALIDATION", "This quotation has no payable lines.");
    }

    const number = await nextInvoiceNumber(ctx);
    const invoiceId = await ctx.db.insert("subscriptionInvoices", {
      organizationId: version.organizationId,
      subscriptionId: subscription._id,
      idempotencyKey: `quotation:${version._id}`,
      number,
      planCode: (request?.serviceInterest ?? "QUOTATION").slice(0, 40),
      planName: `Custom quotation v${version.version}`,
      billingInterval: version.interval === "yearly" ? "yearly" : "monthly",
      currency: version.currency,
      periodStart: version.startDate ?? now,
      periodEnd: version.endDate ?? version.validUntil,
      lines,
      subtotalMinor: version.subscriptionAmountMinor +
        version.oneTimeAmountMinor +
        version.recurringAmountMinor -
        version.discountMinor,
      ...(version.taxRateBp === undefined ? {} : { taxRateBp: version.taxRateBp }),
      taxMinor: version.taxMinor,
      totalMinor: version.totalMinor,
      paidMinor: 0,
      currencyMinorUnit: 2,
      dueDate: now + dueInDays * 24 * 60 * 60 * 1000,
      status: "issued",
      quotationVersionId: version._id,
      issuedAt: now,
      createdByUserId: platform.access.userId,
      createdAt: now,
      updatedAt: now,
    });

    await ctx.db.patch(version._id, {
      status: "converted",
      invoiceId,
      updatedAt: now,
    });
    if (request) {
      await ctx.db.patch(request._id, {
        status: "converted",
        decidedAt: now,
        updatedAt: now,
      });
    }

    await writeAudit(ctx, {
      actorUserId: platform.access.userId,
      actorEmail: platform.access.user.email,
      organizationId: version.organizationId,
      action: "billing.quotation.converted_to_invoice",
      resourceType: "subscriptionInvoice",
      resourceId: invoiceId,
      metadata: {
        quotationVersion: version.version,
        number,
        totalMinor: version.totalMinor,
        currency: version.currency,
      },
    });
    return { invoiceId, number, duplicate: false as const };
  },
});
