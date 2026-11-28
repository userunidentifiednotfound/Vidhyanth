import { v } from "convex/values";
import { Doc, Id } from "./_generated/dataModel";
import {
  MutationCtx,
  internalMutation,
  mutation,
  query,
} from "./_generated/server";
import { writeAudit } from "./lib/audit";
import { appError, appFieldErrors } from "./lib/errors";
import { allocateSequence, requireStudent } from "./lib/students";
import {
  assertTenantWritable,
  auditSchool,
  oneOf,
  optionalText,
  paginate,
  schoolContext,
  text,
} from "./lib/school";
import { DbCtx } from "./lib/school";

/* -------------------------------------------------------------------------- */
/* Money and numbering                                                        */
/* -------------------------------------------------------------------------- */

/**
 * All money in this module is integer minor currency units (paise, cents).
 * Amounts are validated server-side; the browser never dictates balances.
 */
const MAX_AMOUNT_MINOR = 100_000_000_00; // 10 crore in minor units

function amountMinor(value: number, label: string, allowZero = false): number {
  if (!Number.isInteger(value)) {
    throw appError("VALIDATION", `${label} must be a whole number of minor units.`);
  }
  if (allowZero ? value < 0 : value <= 0) {
    throw appError(
      "VALIDATION",
      allowZero
        ? `${label} cannot be negative.`
        : `${label} must be greater than zero.`,
    );
  }
  if (value > MAX_AMOUNT_MINOR) {
    throw appError("VALIDATION", `${label} is above the supported range.`);
  }
  return value;
}

const PAYMENT_METHODS = [
  "cash",
  "bank_transfer",
  "cheque",
  "card",
  "upi",
  "other",
] as const;

const CONCESSION_TYPES = [
  "merit",
  "need_based",
  "sibling",
  "staff_child",
  "other",
] as const;

const RECORD_STATUSES = ["active", "inactive"] as const;

type FinanceSettingsDoc = Doc<"financeSettings">;

function defaultFinanceSettings(school: Doc<"schools">): Omit<
  FinanceSettingsDoc,
  "_id" | "_creationTime"
> {
  return {
    organizationId: school.organizationId,
    schoolId: school._id,
    currency: "INR",
    invoicePrefix: "INV",
    receiptPrefix: "RCP",
    lateFeeEnabled: false,
    lateFeeGraceDays: 7,
    lateFeeFlatMinor: 0,
    createdAt: 0,
    updatedAt: 0,
  };
}

/** Reads finance settings, creating the school default row inside mutations. */
export async function financeSettingsFor(
  ctx: DbCtx,
  school: Doc<"schools">,
): Promise<FinanceSettingsDoc> {
  const existing = await ctx.db
    .query("financeSettings")
    .withIndex("by_school", (q) => q.eq("schoolId", school._id))
    .unique();
  if (existing) return existing;
  // Queries are read-only: fall back to the defaults without inserting.
  if (typeof (ctx as MutationCtx).db.insert !== "function") {
    return defaultFinanceSettings(school) as FinanceSettingsDoc;
  }
  const now = Date.now();
  const id = await (ctx as MutationCtx).db.insert("financeSettings", {
    organizationId: school.organizationId,
    schoolId: school._id,
    currency: "INR",
    invoicePrefix: "INV",
    receiptPrefix: "RCP",
    lateFeeEnabled: false,
    lateFeeGraceDays: 7,
    lateFeeFlatMinor: 0,
    createdAt: now,
    updatedAt: now,
  });
  return (await ctx.db.get(id))!;
}

async function uniqueInvoiceNumber(
  ctx: MutationCtx,
  school: Doc<"schools">,
  prefix: string,
): Promise<string> {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const sequence = await allocateSequence(ctx, school, "finance:invoice");
    const candidate = `${prefix}-${String(sequence).padStart(6, "0")}`;
    const clash = await ctx.db
      .query("invoices")
      .withIndex("by_school_number", (q) =>
        q.eq("schoolId", school._id).eq("number", candidate),
      )
      .unique();
    if (!clash) return candidate;
  }
  throw appError("CONFLICT", "Could not allocate a unique invoice number.");
}

export async function uniqueReceiptNumber(
  ctx: MutationCtx,
  school: Doc<"schools">,
  prefix: string,
): Promise<string> {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const sequence = await allocateSequence(ctx, school, "finance:receipt");
    const candidate = `${prefix}-${String(sequence).padStart(6, "0")}`;
    const clash = await ctx.db
      .query("receipts")
      .withIndex("by_school_number", (q) =>
        q.eq("schoolId", school._id).eq("number", candidate),
      )
      .unique();
    if (!clash) return candidate;
  }
  throw appError("CONFLICT", "Could not allocate a unique receipt number.");
}

/* -------------------------------------------------------------------------- */
/* Shared helpers                                                             */
/* -------------------------------------------------------------------------- */

async function requireFeeComponent(
  ctx: DbCtx,
  school: Doc<"schools">,
  componentId: Id<"feeComponents">,
): Promise<Doc<"feeComponents">> {
  const row = await ctx.db.get(componentId);
  if (!row || row.schoolId !== school._id) {
    throw appError("NOT_FOUND", "That fee component is not available.");
  }
  return row;
}

async function requireFeeStructure(
  ctx: DbCtx,
  school: Doc<"schools">,
  structureId: Id<"feeStructures">,
): Promise<Doc<"feeStructures">> {
  const row = await ctx.db.get(structureId);
  if (!row || row.schoolId !== school._id) {
    throw appError("NOT_FOUND", "That fee structure is not available.");
  }
  return row;
}

async function requireInvoice(
  ctx: DbCtx,
  school: Doc<"schools">,
  invoiceId: Id<"invoices">,
): Promise<Doc<"invoices">> {
  const row = await ctx.db.get(invoiceId);
  if (!row || row.schoolId !== school._id) {
    throw appError("NOT_FOUND", "That invoice is not available.");
  }
  return row;
}

/** Recomputes paidMinor and status from recorded (non-reversed) payments. */
export async function settleInvoice(
  ctx: MutationCtx,
  invoice: Doc<"invoices">,
  now: number,
): Promise<Doc<"invoices">> {
  const payments = await ctx.db
    .query("payments")
    .withIndex("by_invoice", (q) => q.eq("invoiceId", invoice._id))
    .collect();
  const paid = payments
    .filter((payment) => payment.status === "recorded")
    .reduce((sum, payment) => sum + payment.amountMinor, 0);
  const outstanding = invoice.totalMinor - paid;
  let status: Doc<"invoices">["status"] = invoice.status;
  if (invoice.status !== "draft" && invoice.status !== "cancelled") {
    if (outstanding <= 0) {
      status = "paid";
    } else if (paid > 0) {
      status = "partially_paid";
    } else {
      status = "issued";
    }
  }
  await ctx.db.patch(invoice._id, { paidMinor: paid, status, updatedAt: now });
  return (await ctx.db.get(invoice._id))!;
}

/** Sum of approved refunds already granted against a payment. */
async function refundedMinorFor(
  ctx: DbCtx,
  paymentId: Id<"payments">,
): Promise<number> {
  const refunds = await ctx.db
    .query("refundRequests")
    .withIndex("by_payment", (q) => q.eq("paymentId", paymentId))
    .collect();
  return refunds
    .filter((row) => row.status === "approved")
    .reduce((sum, row) => sum + row.amountMinor, 0);
}

/* -------------------------------------------------------------------------- */
/* Settings                                                                   */
/* -------------------------------------------------------------------------- */

export const financeSettings = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "finance.read",
    );
    const settings = await financeSettingsFor(ctx, context.school);
    return {
      currency: settings.currency,
      invoicePrefix: settings.invoicePrefix,
      receiptPrefix: settings.receiptPrefix,
      lateFeeEnabled: settings.lateFeeEnabled,
      lateFeeGraceDays: settings.lateFeeGraceDays,
      lateFeeFlatMinor: settings.lateFeeFlatMinor,
      canManage: context.permissions.has("finance.settings.manage"),
    };
  },
});

export const updateFinanceSettings = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    currency: v.optional(v.string()),
    invoicePrefix: v.optional(v.string()),
    receiptPrefix: v.optional(v.string()),
    lateFeeEnabled: v.optional(v.boolean()),
    lateFeeGraceDays: v.optional(v.number()),
    lateFeeFlatMinor: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "finance.settings.manage",
    );
    assertTenantWritable(context.organization, context.school);
    const settings = await financeSettingsFor(ctx, context.school);

    const currency = args.currency
      ? text(args.currency, "Currency", 3, 8).toUpperCase()
      : settings.currency;
    const invoicePrefix = args.invoicePrefix
      ? text(args.invoicePrefix, "Invoice prefix", 1, 12)
      : settings.invoicePrefix;
    const receiptPrefix = args.receiptPrefix
      ? text(args.receiptPrefix, "Receipt prefix", 1, 12)
      : settings.receiptPrefix;
    if (invoicePrefix === receiptPrefix) {
      appFieldErrors({
        receiptPrefix: "Receipt and invoice prefixes must differ.",
      });
    }
    const errors: Record<string, string> = {};
    let graceDays = settings.lateFeeGraceDays;
    if (args.lateFeeGraceDays !== undefined) {
      if (
        !Number.isInteger(args.lateFeeGraceDays) ||
        args.lateFeeGraceDays < 0 ||
        args.lateFeeGraceDays > 365
      ) {
        errors.lateFeeGraceDays =
          "Grace days must be a whole number from 0 to 365.";
      } else {
        graceDays = args.lateFeeGraceDays;
      }
    }
    let flatMinor = settings.lateFeeFlatMinor;
    if (args.lateFeeFlatMinor !== undefined) {
      try {
        flatMinor = amountMinor(args.lateFeeFlatMinor, "Late fee", true);
      } catch {
        errors.lateFeeFlatMinor =
          "The late fee must be zero or a positive whole number.";
      }
    }
    if (Object.keys(errors).length > 0) appFieldErrors(errors);

    await ctx.db.patch(settings._id, {
      currency,
      invoicePrefix,
      receiptPrefix,
      lateFeeEnabled: args.lateFeeEnabled ?? settings.lateFeeEnabled,
      lateFeeGraceDays: graceDays,
      lateFeeFlatMinor: flatMinor,
      updatedByUserId: context.access.userId,
      updatedAt: Date.now(),
    });

    await auditSchool(ctx, context, {
      action: "finance.settings.updated",
      resourceType: "financeSettings",
      resourceId: settings._id,
      metadata: { currency, invoicePrefix, receiptPrefix },
    });

    return { ok: true };
  },
});

/* -------------------------------------------------------------------------- */
/* Fee components                                                             */
/* -------------------------------------------------------------------------- */

export const feeComponents = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    status: v.optional(v.string()),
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
    const rows = await ctx.db
      .query("feeComponents")
      .withIndex("by_school", (q) => q.eq("schoolId", context.school._id))
      .collect();
    const filtered = args.status
      ? rows.filter((row) => row.status === args.status)
      : rows;
    const sorted = filtered.sort((a, b) => a.name.localeCompare(b.name));
    const page = paginate(sorted, args.page ?? 1, args.pageSize ?? 25);
    return {
      ...page,
      items: page.items.map((row) => ({
        id: row._id,
        name: row.name,
        code: row.code,
        description: row.description ?? null,
        category: row.category,
        frequency: row.frequency,
        defaultAmountMinor: row.defaultAmountMinor ?? null,
        status: row.status,
      })),
      canManage: context.permissions.has("finance.fee_structure.manage"),
    };
  },
});

export const createFeeComponent = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    name: v.string(),
    code: v.string(),
    description: v.optional(v.string()),
    category: v.string(),
    frequency: v.string(),
    defaultAmountMinor: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "finance.fee_structure.manage",
    );
    assertTenantWritable(context.organization, context.school);
    const school = context.school;

    const errors: Record<string, string> = {};
    let name = "";
    try {
      name = text(args.name, "Component name", 2, 80);
    } catch {
      errors.name = "Enter a component name of at least two characters.";
    }
    const code = args.code.trim().toUpperCase();
    if (!/^[A-Z0-9_-]{2,16}$/.test(code)) {
      errors.code = "Use letters, numbers, hyphens or underscores (2-16).";
    }
    let category = "";
    try {
      category = text(args.category, "Category", 2, 40);
    } catch {
      errors.category = "Enter a category such as Tuition or Transport.";
    }
    let frequency: "one_time" | "annual" | "termly" | "monthly";
    try {
      frequency = oneOf(
        args.frequency,
        ["one_time", "annual", "termly", "monthly"],
        "Frequency",
      );
    } catch {
      errors.frequency = "Choose how often this component is billed.";
      frequency = "termly";
    }
    let defaultAmount: number | undefined;
    if (args.defaultAmountMinor !== undefined) {
      try {
        defaultAmount = amountMinor(args.defaultAmountMinor, "Default amount", true);
      } catch {
        errors.defaultAmountMinor =
          "Default amount must be zero or a positive whole number.";
      }
    }
    const description = optionalText(args.description, "Description", 240);
    if (Object.keys(errors).length > 0) appFieldErrors(errors);

    const siblings = await ctx.db
      .query("feeComponents")
      .withIndex("by_school_code", (q) =>
        q.eq("schoolId", school._id).eq("code", code),
      )
      .unique();
    if (siblings) appFieldErrors({ code: "That component code already exists." });

    const now = Date.now();
    const componentId = await ctx.db.insert("feeComponents", {
      organizationId: school.organizationId,
      schoolId: school._id,
      name,
      code,
      ...(description ? { description } : {}),
      category,
      frequency,
      ...(defaultAmount !== undefined ? { defaultAmountMinor: defaultAmount } : {}),
      status: "active",
      createdByUserId: context.access.userId,
      createdAt: now,
      updatedAt: now,
    });

    await auditSchool(ctx, context, {
      action: "finance.fee_component.created",
      resourceType: "feeComponent",
      resourceId: componentId,
      metadata: { name, code, category },
    });

    return { ok: true, componentId };
  },
});

export const updateFeeComponent = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    componentId: v.id("feeComponents"),
    name: v.optional(v.string()),
    description: v.optional(v.string()),
    category: v.optional(v.string()),
    defaultAmountMinor: v.optional(v.number()),
    status: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "finance.fee_structure.manage",
    );
    assertTenantWritable(context.organization, context.school);
    const component = await requireFeeComponent(
      ctx,
      context.school,
      args.componentId,
    );

    const patch: Partial<Doc<"feeComponents">> = { updatedAt: Date.now() };
    if (args.name !== undefined) {
      patch.name = text(args.name, "Component name", 2, 80);
    }
    if (args.description !== undefined) {
      patch.description = optionalText(args.description, "Description", 240);
    }
    if (args.category !== undefined) {
      patch.category = text(args.category, "Category", 2, 40);
    }
    if (args.defaultAmountMinor !== undefined) {
      patch.defaultAmountMinor = amountMinor(
        args.defaultAmountMinor,
        "Default amount",
        true,
      );
    }
    if (args.status !== undefined) {
      patch.status = oneOf(args.status, RECORD_STATUSES, "Status");
    }

    await ctx.db.patch(component._id, patch);
    await auditSchool(ctx, context, {
      action: "finance.fee_component.updated",
      resourceType: "feeComponent",
      resourceId: component._id,
      metadata: { name: patch.name ?? component.name },
    });
    return { ok: true };
  },
});

/* -------------------------------------------------------------------------- */
/* Fee structures                                                             */
/* -------------------------------------------------------------------------- */

export const feeStructures = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    academicYearId: v.optional(v.id("academicYears")),
    status: v.optional(v.string()),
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
    let rows = await ctx.db
      .query("feeStructures")
      .withIndex("by_school", (q) => q.eq("schoolId", context.school._id))
      .collect();
    if (args.academicYearId) {
      rows = rows.filter((row) => row.academicYearId === args.academicYearId);
    }
    if (args.status) rows = rows.filter((row) => row.status === args.status);
    const sorted = rows.sort((a, b) => b.createdAt - a.createdAt);
    const page = paginate(sorted, args.page ?? 1, args.pageSize ?? 25);

    const classIds = [
      ...new Set(
        page.items
          .map((row) => row.classId)
          .filter((id): id is Id<"classes"> => Boolean(id)),
      ),
    ];
    const classes = await Promise.all(classIds.map((id) => ctx.db.get(id)));
    const classNames = new Map(
      classes.filter(Boolean).map((row) => [row!._id, row!.name]),
    );

    return {
      ...page,
      items: page.items.map((row) => ({
        id: row._id,
        name: row.name,
        academicYearId: row.academicYearId,
        termId: row.termId ?? null,
        classId: row.classId ?? null,
        className: row.classId ? (classNames.get(row.classId) ?? null) : null,
        components: row.components,
        totalMinor: row.components.reduce(
          (sum, entry) => sum + entry.amountMinor,
          0,
        ),
        dueDate: row.dueDate ?? null,
        status: row.status,
      })),
      canManage: context.permissions.has("finance.fee_structure.manage"),
    };
  },
});

const structureComponentInput = v.object({
  feeComponentId: v.id("feeComponents"),
  amountMinor: v.number(),
});

export const createFeeStructure = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    academicYearId: v.id("academicYears"),
    termId: v.optional(v.id("terms")),
    classId: v.optional(v.id("classes")),
    name: v.string(),
    components: v.array(structureComponentInput),
    dueDate: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "finance.fee_structure.manage",
    );
    assertTenantWritable(context.organization, context.school);
    const school = context.school;

    const year = await ctx.db.get(args.academicYearId);
    if (!year || year.schoolId !== school._id) {
      throw appError("NOT_FOUND", "That academic year is not available.");
    }
    if (args.termId) {
      const term = await ctx.db.get(args.termId);
      if (!term || term.schoolId !== school._id || term.academicYearId !== year._id) {
        throw appError("NOT_FOUND", "That term is not available.");
      }
    }
    if (args.classId) {
      const cls = await ctx.db.get(args.classId);
      if (!cls || cls.schoolId !== school._id) {
        throw appError("NOT_FOUND", "That class is not available.");
      }
    }

    const name = text(args.name, "Structure name", 2, 100);
    if (args.components.length === 0) {
      appFieldErrors({ components: "Add at least one fee component." });
    }
    if (args.components.length > 30) {
      appFieldErrors({ components: "A structure can hold at most 30 components." });
    }
    const seen = new Set<string>();
    const components: Doc<"feeStructures">["components"] = [];
    for (const entry of args.components) {
      const component = await requireFeeComponent(ctx, school, entry.feeComponentId);
      if (seen.has(component._id)) {
        appFieldErrors({ components: `${component.name} is listed twice.` });
      }
      seen.add(component._id);
      components.push({
        feeComponentId: component._id,
        name: component.name,
        code: component.code,
        amountMinor: amountMinor(entry.amountMinor, `Amount for ${component.name}`),
      });
    }

    // Only identical names clash for the same year + term + class scope.
    const siblings = await ctx.db
      .query("feeStructures")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const clash = siblings.find(
      (row) =>
        row.academicYearId === args.academicYearId &&
        (row.termId ?? null) === (args.termId ?? null) &&
        (row.classId ?? null) === (args.classId ?? null) &&
        row.name.trim().toLowerCase() === name.toLowerCase(),
    );
    if (clash) {
      appFieldErrors({
        name: "A structure with that name already exists for this scope.",
      });
    }

    const now = Date.now();
    const structureId = await ctx.db.insert("feeStructures", {
      organizationId: school.organizationId,
      schoolId: school._id,
      academicYearId: args.academicYearId,
      ...(args.termId ? { termId: args.termId } : {}),
      ...(args.classId ? { classId: args.classId } : {}),
      name,
      components,
      ...(args.dueDate ? { dueDate: args.dueDate } : {}),
      status: "active",
      createdByUserId: context.access.userId,
      createdAt: now,
      updatedAt: now,
    });

    await auditSchool(ctx, context, {
      action: "finance.fee_structure.created",
      resourceType: "feeStructure",
      resourceId: structureId,
      metadata: {
        name,
        components: components.length,
        totalMinor: components.reduce((sum, entry) => sum + entry.amountMinor, 0),
      },
    });

    return { ok: true, structureId };
  },
});

export const updateFeeStructure = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    structureId: v.id("feeStructures"),
    name: v.optional(v.string()),
    components: v.optional(v.array(structureComponentInput)),
    dueDate: v.optional(v.number()),
    status: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "finance.fee_structure.manage",
    );
    assertTenantWritable(context.organization, context.school);
    const structure = await requireFeeStructure(
      ctx,
      context.school,
      args.structureId,
    );

    // Changing a structure never rewrites invoices already issued; invoices
    // carry their own line snapshots, so past billing terms are preserved.
    const patch: Partial<Doc<"feeStructures">> = { updatedAt: Date.now() };
    if (args.name !== undefined) {
      patch.name = text(args.name, "Structure name", 2, 100);
    }
    if (args.components !== undefined) {
      if (args.components.length === 0) {
        appFieldErrors({ components: "Add at least one fee component." });
      }
      const seen = new Set<string>();
      const components: Doc<"feeStructures">["components"] = [];
      for (const entry of args.components) {
        const component = await requireFeeComponent(
          ctx,
          context.school,
          entry.feeComponentId,
        );
        if (seen.has(component._id)) {
          appFieldErrors({ components: `${component.name} is listed twice.` });
        }
        seen.add(component._id);
        components.push({
          feeComponentId: component._id,
          name: component.name,
          code: component.code,
          amountMinor: amountMinor(entry.amountMinor, `Amount for ${component.name}`),
        });
      }
      patch.components = components;
    }
    if (args.dueDate !== undefined) patch.dueDate = args.dueDate;
    if (args.status !== undefined) {
      patch.status = oneOf(args.status, RECORD_STATUSES, "Status");
    }

    await ctx.db.patch(structure._id, patch);
    await auditSchool(ctx, context, {
      action: "finance.fee_structure.updated",
      resourceType: "feeStructure",
      resourceId: structure._id,
      metadata: { name: patch.name ?? structure.name },
    });
    return { ok: true };
  },
});

/* -------------------------------------------------------------------------- */
/* Invoice generation                                                         */
/* -------------------------------------------------------------------------- */

/** Active enrollments eligible for billing in a year, optionally by class. */
async function eligibleEnrollments(
  ctx: DbCtx,
  school: Doc<"schools">,
  academicYearId: Id<"academicYears">,
  classId?: Id<"classes">,
  sectionId?: Id<"sections">,
) {
  const enrollments = await ctx.db
    .query("enrollments")
    .withIndex("by_school_year", (q) =>
      q.eq("schoolId", school._id).eq("academicYearId", academicYearId),
    )
    .collect();
  return enrollments.filter(
    (row) =>
      row.status === "active" &&
      (!classId || row.classId === classId) &&
      (!sectionId || row.sectionId === sectionId),
  );
}

export const generateInvoices = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    feeStructureId: v.id("feeStructures"),
    academicYearId: v.id("academicYears"),
    studentId: v.optional(v.id("students")),
    classId: v.optional(v.id("classes")),
    sectionId: v.optional(v.id("sections")),
    dueDate: v.optional(v.number()),
    issue: v.optional(v.boolean()),
    preview: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "finance.invoice.create",
    );
    assertTenantWritable(context.organization, context.school);
    const school = context.school;

    const structure = await requireFeeStructure(ctx, school, args.feeStructureId);
    if (structure.academicYearId !== args.academicYearId) {
      throw appError("VALIDATION", "The fee structure belongs to another academic year.");
    }
    if (structure.status !== "active") {
      throw appError("VALIDATION", "That fee structure is inactive.");
    }

    let targets: Doc<"enrollments">[] = [];
    if (args.studentId) {
      const student = await requireStudent(ctx, school, args.studentId);
      const enrollment = await ctx.db
        .query("enrollments")
        .withIndex("by_student_year", (q) =>
          q.eq("studentId", student._id).eq("academicYearId", args.academicYearId),
        )
        .unique();
      if (!enrollment || enrollment.status !== "active") {
        throw appError(
          "VALIDATION",
          "That student has no active enrollment in this academic year.",
        );
      }
      targets = [enrollment];
    } else {
      targets = await eligibleEnrollments(
        ctx,
        school,
        args.academicYearId,
        args.classId ?? structure.classId ?? undefined,
        args.sectionId ?? undefined,
      );
    }

    if (targets.length === 0) {
      throw appError(
        "VALIDATION",
        "No active enrollments match this scope. Check the class, section and year.",
      );
    }
    if (targets.length > 500) {
      throw appError(
        "VALIDATION",
        "Refusing to generate more than 500 invoices at once. Narrow the scope.",
      );
    }

    const now = Date.now();
    const dueDate = args.dueDate ?? structure.dueDate ?? now + 14 * 86_400_000;
    const settings = await financeSettingsFor(ctx, school);
    const grossMinor = structure.components.reduce(
      (sum, entry) => sum + entry.amountMinor,
      0,
    );
    const termId = structure.termId ?? undefined;

    const planned: {
      studentId: Id<"students">;
      billingKey: string;
      alreadyInvoiced: boolean;
    }[] = [];
    for (const enrollment of targets) {
      const student = await ctx.db.get(enrollment.studentId);
      if (!student) continue;
      const key = [
        student._id,
        structure._id,
        termId ?? "year",
        args.academicYearId,
      ].join(":");
      const existing = await ctx.db
        .query("invoices")
        .withIndex("by_school_billing_key", (q) =>
          q.eq("schoolId", school._id).eq("billingKey", key),
        )
        .unique();
      planned.push({
        studentId: student._id,
        billingKey: key,
        alreadyInvoiced: Boolean(existing),
      });
    }

    if (args.preview) {
      return {
        ok: true,
        preview: true,
        totalMinor: grossMinor,
        dueDate,
        newCount: planned.filter((row) => !row.alreadyInvoiced).length,
        skippedCount: planned.filter((row) => row.alreadyInvoiced).length,
      };
    }

    let created = 0;
    let skipped = 0;
    const invoiceIds: Id<"invoices">[] = [];
    for (const row of planned) {
      if (row.alreadyInvoiced) {
        skipped += 1; // duplicate-generation protection
        continue;
      }
      // Approved concessions for this student and year are applied here, once,
      // and snapshotted onto the invoice. Later concession changes never rewrite
      // an issued invoice; corrections use an explicit adjustment.
      const studentConcessions = await ctx.db
        .query("concessions")
        .withIndex("by_student", (q) => q.eq("studentId", row.studentId))
        .collect();
      let concessionRemaining = grossMinor;
      const appliedConcessions: {
        concessionId: Id<"concessions">;
        name: string;
        mode: string;
        valueMinor: number;
        amountMinor: number;
      }[] = [];
      for (const concession of studentConcessions) {
        if (
          concession.status !== "approved" ||
          concession.academicYearId !== args.academicYearId
        ) {
          continue;
        }
        const raw =
          concession.mode === "fixed"
            ? concession.valueMinor
            : Math.floor((grossMinor * concession.valueMinor) / 10_000);
        const applied = Math.min(raw, concessionRemaining);
        if (applied <= 0) continue;
        concessionRemaining -= applied;
        appliedConcessions.push({
          concessionId: concession._id,
          name: concession.name,
          mode: concession.mode,
          valueMinor: concession.valueMinor,
          amountMinor: applied,
        });
      }
      const concessionMinor = grossMinor - concessionRemaining;

      const number = await uniqueInvoiceNumber(ctx, school, settings.invoicePrefix);
      const invoiceId = await ctx.db.insert("invoices", {
        organizationId: school.organizationId,
        schoolId: school._id,
        studentId: row.studentId,
        academicYearId: args.academicYearId,
        ...(termId ? { termId } : {}),
        ...(structure.classId ? { classId: structure.classId } : {}),
        feeStructureId: structure._id,
        billingKey: row.billingKey,
        number,
        lines: structure.components.map((entry) => ({
          feeComponentId: entry.feeComponentId,
          name: entry.name,
          code: entry.code,
          amountMinor: entry.amountMinor,
        })),
        grossMinor,
        concessionMinor,
        ...(appliedConcessions.length > 0 ? { appliedConcessions } : {}),
        lateFeeMinor: 0,
        totalMinor: grossMinor - concessionMinor,
        paidMinor: 0,
        dueDate,
        status: args.issue ? ("issued" as const) : ("draft" as const),
        ...(args.issue ? { issuedAt: now } : {}),
        lateFeeMonths: [],
        createdByUserId: context.access.userId,
        createdAt: now,
        updatedAt: now,
      });
      invoiceIds.push(invoiceId);
      created += 1;

      // Record the assignment so future billing scope checks are cheap.
      const priorAssignment = await ctx.db
        .query("feeAssignments")
        .withIndex("by_school_student_structure", (q) =>
          q
            .eq("schoolId", school._id)
            .eq("studentId", row.studentId)
            .eq("feeStructureId", structure._id),
        )
        .unique();
      if (!priorAssignment) {
        await ctx.db.insert("feeAssignments", {
          organizationId: school.organizationId,
          schoolId: school._id,
          studentId: row.studentId,
          academicYearId: args.academicYearId,
          feeStructureId: structure._id,
          status: "active",
          createdByUserId: context.access.userId,
          createdAt: now,
          updatedAt: now,
        });
      }
    }

    await auditSchool(ctx, context, {
      action: "finance.invoice.generated",
      resourceType: "invoice",
      metadata: {
        structure: structure.name,
        created,
        skipped,
        totalMinor: grossMinor,
        issued: Boolean(args.issue),
      },
    });

    return {
      ok: true,
      preview: false,
      created,
      skipped,
      invoiceIds,
      totalMinor: grossMinor,
      dueDate,
    };
  },
});

/* -------------------------------------------------------------------------- */
/* Invoices                                                                   */
/* -------------------------------------------------------------------------- */

export const invoices = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    status: v.optional(v.string()),
    studentId: v.optional(v.id("students")),
    academicYearId: v.optional(v.id("academicYears")),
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
    let rows = await ctx.db
      .query("invoices")
      .withIndex("by_school", (q) => q.eq("schoolId", context.school._id))
      .collect();
    if (args.status) rows = rows.filter((row) => row.status === args.status);
    if (args.studentId) rows = rows.filter((row) => row.studentId === args.studentId);
    if (args.academicYearId) {
      rows = rows.filter((row) => row.academicYearId === args.academicYearId);
    }
    const now = Date.now();
    let filtered = rows.map((row) => ({
      row,
      overdue:
        row.status !== "draft" &&
        row.status !== "paid" &&
        row.status !== "cancelled" &&
        row.dueDate < now,
    }));
    const search = args.search?.trim().toLowerCase() ?? "";
    if (search) {
      const students = await ctx.db
        .query("students")
        .withIndex("by_school", (q) => q.eq("schoolId", context.school._id))
        .collect();
      const matches = new Set(
        students
          .filter(
            (student) =>
              `${student.firstName} ${student.lastName}`.toLowerCase().includes(search) ||
              student.admissionNumber.toLowerCase().includes(search),
          )
          .map((student) => student._id),
      );
      filtered = filtered.filter(
        (entry) =>
          matches.has(entry.row.studentId) ||
          entry.row.number.toLowerCase().includes(search),
      );
    }
    filtered.sort((a, b) => b.row.createdAt - a.row.createdAt);
    const page = paginate(filtered, args.page ?? 1, args.pageSize ?? 25);

    const studentIds = [...new Set(page.items.map((entry) => entry.row.studentId))];
    const students = await Promise.all(studentIds.map((id) => ctx.db.get(id)));
    const names = new Map(students.filter(Boolean).map((row) => [row!._id, row!]));

    return {
      ...page,
      items: page.items.map((entry) => {
        const student = names.get(entry.row.studentId);
        return {
          id: entry.row._id,
          number: entry.row.number,
          studentId: entry.row.studentId,
          studentName: student
            ? `${student.firstName} ${student.lastName}`
            : "Unknown student",
          admissionNumber: student?.admissionNumber ?? "",
          status: entry.row.status,
          grossMinor: entry.row.grossMinor,
          concessionMinor: entry.row.concessionMinor,
          lateFeeMinor: entry.row.lateFeeMinor,
          totalMinor: entry.row.totalMinor,
          paidMinor: entry.row.paidMinor,
          outstandingMinor: entry.row.totalMinor - entry.row.paidMinor,
          dueDate: entry.row.dueDate,
          overdue: entry.overdue,
          createdAt: entry.row.createdAt,
        };
      }),
      canIssue: context.permissions.has("finance.invoice.issue"),
      canCreate: context.permissions.has("finance.invoice.create"),
      canRecordPayment: context.permissions.has("finance.payment.record"),
    };
  },
});

export const invoiceDetail = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    invoiceId: v.id("invoices"),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "finance.read",
    );
    const invoice = await requireInvoice(ctx, context.school, args.invoiceId);
    const student = await ctx.db.get(invoice.studentId);
    const payments = await ctx.db
      .query("payments")
      .withIndex("by_invoice", (q) => q.eq("invoiceId", invoice._id))
      .collect();
    const refunds = await ctx.db
      .query("refundRequests")
      .withIndex("by_school", (q) => q.eq("schoolId", context.school._id))
      .collect();
    const invoiceRefunds = refunds.filter((row) => row.invoiceId === invoice._id);
    const receipts = await ctx.db
      .query("receipts")
      .withIndex("by_school", (q) => q.eq("schoolId", context.school._id))
      .collect();
    const invoiceReceipts = receipts.filter((row) => row.invoiceId === invoice._id);
    const now = Date.now();

    return {
      invoice: {
        id: invoice._id,
        number: invoice.number,
        status: invoice.status,
        lines: invoice.lines,
        grossMinor: invoice.grossMinor,
        concessionMinor: invoice.concessionMinor,
        appliedConcessions: invoice.appliedConcessions ?? [],
        lateFeeMinor: invoice.lateFeeMinor,
        totalMinor: invoice.totalMinor,
        paidMinor: invoice.paidMinor,
        outstandingMinor: invoice.totalMinor - invoice.paidMinor,
        dueDate: invoice.dueDate,
        overdue:
          invoice.status !== "draft" &&
          invoice.status !== "paid" &&
          invoice.status !== "cancelled" &&
          invoice.dueDate < now,
        issuedAt: invoice.issuedAt ?? null,
        cancelledAt: invoice.cancelledAt ?? null,
        cancelReason: invoice.cancelReason ?? null,
        createdAt: invoice.createdAt,
      },
      student: student
        ? {
            id: student._id,
            name: `${student.firstName} ${student.lastName}`,
            admissionNumber: student.admissionNumber,
          }
        : null,
      payments: [...payments]
        .sort((a, b) => b.createdAt - a.createdAt)
        .map((row) => ({
          id: row._id,
          amountMinor: row.amountMinor,
          method: row.method,
          reference: row.reference ?? null,
          paymentDate: row.paymentDate,
          status: row.status,
          createdAt: row.createdAt,
          receiptNumber:
            invoiceReceipts.find((receipt) => receipt.paymentId === row._id)
              ?.number ?? null,
        })),
      refunds: [...invoiceRefunds]
        .sort((a, b) => b.createdAt - a.createdAt)
        .map((row) => ({
          id: row._id,
          paymentId: row.paymentId,
          amountMinor: row.amountMinor,
          reason: row.reason,
          status: row.status,
          createdAt: row.createdAt,
          decidedAt: row.decidedAt ?? null,
        })),
      canIssue: context.permissions.has("finance.invoice.issue"),
      canRecordPayment: context.permissions.has("finance.payment.record"),
      canRequestRefund: context.permissions.has("finance.refund.request"),
      canApproveRefund: context.permissions.has("finance.refund.approve"),
      canApplyLateFee: context.permissions.has("finance.late_fee.apply"),
    };
  },
});

export const issueInvoice = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    invoiceId: v.id("invoices"),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "finance.invoice.issue",
    );
    assertTenantWritable(context.organization, context.school);
    const invoice = await requireInvoice(ctx, context.school, args.invoiceId);
    if (invoice.status !== "draft") {
      throw appError("CONFLICT", "Only draft invoices can be issued.");
    }
    const now = Date.now();
    await ctx.db.patch(invoice._id, {
      status: "issued",
      issuedAt: now,
      updatedAt: now,
    });
    await auditSchool(ctx, context, {
      action: "finance.invoice.issued",
      resourceType: "invoice",
      resourceId: invoice._id,
      metadata: { number: invoice.number, totalMinor: invoice.totalMinor },
    });
    return { ok: true };
  },
});

export const cancelInvoice = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    invoiceId: v.id("invoices"),
    reason: v.string(),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "finance.invoice.issue",
    );
    assertTenantWritable(context.organization, context.school);
    const invoice = await requireInvoice(ctx, context.school, args.invoiceId);
    if (invoice.status === "cancelled") return { ok: true };
    if (invoice.status === "paid") {
      throw appError(
        "CONFLICT",
        "A paid invoice cannot be cancelled. Reverse or refund the payments first.",
      );
    }
    if (invoice.paidMinor > 0) {
      throw appError(
        "CONFLICT",
        "This invoice has recorded payments. Reverse them before cancelling.",
      );
    }
    const reason = text(args.reason, "Cancellation reason", 3, 240);
    const now = Date.now();
    await ctx.db.patch(invoice._id, {
      status: "cancelled",
      cancelledAt: now,
      cancelReason: reason,
      updatedAt: now,
    });
    await auditSchool(ctx, context, {
      action: "finance.invoice.cancelled",
      resourceType: "invoice",
      resourceId: invoice._id,
      metadata: { number: invoice.number, reason },
    });
    return { ok: true };
  },
});

/* -------------------------------------------------------------------------- */
/* Payments and receipts                                                      */
/* -------------------------------------------------------------------------- */

export const recordPayment = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    invoiceId: v.id("invoices"),
    amountMinor: v.number(),
    method: v.string(),
    reference: v.optional(v.string()),
    paymentDate: v.number(),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "finance.payment.record",
    );
    assertTenantWritable(context.organization, context.school);
    const school = context.school;
    const invoice = await requireInvoice(ctx, school, args.invoiceId);

    if (invoice.status === "draft") {
      throw appError("CONFLICT", "Issue the invoice before recording payments.");
    }
    if (invoice.status === "cancelled") {
      throw appError("CONFLICT", "A cancelled invoice cannot receive payments.");
    }
    if (invoice.status === "paid") {
      throw appError("CONFLICT", "This invoice is already fully paid.");
    }

    const amount = amountMinor(args.amountMinor, "Payment amount");
    const outstanding = invoice.totalMinor - invoice.paidMinor;
    if (amount > outstanding) {
      throw appError(
        "VALIDATION",
        `The payment exceeds the outstanding amount. Overpayments are not supported.`,
      );
    }
    const method = oneOf(args.method, PAYMENT_METHODS, "Payment method");
    if (!Number.isFinite(args.paymentDate) || args.paymentDate <= 0) {
      throw appError("VALIDATION", "A payment date is required.");
    }
    const reference = optionalText(args.reference, "Reference", 60);

    const now = Date.now();
    const paymentId = await ctx.db.insert("payments", {
      organizationId: school.organizationId,
      schoolId: school._id,
      invoiceId: invoice._id,
      studentId: invoice.studentId,
      amountMinor: amount,
      method,
      ...(reference ? { reference } : {}),
      paymentDate: args.paymentDate,
      status: "recorded",
      recordedByUserId: context.access.userId,
      createdAt: now,
      updatedAt: now,
    });

    const settled = await settleInvoice(ctx, invoice, now);

    const settings = await financeSettingsFor(ctx, school);
    const receiptNumber = await uniqueReceiptNumber(
      ctx,
      school,
      settings.receiptPrefix,
    );
    await ctx.db.insert("receipts", {
      organizationId: school.organizationId,
      schoolId: school._id,
      paymentId,
      invoiceId: invoice._id,
      studentId: invoice.studentId,
      number: receiptNumber,
      amountMinor: amount,
      issuedAt: now,
      issuedByUserId: context.access.userId,
    });

    await auditSchool(ctx, context, {
      action: "finance.payment.recorded",
      resourceType: "payment",
      resourceId: paymentId,
      metadata: {
        invoice: invoice.number,
        amountMinor: amount,
        method,
        receiptNumber,
      },
    });

    return {
      ok: true,
      paymentId,
      receiptNumber,
      paidMinor: settled.paidMinor,
      outstandingMinor: settled.totalMinor - settled.paidMinor,
      invoiceStatus: settled.status,
    };
  },
});

/**
 * Phase 16 — the only server-side path that turns *verified* provider evidence
 * into a school fee payment.
 *
 * Callers (the verification action and the webhook processor) must already have
 * validated the provider signature and fetched the payment from the provider.
 * This mutation re-validates the invoice itself, is idempotent on the provider
 * payment id, and reuses the exact receipt/settle logic as manual recording, so
 * a student ledger never depends on the browser.
 */
export const applyOnlinePayment = internalMutation({
  args: {
    schoolId: v.id("schools"),
    invoiceId: v.id("invoices"),
    provider: v.string(),
    providerOrderId: v.string(),
    providerPaymentId: v.string(),
    amountMinor: v.number(),
    method: v.string(),
    paymentDate: v.number(),
    recordedByUserId: v.optional(v.id("users")),
    correlationId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const school = await ctx.db.get(args.schoolId);
    if (!school) {
      throw appError("NOT_FOUND", "That school is not available.");
    }

    // Idempotency: the same provider payment is accepted exactly once.
    const existing = await ctx.db
      .query("payments")
      .withIndex("by_provider_payment", (q) =>
        q.eq("providerPaymentId", args.providerPaymentId),
      )
      .first();
    if (existing) {
      const receipt = await ctx.db
        .query("receipts")
        .withIndex("by_payment", (q) => q.eq("paymentId", existing._id))
        .unique();
      const existingInvoice = await ctx.db.get(existing.invoiceId);
      return {
        duplicate: true as const,
        paymentId: existing._id,
        receiptNumber: receipt?.number ?? null,
        paidMinor: existingInvoice?.paidMinor ?? 0,
        invoiceStatus: existingInvoice?.status ?? "issued",
      };
    }

    const invoice = await ctx.db.get(args.invoiceId);
    if (!invoice || invoice.schoolId !== school._id) {
      throw appError("NOT_FOUND", "That invoice is not available.");
    }
    if (invoice.status === "draft") {
      throw appError("CONFLICT", "Issue the invoice before collecting payment.");
    }
    if (invoice.status === "cancelled") {
      throw appError("CONFLICT", "A cancelled invoice cannot receive payments.");
    }
    if (invoice.status === "paid") {
      throw appError("CONFLICT", "This invoice is already fully paid.");
    }

    const amount = amountMinor(args.amountMinor, "Payment amount");
    const outstanding = invoice.totalMinor - invoice.paidMinor;
    if (amount > outstanding) {
      throw appError(
        "VALIDATION",
        "The verified payment exceeds the outstanding amount.",
      );
    }
    const method = oneOf(args.method, PAYMENT_METHODS, "Payment method");

    const now = Date.now();
    const paymentId = await ctx.db.insert("payments", {
      organizationId: school.organizationId,
      schoolId: school._id,
      invoiceId: invoice._id,
      studentId: invoice.studentId,
      amountMinor: amount,
      method,
      reference: args.providerPaymentId,
      paymentDate: args.paymentDate,
      status: "recorded",
      source: "online",
      provider: args.provider,
      providerOrderId: args.providerOrderId,
      providerPaymentId: args.providerPaymentId,
      ...(args.recordedByUserId
        ? { recordedByUserId: args.recordedByUserId }
        : {}),
      createdAt: now,
      updatedAt: now,
    });

    const settled = await settleInvoice(ctx, invoice, now);

    const settings = await financeSettingsFor(ctx, school);
    const receiptNumber = await uniqueReceiptNumber(
      ctx,
      school,
      settings.receiptPrefix,
    );
    await ctx.db.insert("receipts", {
      organizationId: school.organizationId,
      schoolId: school._id,
      paymentId,
      invoiceId: invoice._id,
      studentId: invoice.studentId,
      number: receiptNumber,
      amountMinor: amount,
      issuedAt: now,
      ...(args.recordedByUserId
        ? { issuedByUserId: args.recordedByUserId }
        : {}),
    });

    await writeAudit(ctx, {
      actorUserId: args.recordedByUserId,
      organizationId: school.organizationId,
      schoolId: school._id,
      action: "finance.payment.online_recorded",
      resourceType: "payment",
      resourceId: paymentId,
      correlationId: args.correlationId,
      metadata: {
        invoice: invoice.number,
        amountMinor: amount,
        method,
        provider: args.provider,
        receiptNumber,
      },
    });

    return {
      duplicate: false as const,
      paymentId,
      receiptNumber,
      paidMinor: settled.paidMinor,
      invoiceStatus: settled.status,
    };
  },
});

export const payments = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    studentId: v.optional(v.id("students")),
    method: v.optional(v.string()),
    from: v.optional(v.number()),
    to: v.optional(v.number()),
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
    let rows = await ctx.db
      .query("payments")
      .withIndex("by_school", (q) => q.eq("schoolId", context.school._id))
      .collect();
    if (args.studentId) rows = rows.filter((row) => row.studentId === args.studentId);
    if (args.method) rows = rows.filter((row) => row.method === args.method);
    if (args.from !== undefined) {
      rows = rows.filter((row) => row.paymentDate >= args.from!);
    }
    if (args.to !== undefined) {
      rows = rows.filter((row) => row.paymentDate <= args.to!);
    }
    rows.sort((a, b) => b.createdAt - a.createdAt);
    const page = paginate(rows, args.page ?? 1, args.pageSize ?? 25);

    const receipts = await ctx.db
      .query("receipts")
      .withIndex("by_school", (q) => q.eq("schoolId", context.school._id))
      .collect();
    const studentIds = [...new Set(page.items.map((row) => row.studentId))];
    const students = await Promise.all(studentIds.map((id) => ctx.db.get(id)));
    const names = new Map(students.filter(Boolean).map((row) => [row!._id, row!]));
    const invoiceIds = [...new Set(page.items.map((row) => row.invoiceId))];
    const invoicesById = new Map(
      (await Promise.all(invoiceIds.map((id) => ctx.db.get(id))))
        .filter(Boolean)
        .map((row) => [row!._id, row!]),
    );

    return {
      ...page,
      items: page.items.map((row) => {
        const student = names.get(row.studentId);
        const invoice = invoicesById.get(row.invoiceId);
        return {
          id: row._id,
          invoiceId: row.invoiceId,
          invoiceNumber: invoice?.number ?? "",
          studentId: row.studentId,
          studentName: student
            ? `${student.firstName} ${student.lastName}`
            : "Unknown student",
          amountMinor: row.amountMinor,
          method: row.method,
          reference: row.reference ?? null,
          paymentDate: row.paymentDate,
          status: row.status,
          receiptNumber:
            receipts.find((receipt) => receipt.paymentId === row._id)?.number ?? null,
          createdAt: row.createdAt,
        };
      }),
      canRecord: context.permissions.has("finance.payment.record"),
      canReadReceipts: context.permissions.has("finance.receipt.read"),
    };
  },
});

export const receiptDetail = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    receiptNumber: v.string(),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "finance.receipt.read",
    );
    const receipt = await ctx.db
      .query("receipts")
      .withIndex("by_school_number", (q) =>
        q.eq("schoolId", context.school._id).eq("number", args.receiptNumber),
      )
      .unique();
    if (!receipt) throw appError("NOT_FOUND", "That receipt is not available.");
    const payment = await ctx.db.get(receipt.paymentId);
    const invoice = await ctx.db.get(receipt.invoiceId);
    const student = await ctx.db.get(receipt.studentId);
    const school = await ctx.db.get(receipt.schoolId);
    return {
      receipt: {
        number: receipt.number,
        amountMinor: receipt.amountMinor,
        issuedAt: receipt.issuedAt,
      },
      payment: payment
        ? {
            method: payment.method,
            reference: payment.reference ?? null,
            paymentDate: payment.paymentDate,
            status: payment.status,
          }
        : null,
      invoice: invoice
        ? {
            number: invoice.number,
            totalMinor: invoice.totalMinor,
            paidMinor: invoice.paidMinor,
            outstandingMinor: invoice.totalMinor - invoice.paidMinor,
          }
        : null,
      student: student
        ? {
            name: `${student.firstName} ${student.lastName}`,
            admissionNumber: student.admissionNumber,
          }
        : null,
      school: school ? { name: school.name } : null,
    };
  },
});

/* -------------------------------------------------------------------------- */
/* Concessions                                                                */
/* -------------------------------------------------------------------------- */

export const concessions = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    status: v.optional(v.string()),
    studentId: v.optional(v.id("students")),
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
    let rows = await ctx.db
      .query("concessions")
      .withIndex("by_school", (q) => q.eq("schoolId", context.school._id))
      .collect();
    if (args.status) rows = rows.filter((row) => row.status === args.status);
    if (args.studentId) rows = rows.filter((row) => row.studentId === args.studentId);
    rows.sort((a, b) => b.createdAt - a.createdAt);
    const page = paginate(rows, args.page ?? 1, args.pageSize ?? 25);
    const studentIds = [...new Set(page.items.map((row) => row.studentId))];
    const students = await Promise.all(studentIds.map((id) => ctx.db.get(id)));
    const names = new Map(students.filter(Boolean).map((row) => [row!._id, row!]));
    return {
      ...page,
      items: page.items.map((row) => {
        const student = names.get(row.studentId);
        return {
          id: row._id,
          studentId: row.studentId,
          studentName: student
            ? `${student.firstName} ${student.lastName}`
            : "Unknown student",
          name: row.name,
          type: row.type,
          mode: row.mode,
          valueMinor: row.valueMinor,
          status: row.status,
          reason: row.reason ?? null,
          decidedAt: row.decidedAt ?? null,
          createdAt: row.createdAt,
        };
      }),
      canManage: context.permissions.has("finance.concession.manage"),
      canApprove: context.permissions.has("finance.concession.approve"),
    };
  },
});

export const createConcession = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    studentId: v.id("students"),
    academicYearId: v.id("academicYears"),
    name: v.string(),
    type: v.string(),
    mode: v.string(),
    valueMinor: v.number(),
    reason: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "finance.concession.manage",
    );
    assertTenantWritable(context.organization, context.school);
    const school = context.school;
    const student = await requireStudent(ctx, school, args.studentId);
    const year = await ctx.db.get(args.academicYearId);
    if (!year || year.schoolId !== school._id) {
      throw appError("NOT_FOUND", "That academic year is not available.");
    }

    const name = text(args.name, "Concession name", 2, 100);
    const type = oneOf(args.type, CONCESSION_TYPES, "Concession type");
    const mode = oneOf(args.mode, ["fixed", "percent"], "Concession mode");
    const value = amountMinor(args.valueMinor, "Concession value");
    if (mode === "percent" && value > 10_000) {
      appFieldErrors({
        valueMinor: "A percentage concession cannot exceed 100% (10000 basis points).",
      });
    }
    const reason = optionalText(args.reason, "Reason", 240);

    const now = Date.now();
    const concessionId = await ctx.db.insert("concessions", {
      organizationId: school.organizationId,
      schoolId: school._id,
      studentId: student._id,
      academicYearId: args.academicYearId,
      name,
      type,
      mode,
      valueMinor: value,
      status: "pending",
      ...(reason ? { reason } : {}),
      requestedByUserId: context.access.userId,
      createdAt: now,
      updatedAt: now,
    });

    await auditSchool(ctx, context, {
      action: "finance.concession.requested",
      resourceType: "concession",
      resourceId: concessionId,
      metadata: { student: student.admissionNumber, name, type, mode, value },
    });

    return { ok: true, concessionId };
  },
});

export const decideConcession = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    concessionId: v.id("concessions"),
    decision: v.string(),
    note: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "finance.concession.approve",
    );
    assertTenantWritable(context.organization, context.school);
    const existing = await ctx.db.get(args.concessionId);
    if (!existing || existing.schoolId !== context.school._id) {
      throw appError("NOT_FOUND", "That concession is not available.");
    }
    if (existing.status !== "pending") {
      throw appError("CONFLICT", "This concession has already been decided.");
    }
    const decision = oneOf(args.decision, ["approved", "rejected"], "Decision");
    const note = optionalText(args.note, "Decision note", 240);
    const now = Date.now();
    await ctx.db.patch(existing._id, {
      status: decision,
      decidedByUserId: context.access.userId,
      decidedAt: now,
      updatedAt: now,
    });
    await auditSchool(ctx, context, {
      action: `finance.concession.${decision}`,
      resourceType: "concession",
      resourceId: existing._id,
      metadata: {
        name: existing.name,
        valueMinor: existing.valueMinor,
        note: note ?? null,
      },
    });
    return { ok: true };
  },
});

/* -------------------------------------------------------------------------- */
/* Refunds                                                                    */
/* -------------------------------------------------------------------------- */

export const refunds = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    status: v.optional(v.string()),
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
    let rows = await ctx.db
      .query("refundRequests")
      .withIndex("by_school", (q) => q.eq("schoolId", context.school._id))
      .collect();
    if (args.status) rows = rows.filter((row) => row.status === args.status);
    rows.sort((a, b) => b.createdAt - a.createdAt);
    const page = paginate(rows, args.page ?? 1, args.pageSize ?? 25);
    const paymentIds = [...new Set(page.items.map((row) => row.paymentId))];
    const paymentsById = new Map(
      (await Promise.all(paymentIds.map((id) => ctx.db.get(id))))
        .filter(Boolean)
        .map((row) => [row!._id, row!]),
    );
    return {
      ...page,
      items: page.items.map((row) => ({
        id: row._id,
        paymentId: row.paymentId,
        paymentMethod: paymentsById.get(row.paymentId)?.method ?? null,
        invoiceId: row.invoiceId,
        studentId: row.studentId,
        amountMinor: row.amountMinor,
        reason: row.reason,
        status: row.status,
        createdAt: row.createdAt,
        decidedAt: row.decidedAt ?? null,
      })),
      canRequest: context.permissions.has("finance.refund.request"),
      canApprove: context.permissions.has("finance.refund.approve"),
    };
  },
});

export const requestRefund = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    paymentId: v.id("payments"),
    amountMinor: v.number(),
    reason: v.string(),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "finance.refund.request",
    );
    assertTenantWritable(context.organization, context.school);
    const school = context.school;
    const payment = await ctx.db.get(args.paymentId);
    if (!payment || payment.schoolId !== school._id) {
      throw appError("NOT_FOUND", "That payment is not available.");
    }
    if (payment.status !== "recorded") {
      throw appError("CONFLICT", "Only recorded payments can be refunded.");
    }
    const invoice = await requireInvoice(ctx, school, payment.invoiceId);

    const amount = amountMinor(args.amountMinor, "Refund amount");
    const alreadyRefunded = await refundedMinorFor(ctx, payment._id);
    const refundable = payment.amountMinor - alreadyRefunded;
    if (amount > refundable) {
      throw appError(
        "VALIDATION",
        `The refund exceeds the refundable amount of ${refundable} minor units on this payment.`,
      );
    }
    // Idempotency: an identical pending request for the same payment and amount
    // is returned instead of creating a duplicate.
    const pending = await ctx.db
      .query("refundRequests")
      .withIndex("by_payment", (q) => q.eq("paymentId", payment._id))
      .collect();
    const duplicate = pending.find(
      (row) => row.status === "pending" && row.amountMinor === amount,
    );
    if (duplicate) return { ok: true, refundId: duplicate._id, duplicate: true };

    const reason = text(args.reason, "Refund reason", 3, 240);
    const now = Date.now();
    const refundId = await ctx.db.insert("refundRequests", {
      organizationId: school.organizationId,
      schoolId: school._id,
      paymentId: payment._id,
      invoiceId: invoice._id,
      studentId: payment.studentId,
      amountMinor: amount,
      reason,
      status: "pending",
      requestedByUserId: context.access.userId,
      createdAt: now,
      updatedAt: now,
    });
    await auditSchool(ctx, context, {
      action: "finance.refund.requested",
      resourceType: "refundRequest",
      resourceId: refundId,
      metadata: { amountMinor: amount, reason },
    });
    return { ok: true, refundId, duplicate: false };
  },
});

export const decideRefund = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    refundId: v.id("refundRequests"),
    decision: v.string(),
    note: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "finance.refund.approve",
    );
    assertTenantWritable(context.organization, context.school);
    const existing = await ctx.db.get(args.refundId);
    if (!existing || existing.schoolId !== context.school._id) {
      throw appError("NOT_FOUND", "That refund request is not available.");
    }
    if (existing.status !== "pending") {
      throw appError("CONFLICT", "This refund request has already been decided.");
    }
    const decision = oneOf(args.decision, ["approved", "rejected"], "Decision");
    const note = optionalText(args.note, "Decision note", 240);

    // Re-check refundable amount at decision time; concurrent approvals must
    // never push a payment past its refundable limit.
    if (decision === "approved") {
      const payment = await ctx.db.get(existing.paymentId);
      if (!payment || payment.status !== "recorded") {
        throw appError("CONFLICT", "The payment is no longer refundable.");
      }
      const alreadyRefunded = await refundedMinorFor(ctx, payment._id);
      if (existing.amountMinor > payment.amountMinor - alreadyRefunded) {
        throw appError(
          "VALIDATION",
          "The refundable amount changed; the request no longer fits the payment.",
        );
      }
    }

    const now = Date.now();
    await ctx.db.patch(existing._id, {
      status: decision,
      decidedByUserId: context.access.userId,
      decidedAt: now,
      updatedAt: now,
    });
    await auditSchool(ctx, context, {
      action: `finance.refund.${decision}`,
      resourceType: "refundRequest",
      resourceId: existing._id,
      metadata: { amountMinor: existing.amountMinor, note: note ?? null },
    });
    return { ok: true };
  },
});

/* -------------------------------------------------------------------------- */
/* Late fees                                                                  */
/* -------------------------------------------------------------------------- */

export const applyLateFees = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    asOfMonth: v.string(),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "finance.late_fee.apply",
    );
    assertTenantWritable(context.organization, context.school);
    const school = context.school;
    const settings = await financeSettingsFor(ctx, school);
    if (!settings.lateFeeEnabled || settings.lateFeeFlatMinor <= 0) {
      throw appError(
        "VALIDATION",
        "Late fees are not configured. Set a flat late fee in finance settings first.",
      );
    }
    if (!/^\d{4}-\d{2}$/.test(args.asOfMonth)) {
      throw appError("VALIDATION", "The month must use the YYYY-MM format.");
    }

    const now = Date.now();
    const overdue = await ctx.db
      .query("invoices")
      .withIndex("by_school_due", (q) =>
        q
          .eq("schoolId", school._id)
          .lte("dueDate", now - settings.lateFeeGraceDays * 86_400_000),
      )
      .collect();

    let applied = 0;
    const skipped = { settled: 0, notIssued: 0, alreadyCharged: 0 };
    for (const invoice of overdue) {
      if (invoice.status !== "issued" && invoice.status !== "partially_paid") {
        if (invoice.status === "paid" || invoice.status === "cancelled") {
          skipped.settled += 1;
        } else {
          skipped.notIssued += 1;
        }
        continue;
      }
      if (invoice.lateFeeMonths.includes(args.asOfMonth)) {
        skipped.alreadyCharged += 1;
        continue;
      }
      const lateFeeMinor = invoice.lateFeeMinor + settings.lateFeeFlatMinor;
      await ctx.db.patch(invoice._id, {
        lateFeeMinor,
        totalMinor: invoice.grossMinor - invoice.concessionMinor + lateFeeMinor,
        lateFeeMonths: [...invoice.lateFeeMonths, args.asOfMonth],
        updatedAt: now,
      });
      await auditSchool(ctx, context, {
        action: "finance.invoice.late_fee_applied",
        resourceType: "invoice",
        resourceId: invoice._id,
        metadata: {
          number: invoice.number,
          month: args.asOfMonth,
          lateFeeMinor: settings.lateFeeFlatMinor,
        },
      });
      applied += 1;
    }

    await auditSchool(ctx, context, {
      action: "finance.late_fee.batch",
      resourceType: "financeSettings",
      resourceId: settings._id,
      metadata: { month: args.asOfMonth, applied, ...skipped },
    });

    return { ok: true, applied, ...skipped };
  },
});

/* -------------------------------------------------------------------------- */
/* Dashboard and reports                                                      */
/* -------------------------------------------------------------------------- */

export const financeDashboard = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    academicYearId: v.optional(v.id("academicYears")),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "finance.read",
    );
    let invoices = await ctx.db
      .query("invoices")
      .withIndex("by_school", (q) => q.eq("schoolId", context.school._id))
      .collect();
    if (args.academicYearId) {
      invoices = invoices.filter((row) => row.academicYearId === args.academicYearId);
    }
    const live = invoices.filter((row) => row.status !== "cancelled");
    const now = Date.now();

    const payments = await ctx.db
      .query("payments")
      .withIndex("by_school", (q) => q.eq("schoolId", context.school._id))
      .collect();
    const recorded = payments.filter((row) => row.status === "recorded");

    const invoicedMinor = live.reduce((sum, row) => sum + row.totalMinor, 0);
    const collectedMinor = live.reduce((sum, row) => sum + row.paidMinor, 0);
    const outstandingMinor = invoicedMinor - collectedMinor;
    const overdueMinor = live
      .filter(
        (row) =>
          row.status !== "paid" && row.dueDate < now && row.status !== "draft",
      )
      .reduce((sum, row) => sum + (row.totalMinor - row.paidMinor), 0);
    const partiallyPaid = live.filter((row) => row.status === "partially_paid").length;
    const unpaid = live.filter((row) => row.status === "issued").length;
    const overdueCount = live.filter(
      (row) => row.status !== "paid" && row.status !== "draft" && row.dueDate < now,
    ).length;

    const pendingConcessions = await ctx.db
      .query("concessions")
      .withIndex("by_school_status", (q) =>
        q.eq("schoolId", context.school._id).eq("status", "pending"),
      )
      .collect();
    const approvedConcessions = await ctx.db
      .query("concessions")
      .withIndex("by_school_status", (q) =>
        q.eq("schoolId", context.school._id).eq("status", "approved"),
      )
      .collect();
    const approvedConcessionMinor = approvedConcessions.reduce(
      (sum, row) => sum + (row.mode === "fixed" ? row.valueMinor : 0),
      0,
    );

    const pendingRefunds = await ctx.db
      .query("refundRequests")
      .withIndex("by_school_status", (q) =>
        q.eq("schoolId", context.school._id).eq("status", "pending"),
      )
      .collect();
    const allRefunds = await ctx.db
      .query("refundRequests")
      .withIndex("by_school", (q) => q.eq("schoolId", context.school._id))
      .collect();
    const refundedMinor = allRefunds
      .filter((row) => row.status === "approved")
      .reduce((sum, row) => sum + row.amountMinor, 0);

    const recent = [...recorded]
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, 8);
    const invoiceIds = new Set(recent.map((row) => row.invoiceId));
    const recentInvoices = await Promise.all(
      [...invoiceIds].map((id) => ctx.db.get(id)),
    );
    const invoiceNumbers = new Map(
      recentInvoices.filter(Boolean).map((row) => [row!._id, row!.number]),
    );

    return {
      invoicedMinor,
      collectedMinor,
      outstandingMinor,
      overdueMinor,
      overdueCount,
      partiallyPaid,
      unpaid,
      cancelledCount: invoices.length - live.length,
      approvedConcessionMinor,
      pendingConcessionCount: pendingConcessions.length,
      pendingRefundCount: pendingRefunds.length,
      refundedMinor,
      recentPayments: recent.map((row) => ({
        id: row._id,
        amountMinor: row.amountMinor,
        method: row.method,
        paymentDate: row.paymentDate,
        invoiceNumber: invoiceNumbers.get(row.invoiceId) ?? "",
        createdAt: row.createdAt,
      })),
      empty: live.length === 0,
    };
  },
});

export const financeReports = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    academicYearId: v.optional(v.id("academicYears")),
    from: v.optional(v.number()),
    to: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "finance.report",
    );
    let invoices = await ctx.db
      .query("invoices")
      .withIndex("by_school", (q) => q.eq("schoolId", context.school._id))
      .collect();
    if (args.academicYearId) {
      invoices = invoices.filter((row) => row.academicYearId === args.academicYearId);
    }
    const live = invoices.filter((row) => row.status !== "cancelled");

    let payments = await ctx.db
      .query("payments")
      .withIndex("by_school", (q) => q.eq("schoolId", context.school._id))
      .collect();
    payments = payments.filter(
      (row) =>
        row.status === "recorded" &&
        (args.from === undefined || row.paymentDate >= args.from) &&
        (args.to === undefined || row.paymentDate <= args.to),
    );

    // Collection by method.
    const byMethod = new Map<string, number>();
    for (const row of payments) {
      byMethod.set(row.method, (byMethod.get(row.method) ?? 0) + row.amountMinor);
    }

    // Collection by class, from the invoice's class snapshot.
    const invoiceById = new Map(live.map((row) => [row._id, row]));
    const classIds = [
      ...new Set(
        live
          .map((row) => row.classId)
          .filter((id): id is Id<"classes"> => Boolean(id)),
      ),
    ];
    const classDocs = await Promise.all(classIds.map((id) => ctx.db.get(id)));
    const classNames = new Map(
      classDocs.filter(Boolean).map((row) => [row!._id, row!.name]),
    );
    const byClass = new Map<string, { collectedMinor: number; invoicedMinor: number }>();
    for (const invoice of live) {
      const label = invoice.classId
        ? (classNames.get(invoice.classId) ?? "Unassigned")
        : "Unassigned";
      const bucket = byClass.get(label) ?? { collectedMinor: 0, invoicedMinor: 0 };
      bucket.invoicedMinor += invoice.totalMinor;
      bucket.collectedMinor += invoice.paidMinor;
      byClass.set(label, bucket);
    }

    // Collection by fee component, attributed proportionally across lines.
    const byComponent = new Map<string, number>();
    for (const payment of payments) {
      const invoice = invoiceById.get(payment.invoiceId);
      if (!invoice || invoice.grossMinor <= 0) continue;
      let remaining = payment.amountMinor;
      const lines = invoice.lines.filter((line) => line.amountMinor > 0);
      lines.forEach((line, index) => {
        const share =
          index === lines.length - 1
            ? remaining
            : Math.floor((payment.amountMinor * line.amountMinor) / invoice.grossMinor);
        byComponent.set(line.code, (byComponent.get(line.code) ?? 0) + share);
        remaining -= share;
      });
    }

    // Daily collection for the window (last 30 days by default).
    const to = args.to ?? Date.now();
    const from = args.from ?? to - 30 * 86_400_000;
    const daily = new Map<string, number>();
    for (const row of payments) {
      if (row.paymentDate < from || row.paymentDate > to) continue;
      const key = new Date(row.paymentDate).toISOString().slice(0, 10);
      daily.set(key, (daily.get(key) ?? 0) + row.amountMinor);
    }

    const refunds = await ctx.db
      .query("refundRequests")
      .withIndex("by_school", (q) => q.eq("schoolId", context.school._id))
      .collect();
    const approvedRefunds = refunds.filter((row) => row.status === "approved");

    // Receivables, capped at 200 rows sorted by due date.
    const now = Date.now();
    const outstandingRows = live
      .filter((row) => row.status === "issued" || row.status === "partially_paid")
      .sort((a, b) => a.dueDate - b.dueDate)
      .slice(0, 200);
    const studentIds = [...new Set(outstandingRows.map((row) => row.studentId))];
    const students = await Promise.all(studentIds.map((id) => ctx.db.get(id)));
    const studentNames = new Map(
      students.filter(Boolean).map((row) => [row!._id, row!]),
    );

    return {
      totals: {
        invoicedMinor: live.reduce((sum, row) => sum + row.totalMinor, 0),
        collectedMinor: live.reduce((sum, row) => sum + row.paidMinor, 0),
        refundedMinor: approvedRefunds.reduce(
          (sum, row) => sum + row.amountMinor,
          0,
        ),
      },
      byMethod: [...byMethod.entries()]
        .map(([method, amountMinor]) => ({ method, amountMinor }))
        .sort((a, b) => b.amountMinor - a.amountMinor),
      byClass: [...byClass.entries()]
        .map(([name, bucket]) => ({ name, ...bucket }))
        .sort((a, b) => b.collectedMinor - a.collectedMinor),
      byComponent: [...byComponent.entries()]
        .map(([code, amountMinor]) => ({ code, amountMinor }))
        .sort((a, b) => b.amountMinor - a.amountMinor),
      daily: [...daily.entries()]
        .map(([day, amountMinor]) => ({ day, amountMinor }))
        .sort((a, b) => a.day.localeCompare(b.day)),
      outstanding: outstandingRows.map((row) => {
        const student = studentNames.get(row.studentId);
        return {
          id: row._id,
          number: row.number,
          studentName: student
            ? `${student.firstName} ${student.lastName}`
            : "Unknown student",
          admissionNumber: student?.admissionNumber ?? "",
          dueDate: row.dueDate,
          daysOverdue:
            row.dueDate < now ? Math.floor((now - row.dueDate) / 86_400_000) : 0,
          outstandingMinor: row.totalMinor - row.paidMinor,
          lateFeeMinor: row.lateFeeMinor,
        };
      }),
      refundedCount: approvedRefunds.length,
    };
  },
});

export const studentStatement = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    studentId: v.id("students"),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "finance.read",
    );
    const student = await requireStudent(ctx, context.school, args.studentId);
    const invoices = await ctx.db
      .query("invoices")
      .withIndex("by_student", (q) => q.eq("studentId", student._id))
      .collect();
    const scoped = invoices.filter(
      (row) => row.schoolId === context.school._id && row.status !== "cancelled",
    );
    const payments = await ctx.db
      .query("payments")
      .withIndex("by_school", (q) => q.eq("schoolId", context.school._id))
      .collect();
    const studentPayments = payments.filter(
      (row) => row.studentId === student._id,
    );
    const concessions = await ctx.db
      .query("concessions")
      .withIndex("by_student", (q) => q.eq("studentId", student._id))
      .collect();

    return {
      student: {
        id: student._id,
        name: `${student.firstName} ${student.lastName}`,
        admissionNumber: student.admissionNumber,
      },
      invoices: [...scoped]
        .sort((a, b) => a.createdAt - b.createdAt)
        .map((row) => ({
          id: row._id,
          number: row.number,
          status: row.status,
          totalMinor: row.totalMinor,
          paidMinor: row.paidMinor,
          outstandingMinor: row.totalMinor - row.paidMinor,
          dueDate: row.dueDate,
          createdAt: row.createdAt,
        })),
      payments: [...studentPayments]
        .sort((a, b) => a.paymentDate - b.paymentDate)
        .map((row) => ({
          id: row._id,
          amountMinor: row.amountMinor,
          method: row.method,
          paymentDate: row.paymentDate,
          status: row.status,
        })),
      concessions: concessions
        .filter((row) => row.schoolId === context.school._id)
        .map((row) => ({
          id: row._id,
          name: row.name,
          mode: row.mode,
          valueMinor: row.valueMinor,
          status: row.status,
        })),
      totals: {
        invoicedMinor: scoped.reduce((sum, row) => sum + row.totalMinor, 0),
        paidMinor: studentPayments
          .filter((row) => row.status === "recorded")
          .reduce((sum, row) => sum + row.amountMinor, 0),
      },
    };
  },
});
