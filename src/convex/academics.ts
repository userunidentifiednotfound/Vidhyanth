import { v } from "convex/values";
import { Doc, Id } from "./_generated/dataModel";
import { mutation, query } from "./_generated/server";
import {
  assertTenantWritable,
  auditSchool,
  code,
  containsRange,
  dateRange,
  oneOf,
  optionalText,
  overlaps,
  paginate,
  schoolContext,
  schoolMatchesMembership,
  text,
} from "./lib/school";
import { appError, appFieldErrors } from "./lib/errors";
import { roleLabel } from "./rbac";

const TERM_STATUSES = ["planning", "active", "completed"] as const;

export const EVENT_STATUSES = ["scheduled", "cancelled"] as const;

export function eventCategory(value: string): string {
  return text(value, "Category", 1, 80);
}

export async function requireYear(
  ctx: Parameters<typeof schoolContext>[0],
  school: Doc<"schools">,
  academicYearId: Id<"academicYears">,
): Promise<Doc<"academicYears">> {
  const year = await ctx.db.get(academicYearId);
  if (!year || year.schoolId !== school._id || year.organizationId !== school.organizationId) {
    throw appError("NOT_FOUND", "That academic year is not available.");
  }
  return year;
}

export function assertYearOpen(year: Doc<"academicYears">): void {
  if (year.status === "closed") {
    throw appError("VALIDATION", "That academic year is closed and cannot be changed.");
  }
}

export async function requireBranchOfSchool(
  ctx: Parameters<typeof schoolContext>[0],
  school: Doc<"schools">,
  branchId: Id<"branches">,
): Promise<void> {
  const branch = await ctx.db.get(branchId);
  if (!branch || branch.schoolId !== school._id || branch.organizationId !== school.organizationId) {
    throw appError("NOT_FOUND", "That branch is not part of this school.");
  }
}

/* -------------------------------------------------------------------------- */
/* Shared helpers                                                              */
/* -------------------------------------------------------------------------- */
export const RECORD_STATUSES = ["active", "inactive"] as const;
export function recordStatus(value: string): "active" | "inactive" {
  return oneOf(value, RECORD_STATUSES, "Status");
}

/* -------------------------------------------------------------------------- */
/* Academic years and terms                                                    */
/* -------------------------------------------------------------------------- */

export const schoolInfo = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(ctx, args.organizationId, args.schoolId, "school.read");
    const { school } = context;

    return {
      school: {
        id: school._id,
        name: school.name,
        slug: school.slug,
        status: school.status,
      },
      periodStructure: null,
      canManage: context.permissions.has("academic.period_structure.manage"),
    };
  },
});

export const academicYears = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "academic.read",
    );
    const { school } = context;

    const years = await ctx.db
      .query("academicYears")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const terms = await ctx.db
      .query("terms")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const classes = await ctx.db
      .query("classes")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const settings = await ctx.db
      .query("schoolSettings")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .unique();

    const rows = years
      .sort((a, b) => b.startDate - a.startDate)
      .map((year) => {
        const yearTerms = terms
          .filter((term) => term.academicYearId === year._id)
          .sort((a, b) => a.startDate - b.startDate)
          .map((term) => ({
            id: term._id,
            name: term.name,
            startDate: term.startDate,
            endDate: term.endDate,
            status: term.status,
            createdAt: term.createdAt,
            updatedAt: term.updatedAt,
          }));
        return {
          id: year._id,
          name: year.name,
          startDate: year.startDate,
          endDate: year.endDate,
          status: year.status,
          isActive: year.isActive,
          classCount: classes.filter(
            (entry) => entry.academicYearId === year._id,
          ).length,
          terms: yearTerms,
          createdAt: year.createdAt,
          updatedAt: year.updatedAt,
        };
      });

    return {
      years: rows,
      termStructure: settings?.termStructure ?? "terms",
      canManage: context.permissions.has("academic.manage"),
      activeYearId: rows.find((row) => row.isActive)?.id ?? null,
    };
  },
});

export const createAcademicYear = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    name: v.string(),
    startDate: v.number(),
    endDate: v.number(),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "academic.manage",
    );
    assertTenantWritable(context.organization, context.school);
    const { school } = context;

    const errors: Record<string, string> = {};
    let name = "";
    try {
      name = text(args.name, "Academic year name", 3, 60);
    } catch {
      errors.name = "Enter a name such as 2026–2027.";
    }
    let range = { startDate: 0, endDate: 0 };
    try {
      range = dateRange(args.startDate, args.endDate, "The academic year");
    } catch {
      errors.startDate = "The end date must be after the start date.";
    }
    if (Object.keys(errors).length > 0) appFieldErrors(errors);

    const existing = await ctx.db
      .query("academicYears")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    if (
      existing.some(
        (year) => year.name.trim().toLowerCase() === name.toLowerCase(),
      )
    ) {
      appFieldErrors({ name: "That academic year already exists." });
    }
    const collision = existing.find((year) =>
      overlaps(range.startDate, range.endDate, year.startDate, year.endDate),
    );
    if (collision) {
      appFieldErrors({
        startDate: `These dates overlap ${collision.name}. Adjust the range.`,
      });
    }

    const now = Date.now();
    const yearId = await ctx.db.insert("academicYears", {
      organizationId: school.organizationId,
      schoolId: school._id,
      name,
      startDate: range.startDate,
      endDate: range.endDate,
      status: "planning",
      isActive: false,
      createdByUserId: context.access.userId,
      createdAt: now,
      updatedAt: now,
    });

    await auditSchool(ctx, context, {
      action: "academic_year.created",
      resourceType: "academicYear",
      resourceId: yearId,
      metadata: { name, startDate: range.startDate, endDate: range.endDate },
    });

    return { academicYearId: yearId };
  },
});

export const updateAcademicYear = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    academicYearId: v.id("academicYears"),
    name: v.string(),
    startDate: v.number(),
    endDate: v.number(),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "academic.manage",
    );
    assertTenantWritable(context.organization, context.school);
    const { school } = context;

    const year = await requireYear(ctx, school, args.academicYearId);
    assertYearOpen(year);

    const errors: Record<string, string> = {};
    let name = year.name;
    try {
      name = text(args.name, "Academic year name", 3, 60);
    } catch {
      errors.name = "Enter a name such as 2026–2027.";
    }
    let range = { startDate: year.startDate, endDate: year.endDate };
    try {
      range = dateRange(args.startDate, args.endDate, "The academic year");
    } catch {
      errors.startDate = "The end date must be after the start date.";
    }
    if (Object.keys(errors).length > 0) appFieldErrors(errors);

    const existing = await ctx.db
      .query("academicYears")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    if (
      existing.some(
        (entry) =>
          entry._id !== year._id &&
          entry.name.trim().toLowerCase() === name.toLowerCase(),
      )
    ) {
      appFieldErrors({ name: "That academic year already exists." });
    }
    const collision = existing.find(
      (entry) =>
        entry._id !== year._id &&
        overlaps(range.startDate, range.endDate, entry.startDate, entry.endDate),
    );
    if (collision) {
      appFieldErrors({
        startDate: `These dates overlap ${collision.name}. Adjust the range.`,
      });
    }

    const yearTerms = await ctx.db
      .query("terms")
      .withIndex("by_year", (q) => q.eq("academicYearId", year._id))
      .collect();
    const outside = yearTerms.find(
      (term) =>
        !containsRange(
          range.startDate,
          range.endDate,
          term.startDate,
          term.endDate,
        ),
    );
    if (outside) {
      appFieldErrors({
        startDate: `The term “${outside.name}” would fall outside these dates.`,
      });
    }

    await ctx.db.patch(year._id, {
      name,
      startDate: range.startDate,
      endDate: range.endDate,
      updatedAt: Date.now(),
    });

    await auditSchool(ctx, context, {
      action: "academic_year.updated",
      resourceType: "academicYear",
      resourceId: year._id,
      metadata: { name },
    });

    return { ok: true };
  },
});

export const activateAcademicYear = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    academicYearId: v.id("academicYears"),
    confirm: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "academic.manage",
    );
    assertTenantWritable(context.organization, context.school);
    const { school } = context;

    const year = await requireYear(ctx, school, args.academicYearId);
    if (year.status === "closed") {
      throw appError(
        "VALIDATION",
        "This year is closed. Create a new academic year instead of reopening history.",
      );
    }

    const all = await ctx.db
      .query("academicYears")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const previous = all.find(
      (entry) => entry.isActive && entry._id !== year._id,
    );

    if (previous && args.confirm !== true) {
      throw appError(
        "CONFIRM_REQUIRED",
        `${previous.name} is currently active. Confirm to make ${year.name} the active year. Existing records stay in their original year.`,
      );
    }

    const now = Date.now();
    if (previous) {
      await ctx.db.patch(previous._id, {
        isActive: false,
        status: "closed",
        updatedAt: now,
      });
    }
    await ctx.db.patch(year._id, {
      isActive: true,
      status: "active",
      updatedAt: now,
    });

    await auditSchool(ctx, context, {
      action: "academic_year.activated",
      resourceType: "academicYear",
      resourceId: year._id,
      metadata: {
        name: year.name,
        previousYear: previous?.name ?? "none",
      },
    });

    return { ok: true, previousYear: previous?.name ?? null };
  },
});

export const closeAcademicYear = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    academicYearId: v.id("academicYears"),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "academic.manage",
    );
    assertTenantWritable(context.organization, context.school);
    const { school } = context;

    const year = await requireYear(ctx, school, args.academicYearId);
    if (year.status === "closed") return { ok: true };
    if (year.isActive) {
      throw appError(
        "VALIDATION",
        "Activate another academic year before closing the current one.",
      );
    }

    await ctx.db.patch(year._id, {
      status: "closed",
      isActive: false,
      updatedAt: Date.now(),
    });
    await auditSchool(ctx, context, {
      action: "academic_year.closed",
      resourceType: "academicYear",
      resourceId: year._id,
      metadata: { name: year.name },
    });

    return { ok: true };
  },
});

export const createTerm = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    academicYearId: v.id("academicYears"),
    name: v.string(),
    startDate: v.number(),
    endDate: v.number(),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "academic.manage",
    );
    assertTenantWritable(context.organization, context.school);
    const { school } = context;

    const year = await requireYear(ctx, school, args.academicYearId);
    assertYearOpen(year);

    const errors: Record<string, string> = {};
    let name = "";
    try {
      name = text(args.name, "Term name", 2, 60);
    } catch {
      errors.name = "Enter a term name.";
    }
    let range = { startDate: 0, endDate: 0 };
    try {
      range = dateRange(args.startDate, args.endDate, "The term");
    } catch {
      errors.startDate = "The end date must be after the start date.";
    }
    if (Object.keys(errors).length > 0) appFieldErrors(errors);

    if (
      !containsRange(year.startDate, year.endDate, range.startDate, range.endDate)
    ) {
      appFieldErrors({
        startDate: `Terms must fall inside ${year.name} (${new Date(year.startDate).toISOString().slice(0, 10)} to ${new Date(year.endDate).toISOString().slice(0, 10)}).`,
      });
    }

    const terms = await ctx.db
      .query("terms")
      .withIndex("by_year", (q) => q.eq("academicYearId", year._id))
      .collect();
    if (
      terms.some((term) => term.name.trim().toLowerCase() === name.toLowerCase())
    ) {
      appFieldErrors({ name: "That term already exists in this academic year." });
    }
    const collision = terms.find((term) =>
      overlaps(range.startDate, range.endDate, term.startDate, term.endDate),
    );
    if (collision) {
      appFieldErrors({
        startDate: `These dates overlap “${collision.name}”. Adjust the range.`,
      });
    }

    const now = Date.now();
    const termId = await ctx.db.insert("terms", {
      organizationId: school.organizationId,
      schoolId: school._id,
      academicYearId: year._id,
      name,
      startDate: range.startDate,
      endDate: range.endDate,
      status: "planning",
      createdAt: now,
      updatedAt: now,
    });

    await auditSchool(ctx, context, {
      action: "term.created",
      resourceType: "term",
      resourceId: termId,
      metadata: { name, academicYear: year.name },
    });

    return { termId };
  },
});

export const updateTerm = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    termId: v.id("terms"),
    name: v.string(),
    startDate: v.number(),
    endDate: v.number(),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "academic.manage",
    );
    assertTenantWritable(context.organization, context.school);
    const { school } = context;

    const term = await ctx.db.get(args.termId);
    if (!term || term.schoolId !== school._id) {
      throw appError("NOT_FOUND", "That term is not available.");
    }
    const year = await requireYear(ctx, school, term.academicYearId);
    assertYearOpen(year);

    const errors: Record<string, string> = {};
    let name = term.name;
    try {
      name = text(args.name, "Term name", 2, 60);
    } catch {
      errors.name = "Enter a term name.";
    }
    let range = { startDate: term.startDate, endDate: term.endDate };
    try {
      range = dateRange(args.startDate, args.endDate, "The term");
    } catch {
      errors.startDate = "The end date must be after the start date.";
    }
    if (Object.keys(errors).length > 0) appFieldErrors(errors);

    if (
      !containsRange(year.startDate, year.endDate, range.startDate, range.endDate)
    ) {
      appFieldErrors({
        startDate: `Terms must fall inside ${year.name}.`,
      });
    }

    const terms = await ctx.db
      .query("terms")
      .withIndex("by_year", (q) => q.eq("academicYearId", year._id))
      .collect();
    if (
      terms.some(
        (entry) =>
          entry._id !== term._id &&
          entry.name.trim().toLowerCase() === name.toLowerCase(),
      )
    ) {
      appFieldErrors({ name: "That term already exists in this academic year." });
    }
    const collision = terms.find(
      (entry) =>
        entry._id !== term._id &&
        overlaps(range.startDate, range.endDate, entry.startDate, entry.endDate),
    );
    if (collision) {
      appFieldErrors({
        startDate: `These dates overlap “${collision.name}”. Adjust the range.`,
      });
    }

    await ctx.db.patch(term._id, {
      name,
      startDate: range.startDate,
      endDate: range.endDate,
      updatedAt: Date.now(),
    });
    await auditSchool(ctx, context, {
      action: "term.updated",
      resourceType: "term",
      resourceId: term._id,
      metadata: { name },
    });

    return { ok: true };
  },
});

export const setTermStatus = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    termId: v.id("terms"),
    status: v.string(),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "academic.manage",
    );
    assertTenantWritable(context.organization, context.school);
    const { school } = context;

    const term = await ctx.db.get(args.termId);
    if (!term || term.schoolId !== school._id) {
      throw appError("NOT_FOUND", "That term is not available.");
    }
    const year = await requireYear(ctx, school, term.academicYearId);
    assertYearOpen(year);

    const status = oneOf(args.status, TERM_STATUSES, "Term status");
    if (term.status === status) return { ok: true };
    if (term.status === "completed") {
      throw appError(            "VALIDATION",
        "A completed term is historical and cannot be reactivated.",
      );
    }
    if (status === "active" && term.status !== "planning") {
      throw appError("VALIDATION", "Only a planning term can be made active.");
    }

    const now = Date.now();
    if (status === "active") {
      const terms = await ctx.db
        .query("terms")
        .withIndex("by_year", (q) => q.eq("academicYearId", year._id))
        .collect();
      for (const other of terms) {
        if (other._id !== term._id && other.status === "active") {
          await ctx.db.patch(other._id, { status: "completed", updatedAt: now });
        }
      }
    }

    await ctx.db.patch(term._id, { status, updatedAt: now });

    await auditSchool(ctx, context, {
      action: status === "active" ? "term.activated" : "term.completed",
      resourceType: "term",
      resourceId: term._id,
      metadata: { name: term.name, academicYear: year.name },
    });

    return { ok: true };
  },
});

/* -------------------------------------------------------------------------- */
/* Classes and sections                                                        */
/* -------------------------------------------------------------------------- */

async function sectionsWithTeachers(
  ctx: Parameters<typeof schoolContext>[0],
  sections: Doc<"sections">[],
): Promise<
  {
    id: Id<"sections">;
    name: string;
    capacity: number | null;
    status: "active" | "inactive";
    teacherMembershipId: Id<"memberships"> | null;
    teacherName: string | null;
    createdAt: number;
  }[]
> {
  const rows = [];
  const cache = new Map<string, string | null>();
  for (const section of sections) {
    let teacherName: string | null = null;
    if (section.classTeacherMembershipId) {
      const key = section.classTeacherMembershipId;
      if (cache.has(key)) {
        teacherName = cache.get(key) ?? null;
      } else {
        const membership = await ctx.db.get(section.classTeacherMembershipId);
        const user = membership ? await ctx.db.get(membership.userId) : null;
        teacherName = user?.name ?? null;
        cache.set(key, teacherName);
      }
    }
    rows.push({
      id: section._id,
      name: section.name,
      capacity: section.capacity ?? null,
      status: section.status,
      teacherMembershipId: section.classTeacherMembershipId ?? null,
      teacherName,
      createdAt: section.createdAt,
    });
  }
  return rows.sort((a, b) => a.name.localeCompare(b.name));
}

export const classes = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    academicYearId: v.optional(v.id("academicYears")),
    branchId: v.optional(v.id("branches")),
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
      "academic.read",
    );
    const { school } = context;

    const years = await ctx.db
      .query("academicYears")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const branches = await ctx.db
      .query("branches")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const allClasses = await ctx.db
      .query("classes")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const allSections = await ctx.db
      .query("sections")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();

    const activeYear = years.find((year) => year.isActive) ?? null;
    const yearFilter =
      args.academicYearId ??
      (activeYear ? activeYear._id : undefined);
    const statusFilter =
      args.status && args.status !== "all" ? args.status : null;
    const search = (args.search ?? "").trim().toLowerCase();
    const yearNames = new Map(years.map((year) => [year._id, year.name]));
    const branchNames = new Map(
      branches.map((branch) => [branch._id, branch.name]),
    );

    const filtered = allClasses
      .filter((entry) => {
        if (yearFilter && entry.academicYearId !== yearFilter) return false;
        if (args.branchId && entry.branchId !== args.branchId) return false;
        if (statusFilter && entry.status !== statusFilter) return false;
        if (!search) return true;
        return `${entry.name} ${entry.code}`
          .toLowerCase()
          .includes(search);
      })
      .sort((a, b) => {
        if (a.displayOrder !== b.displayOrder) {
          return a.displayOrder - b.displayOrder;
        }
        return a.name.localeCompare(b.name);
      });

    const page = paginate(filtered, args.page ?? 1, args.pageSize ?? 20);

    const items = [];
    for (const entry of page.items) {
      const sections = await sectionsWithTeachers(
        ctx,
        allSections.filter((section) => section.classId === entry._id),
      );
      items.push({
        id: entry._id,
        name: entry.name,
        code: entry.code,
        displayOrder: entry.displayOrder,
        status: entry.status,
        academicYearId: entry.academicYearId,
        yearName: yearNames.get(entry.academicYearId) ?? "Unknown year",
        branchId: entry.branchId ?? null,
        branchName: entry.branchId
          ? branchNames.get(entry.branchId) ?? null
          : null,
        sections,
        sectionCount: sections.length,
        totalCapacity: sections.reduce(
          (sum, section) => sum + (section.capacity ?? 0),
          0,
        ),
        createdAt: entry.createdAt,
      });
    }

    return {
      ...page,
      items,
      filters: {
        years: years
          .sort((a, b) => b.startDate - a.startDate)
          .map((year) => ({
            id: year._id,
            name: year.name,
            status: year.status,
            isActive: year.isActive,
          })),
        branches: branches
          .sort((a, b) => a.name.localeCompare(b.name))
          .map((branch) => ({
            id: branch._id,
            name: branch.name,
            status: branch.status,
          })),
        selectedYearId: yearFilter ?? null,
      },
      counts: {
        total: allClasses.filter((entry) =>
          yearFilter ? entry.academicYearId === yearFilter : true,
        ).length,
        active: allClasses.filter(
          (entry) =>
            (!yearFilter || entry.academicYearId === yearFilter) &&
            entry.status === "active",
        ).length,
        sections: allSections.filter((section) =>
          yearFilter ? section.academicYearId === yearFilter : true,
        ).length,
      },
      canManage: context.permissions.has("academic.manage"),
    };
  },
});

export const classDetail = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    classId: v.id("classes"),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "academic.read",
    );
    const { school } = context;

    const entry = await ctx.db.get(args.classId);
    if (!entry || entry.schoolId !== school._id) {
      throw appError("NOT_FOUND", "That class is not available.");
    }
    const year = await ctx.db.get(entry.academicYearId);
    const branch = entry.branchId ? await ctx.db.get(entry.branchId) : null;
    const sections = await ctx.db
      .query("sections")
      .withIndex("by_class", (q) => q.eq("classId", entry._id))
      .collect();

    const canManage = context.permissions.has("academic.manage");
    const teacherOptions: {
      membershipId: Id<"memberships">;
      name: string;
      email: string;
      roleLabels: string[];
    }[] = [];

    if (canManage) {
      const memberships = await ctx.db
        .query("memberships")
        .withIndex("by_organization_status", (q) =>
          q.eq("organizationId", school.organizationId).eq("status", "active"),
        )
        .collect();
      for (const membership of memberships) {
        if (!schoolMatchesMembership(membership, school)) continue;
        const user = await ctx.db.get(membership.userId);
        if (!user) continue;
        const grants = await ctx.db
          .query("membershipRoles")
          .withIndex("by_membership", (q) =>
            q.eq("membershipId", membership._id),
          )
          .collect();
        teacherOptions.push({
          membershipId: membership._id,
          name: user.name ?? "Unnamed member",
          email: user.email ?? "",
          roleLabels: grants.map((grant) => roleLabel(grant.roleKey)),
        });
      }
      teacherOptions.sort((a, b) => a.name.localeCompare(b.name));
    }

    return {
      class: {
        id: entry._id,
        name: entry.name,
        code: entry.code,
        displayOrder: entry.displayOrder,
        status: entry.status,
        academicYearId: entry.academicYearId,
        yearName: year?.name ?? "Unknown year",
        yearStatus: year?.status ?? "closed",
        branchId: entry.branchId ?? null,
        branchName: branch?.name ?? null,
        createdAt: entry.createdAt,
        updatedAt: entry.updatedAt,
      },
      sections: await sectionsWithTeachers(ctx, sections),
      teacherOptions,
      canManage,
      branchOptions: (
        await ctx.db
          .query("branches")
          .withIndex("by_school", (q) => q.eq("schoolId", school._id))
          .collect()
      )
        .filter((branch) => branch.status !== "archived")
        .map((branch) => ({ id: branch._id, name: branch.name }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    };
  },
});

export const createClass = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    academicYearId: v.id("academicYears"),
    branchId: v.union(v.id("branches"), v.null()),
    name: v.string(),
    code: v.string(),
    displayOrder: v.number(),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "academic.manage",
    );
    assertTenantWritable(context.organization, context.school);
    const { school } = context;

    const year = await requireYear(ctx, school, args.academicYearId);
    assertYearOpen(year);
    if (args.branchId) {
      await requireBranchOfSchool(ctx, school, args.branchId);
    }

    const errors: Record<string, string> = {};
    let name = "";
    try {
      name = text(args.name, "Class name", 1, 60);
    } catch {
      errors.name = "Enter a class name.";
    }
    let classCode = "";
    try {
      classCode = code(args.code, "Class code", 16);
    } catch {
      errors.code = "Use letters, numbers, hyphens or underscores (max 16).";
    }
    const order = Number.isInteger(args.displayOrder) ? args.displayOrder : -1;
    if (order < 0 || order > 999) {
      errors.displayOrder = "Display order must be a whole number from 0 to 999.";
    }
    if (Object.keys(errors).length > 0) appFieldErrors(errors);

    const siblings = await ctx.db
      .query("classes")
      .withIndex("by_school_year", (q) =>
        q.eq("schoolId", school._id).eq("academicYearId", year._id),
      )
      .collect();
    if (
      siblings.some(
        (entry) =>
          entry.name.trim().toLowerCase() === name.toLowerCase() &&
          (entry.branchId ?? null) === (args.branchId ?? null),
      )
    ) {
      appFieldErrors({
        name: "A class with that name already exists in this branch and year.",
      });
    }
    if (
      siblings.some(
        (entry) => entry.code.toUpperCase() === classCode,
      )
    ) {
      appFieldErrors({
        code: "That class code is already used in this academic year.",
      });
    }

    const now = Date.now();
    const classId = await ctx.db.insert("classes", {
      organizationId: school.organizationId,
      schoolId: school._id,
      academicYearId: year._id,
      branchId: args.branchId ?? undefined,
      name,
      code: classCode,
      displayOrder: order,
      status: "active",
      createdAt: now,
      updatedAt: now,
    });

    await auditSchool(ctx, context, {
      action: "class.created",
      resourceType: "class",
      resourceId: classId,
      branchId: args.branchId ?? undefined,
      metadata: { name, code: classCode, academicYear: year.name },
    });

    return { ok: true, classId };
  },
});

export const updateClass = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    classId: v.id("classes"),
    branchId: v.union(v.id("branches"), v.null()),
    name: v.string(),
    code: v.string(),
    displayOrder: v.number(),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "academic.manage",
    );
    assertTenantWritable(context.organization, context.school);
    const { school } = context;

    const entry = await ctx.db.get(args.classId);
    if (!entry || entry.schoolId !== school._id) {
      throw appError("NOT_FOUND", "That class is not available.");
    }
    const year = await requireYear(ctx, school, entry.academicYearId);
    assertYearOpen(year);
    if (args.branchId) {
      await requireBranchOfSchool(ctx, school, args.branchId);
    }

    const errors: Record<string, string> = {};
    let name = entry.name;
    try {
      name = text(args.name, "Class name", 1, 60);
    } catch {
      errors.name = "Enter a class name.";
    }
    let classCode = entry.code;
    try {
      classCode = code(args.code, "Class code", 16);
    } catch {
      errors.code = "Use letters, numbers, hyphens or underscores (max 16).";
    }
    const order = Number.isInteger(args.displayOrder) ? args.displayOrder : -1;
    if (order < 0 || order > 999) {
      errors.displayOrder = "Display order must be a whole number from 0 to 999.";
    }
    if (Object.keys(errors).length > 0) appFieldErrors(errors);

    const siblings = await ctx.db
      .query("classes")
      .withIndex("by_school_year", (q) =>
        q.eq("schoolId", school._id).eq("academicYearId", year._id),
      )
      .collect();
    if (
      siblings.some(
        (other) =>
          other._id !== entry._id &&
          other.name.trim().toLowerCase() === name.toLowerCase() &&
          (other.branchId ?? null) === (args.branchId ?? null),
      )
    ) {
      appFieldErrors({
        name: "A class with that name already exists in this branch and year.",
      });
    }
    if (
      siblings.some(
        (other) =>
          other._id !== entry._id &&
          other.code.toUpperCase() === classCode,
      )
    ) {
      appFieldErrors({
        code: "That class code is already used in this academic year.",
      });
    }

    await ctx.db.patch(entry._id, {
      branchId: args.branchId ?? undefined,
      name,
      code: classCode,
      displayOrder: order,
      updatedAt: Date.now(),
    });

    await auditSchool(ctx, context, {
      action: "class.updated",
      resourceType: "class",
      resourceId: entry._id,
      branchId: args.branchId ?? undefined,
      metadata: { name },
    });

    return { ok: true };
  },
});

export const setClassStatus = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    classId: v.id("classes"),
    status: v.string(),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "academic.manage",
    );
    assertTenantWritable(context.organization, context.school);
    const { school } = context;

    const entry = await ctx.db.get(args.classId);
    if (!entry || entry.schoolId !== school._id) {
      throw appError("NOT_FOUND", "That class is not available.");
    }
    const year = await requireYear(ctx, school, entry.academicYearId);
    assertYearOpen(year);
    const status = recordStatus(args.status);

    await ctx.db.patch(entry._id, { status, updatedAt: Date.now() });
    await auditSchool(ctx, context, {
      action: status === "active" ? "class.reactivated" : "class.deactivated",
      resourceType: "class",
      resourceId: entry._id,        metadata: { name: entry.name },
    });

    return { ok: true };
  },
});

export const createSection = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    classId: v.id("classes"),
    name: v.string(),
    capacity: v.union(v.number(), v.null()),
    classTeacherMembershipId: v.union(v.id("memberships"), v.null()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "academic.manage",
    );
    assertTenantWritable(context.organization, context.school);
    const { school } = context;

    const entry = await ctx.db.get(args.classId);
    if (!entry || entry.schoolId !== school._id) {
      throw appError("NOT_FOUND", "That class is not available.");
    }
    const year = await requireYear(ctx, school, entry.academicYearId);
    assertYearOpen(year);

    const errors: Record<string, string> = {};
    let name = "";
    try {
      name = text(args.name, "Section name", 1, 40);
    } catch {
      errors.name = "Enter a section name.";
    }
    let capacity: number | undefined;
    if (args.capacity !== null) {
      if (
        !Number.isInteger(args.capacity) ||
        args.capacity < 1 ||
        args.capacity > 1000
      ) {
        errors.capacity = "Capacity must be a whole number from 1 to 1000.";
      } else {
        capacity = args.capacity;
      }
    }
    if (Object.keys(errors).length > 0) appFieldErrors(errors);

    if (args.classTeacherMembershipId) {
      await requireTeacher(ctx, school, args.classTeacherMembershipId);
    }

    const siblings = await ctx.db
      .query("sections")
      .withIndex("by_class", (q) => q.eq("classId", entry._id))
      .collect();
    if (
      siblings.some(
        (other) => other.name.trim().toLowerCase() === name.toLowerCase(),
      )
    ) {
      appFieldErrors({ name: "That section already exists in this class." });
    }

    const now = Date.now();
    const sectionId = await ctx.db.insert("sections", {
      organizationId: school.organizationId,
      schoolId: school._id,
      academicYearId: entry.academicYearId,
      classId: entry._id,
      name,
      capacity,
      classTeacherMembershipId: args.classTeacherMembershipId ?? undefined,
      status: "active",
      createdAt: now,
      updatedAt: now,
    });

    await auditSchool(ctx, context, {
      action: "section.created",
      resourceType: "section",
      resourceId: sectionId,
      branchId: entry.branchId,
      metadata: { name, class: entry.name },
    });

    return { sectionId };
  },
});

export const updateSection = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    sectionId: v.id("sections"),
    name: v.string(),
    capacity: v.union(v.number(), v.null()),
    classTeacherMembershipId: v.union(v.id("memberships"), v.null()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "academic.manage",
    );
    assertTenantWritable(context.organization, context.school);
    const { school } = context;

    const section = await ctx.db.get(args.sectionId);
    if (!section || section.schoolId !== school._id) {
      throw appError("NOT_FOUND", "That section is not available.");
    }
    const entry = await ctx.db.get(section.classId);
    if (!entry) throw appError("NOT_FOUND", "That class is not available.");
    const year = await requireYear(ctx, school, entry.academicYearId);
    assertYearOpen(year);

    const errors: Record<string, string> = {};
    let name = section.name;
    try {
      name = text(args.name, "Section name", 1, 40);
    } catch {
      errors.name = "Enter a section name.";
    }
    let capacity: number | undefined;
    if (args.capacity !== null) {
      if (
        !Number.isInteger(args.capacity) ||
        args.capacity < 1 ||
        args.capacity > 1000
      ) {
        errors.capacity = "Capacity must be a whole number from 1 to 1000.";
      } else {
        capacity = args.capacity;
      }
    }
    if (Object.keys(errors).length > 0) appFieldErrors(errors);

    if (args.classTeacherMembershipId) {
      await requireTeacher(ctx, school, args.classTeacherMembershipId);
    }

    const siblings = await ctx.db
      .query("sections")
      .withIndex("by_class", (q) => q.eq("classId", entry._id))
      .collect();
    if (
      siblings.some(
        (other) =>
          other._id !== section._id &&
          other.name.trim().toLowerCase() === name.toLowerCase(),
      )
    ) {
      appFieldErrors({ name: "That section already exists in this class." });
    }

    await ctx.db.patch(section._id, {
      name,
      capacity,
      classTeacherMembershipId: args.classTeacherMembershipId ?? undefined,
      updatedAt: Date.now(),
    });

    await auditSchool(ctx, context, {
      action: "section.updated",
      resourceType: "section",
      resourceId: section._id,
      branchId: entry.branchId,
      metadata: { name, class: entry.name },
    });

    return { ok: true };
  },
});

export const setSectionStatus = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    sectionId: v.id("sections"),
    status: v.string(),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "academic.manage",
    );
    assertTenantWritable(context.organization, context.school);
    const { school } = context;

    const section = await ctx.db.get(args.sectionId);
    if (!section || section.schoolId !== school._id) {
      throw appError("NOT_FOUND", "That section is not available.");
    }
    const entry = await ctx.db.get(section.classId);
    if (!entry) throw appError("NOT_FOUND", "That class is not available.");
    const year = await requireYear(ctx, school, entry.academicYearId);
    assertYearOpen(year);
    const status = recordStatus(args.status);

    await ctx.db.patch(section._id, { status, updatedAt: Date.now() });
    await auditSchool(ctx, context, {
      action: status === "active" ? "section.reactivated" : "section.deactivated",
      resourceType: "section",
      resourceId: section._id,
      metadata: { name: section.name },
    });

    return { ok: true };
  },
});

async function requireTeacher(
  ctx: Parameters<typeof schoolContext>[0],
  school: Doc<"schools">,
  membershipId: Id<"memberships">,
): Promise<void> {
  const membership = await ctx.db.get(membershipId);
  if (
    !membership ||
    membership.status !== "active" ||
    !schoolMatchesMembership(membership, school)
  ) {
    throw appFieldErrors({
      classTeacherMembershipId:
        "Choose an active staff member from this school.",
    });
  }
}

/* -------------------------------------------------------------------------- */
/* Subjects                                                                    */
/* -------------------------------------------------------------------------- */

async function validateClasses(
  ctx: Parameters<typeof schoolContext>[0],
  school: Doc<"schools">,
  classIds: Id<"classes">[],
): Promise<Id<"classes">[]> {
  const unique = Array.from(new Set(classIds));
  for (const classId of unique) {
    const entry = await ctx.db.get(classId);
    if (!entry || entry.schoolId !== school._id) {
      throw appError(
        "VALIDATION",
        "Every selected class must belong to this school.",
      );
    }
  }
  return unique;
}

export const subjects = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    search: v.optional(v.string()),
    status: v.optional(v.string()),
    classId: v.optional(v.id("classes")),
    page: v.optional(v.number()),
    pageSize: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "academic.read",
    );
    const { school } = context;

    const subjects = await ctx.db
      .query("subjects")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const links = await ctx.db
      .query("subjectClasses")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const classes = await ctx.db
      .query("classes")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const years = await ctx.db
      .query("academicYears")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const yearNames = new Map(years.map((year) => [year._id, year.name]));

    const search = (args.search ?? "").trim().toLowerCase();
    const statusFilter =
      args.status && args.status !== "all" ? args.status : null;

    const filtered = subjects
      .filter((subject) => {
        if (statusFilter && subject.status !== statusFilter) return false;
        if (args.classId) {
          const linked = links.some(
            (link) =>
              link.subjectId === subject._id && link.classId === args.classId,
          );
          if (!linked) return false;
        }
        if (!search) return true;
        return `${subject.name} ${subject.code} ${subject.curriculum ?? ""}`
          .toLowerCase()
          .includes(search);
      })
      .sort((a, b) => a.name.localeCompare(b.name));

    const page = paginate(filtered, args.page ?? 1, args.pageSize ?? 20);

    return {
      ...page,
      items: page.items.map((subject) => {
        const classIds = links
          .filter((link) => link.subjectId === subject._id)
          .map((link) => link.classId);
        const classRefs = classIds
          .map((classId) => {
            const entry = classes.find((item) => item._id === classId);
            if (!entry) return null;
            return {
              id: entry._id,
              name: entry.name,
              yearName: yearNames.get(entry.academicYearId) ?? "Unknown year",
            };
          })
          .filter((entry): entry is NonNullable<typeof entry> => entry !== null)
          .sort((a, b) => a.name.localeCompare(b.name));
        return {
          id: subject._id,
          name: subject.name,
          code: subject.code,
          description: subject.description ?? "",
          curriculum: subject.curriculum ?? "",
          status: subject.status,
          classIds,
          classRefs,
          createdAt: subject.createdAt,
          updatedAt: subject.updatedAt,
        };
      }),
      classes: classes
        .sort((a, b) => {
          if (a.displayOrder !== b.displayOrder) {
            return a.displayOrder - b.displayOrder;
          }
          return a.name.localeCompare(b.name);
        })
        .map((entry) => ({
          id: entry._id,
          name: entry.name,
          status: entry.status,
          yearName: yearNames.get(entry.academicYearId) ?? "Unknown year",
        })),
      counts: {
        total: subjects.length,
        active: subjects.filter((subject) => subject.status === "active").length,
        inactive: subjects.filter((subject) => subject.status === "inactive").length,
      },
      canManage: context.permissions.has("academic.manage"),
    };
  },
});

export const createSubject = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    name: v.string(),
    code: v.string(),
    description: v.string(),
    curriculum: v.string(),
    classIds: v.array(v.id("classes")),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "academic.manage",
    );
    assertTenantWritable(context.organization, context.school);
    const { school } = context;

    const errors: Record<string, string> = {};
    let name = "";
    try {
      name = text(args.name, "Subject name", 2, 80);
    } catch {
      errors.name = "Enter a subject name.";
    }
    let subjectCode = "";
    try {
      subjectCode = code(args.code, "Subject code", 16);
    } catch {
      errors.code = "Use letters, numbers, hyphens or underscores (max 16).";
    }
    if (Object.keys(errors).length > 0) appFieldErrors(errors);

    const siblings = await ctx.db
      .query("subjects")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    if (siblings.some((entry) => entry.code.toUpperCase() === subjectCode)) {
      appFieldErrors({ code: "That subject code is already in use." });
    }

    const classIds = await validateClasses(ctx, school, args.classIds);
    const now = Date.now();
    const subjectId = await ctx.db.insert("subjects", {
      organizationId: school.organizationId,
      schoolId: school._id,
      name,
      code: subjectCode,
      description: optionalText(args.description, "Description", 600),
      curriculum: optionalText(args.curriculum, "Curriculum", 80),
      status: "active",
      createdAt: now,
      updatedAt: now,
    });

    for (const classId of classIds) {
      await ctx.db.insert("subjectClasses", {
        organizationId: school.organizationId,
        schoolId: school._id,
        subjectId,
        classId,
        createdAt: now,
      });
    }

    await auditSchool(ctx, context, {
      action: "subject.created",
      resourceType: "subject",
      resourceId: subjectId,
      metadata: { name, code: subjectCode, classes: classIds.length },
    });

    return { subjectId };
  },
});

export const updateSubject = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    subjectId: v.id("subjects"),
    name: v.string(),
    code: v.string(),
    description: v.string(),
    curriculum: v.string(),
    classIds: v.array(v.id("classes")),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "academic.manage",
    );
    assertTenantWritable(context.organization, context.school);
    const { school } = context;

    const subject = await ctx.db.get(args.subjectId);
    if (!subject || subject.schoolId !== school._id) {
      throw appError("NOT_FOUND", "That subject is not available.");
    }

    const errors: Record<string, string> = {};
    let name = subject.name;
    try {
      name = text(args.name, "Subject name", 2, 80);
    } catch {
      errors.name = "Enter a subject name.";
    }
    let subjectCode = subject.code;
    try {
      subjectCode = code(args.code, "Subject code", 16);
    } catch {
      errors.code = "Use letters, numbers, hyphens or underscores (max 16).";
    }
    if (Object.keys(errors).length > 0) appFieldErrors(errors);

    const siblings = await ctx.db
      .query("subjects")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    if (
      siblings.some(
        (entry) =>
          entry._id !== subject._id &&
          entry.code.toUpperCase() === subjectCode,
      )
    ) {
      appFieldErrors({ code: "That subject code is already in use." });
    }

    const classIds = await validateClasses(ctx, school, args.classIds);
    const now = Date.now();

    await ctx.db.patch(subject._id, {
      name,
      code: subjectCode,
      description: optionalText(args.description, "Description", 600),
      curriculum: optionalText(args.curriculum, "Curriculum", 80),
      updatedAt: now,
    });

    const existingLinks = await ctx.db
      .query("subjectClasses")
      .withIndex("by_subject", (q) => q.eq("subjectId", subject._id))
      .collect();
    for (const link of existingLinks) {
      await ctx.db.delete(link._id);
    }
    for (const classId of classIds) {
      await ctx.db.insert("subjectClasses", {
        organizationId: school.organizationId,
        schoolId: school._id,
        subjectId: subject._id,
        classId,
        createdAt: now,
      });
    }

    await auditSchool(ctx, context, {
      action: "subject.updated",
      resourceType: "subject",
      resourceId: subject._id,
      metadata: { name, classes: classIds.length },
    });

    return { ok: true };
  },
});

export const setSubjectStatus = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    subjectId: v.id("subjects"),
    status: v.string(),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "academic.manage",
    );
    assertTenantWritable(context.organization, context.school);
    const { school } = context;

    const subject = await ctx.db.get(args.subjectId);
    if (!subject || subject.schoolId !== school._id) {
      throw appError("NOT_FOUND", "That subject is not available.");
    }
    const status = recordStatus(args.status);

    const linkedClasses = await ctx.db
      .query("subjectClasses")
      .withIndex("by_subject", (q) => q.eq("subjectId", subject._id))
      .collect()
      .then((rows) => rows.map((r) => r.classId));
    const classIds = Array.from(new Set(linkedClasses));
    for (const classId of classIds) {
      const sections = await ctx.db
        .query("sections")
        .withIndex("by_class", (q) => q.eq("classId", classId))
        .collect()
        .then((rows) => rows.filter((s) => s.status === "active"));
      if (sections.length > 0 && status === "inactive") {
        throw appError(
          "VALIDATION",
          "Cannot deactivate a subject that is used by an active class/section in this school.",
        );
      }
    }

    await ctx.db.patch(subject._id, { status, updatedAt: Date.now() });
    await auditSchool(ctx, context, {
      action:
        status === "active" ? "subject.reactivated" : "subject.deactivated",
      resourceType: "subject",
      resourceId: subject._id,
      metadata: { name: subject.name },
    });

    return { ok: true };
  },
});

/* -------------------------------------------------------------------------- */
/* School calendar                                                             */
/* -------------------------------------------------------------------------- */

export const calendarEvents = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    search: v.optional(v.string()),
    category: v.optional(v.string()),
    status: v.optional(v.string()),
    branchId: v.optional(v.id("branches")),
    from: v.optional(v.number()),
    to: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "calendar.read",
    );
    const { school } = context;

    const events = await ctx.db
      .query("schoolEvents")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const branches = await ctx.db
      .query("branches")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const branchNames = new Map(
      branches.map((branch) => [branch._id, branch.name]),
    );

    const search = (args.search ?? "").trim().toLowerCase();
    const category =
      args.category && args.category !== "all" ? args.category : null;
    const status = args.status && args.status !== "all" ? args.status : null;

    const filtered = events
      .filter((event) => {
        if (category && event.category !== category) return false;
        if (status && event.status !== status) return false;
        if (args.branchId && event.branchId !== args.branchId) return false;
        if (args.from !== undefined && event.endDate < args.from) return false;
        if (args.to !== undefined && event.startDate > args.to) return false;
        if (!search) return true;
        return `${event.title} ${event.description ?? ""} ${event.category}`
          .toLowerCase()
          .includes(search);
      })
      .sort((a, b) => a.startDate - b.startDate);

    return {
      events: filtered.map((event) => ({
        id: event._id,
        title: event.title,
        description: event.description ?? "",
        category: event.category,
        startDate: event.startDate,
        endDate: event.endDate,
        status: event.status,
        branchId: event.branchId ?? null,
        branchName: event.branchId
          ? branchNames.get(event.branchId) ?? null
          : null,
        createdAt: event.createdAt,
        updatedAt: event.updatedAt,
      })),
      branches: branches
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((branch) => ({
          id: branch._id,
          name: branch.name,
          status: branch.status,
        })),
      canManage: context.permissions.has("calendar.manage"),
    };
  },
});

export const createCalendarEvent = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    title: v.string(),
    description: v.string(),
    category: v.string(),
    startDate: v.number(),
    endDate: v.number(),
    branchId: v.union(v.id("branches"), v.null()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "calendar.manage",
    );
    assertTenantWritable(context.organization, context.school);
    const { school } = context;

    const errors: Record<string, string> = {};
    let title = "";
    try {
      title = text(args.title, "Event title", 2, 140);
    } catch {
      errors.title = "Enter an event title.";
    }
    let range = { startDate: 0, endDate: 0 };
    try {
      range = dateRange(args.startDate, args.endDate, "The event", true);
    } catch {
      errors.startDate = "The event must not end before it starts.";
    }
    if (Object.keys(errors).length > 0) appFieldErrors(errors);

    const category = eventCategory(args.category);
    if (args.branchId) {
      await requireBranchOfSchool(ctx, school, args.branchId);
    }

    const now = Date.now();
    const eventId = await ctx.db.insert("schoolEvents", {
      organizationId: school.organizationId,
      schoolId: school._id,
      branchId: args.branchId ?? undefined,
      title,
      description: optionalText(args.description, "Description", 1000),
      category,
      startDate: range.startDate,
      endDate: range.endDate,
      status: "scheduled",
      createdAt: now,
      updatedAt: now,
    });

    await auditSchool(ctx, context, {
      action: "calendar.event_created",
      resourceType: "schoolEvent",
      resourceId: eventId,
      branchId: args.branchId ?? undefined,
      metadata: { title, category },
    });

    return { eventId };
  },
});

export const updateCalendarEvent = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    eventId: v.id("schoolEvents"),
    title: v.string(),
    description: v.string(),
    category: v.string(),
    startDate: v.number(),
    endDate: v.number(),
    branchId: v.union(v.id("branches"), v.null()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "calendar.manage",
    );
    assertTenantWritable(context.organization, context.school);
    const { school } = context;

    const event = await ctx.db.get(args.eventId);
    if (!event || event.schoolId !== school._id) {
      throw appError("NOT_FOUND", "That event is not available.");
    }

    const errors: Record<string, string> = {};
    let title = event.title;
    try {
      title = text(args.title, "Event title", 2, 140);
    } catch {
      errors.title = "Enter an event title.";
    }
    let range = { startDate: event.startDate, endDate: event.endDate };
    try {
      range = dateRange(args.startDate, args.endDate, "The event", true);
    } catch {
      errors.startDate = "The event must not end before it starts.";
    }
    if (Object.keys(errors).length > 0) appFieldErrors(errors);

    const category = eventCategory(args.category);
    if (args.branchId) {
      await requireBranchOfSchool(ctx, school, args.branchId);
    }

    await ctx.db.patch(event._id, {
      branchId: args.branchId ?? undefined,
      title,
      description: optionalText(args.description, "Description", 1000),
      category,
      startDate: range.startDate,
      endDate: range.endDate,
      updatedAt: Date.now(),
    });

    await auditSchool(ctx, context, {
      action: "calendar.event_updated",
      resourceType: "schoolEvent",
      resourceId: event._id,
      branchId: args.branchId ?? undefined,
      metadata: { title, category },
    });

    return { ok: true };
  },
});

export const setCalendarEventStatus = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    eventId: v.id("schoolEvents"),
    status: v.string(),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "calendar.manage",
    );
    assertTenantWritable(context.organization, context.school);
    const { school } = context;

    const event = await ctx.db.get(args.eventId);
    if (!event || event.schoolId !== school._id) {
      throw appError("NOT_FOUND", "That event is not available.");
    }
    const status = oneOf(args.status, EVENT_STATUSES, "Event status");

    await ctx.db.patch(event._id, { status, updatedAt: Date.now() });
    await auditSchool(ctx, context, {
      action:
        status === "cancelled"
          ? "calendar.event_cancelled"
          : "calendar.event_restored",
      resourceType: "schoolEvent",
      resourceId: event._id,
      metadata: { title: event.title },
    });

    return { ok: true };
  },
});

