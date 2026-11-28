/**
 * Student ID cards.
 *
 * A school builds a card batch from the student directory, prints or saves it
 * as a PDF, and can raise a print request. Print requests are school records
 * that platform staff pick up in the platform console, print and ship.
 */
import { v } from "convex/values";
import { Doc, Id } from "./_generated/dataModel";
import { mutation, query } from "./_generated/server";
import { schoolCardIdentity } from "./branding";
import { appError, appFieldErrors } from "./lib/errors";
import {
  assertTenantWritable,
  auditSchool,
  optionalText,
  schoolContext,
} from "./lib/school";
import { requirePlatform } from "./platform";

export const ID_CARD_TEMPLATES = [
  {
    key: "landscape-classic",
    label: "Landscape · Classic",
    orientation: "landscape",
  },
  {
    key: "landscape-banner",
    label: "Landscape · Banner",
    orientation: "landscape",
  },
  {
    key: "portrait-classic",
    label: "Portrait · Classic",
    orientation: "portrait",
  },
  {
    key: "portrait-badge",
    label: "Portrait · Badge",
    orientation: "portrait",
  },
] as const;

export const PRINT_REQUEST_STATUSES = [
  "pending",
  "in_production",
  "shipped",
  "cancelled",
] as const;

const MAX_CARDS_PER_BATCH = 400;
const MAX_CARDS_PER_REQUEST = 500;

function addressOf(parts: (string | undefined | null)[]): string {
  return parts
    .map((part) => (part ?? "").trim())
    .filter(Boolean)
    .join(", ");
}

/* -------------------------------------------------------------------------- */
/* Card batch                                                                  */
/* -------------------------------------------------------------------------- */

export const batch = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    academicYearId: v.optional(v.id("academicYears")),
    classId: v.optional(v.id("classes")),
    sectionId: v.optional(v.id("sections")),
    search: v.optional(v.string()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "student.read",
    );
    const { school } = context;

    const [years, classes, sections, students, enrollments, guardians] =
      await Promise.all([
        ctx.db
          .query("academicYears")
          .withIndex("by_school", (q) => q.eq("schoolId", school._id))
          .collect(),
        ctx.db
          .query("classes")
          .withIndex("by_school", (q) => q.eq("schoolId", school._id))
          .collect(),
        ctx.db
          .query("sections")
          .withIndex("by_school", (q) => q.eq("schoolId", school._id))
          .collect(),
        ctx.db
          .query("students")
          .withIndex("by_school", (q) => q.eq("schoolId", school._id))
          .collect(),
        ctx.db
          .query("enrollments")
          .withIndex("by_school", (q) => q.eq("schoolId", school._id))
          .collect(),
        ctx.db
          .query("studentGuardians")
          .withIndex("by_school", (q) => q.eq("schoolId", school._id))
          .collect(),
      ]);

    const yearNames = new Map(years.map((year) => [year._id, year.name]));
    const classNames = new Map(classes.map((entry) => [entry._id, entry.name]));
    const sectionNames = new Map(
      sections.map((entry) => [entry._id, entry.name]),
    );

    const yearFilter =
      args.academicYearId ??
      years.find((year) => year.isActive)?._id ??
      null;

    const activePlacements = enrollments.filter(
      (entry) =>
        entry.status === "active" &&
        (!yearFilter || entry.academicYearId === yearFilter),
    );

    // One placement per student: the newest active enrollment in the selected
    // year, falling back to any active enrollment when the year has none.
    const placementByStudent = new Map<Id<"students">, Doc<"enrollments">>();
    for (const placement of [...activePlacements].sort(
      (a, b) => b.createdAt - a.createdAt,
    )) {
      if (!placementByStudent.has(placement.studentId)) {
        placementByStudent.set(placement.studentId, placement);
      }
    }
    if (yearFilter) {
      for (const placement of [...enrollments]
        .filter((entry) => entry.status === "active")
        .sort((a, b) => b.createdAt - a.createdAt)) {
        if (!placementByStudent.has(placement.studentId)) {
          placementByStudent.set(placement.studentId, placement);
        }
      }
    }

    const primaryGuardian = new Map<Id<"students">, Doc<"studentGuardians">>();
    for (const guardian of guardians) {
      const current = primaryGuardian.get(guardian.studentId);
      if (!current || (guardian.isPrimary && !current.isPrimary)) {
        primaryGuardian.set(guardian.studentId, guardian);
      }
    }

    const search = (args.search ?? "").trim().toLowerCase();
    const matched = students
      .filter((student) => student.status === "active")
      .filter((student) => {
        const placement = placementByStudent.get(student._id);
        if (args.classId && placement?.classId !== args.classId) return false;
        if (args.sectionId && placement?.sectionId !== args.sectionId) {
          return false;
        }
        if (!search) return true;
        return `${student.admissionNumber} ${student.firstName} ${student.middleName ?? ""} ${student.lastName} ${student.preferredName ?? ""}`
          .toLowerCase()
          .includes(search);
      })
      .sort((a, b) => {
        const left = placementByStudent.get(a._id);
        const right = placementByStudent.get(b._id);
        const classCompare = (left ? classNames.get(left.classId) ?? "" : "").localeCompare(
          right ? classNames.get(right.classId) ?? "" : "",
        );
        if (classCompare !== 0) return classCompare;
        const sectionCompare = (
          left ? sectionNames.get(left.sectionId) ?? "" : ""
        ).localeCompare(right ? sectionNames.get(right.sectionId) ?? "" : "");
        if (sectionCompare !== 0) return sectionCompare;
        return `${a.firstName} ${a.lastName}`.localeCompare(
          `${b.firstName} ${b.lastName}`,
        );
      });

    const limit = Math.min(
      MAX_CARDS_PER_BATCH,
      Math.max(1, Math.trunc(args.limit ?? MAX_CARDS_PER_BATCH) || 1),
    );
    const selected = matched.slice(0, limit);

    const photoUrls = new Map<Id<"_storage">, string | null>();
    const items = [];
    for (const student of selected) {
      const placement = placementByStudent.get(student._id) ?? null;
      const guardian = primaryGuardian.get(student._id) ?? null;
      let photoUrl: string | null = null;
      if (student.photoStorageId) {
        if (!photoUrls.has(student.photoStorageId)) {
          photoUrls.set(
            student.photoStorageId,
            await ctx.storage.getUrl(student.photoStorageId),
          );
        }
        photoUrl = photoUrls.get(student.photoStorageId) ?? null;
      }
      items.push({
        id: student._id,
        fullName: `${student.firstName} ${student.lastName}`,
        firstName: student.firstName,
        lastName: student.lastName,
        admissionNumber: student.admissionNumber,
        studentNumber: student.studentNumber,
        className: placement ? classNames.get(placement.classId) ?? null : null,
        sectionName: placement
          ? sectionNames.get(placement.sectionId) ?? null
          : null,
        yearName: placement
          ? yearNames.get(placement.academicYearId) ?? null
          : null,
        photoUrl,
        guardianName: guardian?.fullName ?? null,
        guardianPhone: guardian?.phone ?? null,
        addressLine:
          addressOf([
            guardian?.addressLine1,
            guardian?.city,
            guardian?.state,
            guardian?.postalCode,
          ]) ||
          addressOf([
            student.addressLine1,
            student.addressLine2,
            student.city,
            student.state,
            student.postalCode,
          ]) ||
          null,
      });
    }

    const identity = await schoolCardIdentity(ctx, school._id);

    return {
      school: {
        name: school.displayName ?? school.name,
        logoUrl: identity.logoUrl,
        primaryColor: identity.primaryColor,
        secondaryColor: identity.secondaryColor,
        addressLine: addressOf([
          school.addressLine1,
          school.addressLine2,
          school.city,
          school.state,
          school.postalCode,
        ]),
        phone: school.phone ?? null,
        email: school.email ?? null,
      },
      templates: ID_CARD_TEMPLATES,
      items,
      matched: matched.length,
      returned: items.length,
      truncated: matched.length > items.length,
      filters: {
        years: years
          .sort((a, b) => b.startDate - a.startDate)
          .map((year) => ({
            id: year._id,
            name: year.name,
            isActive: year.isActive,
          })),
        classes: classes
          .sort((a, b) => a.name.localeCompare(b.name))
          .map((entry) => ({
            id: entry._id,
            name: entry.name,
            academicYearId: entry.academicYearId,
          })),
        sections: sections
          .sort((a, b) => a.name.localeCompare(b.name))
          .map((entry) => ({
            id: entry._id,
            name: entry.name,
            classId: entry.classId,
            academicYearId: entry.academicYearId,
          })),
      },
      activeYearId: yearFilter,
      can: {
        requestPrint: context.permissions.has("student.export"),
      },
    };
  },
});

/* -------------------------------------------------------------------------- */
/* School: raise a print request                                               */
/* -------------------------------------------------------------------------- */

export const requestPrint = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    template: v.string(),
    studentIds: v.array(v.id("students")),
    notes: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "student.export",
    );
    assertTenantWritable(context.organization, context.school);

    const template = ID_CARD_TEMPLATES.find(
      (entry) => entry.key === args.template,
    );
    if (!template) {
      appFieldErrors({ template: "Choose one of the four card templates." });
    }

    const studentIds = Array.from(new Set(args.studentIds));
    if (studentIds.length === 0) {
      appFieldErrors({ studentIds: "Select at least one student to print." });
    }
    if (studentIds.length > MAX_CARDS_PER_REQUEST) {
      appFieldErrors({
        studentIds: `A print request covers up to ${MAX_CARDS_PER_REQUEST} cards. Narrow the batch first.`,
      });
    }

    for (const studentId of studentIds) {
      const student = await ctx.db.get(studentId);
      if (!student || student.schoolId !== context.school._id) {
        throw appError(
          "VALIDATION",
          "That print request includes a student who is not in this school.",
        );
      }
    }

    const notes = optionalText(args.notes, "Notes", 500);
    const now = Date.now();
    const requestId = await ctx.db.insert("idCardPrintRequests", {
      organizationId: context.school.organizationId,
      schoolId: context.school._id,
      template: template!.key,
      orientation: template!.orientation,
      studentIds,
      studentCount: studentIds.length,
      ...(notes ? { notes } : {}),
      status: "pending",
      requestedByUserId: context.access.userId,
      createdAt: now,
      updatedAt: now,
    });

    await auditSchool(ctx, context, {
      action: "idcard.print_requested",
      resourceType: "idCardPrintRequest",
      resourceId: requestId,
      metadata: {
        template: template!.key,
        cards: studentIds.length,
      },
    });

    return { requestId, cards: studentIds.length };
  },
});

/* -------------------------------------------------------------------------- */
/* Platform: printing queue                                                    */
/* -------------------------------------------------------------------------- */

export const printRequests = query({
  args: { status: v.optional(v.string()) },
  handler: async (ctx, args) => {
    await requirePlatform(ctx, "platform.print.manage");
    const rows = await ctx.db.query("idCardPrintRequests").collect();

    const statusCounts: Record<string, number> = {};
    for (const row of rows) {
      statusCounts[row.status] = (statusCounts[row.status] ?? 0) + 1;
    }

    const status =
      args.status && args.status !== "all" ? args.status : null;
    const filtered = rows
      .filter((row) => !status || row.status === status)
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, 200);

    const schools = new Map<
      Id<"schools">,
      { name: string; organizationId: Id<"organizations"> }
    >();
    const organizations = new Map<Id<"organizations">, string>();
    const people = new Map<Id<"users">, string>();

    const items = [];
    for (const row of filtered) {
      if (!schools.has(row.schoolId)) {
        const school = await ctx.db.get(row.schoolId);
        schools.set(row.schoolId, {
          name: school?.name ?? "School",
          organizationId: row.organizationId,
        });
      }
      if (!organizations.has(row.organizationId)) {
        const organization = await ctx.db.get(row.organizationId);
        organizations.set(row.organizationId, organization?.name ?? "Organization");
      }
      if (!people.has(row.requestedByUserId)) {
        const user = await ctx.db.get(row.requestedByUserId);
        people.set(
          row.requestedByUserId,
          user?.name || user?.email || "School staff",
        );
      }
      items.push({
        id: row._id,
        schoolName: schools.get(row.schoolId)!.name,
        organizationName: organizations.get(row.organizationId)!,
        template: row.template,
        orientation: row.orientation,
        studentCount: row.studentCount,
        notes: row.notes ?? null,
        status: row.status,
        statusNote: row.statusNote ?? null,
        requestedBy: people.get(row.requestedByUserId)!,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      });
    }

    return {
      items,
      statusCounts,
      pending: statusCounts.pending ?? 0,
    };
  },
});

export const updatePrintRequest = mutation({
  args: {
    requestId: v.id("idCardPrintRequests"),
    status: v.string(),
    note: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const platform = await requirePlatform(ctx, "platform.print.manage");
    const status = PRINT_REQUEST_STATUSES.find(
      (entry) => entry === args.status,
    );
    if (!status) {
      appFieldErrors({ status: "Choose a valid print request status." });
    }
    const existing = await ctx.db.get(args.requestId);
    if (!existing) {
      throw appError("NOT_FOUND", "That print request no longer exists.");
    }
    const note = optionalText(args.note, "Note", 300);
    const now = Date.now();
    await ctx.db.patch(existing._id, {
      status: status!,
      statusNote: note ?? existing.statusNote,
      updatedByUserId: platform.access.userId,
      updatedAt: now,
    });
    return { status: status! };
  },
});
