/**
 * Phase 7 — library catalogue, circulation and fines.
 *
 * The bibliographic catalogue (`libraryBooks`) is separate from physical copies
 * (`libraryCopies`): one title, many copies, each with its own accession
 * number, condition and availability. Circulation mutations run inside Convex
 * transactions, so two concurrent issue attempts for the same copy can never
 * both succeed — the second sees the copy as `on_loan` and is rejected.
 *
 * Fines live in their own auditable ledger (`libraryFines`) and are never
 * posted to school fee invoices. Permissions are narrowly scoped: librarians
 * need only `library.read` / `library.circulate` / `library.manage`, and
 * teachers, parents and students receive none of them by default.
 */

import { v } from "convex/values";
import { Doc, Id } from "./_generated/dataModel";
import { MutationCtx, QueryCtx, mutation, query } from "./_generated/server";
import { appError, appFieldErrors } from "./lib/errors";
import { requireEntitlement } from "./lib/subscription";
import {
  assertTenantWritable,
  auditSchool,
  day,
  oneOf,
  optionalText,
  paginate,
  schoolContext,
  text,
} from "./lib/school";

type DbCtx = QueryCtx | MutationCtx;

const DAY_MS = 24 * 60 * 60 * 1000;

const MATERIAL_TYPES = [
  "book",
  "periodical",
  "reference",
  "digital",
  "other",
] as const;

const CONDITIONS = ["new", "good", "fair", "poor", "damaged"] as const;

interface LibrarySettings {
  loanDays: number;
  maxLoans: number;
  maxRenewals: number;
  finePerDayMinor: number;
}

const DEFAULT_SETTINGS: LibrarySettings = {
  loanDays: 14,
  maxLoans: 3,
  maxRenewals: 1,
  finePerDayMinor: 0,
};

async function settingsOf(
  ctx: DbCtx,
  schoolId: Id<"schools">,
): Promise<LibrarySettings> {
  const row = await ctx.db
    .query("librarySettings")
    .withIndex("by_school", (q) => q.eq("schoolId", schoolId))
    .unique();
  return row
    ? {
        loanDays: row.loanDays,
        maxLoans: row.maxLoans,
        maxRenewals: row.maxRenewals,
        finePerDayMinor: row.finePerDayMinor,
      }
    : DEFAULT_SETTINGS;
}

async function requireBookInSchool(
  ctx: DbCtx,
  school: Doc<"schools">,
  bookId: Id<"libraryBooks">,
): Promise<Doc<"libraryBooks">> {
  const book = await ctx.db.get(bookId);
  if (!book || book.schoolId !== school._id) {
    throw appError("NOT_FOUND", "That catalogue entry is not available.");
  }
  return book;
}

async function requireCopyInSchool(
  ctx: DbCtx,
  school: Doc<"schools">,
  copyId: Id<"libraryCopies">,
): Promise<Doc<"libraryCopies">> {
  const copy = await ctx.db.get(copyId);
  if (!copy || copy.schoolId !== school._id) {
    throw appError("NOT_FOUND", "That copy is not available.");
  }
  return copy;
}

async function recordEvent(
  ctx: MutationCtx,
  school: Doc<"schools">,
  entry: {
    bookId: Id<"libraryBooks">;
    copyId: Id<"libraryCopies">;
    type:
      | "acquired"
      | "condition_changed"
      | "status_changed"
      | "issued"
      | "returned"
      | "lost"
      | "adjusted";
    detail?: string;
    actorUserId: Id<"users">;
  },
): Promise<void> {
  await ctx.db.insert("libraryInventoryEvents", {
    organizationId: school.organizationId,
    schoolId: school._id,
    bookId: entry.bookId,
    copyId: entry.copyId,
    type: entry.type,
    ...(entry.detail ? { detail: entry.detail } : {}),
    actorUserId: entry.actorUserId,
    createdAt: Date.now(),
  });
}

interface BorrowerInfo {
  kind: "student" | "staff";
  studentId?: Id<"students">;
  membershipId?: Id<"memberships">;
  name: string;
}

/**
 * Resolves and validates a borrower inside this school. Students must be
 * active students of the school; staff must hold an active membership that
 * covers the school (school-scoped, or organization-wide).
 */
async function resolveBorrower(
  ctx: DbCtx,
  school: Doc<"schools">,
  kind: string,
  studentId: Id<"students"> | undefined,
  membershipId: Id<"memberships"> | undefined,
): Promise<BorrowerInfo> {
  if (kind === "student") {
    if (!studentId) {
      appFieldErrors({ borrowerStudentId: "Choose the student borrowing the item." });
    }
    const student = await ctx.db.get(studentId!);
    if (!student || student.schoolId !== school._id) {
      throw appError("NOT_FOUND", "That student is not available at this school.");
    }
    if (student.status !== "active") {
      throw appError("CONFLICT", "Only active students can borrow library items.");
    }
    return {
      kind: "student",
      studentId: student._id,
      name: `${student.firstName} ${student.lastName}`,
    };
  }
  if (kind === "staff") {
    if (!membershipId) {
      appFieldErrors({ borrowerMembershipId: "Choose the staff member borrowing the item." });
    }
    const membership = await ctx.db.get(membershipId!);
    if (!membership || membership.status !== "active") {
      throw appError("NOT_FOUND", "That staff membership is not available.");
    }
    const schoolScoped =
      membership.schoolId === school._id ||
      (membership.schoolId === undefined &&
        membership.organizationId === school.organizationId &&
        membership.scope !== "platform");
    if (!schoolScoped) {
      throw appError("FORBIDDEN", "That staff member does not belong to this school.");
    }
    const user = await ctx.db.get(membership.userId);
    return {
      kind: "staff",
      membershipId: membership._id,
      name: user?.name ?? user?.email ?? "Staff member",
    };
  }
  throw appError("VALIDATION", "Borrower must be a student or a staff member.");
}

async function activeLoanCountFor(
  ctx: DbCtx,
  schoolId: Id<"schools">,
  borrower: BorrowerInfo,
): Promise<number> {
  const rows = await ctx.db
    .query("libraryLoans")
    .withIndex("by_school_status", (q) =>
      q.eq("schoolId", schoolId).eq("status", "active"),
    )
    .collect();
  return rows.filter((row) =>
    borrower.kind === "student"
      ? row.borrowerStudentId === borrower.studentId
      : row.borrowerMembershipId === borrower.membershipId,
  ).length;
}

/* -------------------------------------------------------------------------- */
/* Dashboard and settings                                                      */
/* -------------------------------------------------------------------------- */

export const libraryDashboard = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "library.read",
    );
    const school = context.school;
    const now = Date.now();

    const loans = await ctx.db
      .query("libraryLoans")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const active = loans.filter((row) => row.status === "active");
    const overdue = active.filter((row) => row.dueAt < now);
    const dueSoon = active.filter(
      (row) => row.dueAt >= now && row.dueAt <= now + 3 * DAY_MS,
    );

    const copies = await ctx.db
      .query("libraryCopies")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const books = await ctx.db
      .query("libraryBooks")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();

    const fines = await ctx.db
      .query("libraryFines")
      .withIndex("by_school_status", (q) =>
        q.eq("schoolId", school._id).eq("status", "open"),
      )
      .collect();

    const bookTitles = new Map(books.map((row) => [row._id, row.title]));

    return {
      counts: {
        titles: books.filter((row) => row.status === "active").length,
        copies: copies.length,
        availableCopies: copies.filter((row) => row.status === "available")
          .length,
        activeLoans: active.length,
        overdueLoans: overdue.length,
        openFines: fines.length,
        openFinesMinor: fines.reduce((sum, row) => sum + row.amountMinor, 0),
      },
      overdue: [...overdue]
        .sort((a, b) => a.dueAt - b.dueAt)
        .slice(0, 10)
        .map((row) => ({
          loanId: row._id,
          title: bookTitles.get(row.bookId) ?? "Unknown title",
          borrowerName: row.borrowerName,
          dueAt: row.dueAt,
          daysOverdue: Math.floor((now - row.dueAt) / DAY_MS),
        })),
      dueSoonCount: dueSoon.length,
      settings: await settingsOf(ctx, school._id),
      can: {
        circulate: context.permissions.has("library.circulate"),
        manage: context.permissions.has("library.manage"),
      },
    };
  },
});

export const librarySettingsQuery = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "library.read",
    );
    return {
      settings: await settingsOf(ctx, context.school._id),
      canManage: context.permissions.has("library.manage"),
    };
  },
});

export const updateLibrarySettings = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    loanDays: v.number(),
    maxLoans: v.number(),
    maxRenewals: v.number(),
    finePerDayMinor: v.number(),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "library.manage",
    );
    assertTenantWritable(context.organization, context.school);
    const errors: Record<string, string> = {};
    if (
      !Number.isInteger(args.loanDays) ||
      args.loanDays < 1 ||
      args.loanDays > 365
    ) {
      errors.loanDays = "Loan period must be a whole number of days (1–365).";
    }
    if (
      !Number.isInteger(args.maxLoans) ||
      args.maxLoans < 1 ||
      args.maxLoans > 50
    ) {
      errors.maxLoans = "Borrowing limit must be a whole number (1–50).";
    }
    if (
      !Number.isInteger(args.maxRenewals) ||
      args.maxRenewals < 0 ||
      args.maxRenewals > 10
    ) {
      errors.maxRenewals = "Renewal limit must be a whole number (0–10).";
    }
    if (
      !Number.isInteger(args.finePerDayMinor) ||
      args.finePerDayMinor < 0 ||
      args.finePerDayMinor > 1_00_00_00
    ) {
      errors.finePerDayMinor = "Daily fine must be a non-negative whole amount.";
    }
    if (Object.keys(errors).length > 0) appFieldErrors(errors);

    const now = Date.now();
    const existing = await ctx.db
      .query("librarySettings")
      .withIndex("by_school", (q) => q.eq("schoolId", context.school._id))
      .unique();
    if (existing) {
      await ctx.db.patch(existing._id, {
        loanDays: args.loanDays,
        maxLoans: args.maxLoans,
        maxRenewals: args.maxRenewals,
        finePerDayMinor: args.finePerDayMinor,
        updatedByUserId: context.access.userId,
        updatedAt: now,
      });
    } else {
      await ctx.db.insert("librarySettings", {
        organizationId: context.school.organizationId,
        schoolId: context.school._id,
        loanDays: args.loanDays,
        maxLoans: args.maxLoans,
        maxRenewals: args.maxRenewals,
        finePerDayMinor: args.finePerDayMinor,
        updatedByUserId: context.access.userId,
        createdAt: now,
        updatedAt: now,
      });
    }
    await auditSchool(ctx, context, {
      action: "library.settings_updated",
      resourceType: "library_settings",
      resourceId: context.school._id,
      metadata: {
        loanDays: args.loanDays,
        maxLoans: args.maxLoans,
        maxRenewals: args.maxRenewals,
        finePerDayMinor: args.finePerDayMinor,
      },
    });
    return { ok: true };
  },
});

/* -------------------------------------------------------------------------- */
/* Catalogue                                                                   */
/* -------------------------------------------------------------------------- */

export const libraryBooks = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    search: v.optional(v.string()),
    materialType: v.optional(v.string()),
    status: v.optional(v.string()),
    page: v.optional(v.number()),
    pageSize: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "library.read",
    );
    const school = context.school;
    const search = (args.search ?? "").trim().toLowerCase();
    const rows = await ctx.db
      .query("libraryBooks")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();

    const filtered = rows.filter((row) => {
      if (args.materialType && args.materialType !== "all") {
        if (row.materialType !== args.materialType) return false;
      }
      if (args.status && args.status !== "all") {
        if (row.status !== args.status) return false;
      }
      if (!search) return true;
      return `${row.title} ${row.authors ?? ""} ${row.isbn ?? ""} ${row.subjectCategory ?? ""}`
        .toLowerCase()
        .includes(search);
    });
    filtered.sort((a, b) => a.title.localeCompare(b.title));
    const page = paginate(filtered, args.page ?? 1, args.pageSize ?? 20);

    const items = [];
    for (const book of page.items) {
      const copies = await ctx.db
        .query("libraryCopies")
        .withIndex("by_book", (q) => q.eq("bookId", book._id))
        .collect();
      items.push({
        id: book._id,
        title: book.title,
        materialType: book.materialType,
        isbn: book.isbn ?? null,
        authors: book.authors ?? null,
        publisher: book.publisher ?? null,
        subjectCategory: book.subjectCategory ?? null,
        language: book.language ?? null,
        edition: book.edition ?? null,
        status: book.status,
        totalCopies: copies.length,
        availableCopies: copies.filter((row) => row.status === "available")
          .length,
        onLoanCopies: copies.filter((row) => row.status === "on_loan").length,
        updatedAt: book.updatedAt,
      });
    }

    return {
      ...page,
      items,
      can: {
        circulate: context.permissions.has("library.circulate"),
        manage: context.permissions.has("library.manage"),
      },
      materialTypes: MATERIAL_TYPES,
    };
  },
});

export const libraryBook = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    bookId: v.id("libraryBooks"),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "library.read",
    );
    const book = await requireBookInSchool(ctx, context.school, args.bookId);
    const copies = await ctx.db
      .query("libraryCopies")
      .withIndex("by_book", (q) => q.eq("bookId", book._id))
      .collect();

    const copyRows = [];
    for (const copy of [...copies].sort((a, b) =>
      a.accessionNumber.localeCompare(b.accessionNumber),
    )) {
      const loan = await ctx.db
        .query("libraryLoans")
        .withIndex("by_copy", (q) => q.eq("copyId", copy._id))
        .order("desc")
        .first();
      const activeLoan =
        loan && loan.status === "active" && loan.copyId === copy._id
          ? loan
          : null;
      copyRows.push({
        id: copy._id,
        accessionNumber: copy.accessionNumber,
        barcode: copy.barcode ?? null,
        condition: copy.condition,
        status: copy.status,
        acquiredAt: copy.acquiredAt ?? null,
        source: copy.source ?? null,
        notes: copy.notes ?? null,
        borrowerName: activeLoan?.borrowerName ?? null,
        dueAt: activeLoan?.dueAt ?? null,
        updatedAt: copy.updatedAt,
      });
    }

    return {
      book: {
        id: book._id,
        title: book.title,
        materialType: book.materialType,
        isbn: book.isbn ?? null,
        authors: book.authors ?? null,
        publisher: book.publisher ?? null,
        subjectCategory: book.subjectCategory ?? null,
        language: book.language ?? null,
        edition: book.edition ?? null,
        description: book.description ?? null,
        status: book.status,
        createdAt: book.createdAt,
        updatedAt: book.updatedAt,
      },
      copies: copyRows,
      can: {
        circulate: context.permissions.has("library.circulate"),
        manage: context.permissions.has("library.manage"),
      },
    };
  },
});

export const createLibraryBook = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    title: v.string(),
    materialType: v.string(),
    isbn: v.optional(v.string()),
    authors: v.optional(v.string()),
    publisher: v.optional(v.string()),
    subjectCategory: v.optional(v.string()),
    language: v.optional(v.string()),
    edition: v.optional(v.string()),
    description: v.optional(v.string()),
    /** Optional first copy created together with the title. */
    initialCopies: v.optional(v.number()),
    accessionPrefix: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "library.manage",
    );
    assertTenantWritable(context.organization, context.school);
    // Subscription entitlement: the plan must include the library module.
    await requireEntitlement(ctx, args.organizationId, "library");
    const school = context.school;
    const title = text(args.title, "Title", 2, 300);
    const materialType = oneOf(
      args.materialType,
      MATERIAL_TYPES,
      "Material type",
    );
    const isbn = optionalText(args.isbn ?? "", "ISBN", 40);
    const authors = optionalText(args.authors ?? "", "Authors", 300);
    const publisher = optionalText(args.publisher ?? "", "Publisher", 200);
    const subjectCategory = optionalText(
      args.subjectCategory ?? "",
      "Subject",
      120,
    );
    const language = optionalText(args.language ?? "", "Language", 60);
    const edition = optionalText(args.edition ?? "", "Edition", 60);
    const description = optionalText(
      args.description ?? "",
      "Description",
      1000,
    );

    const initialCopies = args.initialCopies ?? 0;
    if (
      !Number.isInteger(initialCopies) ||
      initialCopies < 0 ||
      initialCopies > 500
    ) {
      appFieldErrors({ initialCopies: "Initial copies must be between 0 and 500." });
    }

    const now = Date.now();
    const bookId = await ctx.db.insert("libraryBooks", {
      organizationId: school.organizationId,
      schoolId: school._id,
      title,
      materialType,
      ...(isbn ? { isbn } : {}),
      ...(authors ? { authors } : {}),
      ...(publisher ? { publisher } : {}),
      ...(subjectCategory ? { subjectCategory } : {}),
      ...(language ? { language } : {}),
      ...(edition ? { edition } : {}),
      ...(description ? { description } : {}),
      status: "active",
      createdByUserId: context.access.userId,
      createdAt: now,
      updatedAt: now,
    });

    let copiesCreated = 0;
    if (initialCopies > 0) {
      const prefix = optionalText(
        args.accessionPrefix ?? "",
        "Accession prefix",
        12,
      );
      const existingCopies = await ctx.db
        .query("libraryCopies")
        .withIndex("by_school", (q) => q.eq("schoolId", school._id))
        .collect();
      const usedAccessions = new Set(
        existingCopies.map((row) => row.accessionNumber),
      );
      let sequence = 1;
      const generated: string[] = [];
      while (generated.length < initialCopies) {
        const candidate = `${prefix ? prefix.toUpperCase() + "-" : "ACC-"}${String(sequence).padStart(5, "0")}`;
        sequence += 1;
        if (usedAccessions.has(candidate)) continue;
        usedAccessions.add(candidate);
        generated.push(candidate);
        if (sequence > initialCopies + usedAccessions.size + 5000) break;
      }
      for (const accessionNumber of generated) {
        const copyId = await ctx.db.insert("libraryCopies", {
          organizationId: school.organizationId,
          schoolId: school._id,
          bookId,
          accessionNumber,
          condition: "new",
          status: "available",
          acquiredAt: now,
          createdAt: now,
          updatedAt: now,
        });
        await recordEvent(ctx, school, {
          bookId,
          copyId,
          type: "acquired",
          detail: `Copy created with catalogue entry`,
          actorUserId: context.access.userId,
        });
        copiesCreated += 1;
      }
    }

    await auditSchool(ctx, context, {
      action: "library.book_created",
      resourceType: "library_book",
      resourceId: bookId,
      metadata: { title, materialType, copiesCreated },
    });
    return { bookId, copiesCreated };
  },
});

export const updateLibraryBook = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    bookId: v.id("libraryBooks"),
    title: v.string(),
    materialType: v.string(),
    isbn: v.optional(v.string()),
    authors: v.optional(v.string()),
    publisher: v.optional(v.string()),
    subjectCategory: v.optional(v.string()),
    language: v.optional(v.string()),
    edition: v.optional(v.string()),
    description: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "library.manage",
    );
    assertTenantWritable(context.organization, context.school);
    const school = context.school;
    const book = await requireBookInSchool(ctx, school, args.bookId);
    const title = text(args.title, "Title", 2, 300);
    const materialType = oneOf(
      args.materialType,
      MATERIAL_TYPES,
      "Material type",
    );
    const isbn = optionalText(args.isbn ?? "", "ISBN", 40);
    const authors = optionalText(args.authors ?? "", "Authors", 300);
    const publisher = optionalText(args.publisher ?? "", "Publisher", 200);
    const subjectCategory = optionalText(
      args.subjectCategory ?? "",
      "Subject",
      120,
    );
    const language = optionalText(args.language ?? "", "Language", 60);
    const edition = optionalText(args.edition ?? "", "Edition", 60);
    const description = optionalText(
      args.description ?? "",
      "Description",
      1000,
    );

    await ctx.db.patch(book._id, {
      title,
      materialType,
      isbn: isbn ?? undefined,
      authors: authors ?? undefined,
      publisher: publisher ?? undefined,
      subjectCategory: subjectCategory ?? undefined,
      language: language ?? undefined,
      edition: edition ?? undefined,
      description: description ?? undefined,
      updatedAt: Date.now(),
    });
    await auditSchool(ctx, context, {
      action: "library.book_updated",
      resourceType: "library_book",
      resourceId: book._id,
      metadata: { title, materialType },
    });
    return { bookId: book._id };
  },
});

export const setLibraryBookStatus = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    bookId: v.id("libraryBooks"),
    status: v.string(),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "library.manage",
    );
    assertTenantWritable(context.organization, context.school);
    const school = context.school;
    const book = await requireBookInSchool(ctx, school, args.bookId);
    const status = oneOf(
      args.status,
      ["active", "archived"] as const,
      "Status",
    );
    if (status === "archived") {
      const copies = await ctx.db
        .query("libraryCopies")
        .withIndex("by_book", (q) => q.eq("bookId", book._id))
        .collect();
      const onLoan = copies.find((row) => row.status === "on_loan");
      if (onLoan) {
        throw appError(
          "CONFLICT",
          "Copies of this title are on loan. Return them before archiving.",
        );
      }
    }
    await ctx.db.patch(book._id, { status, updatedAt: Date.now() });
    await auditSchool(ctx, context, {
      action: "library.book_status_changed",
      resourceType: "library_book",
      resourceId: book._id,
      metadata: { from: book.status, to: status },
    });
    return { status };
  },
});

/* -------------------------------------------------------------------------- */
/* Physical copies                                                             */
/* -------------------------------------------------------------------------- */

export const addLibraryCopy = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    bookId: v.id("libraryBooks"),
    accessionNumber: v.string(),
    barcode: v.optional(v.string()),
    condition: v.string(),
    acquiredAt: v.optional(v.number()),
    source: v.optional(v.string()),
    notes: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "library.manage",
    );
    assertTenantWritable(context.organization, context.school);
    const school = context.school;
    const book = await requireBookInSchool(ctx, school, args.bookId);
    if (book.status !== "active") {
      throw appError("CONFLICT", "Copies can only be added to active titles.");
    }
    const accessionNumber = text(args.accessionNumber, "Accession number", 1, 40);
    const existing = await ctx.db
      .query("libraryCopies")
      .withIndex("by_accession", (q) =>
        q.eq("schoolId", school._id).eq("accessionNumber", accessionNumber),
      )
      .unique();
    if (existing) {
      appFieldErrors({
        accessionNumber: `Accession number "${accessionNumber}" is already in use at this school.`,
      });
    }
    const condition = oneOf(args.condition, CONDITIONS, "Condition");
    const barcode = optionalText(args.barcode ?? "", "Barcode", 60);
    const source = optionalText(args.source ?? "", "Source", 120);
    const notes = optionalText(args.notes ?? "", "Notes", 500);
    const acquiredAt =
      args.acquiredAt === undefined ? Date.now() : day(args.acquiredAt, "Acquisition date");

    const now = Date.now();
    const copyId = await ctx.db.insert("libraryCopies", {
      organizationId: school.organizationId,
      schoolId: school._id,
      bookId: book._id,
      accessionNumber,
      ...(barcode ? { barcode } : {}),
      condition,
      status: "available",
      acquiredAt,
      ...(source ? { source } : {}),
      ...(notes ? { notes } : {}),
      createdAt: now,
      updatedAt: now,
    });
    await recordEvent(ctx, school, {
      bookId: book._id,
      copyId,
      type: "acquired",
      detail: source ? `Acquired from ${source}` : "Copy added to inventory",
      actorUserId: context.access.userId,
    });
    await auditSchool(ctx, context, {
      action: "library.copy_added",
      resourceType: "library_copy",
      resourceId: copyId,
      metadata: { bookId: book._id, accessionNumber, condition },
    });
    return { copyId };
  },
});

export const updateLibraryCopy = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    copyId: v.id("libraryCopies"),
    condition: v.string(),
    status: v.string(),
    notes: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "library.manage",
    );
    assertTenantWritable(context.organization, context.school);
    const school = context.school;
    const copy = await requireCopyInSchool(ctx, school, args.copyId);
    const condition = oneOf(args.condition, CONDITIONS, "Condition");
    const status = oneOf(
      args.status,
      ["available", "withdrawn", "on_loan", "lost"] as const,
      "Status",
    );
    const notes = optionalText(args.notes ?? "", "Notes", 500);

    if (status !== copy.status) {
      if (copy.status === "on_loan") {
        throw appError(
          "CONFLICT",
          "This copy is on loan. Return it before changing its status.",
        );
      }
      if (copy.status === "lost") {
        throw appError(
          "CONFLICT",
          "A lost copy is resolved through the lost-item workflow.",
        );
      }
      if (status === "on_loan" || status === "lost") {
        throw appError(
          "VALIDATION",
          "Copies become available/on-loan/lost through circulation, not here.",
        );
      }
    }

    const now = Date.now();
    const changes: Record<string, unknown> = { updatedAt: now };
    if (condition !== copy.condition) changes.condition = condition;
    if (status !== copy.status) changes.status = status;
    if (notes !== (copy.notes ?? undefined)) changes.notes = notes ?? undefined;
    await ctx.db.patch(copy._id, changes);

    if (condition !== copy.condition) {
      await recordEvent(ctx, school, {
        bookId: copy.bookId,
        copyId: copy._id,
        type: "condition_changed",
        detail: `${copy.condition} → ${condition}`,
        actorUserId: context.access.userId,
      });
    }
    if (status !== copy.status) {
      await recordEvent(ctx, school, {
        bookId: copy.bookId,
        copyId: copy._id,
        type: "status_changed",
        detail: `${copy.status} → ${status}`,
        actorUserId: context.access.userId,
      });
    }
    await auditSchool(ctx, context, {
      action: "library.copy_updated",
      resourceType: "library_copy",
      resourceId: copy._id,
      metadata: { condition, status },
    });
    return { copyId: copy._id };
  },
});

/* -------------------------------------------------------------------------- */
/* Circulation                                                                 */
/* -------------------------------------------------------------------------- */

export const libraryLoans = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    status: v.optional(v.string()),
    search: v.optional(v.string()),
    page: v.optional(v.number()),
    pageSize: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "library.read",
    );
    const school = context.school;
    const now = Date.now();
    const statusFilter = args.status ?? "all";

    const rows = await ctx.db
      .query("libraryLoans")
      .withIndex(
        statusFilter === "active" || statusFilter === "returned" || statusFilter === "lost"
          ? "by_school_status"
          : "by_school",
        (q) =>
          statusFilter === "active" || statusFilter === "returned" || statusFilter === "lost"
            ? q.eq("schoolId", school._id).eq("status", statusFilter as "active")
            : q.eq("schoolId", school._id),
      )
      .collect();

    const books = await ctx.db
      .query("libraryBooks")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const bookTitles = new Map(books.map((row) => [row._id, row.title]));
    const copies = await ctx.db
      .query("libraryCopies")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const accessions = new Map(copies.map((row) => [row._id, row.accessionNumber]));

    const search = (args.search ?? "").trim().toLowerCase();
    const filtered = rows.filter((row) => {
      if (statusFilter === "overdue" && !(row.status === "active" && row.dueAt < now)) {
        return false;
      }
      if (!search) return true;
      return `${row.borrowerName} ${bookTitles.get(row.bookId) ?? ""} ${accessions.get(row.copyId) ?? ""}`
        .toLowerCase()
        .includes(search);
    });
    filtered.sort((a, b) => b.issuedAt - a.issuedAt);
    const page = paginate(filtered, args.page ?? 1, args.pageSize ?? 20);

    return {
      ...page,
      items: page.items.map((row) => ({
        id: row._id,
        bookId: row.bookId,
        title: bookTitles.get(row.bookId) ?? "Unknown title",
        copyId: row.copyId,
        accessionNumber: accessions.get(row.copyId) ?? "—",
        borrowerKind: row.borrowerKind,
        borrowerName: row.borrowerName,
        issuedAt: row.issuedAt,
        dueAt: row.dueAt,
        returnedAt: row.returnedAt ?? null,
        renewedCount: row.renewedCount,
        status: row.status,
        overdue:
          row.status === "active" && row.dueAt < now
            ? Math.floor((now - row.dueAt) / DAY_MS)
            : 0,
      })),
      can: {
        circulate: context.permissions.has("library.circulate"),
        manage: context.permissions.has("library.manage"),
      },
    };
  },
});

export const issueLoan = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    copyId: v.id("libraryCopies"),
    borrowerKind: v.string(),
    borrowerStudentId: v.optional(v.id("students")),
    borrowerMembershipId: v.optional(v.id("memberships")),
    notes: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "library.circulate",
    );
    assertTenantWritable(context.organization, context.school);
    const school = context.school;
    const copy = await requireCopyInSchool(ctx, school, args.copyId);
    const book = await requireBookInSchool(ctx, school, copy.bookId);
    if (book.status !== "active") {
      throw appError("CONFLICT", "This title is archived and cannot be borrowed.");
    }
    // Atomic revalidation: inside the mutation transaction this read plus the
    // status patch means a second concurrent issue for the same copy fails.
    if (copy.status !== "available") {
      throw appError(
        "CONFLICT",
        copy.status === "on_loan"
          ? "This copy has already been issued."
          : "This copy is not available for borrowing.",
      );
    }
    const kind = oneOf(args.borrowerKind, ["student", "staff"] as const, "Borrower type");
    const borrower = await resolveBorrower(
      ctx,
      school,
      kind,
      args.borrowerStudentId,
      args.borrowerMembershipId,
    );
    const settings = await settingsOf(ctx, school._id);
    const activeCount = await activeLoanCountFor(ctx, school._id, borrower);
    if (activeCount >= settings.maxLoans) {
      throw appError(
        "CONFLICT",
        `${borrower.name} already has ${activeCount} active loans; the limit is ${settings.maxLoans}.`,
      );
    }
    const notes = optionalText(args.notes ?? "", "Notes", 300);
    const now = Date.now();
    const dueAt = now + settings.loanDays * DAY_MS;

    const loanId = await ctx.db.insert("libraryLoans", {
      organizationId: school.organizationId,
      schoolId: school._id,
      bookId: book._id,
      copyId: copy._id,
      borrowerKind: borrower.kind,
      ...(borrower.studentId ? { borrowerStudentId: borrower.studentId } : {}),
      ...(borrower.membershipId
        ? { borrowerMembershipId: borrower.membershipId }
        : {}),
      borrowerName: borrower.name,
      issuedAt: now,
      dueAt,
      renewedCount: 0,
      status: "active",
      issuedByUserId: context.access.userId,
      ...(notes ? { notes } : {}),
      createdAt: now,
      updatedAt: now,
    });
    await ctx.db.patch(copy._id, { status: "on_loan", updatedAt: now });
    await recordEvent(ctx, school, {
      bookId: book._id,
      copyId: copy._id,
      type: "issued",
      detail: `Issued to ${borrower.name}`,
      actorUserId: context.access.userId,
    });
    await auditSchool(ctx, context, {
      action: "library.item_issued",
      resourceType: "library_loan",
      resourceId: loanId,
      metadata: {
        copyId: copy._id,
        bookId: book._id,
        borrowerKind: borrower.kind,
        borrowerName: borrower.name,
        dueAt,
      },
    });
    return { loanId, dueAt };
  },
});

export const returnLoan = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    loanId: v.id("libraryLoans"),
    returnCondition: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "library.circulate",
    );
    assertTenantWritable(context.organization, context.school);
    const school = context.school;
    const loan = await ctx.db.get(args.loanId);
    if (!loan || loan.schoolId !== school._id) {
      throw appError("NOT_FOUND", "That loan is not available.");
    }
    if (loan.status !== "active") {
      throw appError("CONFLICT", "This loan has already been closed.");
    }
    const copy = await requireCopyInSchool(ctx, school, loan.copyId);
    const now = Date.now();
    const settings = await settingsOf(ctx, school._id);

    const daysOverdue = now > loan.dueAt ? Math.ceil((now - loan.dueAt) / DAY_MS) : 0;
    const fineAmountMinor = daysOverdue * settings.finePerDayMinor;
    if (fineAmountMinor > 0) {
      const existingFines = await ctx.db
        .query("libraryFines")
        .withIndex("by_loan", (q) => q.eq("loanId", loan._id))
        .collect();
      const alreadyFined = existingFines.some(
        (row) => row.type === "overdue" && row.status !== "waived",
      );
      if (!alreadyFined) {
        await ctx.db.insert("libraryFines", {
          organizationId: school.organizationId,
          schoolId: school._id,
          loanId: loan._id,
          borrowerKind: loan.borrowerKind,
          ...(loan.borrowerStudentId
            ? { borrowerStudentId: loan.borrowerStudentId }
            : {}),
          ...(loan.borrowerMembershipId
            ? { borrowerMembershipId: loan.borrowerMembershipId }
            : {}),
          borrowerName: loan.borrowerName,
          type: "overdue",
          amountMinor: fineAmountMinor,
          reason: `${daysOverdue} day(s) overdue at ${settings.finePerDayMinor} minor units per day`,
          status: "open",
          createdByUserId: context.access.userId,
          createdAt: now,
          updatedAt: now,
        });
      }
    }

    const returnCondition = args.returnCondition
      ? oneOf(args.returnCondition, CONDITIONS, "Return condition")
      : copy.condition;
    await ctx.db.patch(loan._id, {
      status: "returned",
      returnedAt: now,
      returnedByUserId: context.access.userId,
      returnCondition,
      updatedAt: now,
    });
    const copyChanges: Record<string, unknown> = {
      status: "available",
      updatedAt: now,
    };
    if (returnCondition !== copy.condition) copyChanges.condition = returnCondition;
    await ctx.db.patch(copy._id, copyChanges);

    await recordEvent(ctx, school, {
      bookId: loan.bookId,
      copyId: copy._id,
      type: "returned",
      detail:
        daysOverdue > 0
          ? `Returned ${daysOverdue} day(s) overdue`
          : "Returned on time",
      actorUserId: context.access.userId,
    });
    if (returnCondition !== copy.condition) {
      await recordEvent(ctx, school, {
        bookId: loan.bookId,
        copyId: copy._id,
        type: "condition_changed",
        detail: `${copy.condition} → ${returnCondition} on return`,
        actorUserId: context.access.userId,
      });
    }
    await auditSchool(ctx, context, {
      action: "library.item_returned",
      resourceType: "library_loan",
      resourceId: loan._id,
      metadata: {
        copyId: copy._id,
        daysOverdue,
        fineAmountMinor,
        returnCondition,
      },
    });
    return { daysOverdue, fineAmountMinor };
  },
});

export const renewLoan = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    loanId: v.id("libraryLoans"),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "library.circulate",
    );
    assertTenantWritable(context.organization, context.school);
    const school = context.school;
    const loan = await ctx.db.get(args.loanId);
    if (!loan || loan.schoolId !== school._id) {
      throw appError("NOT_FOUND", "That loan is not available.");
    }
    if (loan.status !== "active") {
      throw appError("CONFLICT", "Only active loans can be renewed.");
    }
    const now = Date.now();
    if (loan.dueAt < now) {
      throw appError(
        "CONFLICT",
        "This item is already overdue. Return it and settle any fine before renewing.",
      );
    }
    const settings = await settingsOf(ctx, school._id);
    if (loan.renewedCount >= settings.maxRenewals) {
      throw appError(
        "CONFLICT",
        `Renewal limit reached (${settings.maxRenewals}).`,
      );
    }
    const copy = await requireCopyInSchool(ctx, school, loan.copyId);
    if (copy.status !== "on_loan") {
      throw appError("CONFLICT", "This copy is no longer on loan.");
    }
    const dueAt = now + settings.loanDays * DAY_MS;
    await ctx.db.patch(loan._id, {
      dueAt,
      renewedCount: loan.renewedCount + 1,
      updatedAt: now,
    });
    await auditSchool(ctx, context, {
      action: "library.loan_renewed",
      resourceType: "library_loan",
      resourceId: loan._id,
      metadata: {
        copyId: loan.copyId,
        renewedCount: loan.renewedCount + 1,
        dueAt,
      },
    });
    return { dueAt, renewedCount: loan.renewedCount + 1 };
  },
});

export const markCopyLost = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    copyId: v.id("libraryCopies"),
    replacementAmountMinor: v.optional(v.number()),
    reason: v.string(),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "library.manage",
    );
    assertTenantWritable(context.organization, context.school);
    const school = context.school;
    const copy = await requireCopyInSchool(ctx, school, args.copyId);
    if (copy.status === "lost") {
      throw appError("CONFLICT", "This copy is already marked lost.");
    }
    if (copy.status === "withdrawn") {
      throw appError("CONFLICT", "Withdrawn copies cannot be marked lost.");
    }
    const reason = text(args.reason, "Reason", 2, 300);
    const replacementAmountMinor = args.replacementAmountMinor ?? 0;
    if (
      !Number.isInteger(replacementAmountMinor) ||
      replacementAmountMinor < 0 ||
      replacementAmountMinor > 1_00_00_00
    ) {
      appFieldErrors({
        replacementAmountMinor: "Replacement amount must be a non-negative whole amount.",
      });
    }

    const now = Date.now();
    const activeLoanRows = await ctx.db
      .query("libraryLoans")
      .withIndex("by_copy", (q) => q.eq("copyId", copy._id))
      .collect();
    const activeLoan = activeLoanRows.find((row) => row.status === "active");
    if (activeLoan) {
      await ctx.db.patch(activeLoan._id, {
        status: "lost",
        updatedAt: now,
      });
      if (replacementAmountMinor > 0) {
        await ctx.db.insert("libraryFines", {
          organizationId: school.organizationId,
          schoolId: school._id,
          loanId: activeLoan._id,
          borrowerKind: activeLoan.borrowerKind,
          ...(activeLoan.borrowerStudentId
            ? { borrowerStudentId: activeLoan.borrowerStudentId }
            : {}),
          ...(activeLoan.borrowerMembershipId
            ? { borrowerMembershipId: activeLoan.borrowerMembershipId }
            : {}),
          borrowerName: activeLoan.borrowerName,
          type: "lost",
          amountMinor: replacementAmountMinor,
          reason,
          status: "open",
          createdByUserId: context.access.userId,
          createdAt: now,
          updatedAt: now,
        });
      }
    }
    await ctx.db.patch(copy._id, { status: "lost", updatedAt: now });
    await recordEvent(ctx, school, {
      bookId: copy.bookId,
      copyId: copy._id,
      type: "lost",
      detail: reason,
      actorUserId: context.access.userId,
    });
    await auditSchool(ctx, context, {
      action: "library.copy_lost",
      resourceType: "library_copy",
      resourceId: copy._id,
      metadata: {
        hadActiveLoan: Boolean(activeLoan),
        replacementAmountMinor,
        reason,
      },
    });
    return { ok: true };
  },
});

/* -------------------------------------------------------------------------- */
/* Fines ledger (never posted to school finance)                               */
/* -------------------------------------------------------------------------- */

export const libraryFines = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    status: v.optional(v.string()),
    search: v.optional(v.string()),
    page: v.optional(v.number()),
    pageSize: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "library.read",
    );
    const school = context.school;
    const statusFilter = args.status ?? "all";
    const rows = await ctx.db
      .query("libraryFines")
      .withIndex(
        statusFilter === "open" || statusFilter === "waived" || statusFilter === "settled"
          ? "by_school_status"
          : "by_school",
        (q) =>
          statusFilter === "open" || statusFilter === "waived" || statusFilter === "settled"
            ? q.eq("schoolId", school._id).eq("status", statusFilter as "open")
            : q.eq("schoolId", school._id),
      )
      .collect();
    const search = (args.search ?? "").trim().toLowerCase();
    const filtered = rows.filter(
      (row) => !search || row.borrowerName.toLowerCase().includes(search),
    );
    filtered.sort((a, b) => b.createdAt - a.createdAt);
    const page = paginate(filtered, args.page ?? 1, args.pageSize ?? 20);
    return {
      ...page,
      items: page.items.map((row) => ({
        id: row._id,
        loanId: row.loanId,
        borrowerKind: row.borrowerKind,
        borrowerName: row.borrowerName,
        type: row.type,
        amountMinor: row.amountMinor,
        reason: row.reason ?? null,
        status: row.status,
        createdAt: row.createdAt,
        resolvedAt: row.resolvedAt ?? null,
        resolutionNote: row.resolutionNote ?? null,
      })),
      totals: {
        openMinor: rows
          .filter((row) => row.status === "open")
          .reduce((sum, row) => sum + row.amountMinor, 0),
        settledMinor: rows
          .filter((row) => row.status === "settled")
          .reduce((sum, row) => sum + row.amountMinor, 0),
        waivedMinor: rows
          .filter((row) => row.status === "waived")
          .reduce((sum, row) => sum + row.amountMinor, 0),
      },
      canManage: context.permissions.has("library.manage"),
    };
  },
});

export const resolveLibraryFine = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    fineId: v.id("libraryFines"),
    action: v.string(),
    note: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "library.manage",
    );
    assertTenantWritable(context.organization, context.school);
    const school = context.school;
    const fine = await ctx.db.get(args.fineId);
    if (!fine || fine.schoolId !== school._id) {
      throw appError("NOT_FOUND", "That fine is not available.");
    }
    if (fine.status !== "open") {
      throw appError("CONFLICT", "This fine has already been resolved.");
    }
    const action = oneOf(args.action, ["waived", "settled"] as const, "Action");
    const note = optionalText(args.note ?? "", "Note", 300);
    const now = Date.now();
    await ctx.db.patch(fine._id, {
      status: action,
      resolvedAt: now,
      resolvedByUserId: context.access.userId,
      ...(note ? { resolutionNote: note } : {}),
      updatedAt: now,
    });
    await auditSchool(ctx, context, {
      action: `library.fine_${action}`,
      resourceType: "library_fine",
      resourceId: fine._id,
      metadata: {
        amountMinor: fine.amountMinor,
        borrowerName: fine.borrowerName,
        ...(note ? { note } : {}),
      },
    });
    return { status: action };
  },
});

/* -------------------------------------------------------------------------- */
/* Reports                                                                     */
/* -------------------------------------------------------------------------- */

export const libraryReport = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "library.read",
    );
    const school = context.school;
    const now = Date.now();

    const loans = await ctx.db
      .query("libraryLoans")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const books = await ctx.db
      .query("libraryBooks")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const bookTitles = new Map(books.map((row) => [row._id, row.title]));
    const fines = await ctx.db
      .query("libraryFines")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();

    const statusCounts = {
      active: loans.filter((row) => row.status === "active").length,
      returned: loans.filter((row) => row.status === "returned").length,
      lost: loans.filter((row) => row.status === "lost").length,
      overdue: loans.filter((row) => row.status === "active" && row.dueAt < now)
        .length,
    };

    const borrowCounts = new Map<string, number>();
    for (const loan of loans) {
      const key = String(loan.bookId);
      borrowCounts.set(key, (borrowCounts.get(key) ?? 0) + 1);
    }
    const topBorrowed = [...borrowCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([bookId, timesBorrowed]) => ({
        bookId,
        title: bookTitles.get(bookId as Id<"libraryBooks">) ?? "Unknown title",
        timesBorrowed,
      }));

    const overdue = loans
      .filter((row) => row.status === "active" && row.dueAt < now)
      .sort((a, b) => a.dueAt - b.dueAt)
      .slice(0, 50)
      .map((row) => ({
        loanId: row._id,
        title: bookTitles.get(row.bookId) ?? "Unknown title",
        borrowerName: row.borrowerName,
        dueAt: row.dueAt,
        daysOverdue: Math.floor((now - row.dueAt) / DAY_MS),
      }));

    const fineTotals = {
      openMinor: fines
        .filter((row) => row.status === "open")
        .reduce((sum, row) => sum + row.amountMinor, 0),
      settledMinor: fines
        .filter((row) => row.status === "settled")
        .reduce((sum, row) => sum + row.amountMinor, 0),
      waivedMinor: fines
        .filter((row) => row.status === "waived")
        .reduce((sum, row) => sum + row.amountMinor, 0),
      count: fines.length,
    };

    return { statusCounts, topBorrowed, overdue, fineTotals };
  },
});

/** Lightweight picker of active students for the issue-item dialog. */
export const libraryStudentPicker = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    search: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "library.circulate",
    );
    const search = (args.search ?? "").trim().toLowerCase();
    if (!search) return { students: [] };
    const rows = await ctx.db
      .query("students")
      .withIndex("by_school", (q) => q.eq("schoolId", context.school._id))
      .collect();
    const matches = rows
      .filter(
        (row) =>
          row.status === "active" &&
          `${row.firstName} ${row.lastName} ${row.admissionNumber}`
            .toLowerCase()
            .includes(search),
      )
      .slice(0, 20)
      .map((row) => ({
        studentId: row._id,
        name: `${row.firstName} ${row.lastName}`,
        admissionNumber: row.admissionNumber,
      }));
    return { students: matches };
  },
});

/** Active staff of this school for the issue-item dialog. */
export const libraryStaffPicker = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    search: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "library.circulate",
    );
    const school = context.school;
    const search = (args.search ?? "").trim().toLowerCase();
    const memberships = await ctx.db
      .query("memberships")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const rows = [];
    for (const membership of memberships) {
      if (membership.status !== "active") continue;
      if (membership.schoolId !== school._id) continue;
      const user = await ctx.db.get(membership.userId);
      const name = user?.name ?? user?.email ?? "Staff member";
      if (
        search &&
        !`${name} ${membership.jobTitle ?? ""}`.toLowerCase().includes(search)
      ) {
        continue;
      }
      rows.push({
        membershipId: membership._id,
        name,
        jobTitle: membership.jobTitle ?? null,
      });
      if (rows.length >= 20) break;
    }
    return { staff: rows };
  },
});

/** Available copies for the issue-item dialog, matched by accession or title. */
export const libraryAvailableCopies = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    search: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "library.circulate",
    );
    const search = (args.search ?? "").trim().toLowerCase();
    const books = await ctx.db
      .query("libraryBooks")
      .withIndex("by_school_status", (q) =>
        q.eq("schoolId", context.school._id).eq("status", "active"),
      )
      .collect();
    const bookTitles = new Map(books.map((row) => [row._id, row.title]));
    const copies = await ctx.db
      .query("libraryCopies")
      .withIndex("by_school", (q) => q.eq("schoolId", context.school._id))
      .collect();
    const matches = copies
      .filter(
        (row) =>
          row.status === "available" &&
          (!search ||
            `${row.accessionNumber} ${bookTitles.get(row.bookId) ?? ""}`
              .toLowerCase()
              .includes(search)),
      )
      .slice(0, 20)
      .map((row) => ({
        copyId: row._id,
        accessionNumber: row.accessionNumber,
        bookId: row.bookId,
        title: bookTitles.get(row.bookId) ?? "Unknown title",
      }));
    return { copies: matches };
  },
});
