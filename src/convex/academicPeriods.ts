import { v } from "convex/values";
import { Id } from "./_generated/dataModel";
import { mutation, query } from "./_generated/server";
import {
  assertTenantWritable,
  auditSchool,
  overlaps,
  paginate,
  schoolContext,
  text,
} from "./lib/school";
import { recordStatus } from "./academics";
import { appError, appFieldErrors } from "./lib/errors";

/** Minutes-since-midnight helpers. */
function minuteFromMidnight(hours: number, minutes: number): number {
  if (!Number.isFinite(hours) || !Number.isFinite(minutes))
    throw appError(
      "VALIDATION",
      "Time inputs must be whole numbers.",
    );
  const total = Math.round(hours) * 60 + Math.round(minutes);
  if (total < 0 || total > 24 * 60) {
    throw appError(
      "VALIDATION",
      "Times must fall within a single day (0–1440 minutes).",
    );
  }
  return total;
}

/**
 * A period structure is owned by a school (and optionally pinned to an academic
 * year). Every period in `periods` must:
 *  - be strictly inside the school day (`schoolStartMinutes..schoolEndMinutes`),
 *  - have `startMinutes < endMinutes`,
 *  - be listed in ascending order with a valid `number`,
 *  - not overlap another period in the same structure.
 */
function validatePeriodStructure(
  name: string,
  academicYearId: Id<"academicYears"> | null,
  startsOnMonday: boolean,
  workingDays: number[],
  schoolStartMinutes: number,
  schoolEndMinutes: number,
  periods: Array<{ number: number; label: string; startMinutes: number; endMinutes: number }>,
  breaks: Array<{ label: string; startMinutes: number; endMinutes: number }>,
): void {
  if (workingDays.length === 0)
    throw appError("VALIDATION", "Choose at least one working day.");
  const sortedDays = Array.from(new Set(workingDays)).sort((a, b) => a - b);
  for (const d of sortedDays) {
    if (!Number.isInteger(d) || d < 1 || d > 7) {
      throw appError(
        "VALIDATION",
        "Working days must be whole numbers from 1 (Monday) to 7 (Sunday).",
      );
    }
  }

  if (!Number.isInteger(schoolStartMinutes) || !Number.isInteger(schoolEndMinutes))
    throw appError("VALIDATION", "The school day must use whole-minute times.");
  if (schoolStartMinutes >= schoolEndMinutes)
    throw appError("VALIDATION", "The school day must end after it starts.");

  if (!periods || periods.length === 0)
    throw appError("VALIDATION", "Define at least one instructional period.");
  const seenNumbers = new Set<number>();
  for (let i = 0; i < periods.length; i++) {
    const p = periods[i];
    if (!Number.isInteger(p.number)) {
      throw appError(
        "VALIDATION",
        `Period ${i + 1} must have a whole-number period number.`,
      );
    }
    if (seenNumbers.has(p.number)) {
      throw appError(
        "VALIDATION",
        `Period ${i + 1} repeats period number ${p.number}.`,
      );
    }
    seenNumbers.add(p.number);

    if (typeof p.label !== "string" || p.label.trim().length === 0) {
      throw appError(
        "VALIDATION",
        `Period ${i + 1} needs a label.`,
      );
    }
    if (!Number.isInteger(p.startMinutes) || !Number.isInteger(p.endMinutes)) {
      throw appError(
        "VALIDATION",
        `Period ${i + 1} must use whole-minute start/end times.`,
      );
    }
    if (p.startMinutes >= p.endMinutes) {
      throw appError(
        "VALIDATION",
        `Period ${i + 1} must end after it starts.`,
      );
    }
    if (p.startMinutes < schoolStartMinutes || p.endMinutes > schoolEndMinutes) {
      throw appError(
        "VALIDATION",
        `Period ${i + 1} must fit inside the school day (${schoolStartMinutes}–${schoolEndMinutes}).`,
      );
    }
    for (const other of periods) {
      if (other === p) continue;
      if (
        p.number === other.number &&
        // allow same number only if times differ (not realistic, but guard)
        p.startMinutes === other.startMinutes &&
        p.endMinutes === other.endMinutes
      ) {
        throw appError(
          "VALIDATION",
          `Period ${i + 1} duplicates period number ${p.number} with identical times.`,
        );
      }
    }
  }
  // non-overlapping check
  for (let i = 0; i < periods.length; i++) {
    for (let j = i + 1; j < periods.length; j++) {
      if (
        overlaps(
          periods[i].startMinutes,
          periods[i].endMinutes,
          periods[j].startMinutes,
          periods[j].endMinutes,
        )
      ) {
        throw appError(
          "VALIDATION",
          `Period “${periods[i].label}” overlaps “${periods[j].label}”.`,
        );
      }
    }
  }

  // breaks must also fit inside school day and not overlap periods
  for (let i = 0; i < breaks.length; i++) {
    const b = breaks[i];
    if (typeof b.label !== "string" || b.label.trim().length === 0) {
      throw appError("VALIDATION", `Break ${i + 1} needs a label.`);
    }
    if (!Number.isInteger(b.startMinutes) || !Number.isInteger(b.endMinutes)) {
      throw appError(
        "VALIDATION",
        `Break ${i + 1} must use whole-minute start/end times.`,
      );
    }
    if (b.startMinutes >= b.endMinutes) {
      throw appError(
        "VALIDATION",
        `Break ${i + 1} must end after it starts.`,
      );
    }
    if (b.startMinutes < schoolStartMinutes || b.endMinutes > schoolEndMinutes) {
      throw appError(
        "VALIDATION",
        `Break ${i + 1} must fit inside the school day.`,
      );
    }
    for (const p of periods) {
      if (overlaps(b.startMinutes, b.endMinutes, p.startMinutes, p.endMinutes)) {
        throw appError(
          "VALIDATION",
          `Break “${b.label}” overlaps period “${p.label}”.`,
        );
      }
    }
    for (const other of breaks) {
      if (other === b) continue;
      if (b.label === other.label && b.startMinutes === other.startMinutes && b.endMinutes === other.endMinutes) {
        throw appError(
          "VALIDATION",
          `Break ${i + 1} duplicates break “${b.label}” with identical times.`,
        );
      }
    }
  }

  // period numbers should form a sensible ascending sequence; allow gaps but
  // reject descending numbers
  const numbers = periods.map((p) => p.number).sort((a, b) => a - b);
  for (let i = 1; i < numbers.length; i++) {
    if (numbers[i] <= numbers[i - 1]) {
      throw appError(
        "VALIDATION",
        "Period numbers must be unique and strictly increasing.",
      );
    }
  }
}

export const periodStructures = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    academicYearId: v.optional(v.id("academicYears")),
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

    const all = await ctx.db
      .query("periodStructures")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();

    const statusFilter =
      args.status && args.status !== "all" ? args.status : null;
    const search = (args.search ?? "").trim().toLowerCase();

    const filtered = all.filter((ps) => {
      if (args.academicYearId && ps.academicYearId !== args.academicYearId)
        return false;
      if (statusFilter && ps.status !== statusFilter) return false;
      if (!search) return true;
      return ps.name.toLowerCase().includes(search);
    });

    const page = paginate(filtered, args.page ?? 1, args.pageSize ?? 20);

    const years = await ctx.db
      .query("academicYears")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const yearNames = new Map(years.map((y) => [y._id, y.name]));

    return {
      ...page,
      items: page.items.map((ps) => ({
        id: ps._id,
        name: ps.name,
        academicYearId: ps.academicYearId,
        academicYearName:
          ps.academicYearId != null ? yearNames.get(ps.academicYearId) ?? "Unknown" : null,
        startsOnMonday: ps.startsOnMonday,
        workingDays: ps.workingDays,
        schoolStartMinutes: ps.schoolStartMinutes,
        schoolEndMinutes: ps.schoolEndMinutes,
        periods: ps.periods,
        breaks: ps.breaks,
        status: ps.status,
        createdAt: ps.createdAt,
        updatedAt: ps.updatedAt,
      })),
      years: years
        .sort((a, b) => b.startDate - a.startDate)
        .map((y) => ({
          id: y._id,
          name: y.name,
          status: y.status,
          isActive: y.isActive,
        })),
      counts: {
        total: all.length,
        active: all.filter((ps) => ps.status === "active").length,
        inactive: all.filter((ps) => ps.status === "inactive").length,
      },
      canManage: context.permissions.has("academic.period_structure.manage"),
    };
  },
});

export const periodStructure = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    periodStructureId: v.id("periodStructures"),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "academic.read",
    );
    const { school } = context;

    const ps = await ctx.db.get(args.periodStructureId);
    if (
      !ps ||
      ps.schoolId !== school._id ||
      ps.organizationId !== school.organizationId
    ) {
      throw appError("NOT_FOUND", "That period structure is not available.");
    }
    return {
      id: ps._id,
      name: ps.name,
      academicYearId: ps.academicYearId,
      startsOnMonday: ps.startsOnMonday,
      workingDays: ps.workingDays,
      schoolStartMinutes: ps.schoolStartMinutes,
      schoolEndMinutes: ps.schoolEndMinutes,
      periods: ps.periods,
      breaks: ps.breaks,
      status: ps.status,
      createdAt: ps.createdAt,
      updatedAt: ps.updatedAt,
    };
  },
});

export const createPeriodStructure = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    name: v.string(),
    academicYearId: v.union(v.id("academicYears"), v.null()),
    startsOnMonday: v.boolean(),
    workingDays: v.array(v.number()),
    schoolStartMinutes: v.number(),
    schoolEndMinutes: v.number(),
    periods: v.array(
      v.object({
        number: v.number(),
        label: v.string(),
        startMinutes: v.number(),
        endMinutes: v.number(),
      }),
    ),
    breaks: v.array(
      v.object({
        label: v.string(),
        startMinutes: v.number(),
        endMinutes: v.number(),
      }),
    ),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "academic.period_structure.manage",
    );
    const { school } = context;

    const errors: Record<string, string> = {};
    let name = "";
    try {
      name = text(args.name, "Period structure name", 2, 120);
    } catch {
      errors.name = "Enter a name such as Standard day, Short day, Examination day.";
    }

    let academicYearId: Id<"academicYears"> | null = null;
    if (args.academicYearId != null) {
      const year = await ctx.db.get(args.academicYearId);
      if (
        !year ||
        year.schoolId !== school._id ||
        year.organizationId !== school.organizationId
      ) {
        errors.academicYearId = "That academic year does not belong to this school.";
      } else {
        academicYearId = args.academicYearId;
      }
    }

    const startsOnMonday = Boolean(args.startsOnMonday);
    const workingDays = Array.isArray(args.workingDays)
      ? args.workingDays.filter((n) => Number.isInteger(n))
      : [];
    if (workingDays.length === 0) errors.workingDays = "Choose at least one working day.";

    let schoolStartMinutes = 0;
    let schoolEndMinutes = 0;
    try {
      schoolStartMinutes = minuteFromMidnight(
        Math.floor(args.schoolStartMinutes / 60),
        args.schoolStartMinutes % 60,
      );
    } catch {
      errors.schoolStartMinutes = "Enter a valid start time (minutes since midnight).";
    }
    try {
      schoolEndMinutes = minuteFromMidnight(
        Math.floor(args.schoolEndMinutes / 60),
        args.schoolEndMinutes % 60,
      );
    } catch {
      errors.schoolEndMinutes = "Enter a valid end time (minutes since midnight).";
    }

    let periods: Array<{ number: number; label: string; startMinutes: number; endMinutes: number }> = [];
    try {
      periods = (args.periods ?? []).map((p) => ({
        number: Math.round(p.number),
        label: typeof p.label === "string" ? p.label.trim() : "",
        startMinutes: Math.round(p.startMinutes),
        endMinutes: Math.round(p.endMinutes),
      }));
    } catch {
      errors.periods = "Each period needs a number, label and start/end times.";
    }

    let breaks: Array<{ label: string; startMinutes: number; endMinutes: number }> = [];
    try {
      breaks = (args.breaks ?? []).map((b) => ({
        label: typeof b.label === "string" ? b.label.trim() : "",
        startMinutes: Math.round(b.startMinutes),
        endMinutes: Math.round(b.endMinutes),
      }));
    } catch {
      errors.breaks = "Each break needs a label and start/end times.";
    }

    if (Object.keys(errors).length > 0) appFieldErrors(errors);

    validatePeriodStructure(
      name,
      academicYearId,
      startsOnMonday,
      workingDays,
      schoolStartMinutes,
      schoolEndMinutes,
      periods,
      breaks,
    );

    const now = Date.now();
    const id = await ctx.db.insert("periodStructures", {
      organizationId: school.organizationId,
      schoolId: school._id,
      name,
      academicYearId: academicYearId ?? undefined,
      startsOnMonday,
      workingDays: workingDays.sort((a, b) => a - b),
      schoolStartMinutes,
      schoolEndMinutes,
      periods,
      breaks,
      status: "active",
      createdAt: now,
      updatedAt: now,
    });

    await auditSchool(ctx, context, {
      action: "period_structure.created",
      resourceType: "periodStructure",
      resourceId: id,      metadata: {
        name,
        academicYearId: academicYearId == null ? null : academicYearId,
        startsOnMonday,
        workingDays: workingDays.sort((a, b) => a - b),
        schoolStartMinutes,
        schoolEndMinutes,
      },
    });

    return { periodStructureId: id };
  },
});

export const updatePeriodStructure = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    periodStructureId: v.id("periodStructures"),
    name: v.string(),
    academicYearId: v.union(v.id("academicYears"), v.null()),
    startsOnMonday: v.boolean(),
    workingDays: v.array(v.number()),
    schoolStartMinutes: v.number(),
    schoolEndMinutes: v.number(),
    periods: v.array(
      v.object({
        number: v.number(),
        label: v.string(),
        startMinutes: v.number(),
        endMinutes: v.number(),
      }),
    ),
    breaks: v.array(
      v.object({
        label: v.string(),
        startMinutes: v.number(),
        endMinutes: v.number(),
      }),
    ),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "academic.period_structure.manage",
    );
    const { school } = context;

    const ps = await ctx.db.get(args.periodStructureId);
    if (
      !ps ||
      ps.schoolId !== school._id ||
      ps.organizationId !== school.organizationId
    ) {
      throw appError("NOT_FOUND", "That period structure is not available.");
    }

    const errors: Record<string, string> = {};
    let name = ps.name;
    try {
      name = text(args.name, "Period structure name", 2, 120);
    } catch {
      errors.name = "Enter a name for the period structure.";
    }

    let academicYearId: Id<"academicYears"> | undefined = ps.academicYearId ?? undefined;
    if (args.academicYearId != null) {
      const year = await ctx.db.get(args.academicYearId);
      if (
        !year ||
        year.schoolId !== school._id ||
        year.organizationId !== school.organizationId
      ) {
        errors.academicYearId = "That academic year does not belong to this school.";
      } else {
        academicYearId = args.academicYearId;
      }
    }

    const startsOnMonday = Boolean(args.startsOnMonday);
    const workingDays = Array.isArray(args.workingDays)
      ? args.workingDays.filter((n) => Number.isInteger(n))
      : [];
    if (workingDays.length === 0) errors.workingDays = "Choose at least one working day.";

    let schoolStartMinutes = ps.schoolStartMinutes;
    let schoolEndMinutes = ps.schoolEndMinutes;
    try {
      schoolStartMinutes = minuteFromMidnight(
        Math.floor(args.schoolStartMinutes / 60),
        args.schoolStartMinutes % 60,
      );
    } catch {
      errors.schoolStartMinutes = "Enter a valid start time.";
    }
    try {
      schoolEndMinutes = minuteFromMidnight(
        Math.floor(args.schoolEndMinutes / 60),
        args.schoolEndMinutes % 60,
      );
    } catch {
      errors.schoolEndMinutes = "Enter a valid end time.";
    }

    let periods: Array<{ number: number; label: string; startMinutes: number; endMinutes: number }> = [];
    try {
      periods = (args.periods ?? []).map((p) => ({
        number: Math.round(p.number),
        label: typeof p.label === "string" ? p.label.trim() : "",
        startMinutes: Math.round(p.startMinutes),
        endMinutes: Math.round(p.endMinutes),
      }));
    } catch {
      errors.periods = "Each period needs a number, label and start/end times.";
    }

    let breaks: Array<{ label: string; startMinutes: number; endMinutes: number }> = [];
    try {
      breaks = (args.breaks ?? []).map((b) => ({
        label: typeof b.label === "string" ? b.label.trim() : "",
        startMinutes: Math.round(b.startMinutes),
        endMinutes: Math.round(b.endMinutes),
      }));
    } catch {
      errors.breaks = "Each break needs a label and start/end times.";
    }

    if (Object.keys(errors).length > 0) appFieldErrors(errors);

    validatePeriodStructure(
      name,
      academicYearId ?? null,
      startsOnMonday,
      workingDays,
      schoolStartMinutes,
      schoolEndMinutes,
      periods,
      breaks,
    );

    assertTenantWritable(context.organization, context.school);
    const now = Date.now();
    await ctx.db.patch(args.periodStructureId, {
      name,
      academicYearId: academicYearId == null ? undefined : academicYearId,
      startsOnMonday,
      workingDays: workingDays.sort((a, b) => a - b),
      schoolStartMinutes,
      schoolEndMinutes,
      periods,
      breaks,
      updatedAt: now,
    });
    await auditSchool(ctx, context, {
      action: "period_structure.updated",
      resourceType: "periodStructure",
      resourceId: args.periodStructureId,
      metadata: {
        academicYearId: academicYearId ?? null,
        startsOnMonday,
        workingDays: workingDays.sort((a, b) => a - b),
        schoolStartMinutes,
        schoolEndMinutes,
        periodCount: periods.length,
        breakCount: breaks.length,
        name,
      },
    });

    const updated = await ctx.db.get(args.periodStructureId);
    if (!updated) throw appError("NOT_FOUND", "Period structure not found after update.");

    const years = await ctx.db
      .query("academicYears")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const yearNames = new Map(years.map((y) => [y._id, y.name]));

    return {
      id: updated._id,
      name: updated.name,
      academicYearId: updated.academicYearId,
      academicYearName:
        updated.academicYearId != null
          ? yearNames.get(updated.academicYearId) ?? "Unknown"
          : null,
      startsOnMonday: updated.startsOnMonday,
      workingDays: updated.workingDays,
      schoolStartMinutes: updated.schoolStartMinutes,
      schoolEndMinutes: updated.schoolEndMinutes,
      periods: updated.periods,
      breaks: updated.breaks,
      status: updated.status,
      createdAt: updated.createdAt,
      updatedAt: updated.updatedAt,
    };
  },
});

export const setPeriodStructureStatus = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    periodStructureId: v.id("periodStructures"),
    status: v.string(),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "academic.period_structure.manage",
    );
    const { school } = context;

    const ps = await ctx.db.get(args.periodStructureId);
    if (
      !ps ||
      ps.schoolId !== school._id ||
      ps.organizationId !== school.organizationId
    ) {
      throw appError("NOT_FOUND", "That period structure is not available.");
    }
    const status = recordStatus(args.status);

    if (ps.status === status) return { ok: true };

    await ctx.db.patch(args.periodStructureId, {
      status,
      updatedAt: Date.now(),
    });

    await auditSchool(ctx, context, {
      action:
        status === "active" ? "period_structure.reactivated" : "period_structure.deactivated",
      resourceType: "periodStructure",
      resourceId: args.periodStructureId,
      metadata: { name: ps.name, status },
    });

    return { ok: true };
  },
});
