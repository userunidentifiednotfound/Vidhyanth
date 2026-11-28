import { v } from "convex/values";
import { Doc, Id } from "./_generated/dataModel";
import { MutationCtx, mutation, query } from "./_generated/server";
import { appError, appFieldErrors } from "./lib/errors";
import { requireEntitlement } from "./lib/subscription";
import { allocateSequence } from "./lib/students";
import {
  assertTenantWritable,
  auditSchool,
  code,
  DbCtx,
  oneOf,
  optionalText,
  paginate,
  schoolContext,
  text,
} from "./lib/school";

/* -------------------------------------------------------------------------- */
/* Constants and shared helpers                                                */
/* -------------------------------------------------------------------------- */

const EXAM_STATUSES = ["draft", "published", "completed", "cancelled"] as const;
const COMPONENT_KINDS = [
  "theory",
  "practical",
  "internal",
  "oral",
  "project",
  "assignment",
  "other",
] as const;
const RECORD_STATUSES = ["active", "inactive"] as const;
const DAY = 86_400_000;
const DEFAULT_PASS_PERCENT = 3_300; // 33%

type ExamSettingsDoc = Doc<"examSettings">;
type GradeScaleDoc = Doc<"gradeScales">;

function defaultExamSettings(
  school: Doc<"schools">,
): Omit<ExamSettingsDoc, "_id" | "_creationTime"> {
  return {
    organizationId: school.organizationId,
    schoolId: school._id,
    passPercent: DEFAULT_PASS_PERCENT,
    reportCardPrefix: "RC",
    includeRank: true,
    createdAt: 0,
    updatedAt: 0,
  };
}

/** Reads exam settings, creating the school default row inside mutations. */
async function examSettingsFor(
  ctx: DbCtx,
  school: Doc<"schools">,
): Promise<ExamSettingsDoc> {
  const existing = await ctx.db
    .query("examSettings")
    .withIndex("by_school", (q) => q.eq("schoolId", school._id))
    .unique();
  if (existing) return existing;
  if (typeof (ctx as MutationCtx).db.insert !== "function") {
    return defaultExamSettings(school) as ExamSettingsDoc;
  }
  const now = Date.now();
  const id = await (ctx as MutationCtx).db.insert("examSettings", {
    ...defaultExamSettings(school),
    createdAt: now,
    updatedAt: now,
  });
  return (await ctx.db.get(id))!;
}

async function defaultGradeScale(
  ctx: DbCtx,
  school: Doc<"schools">,
  settings: ExamSettingsDoc,
): Promise<GradeScaleDoc | null> {
  if (settings.defaultGradeScaleId) {
    const row = await ctx.db.get(settings.defaultGradeScaleId);
    if (row && row.schoolId === school._id && row.status === "active") {
      return row;
    }
  }
  const rows = await ctx.db
    .query("gradeScales")
    .withIndex("by_school", (q) => q.eq("schoolId", school._id))
    .collect();
  return (
    rows.find((row) => row.isDefault && row.status === "active") ?? null
  );
}

async function requireExam(
  ctx: DbCtx,
  school: Doc<"schools">,
  examId: Id<"exams">,
): Promise<Doc<"exams">> {
  const row = await ctx.db.get(examId);
  if (!row || row.schoolId !== school._id) {
    throw appError("NOT_FOUND", "That examination is not available.");
  }
  return row;
}

async function requireExamSubject(
  ctx: DbCtx,
  school: Doc<"schools">,
  examSubjectId: Id<"examSubjects">,
): Promise<Doc<"examSubjects">> {
  const row = await ctx.db.get(examSubjectId);
  if (!row || row.schoolId !== school._id) {
    throw appError("NOT_FOUND", "That examination subject is not available.");
  }
  return row;
}

function integer(
  value: number,
  label: string,
  min: number,
  max: number,
): number {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw appError(
      "VALIDATION",
      `${label} must be a whole number between ${min} and ${max}.`,
    );
  }
  return value;
}

function percentage(value: number, label: string): number {
  return integer(value, label, 0, 10_000);
}

/** Converts a marks ratio into basis points without floating point drift. */
function percentOf(marks: number, max: number): number {
  if (max <= 0) return 0;
  return Math.round((marks * 10_000) / max);
}

function gradeFor(scale: GradeScaleDoc, percentageValue: number) {
  const band = scale.bands.find(
    (entry) =>
      percentageValue >= entry.minPercent &&
      (percentageValue < entry.maxPercent || entry.maxPercent === 10_000),
  );
  return band ?? scale.bands[scale.bands.length - 1];
}

/* -------------------------------------------------------------------------- */
/* Exam settings                                                              */
/* -------------------------------------------------------------------------- */

export const examSettings = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "exam.read",
    );
    const settings = await examSettingsFor(ctx, context.school);
    const scales = await ctx.db
      .query("gradeScales")
      .withIndex("by_school", (q) => q.eq("schoolId", context.school._id))
      .collect();
    const active = scales.filter((row) => row.status === "active");
    const resolved = await defaultGradeScale(ctx, context.school, settings);

    return {
      passPercent: settings.passPercent,
      reportCardPrefix: settings.reportCardPrefix,
      includeRank: settings.includeRank,
      defaultGradeScaleId: resolved?._id ?? null,
      hasGradeScale: Boolean(resolved),
      scales: active
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((row) => ({ id: row._id, name: row.name, isDefault: row.isDefault })),
      canManage: context.permissions.has("exam.settings.manage"),
    };
  },
});

export const updateExamSettings = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    passPercent: v.optional(v.number()),
    defaultGradeScaleId: v.optional(v.union(v.id("gradeScales"), v.null())),
    reportCardPrefix: v.optional(v.string()),
    includeRank: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "exam.settings.manage",
    );
    assertTenantWritable(context.organization, context.school);
    const settings = await examSettingsFor(ctx, context.school);

    const patch: Partial<ExamSettingsDoc> = { updatedAt: Date.now() };
    if (args.passPercent !== undefined) {
      patch.passPercent = percentage(args.passPercent, "Pass percentage");
    }
    if (args.defaultGradeScaleId !== undefined) {
      if (args.defaultGradeScaleId === null) {
        patch.defaultGradeScaleId = undefined;
      } else {
        const scale = await ctx.db.get(args.defaultGradeScaleId);
        if (!scale || scale.schoolId !== context.school._id) {
          throw appError("NOT_FOUND", "That grade scale is not available.");
        }
        if (scale.status !== "active") {
          throw appError("VALIDATION", "That grade scale is inactive.");
        }
        patch.defaultGradeScaleId = scale._id;
      }
    }
    if (args.reportCardPrefix !== undefined) {
      patch.reportCardPrefix = code(args.reportCardPrefix, "Report card prefix", 8);
    }
    if (args.includeRank !== undefined) patch.includeRank = args.includeRank;
    patch.updatedByUserId = context.access.userId;

    await ctx.db.patch(settings._id, patch);
    await auditSchool(ctx, context, {
      action: "exam.settings.updated",
      resourceType: "examSettings",
      resourceId: settings._id,
      metadata: { ...patch },
    });
    return { ok: true };
  },
});

/* -------------------------------------------------------------------------- */
/* Grade scales                                                               */
/* -------------------------------------------------------------------------- */

const gradeBandInput = v.object({
  grade: v.string(),
  minPercent: v.number(),
  maxPercent: v.number(),
  points: v.optional(v.number()),
});

/** Validates bands cover 0–100% contiguously with unique grades. */
function normaliseBands(
  input: { grade: string; minPercent: number; maxPercent: number; points?: number }[],
): Doc<"gradeScales">["bands"] {
  if (input.length === 0) {
    appFieldErrors({ bands: "Add at least one grade band." });
  }
  if (input.length > 24) {
    appFieldErrors({ bands: "A grade scale can hold at most 24 bands." });
  }
  const sorted = [...input].sort((a, b) => a.minPercent - b.minPercent);
  const bands: Doc<"gradeScales">["bands"] = [];
  const seen = new Set<string>();
  let expected = 0;
  for (const entry of sorted) {
    const grade = text(entry.grade, "Grade label", 1, 8).toUpperCase();
    if (seen.has(grade)) {
      appFieldErrors({ bands: `Grade ${grade} is listed twice.` });
    }
    seen.add(grade);
    if (
      !Number.isInteger(entry.minPercent) ||
      !Number.isInteger(entry.maxPercent) ||
      entry.minPercent < 0 ||
      entry.maxPercent > 10_000
    ) {
      appFieldErrors({
        bands: "Grade boundaries must be whole percentages between 0 and 100.",
      });
    }
    if (entry.minPercent !== expected) {
      appFieldErrors({
        bands: "Grade bands must start at 0% and join without gaps or overlaps.",
      });
    }
    if (entry.maxPercent <= entry.minPercent) {
      appFieldErrors({ bands: "Each band must end above where it starts." });
    }
    if (entry.points !== undefined) {
      integer(entry.points, `Points for ${grade}`, 0, 100);
    }
    bands.push({
      grade,
      minPercent: entry.minPercent,
      maxPercent: entry.maxPercent,
      ...(entry.points !== undefined ? { points: entry.points } : {}),
    });
    expected = entry.maxPercent;
  }
  if (expected !== 10_000) {
    appFieldErrors({ bands: "Grade bands must cover the full 0–100% range." });
  }
  return bands;
}

async function clearOtherDefaults(
  ctx: MutationCtx,
  schoolId: Id<"schools">,
  keepId?: Id<"gradeScales">,
) {
  const rows = await ctx.db
    .query("gradeScales")
    .withIndex("by_school", (q) => q.eq("schoolId", schoolId))
    .collect();
  for (const row of rows) {
    if (row.isDefault && row._id !== keepId) {
      await ctx.db.patch(row._id, { isDefault: false, updatedAt: Date.now() });
    }
  }
}

export const gradeScales = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "exam.read",
    );
    const rows = await ctx.db
      .query("gradeScales")
      .withIndex("by_school", (q) => q.eq("schoolId", context.school._id))
      .collect();
    return {
      items: rows
        .sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || a.name.localeCompare(b.name))
        .map((row) => ({
          id: row._id,
          name: row.name,
          isDefault: row.isDefault,
          status: row.status,
          bands: row.bands,
          createdAt: row.createdAt,
        })),
      canManage: context.permissions.has("exam.type.manage"),
    };
  },
});

export const createGradeScale = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    name: v.string(),
    bands: v.array(gradeBandInput),
    isDefault: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "exam.type.manage",
    );
    assertTenantWritable(context.organization, context.school);
    const school = context.school;

    const name = text(args.name, "Grade scale name", 2, 80);
    const bands = normaliseBands(args.bands);
    const siblings = await ctx.db
      .query("gradeScales")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    if (
      siblings.some((row) => row.name.trim().toLowerCase() === name.toLowerCase())
    ) {
      appFieldErrors({ name: "A grade scale with that name already exists." });
    }
    const makeDefault = args.isDefault ?? siblings.length === 0;
    const now = Date.now();
    const scaleId = await ctx.db.insert("gradeScales", {
      organizationId: school.organizationId,
      schoolId: school._id,
      name,
      isDefault: makeDefault,
      bands,
      status: "active",
      createdAt: now,
      updatedAt: now,
    });
    if (makeDefault) {
      await clearOtherDefaults(ctx, school._id, scaleId);
      const settings = await examSettingsFor(ctx, school);
      await ctx.db.patch(settings._id, {
        defaultGradeScaleId: scaleId,
        updatedAt: now,
      });
    }

    await auditSchool(ctx, context, {
      action: "exam.grade_scale.created",
      resourceType: "gradeScale",
      resourceId: scaleId,
      metadata: { name, bands: bands.length, isDefault: makeDefault },
    });
    return { ok: true, scaleId };
  },
});

export const updateGradeScale = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    scaleId: v.id("gradeScales"),
    name: v.optional(v.string()),
    bands: v.optional(v.array(gradeBandInput)),
    status: v.optional(v.string()),
    isDefault: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "exam.type.manage",
    );
    assertTenantWritable(context.organization, context.school);
    const scale = await ctx.db.get(args.scaleId);
    if (!scale || scale.schoolId !== context.school._id) {
      throw appError("NOT_FOUND", "That grade scale is not available.");
    }
    const patch: Partial<GradeScaleDoc> = { updatedAt: Date.now() };
    if (args.name !== undefined) {
      patch.name = text(args.name, "Grade scale name", 2, 80);
    }
    if (args.bands !== undefined) patch.bands = normaliseBands(args.bands);
    if (args.status !== undefined) {
      patch.status = oneOf(args.status, RECORD_STATUSES, "Status");
      if (patch.status === "inactive") patch.isDefault = false;
    }
    if (args.isDefault !== undefined) patch.isDefault = args.isDefault;
    await ctx.db.patch(scale._id, patch);
    if (patch.isDefault) {
      await clearOtherDefaults(ctx, context.school._id, scale._id);
      const settings = await examSettingsFor(ctx, context.school);
      await ctx.db.patch(settings._id, {
        defaultGradeScaleId: scale._id,
        updatedAt: Date.now(),
      });
    }

    await auditSchool(ctx, context, {
      action: "exam.grade_scale.updated",
      resourceType: "gradeScale",
      resourceId: scale._id,
      metadata: { name: patch.name ?? scale.name, status: patch.status ?? scale.status },
    });
    return { ok: true };
  },
});

/* -------------------------------------------------------------------------- */
/* Examination types                                                          */
/* -------------------------------------------------------------------------- */

export const examTypes = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    status: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "exam.read",
    );
    let rows = await ctx.db
      .query("examTypes")
      .withIndex("by_school", (q) => q.eq("schoolId", context.school._id))
      .collect();
    if (args.status) rows = rows.filter((row) => row.status === args.status);
    const counts = await ctx.db
      .query("exams")
      .withIndex("by_school", (q) => q.eq("schoolId", context.school._id))
      .collect();
    return {
      items: rows
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((row) => ({
          id: row._id,
          name: row.name,
          code: row.code,
          description: row.description ?? "",
          status: row.status,
          examCount: counts.filter((exam) => exam.examTypeId === row._id).length,
        })),
      canManage: context.permissions.has("exam.type.manage"),
    };
  },
});

export const createExamType = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    name: v.string(),
    code: v.string(),
    description: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "exam.type.manage",
    );
    assertTenantWritable(context.organization, context.school);
    const school = context.school;

    const errors: Record<string, string> = {};
    let name = "";
    try {
      name = text(args.name, "Examination type name", 2, 60);
    } catch {
      errors.name = "Enter an examination type name.";
    }
    let examTypeCode = "";
    try {
      examTypeCode = code(args.code, "Code", 12);
    } catch {
      errors.code = "Use letters, numbers, hyphens or underscores (max 12).";
    }
    if (Object.keys(errors).length > 0) appFieldErrors(errors);

    const siblings = await ctx.db
      .query("examTypes")
      .withIndex("by_school_code", (q) =>
        q.eq("schoolId", school._id).eq("code", examTypeCode),
      )
      .unique();
    if (siblings) appFieldErrors({ code: "That code is already in use." });

    const description = optionalText(args.description, "Description", 240);
    const now = Date.now();
    const typeId = await ctx.db.insert("examTypes", {
      organizationId: school.organizationId,
      schoolId: school._id,
      name,
      code: examTypeCode,
      ...(description ? { description } : {}),
      status: "active",
      createdAt: now,
      updatedAt: now,
    });
    await auditSchool(ctx, context, {
      action: "exam.type.created",
      resourceType: "examType",
      resourceId: typeId,
      metadata: { name, code: examTypeCode },
    });
    return { ok: true, typeId };
  },
});

export const updateExamType = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    typeId: v.id("examTypes"),
    name: v.optional(v.string()),
    description: v.optional(v.string()),
    status: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "exam.type.manage",
    );
    assertTenantWritable(context.organization, context.school);
    const type = await ctx.db.get(args.typeId);
    if (!type || type.schoolId !== context.school._id) {
      throw appError("NOT_FOUND", "That examination type is not available.");
    }
    const patch: Partial<Doc<"examTypes">> = { updatedAt: Date.now() };
    if (args.name !== undefined) {
      patch.name = text(args.name, "Examination type name", 2, 60);
    }
    if (args.description !== undefined) {
      patch.description = optionalText(args.description, "Description", 240);
    }
    if (args.status !== undefined) {
      patch.status = oneOf(args.status, RECORD_STATUSES, "Status");
    }
    await ctx.db.patch(type._id, patch);
    await auditSchool(ctx, context, {
      action: "exam.type.updated",
      resourceType: "examType",
      resourceId: type._id,
      metadata: { name: patch.name ?? type.name, status: patch.status ?? type.status },
    });
    return { ok: true };
  },
});

/* -------------------------------------------------------------------------- */
/* Examinations                                                               */
/* -------------------------------------------------------------------------- */

async function validateExamScope(
  ctx: DbCtx,
  school: Doc<"schools">,
  input: {
    academicYearId: Id<"academicYears">;
    termId?: Id<"terms">;
    examTypeId: Id<"examTypes">;
    startDate: number;
    endDate: number;
    classIds: Id<"classes">[];
    defaultMaxMarks: number;
    defaultPassingMarks: number;
    weightPercent?: number;
  },
) {
  const year = await ctx.db.get(input.academicYearId);
  if (!year || year.schoolId !== school._id) {
    throw appError("NOT_FOUND", "That academic year is not available.");
  }
  if (input.termId) {
    const term = await ctx.db.get(input.termId);
    if (
      !term ||
      term.schoolId !== school._id ||
      term.academicYearId !== year._id
    ) {
      throw appError("NOT_FOUND", "That term is not available.");
    }
  }
  const type = await ctx.db.get(input.examTypeId);
  if (!type || type.schoolId !== school._id) {
    throw appError("NOT_FOUND", "That examination type is not available.");
  }
  if (type.status !== "active") {
    throw appError("VALIDATION", "That examination type is inactive.");
  }
  if (!Number.isFinite(input.startDate) || !Number.isFinite(input.endDate)) {
    appFieldErrors({ startDate: "Choose a valid start and end date." });
  }
  if (input.endDate < input.startDate) {
    appFieldErrors({ endDate: "The end date cannot be before the start date." });
  }
  if (input.startDate < year.startDate || input.endDate > year.endDate + DAY - 1) {
    appFieldErrors({
      startDate: `Examination dates must fall inside ${year.name}.`,
    });
  }
  if (input.classIds.length === 0) {
    appFieldErrors({ classIds: "Select at least one class." });
  }
  if (input.classIds.length > 40) {
    appFieldErrors({ classIds: "An examination can cover at most 40 classes." });
  }
  if (new Set(input.classIds).size !== input.classIds.length) {
    appFieldErrors({ classIds: "A class is selected twice." });
  }
  for (const classId of input.classIds) {
    const cls = await ctx.db.get(classId);
    if (!cls || cls.schoolId !== school._id) {
      throw appError("NOT_FOUND", "A selected class is not available.");
    }
    if (cls.academicYearId !== year._id) {
      appFieldErrors({ classIds: `${cls.name} belongs to another academic year.` });
    }
  }
  integer(input.defaultMaxMarks, "Default maximum marks", 1, 1_000);
  integer(input.defaultPassingMarks, "Default passing marks", 0, 1_000);
  if (input.defaultPassingMarks > input.defaultMaxMarks) {
    appFieldErrors({
      defaultPassingMarks: "Passing marks cannot exceed maximum marks.",
    });
  }
  if (input.weightPercent !== undefined) {
    percentage(input.weightPercent, "Weight percentage");
  }
  return { year, type };
}

export const exams = query({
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
      "exam.read",
    );
    const school = context.school;
    const years = await ctx.db
      .query("academicYears")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const types = await ctx.db
      .query("examTypes")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const classes = await ctx.db
      .query("classes")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const subjects = await ctx.db
      .query("examSubjects")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const activeYear = years.find((year) => year.isActive) ?? null;
    const yearFilter = args.academicYearId ?? activeYear?._id ?? null;

    let rows = await ctx.db
      .query("exams")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    if (yearFilter) rows = rows.filter((row) => row.academicYearId === yearFilter);
    if (args.status && args.status !== "all") {
      rows = rows.filter((row) => row.status === args.status);
    }
    const search = (args.search ?? "").trim().toLowerCase();
    if (search) {
      rows = rows.filter((row) =>
        `${row.name} ${row.code}`.toLowerCase().includes(search),
      );
    }
    rows.sort((a, b) => b.startDate - a.startDate);
    const page = paginate(rows, args.page ?? 1, args.pageSize ?? 20);

    const typeNames = new Map(types.map((row) => [row._id, row.name]));
    const classNameMap = new Map(classes.map((row) => [row._id, row.name]));
    const yearNames = new Map(years.map((row) => [row._id, row.name]));

    return {
      ...page,
      items: page.items.map((row) => {
        const own = subjects.filter((entry) => entry.examId === row._id);
        const published = own.filter(
          (entry) => entry.marksStatus === "published",
        ).length;
        return {
          id: row._id,
          name: row.name,
          code: row.code,
          typeName: typeNames.get(row.examTypeId) ?? "Unknown type",
          yearName: yearNames.get(row.academicYearId) ?? "Unknown year",
          academicYearId: row.academicYearId,
          startDate: row.startDate,
          endDate: row.endDate,
          status: row.status,
          classNames: row.classIds
            .map((id) => classNameMap.get(id) ?? "Unknown class")
            .sort(),
          subjectCount: own.length,
          publishedCount: published,
          resultComputed: Boolean(row.resultComputedAt),
        };
      }),
      filters: {
        years: years
          .sort((a, b) => b.startDate - a.startDate)
          .map((row) => ({
            id: row._id,
            name: row.name,
            isActive: row.isActive,
          })),
        selectedYearId: yearFilter,
      },
      canManage: context.permissions.has("exam.schedule.manage"),
    };
  },
});

export const examDetail = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    examId: v.id("exams"),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "exam.read",
    );
    const school = context.school;
    const exam = await requireExam(ctx, school, args.examId);
    const type = await ctx.db.get(exam.examTypeId);
    const year = await ctx.db.get(exam.academicYearId);
    const term = exam.termId ? await ctx.db.get(exam.termId) : null;
    const settings = await examSettingsFor(ctx, school);

    const classes = await Promise.all(
      exam.classIds.map((id) => ctx.db.get(id)),
    );
    const sections = await ctx.db
      .query("sections")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const subjects = await ctx.db
      .query("subjects")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const links = await ctx.db
      .query("subjectClasses")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const scheduled = await ctx.db
      .query("examSubjects")
      .withIndex("by_exam", (q) => q.eq("examId", exam._id))
      .collect();
    const components = await ctx.db
      .query("examComponents")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();

    return {
      exam: {
        id: exam._id,
        name: exam.name,
        code: exam.code,
        typeId: exam.examTypeId,
        typeName: type?.name ?? "Unknown type",
        academicYearId: exam.academicYearId,
        yearName: year?.name ?? "Unknown year",
        termId: exam.termId ?? null,
        termName: term?.name ?? null,
        startDate: exam.startDate,
        endDate: exam.endDate,
        defaultMaxMarks: exam.defaultMaxMarks,
        defaultPassingMarks: exam.defaultPassingMarks,
        weightPercent: exam.weightPercent ?? null,
        instructions: exam.instructions ?? "",
        status: exam.status,
        resultComputedAt: exam.resultComputedAt ?? null,
      },
      classes: classes
        .filter((row): row is NonNullable<typeof row> => Boolean(row))
        .map((row) => ({
          id: row._id,
          name: row.name,
          code: row.code,
          sections: sections
            .filter((section) => section.classId === row._id)
            .sort((a, b) => a.name.localeCompare(b.name))
            .map((section) => ({
              id: section._id,
              name: section.name,
              status: section.status,
            })),
          subjects: links
            .filter((link) => link.classId === row._id)
            .map((link) => subjects.find((subject) => subject._id === link.subjectId))
            .filter((row): row is NonNullable<typeof row> => Boolean(row))
            .sort((a, b) => a.name.localeCompare(b.name))
            .map((row) => ({ id: row._id, name: row.name, code: row.code })),
        })),
      subjects: scheduled
        .sort((a, b) => a.examDate - b.examDate)
        .map((row) => ({
          id: row._id,
          subjectId: row.subjectId,
          subjectName:
            subjects.find((subject) => subject._id === row.subjectId)?.name ??
            "Unknown subject",
          classId: row.classId,
          className:
            classes.find((entry) => entry?._id === row.classId)?.name ??
            "Unknown class",
          sectionId: row.sectionId ?? null,
          sectionName:
            sections.find((section) => section._id === row.sectionId)?.name ??
            null,
          examDate: row.examDate,
          startMinutes: row.startMinutes ?? null,
          durationMinutes: row.durationMinutes,
          maxMarks: row.maxMarks,
          passingMarks: row.passingMarks,
          venue: row.venue ?? null,
          instructions: row.instructions ?? "",
          marksStatus: row.marksStatus,
          status: row.status,
          componentCount: components.filter(
            (component) => component.examSubjectId === row._id,
          ).length,
        })),
      settings: {
        passPercent: settings.passPercent,
        reportCardPrefix: settings.reportCardPrefix,
        includeRank: settings.includeRank,
      },
      canManage: context.permissions.has("exam.schedule.manage"),
      canEnterMarks: context.permissions.has("exam.marks.entry"),
      canReview: context.permissions.has("exam.marks.review"),
      canPublish: context.permissions.has("exam.publish"),
      canGenerateReportCards: context.permissions.has(
        "exam.report_card.manage",
      ),
    };
  },
});

export const createExam = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    academicYearId: v.id("academicYears"),
    termId: v.optional(v.union(v.id("terms"), v.null())),
    examTypeId: v.id("examTypes"),
    name: v.string(),
    code: v.string(),
    startDate: v.number(),
    endDate: v.number(),
    classIds: v.array(v.id("classes")),
    defaultMaxMarks: v.number(),
    defaultPassingMarks: v.number(),
    weightPercent: v.optional(v.number()),
    instructions: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "exam.schedule.manage",
    );
    assertTenantWritable(context.organization, context.school);
    // Subscription entitlement: the plan must include examinations.
    await requireEntitlement(ctx, args.organizationId, "examinations");
    const school = context.school;

    const errors: Record<string, string> = {};
    let name = "";
    try {
      name = text(args.name, "Examination name", 2, 100);
    } catch {
      errors.name = "Enter an examination name.";
    }
    let examCode = "";
    try {
      examCode = code(args.code, "Code", 12);
    } catch {
      errors.code = "Use letters, numbers, hyphens or underscores (max 12).";
    }
    if (Object.keys(errors).length > 0) appFieldErrors(errors);

    await validateExamScope(ctx, school, {
      academicYearId: args.academicYearId,
      ...(args.termId ? { termId: args.termId } : {}),
      examTypeId: args.examTypeId,
      startDate: args.startDate,
      endDate: args.endDate,
      classIds: args.classIds,
      defaultMaxMarks: args.defaultMaxMarks,
      defaultPassingMarks: args.defaultPassingMarks,
      ...(args.weightPercent !== undefined
        ? { weightPercent: args.weightPercent }
        : {}),
    });

    const clash = await ctx.db
      .query("exams")
      .withIndex("by_school_code", (q) =>
        q.eq("schoolId", school._id).eq("code", examCode),
      )
      .unique();
    if (clash) appFieldErrors({ code: "That examination code already exists." });

    const instructions = optionalText(args.instructions, "Instructions", 500);
    const now = Date.now();
    const examId = await ctx.db.insert("exams", {
      organizationId: school.organizationId,
      schoolId: school._id,
      academicYearId: args.academicYearId,
      ...(args.termId ? { termId: args.termId } : {}),
      examTypeId: args.examTypeId,
      name,
      code: examCode,
      startDate: args.startDate,
      endDate: args.endDate,
      classIds: args.classIds,
      defaultMaxMarks: args.defaultMaxMarks,
      defaultPassingMarks: args.defaultPassingMarks,
      ...(args.weightPercent !== undefined
        ? { weightPercent: args.weightPercent }
        : {}),
      ...(instructions ? { instructions } : {}),
      status: "draft",
      createdByUserId: context.access.userId,
      createdAt: now,
      updatedAt: now,
    });

    await auditSchool(ctx, context, {
      action: "exam.created",
      resourceType: "exam",
      resourceId: examId,
      metadata: {
        name,
        code: examCode,
        classes: args.classIds.length,
        startDate: args.startDate,
        endDate: args.endDate,
      },
    });
    return { ok: true, examId };
  },
});

export const updateExam = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    examId: v.id("exams"),
    name: v.optional(v.string()),
    startDate: v.optional(v.number()),
    endDate: v.optional(v.number()),
    classIds: v.optional(v.array(v.id("classes"))),
    defaultMaxMarks: v.optional(v.number()),
    defaultPassingMarks: v.optional(v.number()),
    weightPercent: v.optional(v.union(v.number(), v.null())),
    instructions: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "exam.schedule.manage",
    );
    assertTenantWritable(context.organization, context.school);
    const exam = await requireExam(ctx, context.school, args.examId);
    if (exam.status !== "draft") {
      throw appError(
        "CONFLICT",
        "A published examination cannot be re-scoped. Keep its original dates and classes.",
      );
    }

    const startDate = args.startDate ?? exam.startDate;
    const endDate = args.endDate ?? exam.endDate;
    const classIds = args.classIds ?? exam.classIds;
    const defaultMaxMarks = args.defaultMaxMarks ?? exam.defaultMaxMarks;
    const defaultPassingMarks =
      args.defaultPassingMarks ?? exam.defaultPassingMarks;

    await validateExamScope(ctx, context.school, {
      academicYearId: exam.academicYearId,
      ...(exam.termId ? { termId: exam.termId } : {}),
      examTypeId: exam.examTypeId,
      startDate,
      endDate,
      classIds,
      defaultMaxMarks,
      defaultPassingMarks,
      ...(args.weightPercent !== undefined && args.weightPercent !== null
        ? { weightPercent: args.weightPercent }
        : exam.weightPercent !== undefined
          ? { weightPercent: exam.weightPercent }
          : {}),
    });

    if (args.classIds !== undefined) {
      const papers = await ctx.db
        .query("examSubjects")
        .withIndex("by_exam", (q) => q.eq("examId", exam._id))
        .collect();
      const orphaned = papers.filter(
        (row) => row.status === "active" && !classIds.includes(row.classId),
      );
      if (orphaned.length > 0) {
        appFieldErrors({
          classIds:
            "Cancel the scheduled papers for a class before removing it from the examination scope.",
        });
      }
    }

    const patch: Partial<Doc<"exams">> = {
      startDate,
      endDate,
      classIds,
      defaultMaxMarks,
      defaultPassingMarks,
      updatedAt: Date.now(),
    };
    if (args.name !== undefined) {
      patch.name = text(args.name, "Examination name", 2, 100);
    }
    if (args.weightPercent !== undefined) {
      patch.weightPercent =
        args.weightPercent === null ? undefined : args.weightPercent;
    }
    if (args.instructions !== undefined) {
      patch.instructions = optionalText(args.instructions, "Instructions", 500);
    }
    await ctx.db.patch(exam._id, patch);
    await auditSchool(ctx, context, {
      action: "exam.updated",
      resourceType: "exam",
      resourceId: exam._id,
      metadata: { name: patch.name ?? exam.name, classIds: classIds.length },
    });
    return { ok: true };
  },
});

export const setExamStatus = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    examId: v.id("exams"),
    status: v.string(),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "exam.schedule.manage",
    );
    assertTenantWritable(context.organization, context.school);
    const exam = await requireExam(ctx, context.school, args.examId);
    const status = oneOf(args.status, EXAM_STATUSES, "Status");

    if (status === exam.status) return { ok: true };
    if (exam.status === "completed" && status !== "completed") {
      throw appError(
        "CONFLICT",
        "A completed examination is part of the academic record and cannot be reopened here.",
      );
    }

    const subjects = await ctx.db
      .query("examSubjects")
      .withIndex("by_exam", (q) => q.eq("examId", exam._id))
      .collect();
    const active = subjects.filter((row) => row.status === "active");

    if (status === "published") {
      if (exam.status !== "draft") {
        throw appError("CONFLICT", "Only a draft examination can be published.");
      }
      if (active.length === 0) {
        throw appError(
          "VALIDATION",
          "Schedule at least one subject before publishing the examination.",
        );
      }
      const classesWithoutSubjects = exam.classIds.filter(
        (classId) => !active.some((row) => row.classId === classId),
      );
      if (classesWithoutSubjects.length > 0) {
        throw appError(
          "VALIDATION",
          "Every class in scope needs at least one scheduled subject before publication.",
        );
      }
    }

    if (status === "completed") {
      if (exam.status !== "published") {
        throw appError(
          "CONFLICT",
          "Only a published examination can be completed.",
        );
      }
      if (active.length === 0) {
        throw appError("VALIDATION", "This examination has no scheduled subjects.");
      }
      const unpublished = active.filter(
        (row) => row.marksStatus !== "published",
      );
      if (unpublished.length > 0) {
        throw appError(
          "CONFLICT",
          "Publish every subject's marks before completing the examination.",
        );
      }
    }

    if (status === "cancelled" && exam.status === "completed") {
      throw appError("CONFLICT", "A completed examination cannot be cancelled.");
    }

    const now = Date.now();
    await ctx.db.patch(exam._id, { status, updatedAt: now });
    await auditSchool(ctx, context, {
      action:
        status === "published"
          ? "exam.published"
          : status === "completed"
            ? "exam.completed"
            : status === "cancelled"
              ? "exam.cancelled"
              : "exam.status_changed",
      resourceType: "exam",
      resourceId: exam._id,
      metadata: { from: exam.status, to: status, name: exam.name },
    });
    return { ok: true };
  },
});

/* -------------------------------------------------------------------------- */
/* Subject-wise examination schedule                                          */
/* -------------------------------------------------------------------------- */

async function validateSubjectScope(
  ctx: DbCtx,
  school: Doc<"schools">,
  exam: Doc<"exams">,
  input: {
    classId: Id<"classes">;
    sectionId?: Id<"sections">;
    subjectId: Id<"subjects">;
    examDate: number;
    startMinutes?: number;
    durationMinutes: number;
    maxMarks: number;
    passingMarks: number;
  },
) {
  if (!exam.classIds.includes(input.classId)) {
    throw appError(
      "VALIDATION",
      "That class is not part of this examination.",
    );
  }
  const cls = await ctx.db.get(input.classId);
  if (!cls || cls.schoolId !== school._id) {
    throw appError("NOT_FOUND", "That class is not available.");
  }
  if (input.sectionId) {
    const section = await ctx.db.get(input.sectionId);
    if (
      !section ||
      section.schoolId !== school._id ||
      section.classId !== cls._id
    ) {
      throw appError("NOT_FOUND", "That section is not available for the class.");
    }
  }
  const subject = await ctx.db.get(input.subjectId);
  if (!subject || subject.schoolId !== school._id) {
    throw appError("NOT_FOUND", "That subject is not available.");
  }
  if (subject.status !== "active") {
    throw appError("VALIDATION", "That subject is inactive.");
  }
  const links = await ctx.db
    .query("subjectClasses")
    .withIndex("by_class", (q) => q.eq("classId", cls._id))
    .collect();
  if (!links.some((link) => link.subjectId === subject._id)) {
    appFieldErrors({
      subjectId: `${subject.name} is not assigned to ${cls.name} in Subjects.`,
    });
  }

  if (!Number.isFinite(input.examDate)) {
    appFieldErrors({ examDate: "Choose an examination date." });
  }
  if (
    input.examDate < exam.startDate ||
    input.examDate > exam.endDate + DAY - 1
  ) {
    appFieldErrors({
      examDate: "The examination date must fall inside the examination window.",
    });
  }
  integer(input.durationMinutes, "Duration", 10, 600);
  if (input.startMinutes !== undefined) {
    integer(input.startMinutes, "Start time", 0, 1_439);
    if (input.startMinutes + input.durationMinutes > 1_440) {
      appFieldErrors({ startMinutes: "The paper cannot run past midnight." });
    }
  }
  integer(input.maxMarks, "Maximum marks", 1, 1_000);
  integer(input.passingMarks, "Passing marks", 0, 1_000);
  if (input.passingMarks > input.maxMarks) {
    appFieldErrors({ passingMarks: "Passing marks cannot exceed maximum marks." });
  }
  return { cls, subject };
}

function sectionsConflict(
  a: Id<"sections"> | null | undefined,
  b: Id<"sections"> | null | undefined,
): boolean {
  if (!a || !b) return true; // a class-wide paper covers every section
  return a === b;
}

async function assertScheduleClear(
  ctx: DbCtx,
  exam: Doc<"exams">,
  input: {
    classId: Id<"classes">;
    sectionId?: Id<"sections">;
    subjectId: Id<"subjects">;
    examDate: number;
    startMinutes?: number;
    durationMinutes: number;
  },
  ignoreId?: Id<"examSubjects">,
) {
  const siblings = await ctx.db
    .query("examSubjects")
    .withIndex("by_exam", (q) => q.eq("examId", exam._id))
    .collect();
  for (const row of siblings) {
    if (row._id === ignoreId || row.status !== "active") continue;
    if (row.classId !== input.classId) continue;
    if (
      row.subjectId === input.subjectId &&
      sectionsConflict(row.sectionId, input.sectionId)
    ) {
      appFieldErrors({
        subjectId: "That subject is already scheduled for this class scope.",
      });
    }
    if (row.examDate !== input.examDate) continue;
    if (!sectionsConflict(row.sectionId, input.sectionId)) continue;
    if (row.startMinutes === undefined || input.startMinutes === undefined) {
      continue;
    }
    const rowEnd = row.startMinutes + row.durationMinutes;
    const inputEnd = input.startMinutes + input.durationMinutes;
    if (input.startMinutes < rowEnd && row.startMinutes < inputEnd) {
      appFieldErrors({
        startMinutes: "Another paper for this class overlaps that time.",
      });
    }
  }
}

export const examSchedule = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    examId: v.id("exams"),
    classId: v.optional(v.id("classes")),
    subjectId: v.optional(v.id("subjects")),
    marksStatus: v.optional(v.string()),
    page: v.optional(v.number()),
    pageSize: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "exam.read",
    );
    const school = context.school;
    const exam = await requireExam(ctx, school, args.examId);

    const subjects = await ctx.db
      .query("subjects")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const classes = await ctx.db
      .query("classes")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const sections = await ctx.db
      .query("sections")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const components = await ctx.db
      .query("examComponents")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const marks = await ctx.db
      .query("examMarks")
      .withIndex("by_exam_student", (q) => q.eq("examId", exam._id))
      .collect();
    const enrollments = await ctx.db
      .query("enrollments")
      .withIndex("by_school_year", (q) =>
        q.eq("schoolId", school._id).eq("academicYearId", exam.academicYearId),
      )
      .collect();

    let rows = await ctx.db
      .query("examSubjects")
      .withIndex("by_exam", (q) => q.eq("examId", exam._id))
      .collect();
    if (args.classId) rows = rows.filter((row) => row.classId === args.classId);
    if (args.subjectId) {
      rows = rows.filter((row) => row.subjectId === args.subjectId);
    }
    if (args.marksStatus && args.marksStatus !== "all") {
      rows = rows.filter((row) => row.marksStatus === args.marksStatus);
    }
    rows.sort((a, b) => a.examDate - b.examDate || a.classId.localeCompare(b.classId));
    const page = paginate(rows, args.page ?? 1, args.pageSize ?? 50);

    return {
      ...page,
      items: page.items.map((row) => {
        const subject = subjects.find((entry) => entry._id === row.subjectId);
        const cls = classes.find((entry) => entry._id === row.classId);
        const section = sections.find((entry) => entry._id === row.sectionId);
        const own = components.filter(
          (component) => component.examSubjectId === row._id,
        );
        const roster = enrollments.filter(
          (entry) =>
            entry.status === "active" &&
            entry.classId === row.classId &&
            (!row.sectionId || entry.sectionId === row.sectionId),
        );
        const ownMarks = marks.filter((mark) => mark.examSubjectId === row._id);
        const expected = roster.length * own.length;
        return {
          id: row._id,
          subjectId: row.subjectId,
          subjectName: subject?.name ?? "Unknown subject",
          subjectCode: subject?.code ?? "",
          classId: row.classId,
          className: cls?.name ?? "Unknown class",
          sectionId: row.sectionId ?? null,
          sectionName: section?.name ?? null,
          examDate: row.examDate,
          startMinutes: row.startMinutes ?? null,
          durationMinutes: row.durationMinutes,
          maxMarks: row.maxMarks,
          passingMarks: row.passingMarks,
          venue: row.venue ?? null,
          instructions: row.instructions ?? "",
          marksStatus: row.marksStatus,
          status: row.status,
          componentCount: own.length,
          rosterCount: roster.length,
          expectedMarks: expected,
          enteredMarks: ownMarks.length,
          complete: expected > 0 && ownMarks.length >= expected,
        };
      }),
      exam: {
        id: exam._id,
        name: exam.name,
        code: exam.code,
        status: exam.status,
        startDate: exam.startDate,
        endDate: exam.endDate,
        classIds: exam.classIds,
      },
      canManage: context.permissions.has("exam.schedule.manage"),
      canEnterMarks: context.permissions.has("exam.marks.entry"),
      canReview: context.permissions.has("exam.marks.review"),
      canPublish: context.permissions.has("exam.publish"),
    };
  },
});

export const createExamSubject = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    examId: v.id("exams"),
    classId: v.id("classes"),
    sectionId: v.optional(v.union(v.id("sections"), v.null())),
    subjectId: v.id("subjects"),
    examDate: v.number(),
    startMinutes: v.optional(v.union(v.number(), v.null())),
    durationMinutes: v.number(),
    maxMarks: v.number(),
    passingMarks: v.number(),
    venue: v.optional(v.string()),
    instructions: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "exam.schedule.manage",
    );
    assertTenantWritable(context.organization, context.school);
    const school = context.school;
    const exam = await requireExam(ctx, school, args.examId);
    if (exam.status !== "draft") {
      throw appError(
        "CONFLICT",
        "Add subjects while the examination is still a draft.",
      );
    }

    const startMinutes =
      args.startMinutes === null ? undefined : args.startMinutes;
    await validateSubjectScope(ctx, school, exam, {
      classId: args.classId,
      ...(args.sectionId ? { sectionId: args.sectionId } : {}),
      subjectId: args.subjectId,
      examDate: args.examDate,
      ...(startMinutes !== undefined ? { startMinutes } : {}),
      durationMinutes: args.durationMinutes,
      maxMarks: args.maxMarks,
      passingMarks: args.passingMarks,
    });
    await assertScheduleClear(ctx, exam, {
      classId: args.classId,
      ...(args.sectionId ? { sectionId: args.sectionId } : {}),
      subjectId: args.subjectId,
      examDate: args.examDate,
      ...(startMinutes !== undefined ? { startMinutes } : {}),
      durationMinutes: args.durationMinutes,
    });

    const venue = optionalText(args.venue, "Venue", 80);
    const instructions = optionalText(args.instructions, "Instructions", 500);
    const now = Date.now();
    const examSubjectId = await ctx.db.insert("examSubjects", {
      organizationId: school.organizationId,
      schoolId: school._id,
      examId: exam._id,
      classId: args.classId,
      ...(args.sectionId ? { sectionId: args.sectionId } : {}),
      subjectId: args.subjectId,
      examDate: args.examDate,
      ...(startMinutes !== undefined ? { startMinutes } : {}),
      durationMinutes: args.durationMinutes,
      maxMarks: args.maxMarks,
      passingMarks: args.passingMarks,
      ...(venue ? { venue } : {}),
      ...(instructions ? { instructions } : {}),
      marksStatus: "draft",
      status: "active",
      createdByUserId: context.access.userId,
      createdAt: now,
      updatedAt: now,
    });

    // A subject always starts with one Theory component so marks entry can begin
    // without extra setup; more components can be added while marks are a draft.
    await ctx.db.insert("examComponents", {
      organizationId: school.organizationId,
      schoolId: school._id,
      examSubjectId,
      name: "Theory",
      kind: "theory",
      maxMarks: args.maxMarks,
      passingMarks: args.passingMarks,
      mandatory: true,
      createdAt: now,
      updatedAt: now,
    });

    await auditSchool(ctx, context, {
      action: "exam.schedule.created",
      resourceType: "examSubject",
      resourceId: examSubjectId,
      metadata: {
        exam: exam.name,
        classId: args.classId,
        subjectId: args.subjectId,
        examDate: args.examDate,
        maxMarks: args.maxMarks,
      },
    });
    return { ok: true, examSubjectId };
  },
});

export const updateExamSubject = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    examSubjectId: v.id("examSubjects"),
    examDate: v.optional(v.number()),
    startMinutes: v.optional(v.union(v.number(), v.null())),
    durationMinutes: v.optional(v.number()),
    maxMarks: v.optional(v.number()),
    passingMarks: v.optional(v.number()),
    venue: v.optional(v.string()),
    instructions: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "exam.schedule.manage",
    );
    assertTenantWritable(context.organization, context.school);
    const school = context.school;
    const row = await requireExamSubject(ctx, school, args.examSubjectId);
    const exam = await requireExam(ctx, school, row.examId);
    if (exam.status === "completed" || exam.status === "cancelled") {
      throw appError("CONFLICT", "This examination is closed for changes.");
    }
    if (row.marksStatus !== "draft") {
      throw appError(
        "CONFLICT",
        "Marks have been submitted; the schedule can no longer change.",
      );
    }
    const existingMarks = await ctx.db
      .query("examMarks")
      .withIndex("by_exam_subject", (q) => q.eq("examSubjectId", row._id))
      .collect();
    if (existingMarks.length > 0) {
      throw appError(
        "CONFLICT",
        "Marks already entered. Clear them before changing the paper.",
      );
    }

    const examDate = args.examDate ?? row.examDate;
    const startMinutes =
      args.startMinutes === undefined
        ? row.startMinutes
        : args.startMinutes === null
          ? undefined
          : args.startMinutes;
    const durationMinutes = args.durationMinutes ?? row.durationMinutes;
    const maxMarks = args.maxMarks ?? row.maxMarks;
    const passingMarks = args.passingMarks ?? row.passingMarks;

    await validateSubjectScope(ctx, school, exam, {
      classId: row.classId,
      ...(row.sectionId ? { sectionId: row.sectionId } : {}),
      subjectId: row.subjectId,
      examDate,
      ...(startMinutes !== undefined ? { startMinutes } : {}),
      durationMinutes,
      maxMarks,
      passingMarks,
    });
    await assertScheduleClear(
      ctx,
      exam,
      {
        classId: row.classId,
        ...(row.sectionId ? { sectionId: row.sectionId } : {}),
        subjectId: row.subjectId,
        examDate,
        ...(startMinutes !== undefined ? { startMinutes } : {}),
        durationMinutes,
      },
      row._id,
    );

    if (maxMarks !== row.maxMarks) {
      const components = await ctx.db
        .query("examComponents")
        .withIndex("by_exam_subject", (q) => q.eq("examSubjectId", row._id))
        .collect();
      const total = components.reduce((sum, entry) => sum + entry.maxMarks, 0);
      if (total > maxMarks) {
        appFieldErrors({
          maxMarks: `Assessment components already total ${total}, above this paper maximum.`,
        });
      }
    }

    const patch: Partial<Doc<"examSubjects">> = {
      examDate,
      durationMinutes,
      maxMarks,
      passingMarks,
      updatedAt: Date.now(),
    };
    if (args.startMinutes !== undefined) {
      if (startMinutes === undefined) {
        patch.startMinutes = undefined;
      } else {
        patch.startMinutes = startMinutes;
      }
    }
    if (args.venue !== undefined) {
      patch.venue = optionalText(args.venue, "Venue", 80);
    }
    if (args.instructions !== undefined) {
      patch.instructions = optionalText(args.instructions, "Instructions", 500);
    }
    await ctx.db.patch(row._id, patch);
    await auditSchool(ctx, context, {
      action: "exam.schedule.updated",
      resourceType: "examSubject",
      resourceId: row._id,
      metadata: { examDate, durationMinutes, maxMarks, passingMarks },
    });
    return { ok: true };
  },
});

export const setExamSubjectStatus = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    examSubjectId: v.id("examSubjects"),
    status: v.string(),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "exam.schedule.manage",
    );
    assertTenantWritable(context.organization, context.school);
    const row = await requireExamSubject(
      ctx,
      context.school,
      args.examSubjectId,
    );
    const status = oneOf(args.status, RECORD_STATUSES, "Status");
    if (row.marksStatus !== "draft") {
      throw appError(
        "CONFLICT",
        "Marks have been submitted; the paper cannot be cancelled.",
      );
    }
    const marks = await ctx.db
      .query("examMarks")
      .withIndex("by_exam_subject", (q) => q.eq("examSubjectId", row._id))
      .collect();
    if (marks.length > 0 && status === "inactive") {
      throw appError("CONFLICT", "Remove the entered marks before cancelling.");
    }
    await ctx.db.patch(row._id, { status, updatedAt: Date.now() });
    await auditSchool(ctx, context, {
      action: status === "inactive" ? "exam.schedule.cancelled" : "exam.schedule.reactivated",
      resourceType: "examSubject",
      resourceId: row._id,
      metadata: { status },
    });
    return { ok: true };
  },
});

/* -------------------------------------------------------------------------- */
/* Assessment components                                                      */
/* -------------------------------------------------------------------------- */

async function componentTotals(
  ctx: DbCtx,
  examSubjectId: Id<"examSubjects">,
): Promise<Doc<"examComponents">[]> {
  return await ctx.db
    .query("examComponents")
    .withIndex("by_exam_subject", (q) => q.eq("examSubjectId", examSubjectId))
    .collect();
}

/**
 * Components may temporarily add up to less than the paper maximum while a
 * school is restructuring them, but never more. Marks submission requires an
 * exact total, so published results always reconcile with the paper.
 */
function assertComponentTotal(
  components: { maxMarks: number }[],
  subjectMaxMarks: number,
) {
  const total = components.reduce((sum, entry) => sum + entry.maxMarks, 0);
  if (total > subjectMaxMarks) {
    appFieldErrors({
      maxMarks: `Component maximums cannot exceed the paper maximum of ${subjectMaxMarks} (currently ${total}).`,
    });
  }
}

export const examComponents = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    examSubjectId: v.id("examSubjects"),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "exam.read",
    );
    const row = await requireExamSubject(
      ctx,
      context.school,
      args.examSubjectId,
    );
    const components = await componentTotals(ctx, row._id);
    const marks = await ctx.db
      .query("examMarks")
      .withIndex("by_exam_subject", (q) => q.eq("examSubjectId", row._id))
      .collect();
    return {
      items: components
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((component) => ({
          id: component._id,
          name: component.name,
          kind: component.kind,
          maxMarks: component.maxMarks,
          passingMarks: component.passingMarks,
          weightPercent: component.weightPercent ?? null,
          mandatory: component.mandatory,
          enteredCount: marks.filter(
            (mark) => mark.componentId === component._id,
          ).length,
        })),
      totalMaxMarks: components.reduce((sum, entry) => sum + entry.maxMarks, 0),
      subjectMaxMarks: row.maxMarks,
      marksStatus: row.marksStatus,
      canManage:
        context.permissions.has("exam.schedule.manage") &&
        row.marksStatus === "draft",
    };
  },
});

export const createExamComponent = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    examSubjectId: v.id("examSubjects"),
    name: v.string(),
    kind: v.string(),
    maxMarks: v.number(),
    passingMarks: v.number(),
    weightPercent: v.optional(v.number()),
    mandatory: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "exam.schedule.manage",
    );
    assertTenantWritable(context.organization, context.school);
    const row = await requireExamSubject(
      ctx,
      context.school,
      args.examSubjectId,
    );
    if (row.marksStatus !== "draft") {
      throw appError(
        "CONFLICT",
        "Marks have been submitted; components are locked.",
      );
    }

    const existing = await componentTotals(ctx, row._id);
    const name = text(args.name, "Component name", 2, 40);
    if (existing.some((entry) => entry.name.toLowerCase() === name.toLowerCase())) {
      appFieldErrors({ name: "A component with that name already exists." });
    }
    const kind = oneOf(args.kind, COMPONENT_KINDS, "Assessment type");
    integer(args.maxMarks, "Maximum marks", 1, 1_000);
    integer(args.passingMarks, "Passing marks", 0, 1_000);
    if (args.passingMarks > args.maxMarks) {
      appFieldErrors({ passingMarks: "Passing marks cannot exceed maximum marks." });
    }
    if (args.weightPercent !== undefined) {
      percentage(args.weightPercent, "Weight");
      const weights = existing.reduce(
        (sum, entry) => sum + (entry.weightPercent ?? 0),
        0,
      );
      if (weights + args.weightPercent > 10_000) {
        appFieldErrors({ weightPercent: "Component weights cannot exceed 100%." });
      }
    }
    assertComponentTotal(
      [...existing, { maxMarks: args.maxMarks }],
      row.maxMarks,
    );

    const now = Date.now();
    const componentId = await ctx.db.insert("examComponents", {
      organizationId: context.school.organizationId,
      schoolId: context.school._id,
      examSubjectId: row._id,
      name,
      kind,
      maxMarks: args.maxMarks,
      passingMarks: args.passingMarks,
      ...(args.weightPercent !== undefined
        ? { weightPercent: args.weightPercent }
        : {}),
      mandatory: args.mandatory ?? true,
      createdAt: now,
      updatedAt: now,
    });
    await auditSchool(ctx, context, {
      action: "exam.component.created",
      resourceType: "examComponent",
      resourceId: componentId,
      metadata: { examSubjectId: row._id, name, kind, maxMarks: args.maxMarks },
    });
    return { ok: true, componentId };
  },
});

export const updateExamComponent = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    componentId: v.id("examComponents"),
    name: v.optional(v.string()),
    kind: v.optional(v.string()),
    maxMarks: v.optional(v.number()),
    passingMarks: v.optional(v.number()),
    weightPercent: v.optional(v.union(v.number(), v.null())),
    mandatory: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "exam.schedule.manage",
    );
    assertTenantWritable(context.organization, context.school);
    const component = await ctx.db.get(args.componentId);
    if (!component || component.schoolId !== context.school._id) {
      throw appError("NOT_FOUND", "That component is not available.");
    }
    const row = await requireExamSubject(
      ctx,
      context.school,
      component.examSubjectId,
    );
    if (row.marksStatus !== "draft") {
      throw appError(
        "CONFLICT",
        "Marks have been submitted; components are locked.",
      );
    }
    const maxMarks = args.maxMarks ?? component.maxMarks;
    const passingMarks = args.passingMarks ?? component.passingMarks;
    integer(maxMarks, "Maximum marks", 1, 1_000);
    integer(passingMarks, "Passing marks", 0, 1_000);
    if (passingMarks > maxMarks) {
      appFieldErrors({ passingMarks: "Passing marks cannot exceed maximum marks." });
    }

    const above = await ctx.db
      .query("examMarks")
      .withIndex("by_exam_subject", (q) => q.eq("examSubjectId", row._id))
      .collect();
    if (
      above.some(
        (mark) =>
          mark.componentId === component._id &&
          mark.marks !== null &&
          mark.marks > maxMarks,
      )
    ) {
      throw appError(
        "CONFLICT",
        "An entered mark is above the new maximum. Clear it first.",
      );
    }

    const siblings = await componentTotals(ctx, row._id);
    assertComponentTotal(
      siblings.map((entry) =>
        entry._id === component._id ? { maxMarks } : { maxMarks: entry.maxMarks },
      ),
      row.maxMarks,
    );

    const patch: Partial<Doc<"examComponents">> = {
      maxMarks,
      passingMarks,
      updatedAt: Date.now(),
    };
    if (args.name !== undefined) {
      patch.name = text(args.name, "Component name", 2, 40);
    }
    if (args.kind !== undefined) {
      patch.kind = oneOf(args.kind, COMPONENT_KINDS, "Assessment type");
    }
    if (args.weightPercent !== undefined) {
      patch.weightPercent =
        args.weightPercent === null ? undefined : args.weightPercent;
    }
    if (args.mandatory !== undefined) patch.mandatory = args.mandatory;
    await ctx.db.patch(component._id, patch);
    await auditSchool(ctx, context, {
      action: "exam.component.updated",
      resourceType: "examComponent",
      resourceId: component._id,
      metadata: { name: patch.name ?? component.name, maxMarks },
    });
    return { ok: true };
  },
});

/* -------------------------------------------------------------------------- */
/* Marks entry and workflow                                                   */
/* -------------------------------------------------------------------------- */

async function rosterFor(
  ctx: DbCtx,
  school: Doc<"schools">,
  exam: Doc<"exams">,
  row: Doc<"examSubjects">,
) {
  const enrollments = await ctx.db
    .query("enrollments")
    .withIndex("by_school_year", (q) =>
      q.eq("schoolId", school._id).eq("academicYearId", exam.academicYearId),
    )
    .collect();
  return enrollments.filter(
    (entry) =>
      entry.status === "active" &&
      entry.classId === row.classId &&
      (!row.sectionId || entry.sectionId === row.sectionId),
  );
}

export const marksSheet = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    examSubjectId: v.id("examSubjects"),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "exam.read",
    );
    const school = context.school;
    const row = await requireExamSubject(ctx, school, args.examSubjectId);
    const exam = await requireExam(ctx, school, row.examId);
    const subject = await ctx.db.get(row.subjectId);
    const cls = await ctx.db.get(row.classId);
    const section = row.sectionId ? await ctx.db.get(row.sectionId) : null;
    const components = await componentTotals(ctx, row._id);
    const marks = await ctx.db
      .query("examMarks")
      .withIndex("by_exam_subject", (q) => q.eq("examSubjectId", row._id))
      .collect();
    const roster = await rosterFor(ctx, school, exam, row);
    const students = await Promise.all(
      roster.map((entry) => ctx.db.get(entry.studentId)),
    );
    const byKey = new Map(
      marks.map((mark) => [`${mark.componentId}:${mark.studentId}`, mark.marks]),
    );
    const expected = roster.length * components.length;
    const canEnter =
      context.permissions.has("exam.marks.entry") &&
      row.marksStatus === "draft" &&
      (exam.status === "published" || exam.status === "completed");

    return {
      examSubject: {
        id: row._id,
        examId: exam._id,
        examName: exam.name,
        examStatus: exam.status,
        subjectName: subject?.name ?? "Unknown subject",
        subjectCode: subject?.code ?? "",
        className: cls?.name ?? "Unknown class",
        sectionName: section?.name ?? null,
        examDate: row.examDate,
        startMinutes: row.startMinutes ?? null,
        durationMinutes: row.durationMinutes,
        maxMarks: row.maxMarks,
        passingMarks: row.passingMarks,
        marksStatus: row.marksStatus,
        submittedAt: row.submittedAt ?? null,
        reviewedAt: row.reviewedAt ?? null,
        reviewNote: row.reviewNote ?? null,
        publishedAt: row.publishedAt ?? null,
        status: row.status,
      },
      components: components.map((component) => ({
        id: component._id,
        name: component.name,
        kind: component.kind,
        maxMarks: component.maxMarks,
        passingMarks: component.passingMarks,
        weightPercent: component.weightPercent ?? null,
        mandatory: component.mandatory,
      })),
      students: roster.map((entry, index) => {
        const student = students[index];
        const values: Record<string, number | null> = {};
        let total = 0;
        let entered = 0;
        for (const component of components) {
          const value = byKey.get(`${component._id}:${entry.studentId}`);
          values[component._id] = value ?? null;
          if (value !== undefined) entered += 1;
          total += value ?? 0;
        }
        return {
          studentId: entry.studentId,
          enrollmentId: entry._id,
          name: student
            ? `${student.firstName} ${student.lastName}`
            : "Unknown student",
          admissionNumber: student?.admissionNumber ?? "",
          marks: values,
          total,
          entered,
        };
      }),
      expectedMarks: expected,
      enteredMarks: marks.length,
      complete: expected > 0 && marks.length >= expected,
      canEnter,
      canSubmit:
        canEnter && expected > 0 && marks.length >= expected,
      canReview:
        row.marksStatus === "submitted" &&
        context.permissions.has("exam.marks.review"),
      canPublish:
        row.marksStatus === "approved" &&
        context.permissions.has("exam.publish"),
      canManage:
        row.marksStatus === "draft" &&
        context.permissions.has("exam.schedule.manage"),
    };
  },
});

export const saveMarks = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    examSubjectId: v.id("examSubjects"),
    entries: v.array(
      v.object({
        studentId: v.id("students"),
        componentId: v.id("examComponents"),
        marks: v.union(v.number(), v.null()),
      }),
    ),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "exam.marks.entry",
    );
    assertTenantWritable(context.organization, context.school);
    const school = context.school;
    const row = await requireExamSubject(ctx, school, args.examSubjectId);
    const exam = await requireExam(ctx, school, row.examId);
    if (exam.status !== "published") {
      throw appError(
        "CONFLICT",
        "Publish the examination before entering marks.",
      );
    }
    if (row.marksStatus !== "draft") {
      throw appError(
        "CONFLICT",
        "Marks are submitted or published and can no longer be edited.",
      );
    }
    if (args.entries.length === 0) {
      appFieldErrors({ entries: "There are no marks to save." });
    }
    if (args.entries.length > 500) {
      appFieldErrors({ entries: "Save at most 500 marks at a time." });
    }

    const components = await componentTotals(ctx, row._id);
    const componentMap = new Map(components.map((entry) => [entry._id, entry]));
    const roster = await rosterFor(ctx, school, exam, row);
    const allowed = new Set(roster.map((entry) => entry.studentId));
    const enrollmentByStudent = new Map(
      roster.map((entry) => [entry.studentId, entry._id]),
    );
    const existing = await ctx.db
      .query("examMarks")
      .withIndex("by_exam_subject", (q) => q.eq("examSubjectId", row._id))
      .collect();
    const byKey = new Map(
      existing.map((mark) => [`${mark.componentId}:${mark.studentId}`, mark]),
    );
    const seen = new Set<string>();

    for (const entry of args.entries) {
      const component = componentMap.get(entry.componentId);
      if (!component) {
        appFieldErrors({ entries: "A component does not belong to this paper." });
      }
      if (!allowed.has(entry.studentId)) {
        appFieldErrors({
          entries:
            "A student is not actively enrolled in this class and section.",
        });
      }
      if (entry.marks !== null) {
        if (!Number.isInteger(entry.marks)) {
          appFieldErrors({ entries: "Marks must be whole numbers." });
        }
        if (entry.marks < 0 || entry.marks > component.maxMarks) {
          appFieldErrors({
            entries: `Marks for ${component.name} must be between 0 and ${component.maxMarks}.`,
          });
        }
      }
      const key = `${entry.componentId}:${entry.studentId}`;
      if (seen.has(key)) {
        appFieldErrors({ entries: "The same mark was sent twice." });
      }
      seen.add(key);
    }

    const now = Date.now();
    let saved = 0;
    for (const entry of args.entries) {
      const key = `${entry.componentId}:${entry.studentId}`;
      const current = byKey.get(key);
      if (current) {
        if (current.marks !== entry.marks) {
          await ctx.db.patch(current._id, {
            marks: entry.marks,
            updatedByUserId: context.access.userId,
            updatedAt: now,
          });
        }
      } else {
        await ctx.db.insert("examMarks", {
          organizationId: school.organizationId,
          schoolId: school._id,
          examId: exam._id,
          examSubjectId: row._id,
          componentId: entry.componentId,
          studentId: entry.studentId,
          enrollmentId: enrollmentByStudent.get(entry.studentId)!,
          marks: entry.marks,
          updatedByUserId: context.access.userId,
          createdAt: now,
          updatedAt: now,
        });
      }
      saved += 1;
    }

    await auditSchool(ctx, context, {
      action: "exam.marks.saved",
      resourceType: "examSubject",
      resourceId: row._id,
      metadata: { saved, exam: exam.name, subjectId: row.subjectId },
    });
    return { ok: true, saved };
  },
});

export const submitMarks = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    examSubjectId: v.id("examSubjects"),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "exam.marks.entry",
    );
    assertTenantWritable(context.organization, context.school);
    const school = context.school;
    const row = await requireExamSubject(ctx, school, args.examSubjectId);
    const exam = await requireExam(ctx, school, row.examId);
    if (exam.status !== "published") {
      throw appError("CONFLICT", "This examination is not open for marks.");
    }
    if (row.marksStatus !== "draft") {
      throw appError("CONFLICT", "These marks are already submitted.");
    }
    const components = await componentTotals(ctx, row._id);
    const roster = await rosterFor(ctx, school, exam, row);
    const marks = await ctx.db
      .query("examMarks")
      .withIndex("by_exam_subject", (q) => q.eq("examSubjectId", row._id))
      .collect();
    if (components.length === 0) {
      throw appError("VALIDATION", "Add at least one assessment component.");
    }
    if (roster.length === 0) {
      throw appError("VALIDATION", "No active students are enrolled in this scope.");
    }
    const componentTotal = components.reduce(
      (sum, entry) => sum + entry.maxMarks,
      0,
    );
    if (componentTotal !== row.maxMarks) {
      throw appError(
        "VALIDATION",
        `Assessment component maximums total ${componentTotal}, but the paper is marked out of ${row.maxMarks}.`,
      );
    }
    if (marks.length < roster.length * components.length) {
      throw appError(
        "VALIDATION",
        "Enter marks for every student and component before submitting.",
      );
    }

    const now = Date.now();
    await ctx.db.patch(row._id, {
      marksStatus: "submitted",
      submittedByUserId: context.access.userId,
      submittedAt: now,
      reviewNote: undefined,
      updatedAt: now,
    });
    await auditSchool(ctx, context, {
      action: "exam.marks.submitted",
      resourceType: "examSubject",
      resourceId: row._id,
      metadata: { exam: exam.name, students: roster.length },
    });
    return { ok: true };
  },
});

export const reviewMarks = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    examSubjectId: v.id("examSubjects"),
    decision: v.string(),
    note: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "exam.marks.review",
    );
    assertTenantWritable(context.organization, context.school);
    const row = await requireExamSubject(
      ctx,
      context.school,
      args.examSubjectId,
    );
    if (row.marksStatus !== "submitted") {
      throw appError(
        "CONFLICT",
        "Only submitted marks can be reviewed.",
      );
    }
    const decision = oneOf(
      args.decision,
      ["approved", "returned"] as const,
      "Decision",
    );
    const note = optionalText(args.note, "Review note", 240);
    if (decision === "returned" && !note) {
      appFieldErrors({ note: "Explain what needs correcting." });
    }

    const now = Date.now();
    await ctx.db.patch(row._id, {
      marksStatus: decision === "approved" ? "approved" : "draft",
      reviewedByUserId: context.access.userId,
      reviewedAt: now,
      reviewNote: note,
      updatedAt: now,
    });
    await auditSchool(ctx, context, {
      action:
        decision === "approved"
          ? "exam.marks.approved"
          : "exam.marks.returned",
      resourceType: "examSubject",
      resourceId: row._id,
      metadata: { note: note ?? null },
    });
    return { ok: true, status: decision };
  },
});

export const publishMarks = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    examSubjectId: v.id("examSubjects"),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "exam.publish",
    );
    assertTenantWritable(context.organization, context.school);
    const row = await requireExamSubject(
      ctx,
      context.school,
      args.examSubjectId,
    );
    if (row.marksStatus !== "approved") {
      throw appError(
        "CONFLICT",
        "Marks must be approved before publication.",
      );
    }
    const now = Date.now();
    await ctx.db.patch(row._id, {
      marksStatus: "published",
      publishedByUserId: context.access.userId,
      publishedAt: now,
      updatedAt: now,
    });
    await auditSchool(ctx, context, {
      action: "exam.marks.published",
      resourceType: "examSubject",
      resourceId: row._id,
      metadata: { examId: row.examId, subjectId: row.subjectId },
    });
    return { ok: true };
  },
});

/* -------------------------------------------------------------------------- */
/* Result computation                                                         */
/* -------------------------------------------------------------------------- */

async function subjectSnapshot(
  ctx: DbCtx,
  row: Doc<"examSubjects">,
  studentId: Id<"students">,
  scale: GradeScaleDoc,
) {
  const subject = await ctx.db.get(row.subjectId);
  const components = await componentTotals(ctx, row._id);
  const marks = await ctx.db
    .query("examMarks")
    .withIndex("by_exam_subject", (q) => q.eq("examSubjectId", row._id))
    .collect();
  const own = marks.filter((mark) => mark.studentId === studentId);
  const missing = components.length - own.length;
  const maxMarks = components.reduce((sum, entry) => sum + entry.maxMarks, 0);
  const marksTotal = own.reduce((sum, entry) => sum + (entry.marks ?? 0), 0);
  const subjectPercentage = percentOf(marksTotal, maxMarks);
  const band = gradeFor(scale, subjectPercentage);
  return {
    subjectId: row.subjectId,
    subjectName: subject?.name ?? "Unknown subject",
    maxMarks,
    marks: marksTotal,
    percentage: subjectPercentage,
    grade: band.grade,
    passed: marksTotal >= row.passingMarks,
    incomplete: missing > 0,
  };
}

export const computeResults = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    examId: v.id("exams"),
    classId: v.optional(v.id("classes")),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "exam.publish",
    );
    assertTenantWritable(context.organization, context.school);
    const school = context.school;
    const exam = await requireExam(ctx, school, args.examId);
    if (exam.status !== "published" && exam.status !== "completed") {
      throw appError(
        "CONFLICT",
        "Publish the examination before computing results.",
      );
    }
    const classes = args.classId
      ? exam.classIds.filter((id) => id === args.classId)
      : exam.classIds;
    if (classes.length === 0) {
      throw appError("VALIDATION", "That class is not part of this examination.");
    }

    const settings = await examSettingsFor(ctx, school);
    const scale = await defaultGradeScale(ctx, school, settings);
    if (!scale) {
      throw appError(
        "VALIDATION",
        "Configure a default grade scale before computing results.",
      );
    }

    const allSubjects = await ctx.db
      .query("examSubjects")
      .withIndex("by_exam", (q) => q.eq("examId", exam._id))
      .collect();
    const enrollments = await ctx.db
      .query("enrollments")
      .withIndex("by_school_year", (q) =>
        q.eq("schoolId", school._id).eq("academicYearId", exam.academicYearId),
      )
      .collect();

    // Results must be derived from published marks only; refuse partial data.
    for (const classId of classes) {
      const own = allSubjects.filter(
        (row) => row.classId === classId && row.status === "active",
      );
      if (own.length === 0) {
        throw appError(
          "VALIDATION",
          "A class in scope has no scheduled subjects.",
        );
      }
      const unpublished = own.filter((row) => row.marksStatus !== "published");
      if (unpublished.length > 0) {
        throw appError(
          "CONFLICT",
          `Publish all marks first — ${unpublished.length} subject paper(s) still need publication.`,
        );
      }
    }

    const now = Date.now();
    let computed = 0;
    let incomplete = 0;
    for (const classId of classes) {
      const classSubjects = allSubjects.filter(
        (row) => row.classId === classId && row.status === "active",
      );
      const roster = enrollments.filter(
        (entry) => entry.status === "active" && entry.classId === classId,
      );
      for (const enrollment of roster) {
        const applicable = classSubjects.filter(
          (row) =>
            !row.sectionId || row.sectionId === enrollment.sectionId,
        );
        if (applicable.length === 0) continue;
        const snapshots = [];
        let totalMax = 0;
        let totalMarks = 0;
        let hasIncomplete = false;
        for (const row of applicable) {
          const snapshot = await subjectSnapshot(
            ctx,
            row,
            enrollment.studentId,
            scale,
          );
          if (snapshot.incomplete) hasIncomplete = true;
          totalMax += snapshot.maxMarks;
          totalMarks += snapshot.marks;
          snapshots.push({
            subjectId: snapshot.subjectId,
            subjectName: snapshot.subjectName,
            maxMarks: snapshot.maxMarks,
            marks: snapshot.marks,
            percentage: snapshot.percentage,
            grade: snapshot.grade,
            passed: snapshot.passed,
          });
        }
        const overall = percentOf(totalMarks, totalMax);
        const band = gradeFor(scale, overall);
        const allPassed = snapshots.every((row) => row.passed);
        const resultStatus: "pass" | "fail" | "incomplete" = hasIncomplete
          ? "incomplete"
          : allPassed && overall >= settings.passPercent
            ? "pass"
            : "fail";
        if (resultStatus === "incomplete") incomplete += 1;

        const patch = {
          organizationId: school.organizationId,
          schoolId: school._id,
          examId: exam._id,
          studentId: enrollment.studentId,
          enrollmentId: enrollment._id,
          classId,
          ...(enrollment.sectionId ? { sectionId: enrollment.sectionId } : {}),
          totalMax,
          totalMarks,
          percentage: overall,
          grade: band.grade,
          ...(band.points !== undefined ? { points: band.points } : {}),
          resultStatus,
          subjectResults: snapshots,
          computedAt: now,
          computedByUserId: context.access.userId,
          updatedAt: now,
        };
        const existing = await ctx.db
          .query("examResults")
          .withIndex("by_exam_student", (q) =>
            q.eq("examId", exam._id).eq("studentId", enrollment.studentId),
          )
          .unique();
        if (existing) {
          await ctx.db.patch(existing._id, patch);
        } else {
          await ctx.db.insert("examResults", {
            ...patch,
            createdAt: now,
          });
        }
        computed += 1;
      }
    }

    // Rank within each class cohort; ties share a rank, incomplete results are
    // not ranked because their totals are not comparable yet.
    const results = await ctx.db
      .query("examResults")
      .withIndex("by_exam", (q) => q.eq("examId", exam._id))
      .collect();
    for (const classId of classes) {
      const cohort = results
        .filter(
          (row) => row.classId === classId && row.resultStatus !== "incomplete",
        )
        .sort((a, b) => b.totalMarks - a.totalMarks || a.studentId.localeCompare(b.studentId));
      let previousMarks: number | null = null;
      let previousRank = 0;
      for (let index = 0; index < cohort.length; index += 1) {
        const row = cohort[index];
        const rank = previousMarks === row.totalMarks ? previousRank : index + 1;
        previousMarks = row.totalMarks;
        previousRank = rank;
        await ctx.db.patch(row._id, { rank, updatedAt: now });
      }
    }

    await ctx.db.patch(exam._id, { resultComputedAt: now, updatedAt: now });
    await auditSchool(ctx, context, {
      action: "exam.results.computed",
      resourceType: "exam",
      resourceId: exam._id,
      metadata: { computed, incomplete, passPercent: settings.passPercent },
    });
    return { ok: true, computed, incomplete };
  },
});

export const examResults = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    examId: v.id("exams"),
    classId: v.optional(v.id("classes")),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "exam.read",
    );
    const school = context.school;
    const exam = await requireExam(ctx, school, args.examId);
    const classes = await ctx.db
      .query("classes")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const students = await ctx.db
      .query("students")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const sections = await ctx.db
      .query("sections")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();

    let rows = await ctx.db
      .query("examResults")
      .withIndex("by_exam", (q) => q.eq("examId", exam._id))
      .collect();
    if (args.classId) rows = rows.filter((row) => row.classId === args.classId);
    rows.sort(
      (a, b) =>
        a.classId.localeCompare(b.classId) ||
        (a.rank ?? 9_999) - (b.rank ?? 9_999) ||
        a.totalMarks - b.totalMarks,
    );
    const classNames = new Map(classes.map((row) => [row._id, row.name]));
    const sectionNames = new Map(sections.map((row) => [row._id, row.name]));
    const studentMap = new Map(students.map((row) => [row._id, row]));
    const pass = rows.filter((row) => row.resultStatus === "pass").length;
    const fail = rows.filter((row) => row.resultStatus === "fail").length;
    const incompletes = rows.filter(
      (row) => row.resultStatus === "incomplete",
    ).length;
    const completed = rows.filter((row) => row.resultStatus !== "incomplete");

    return {
      exam: {
        id: exam._id,
        name: exam.name,
        code: exam.code,
        status: exam.status,
        resultComputedAt: exam.resultComputedAt ?? null,
      },
      items: rows.map((row) => {
        const student = studentMap.get(row.studentId);
        return {
          id: row._id,
          studentId: row.studentId,
          studentName: student
            ? `${student.firstName} ${student.lastName}`
            : "Unknown student",
          admissionNumber: student?.admissionNumber ?? "",
          className: classNames.get(row.classId) ?? "Unknown class",
          sectionName: row.sectionId
            ? (sectionNames.get(row.sectionId) ?? null)
            : null,
          totalMax: row.totalMax,
          totalMarks: row.totalMarks,
          percentage: row.percentage,
          grade: row.grade,
          resultStatus: row.resultStatus,
          rank: row.rank ?? null,
          computedAt: row.computedAt,
        };
      }),
      summary: {
        total: rows.length,
        pass,
        fail,
        incomplete: incompletes,
        passPercent:
          pass + fail === 0 ? null : Math.round((pass * 10_000) / (pass + fail)),
        averagePercent:
          completed.length === 0
            ? null
            : Math.round(
                completed.reduce((sum, row) => sum + row.percentage, 0) /
                  completed.length,
              ),
      },
      canCompute: context.permissions.has("exam.publish"),
    };
  },
});

/* -------------------------------------------------------------------------- */
/* Report cards                                                               */
/* -------------------------------------------------------------------------- */

async function nextReportCardNumber(
  ctx: MutationCtx,
  school: Doc<"schools">,
  prefix: string,
): Promise<string> {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const sequence = await allocateSequence(ctx, school, "exam:report-card");
    const candidate = `${prefix}-${String(sequence).padStart(6, "0")}`;
    const clash = await ctx.db
      .query("reportCards")
      .withIndex("by_school_number", (q) =>
        q.eq("schoolId", school._id).eq("number", candidate),
      )
      .unique();
    if (!clash) return candidate;
  }
  throw appError("CONFLICT", "Could not allocate a report card number.");
}

export const generateReportCards = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    examId: v.id("exams"),
    classId: v.optional(v.id("classes")),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "exam.report_card.manage",
    );
    assertTenantWritable(context.organization, context.school);
    const school = context.school;
    const exam = await requireExam(ctx, school, args.examId);
    if (exam.status !== "published" && exam.status !== "completed") {
      throw appError(
        "CONFLICT",
        "Publish the examination before generating report cards.",
      );
    }
    const results = await ctx.db
      .query("examResults")
      .withIndex("by_exam", (q) => q.eq("examId", exam._id))
      .collect();
    if (results.length === 0) {
      throw appError(
        "VALIDATION",
        "Compute the examination results before generating report cards.",
      );
    }

    const settings = await examSettingsFor(ctx, school);
    const year = await ctx.db.get(exam.academicYearId);
    const classes = await ctx.db
      .query("classes")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const sections = await ctx.db
      .query("sections")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const existingCards = await ctx.db
      .query("reportCards")
      .withIndex("by_exam", (q) => q.eq("examId", exam._id))
      .collect();
    const existing = new Set(existingCards.map((row) => row.studentId));

    const scoped = results.filter(
      (row) => !args.classId || row.classId === args.classId,
    );
    let created = 0;
    let skipped = 0;
    let incomplete = 0;
    const now = Date.now();
    for (const result of scoped) {
      if (result.resultStatus === "incomplete") {
        incomplete += 1;
        continue;
      }
      if (existing.has(result.studentId)) {
        skipped += 1;
        continue;
      }
      const student = await ctx.db.get(result.studentId);
      if (!student) continue;
      const number = await nextReportCardNumber(
        ctx,
        school,
        settings.reportCardPrefix,
      );
      const snapshot = {
        schoolName: school.name,
        examName: exam.name,
        examCode: exam.code,
        academicYearName: year?.name ?? "",
        studentName: `${student.firstName} ${student.lastName}`,
        admissionNumber: student.admissionNumber,
        className: classes.find((row) => row._id === result.classId)?.name ?? "",
        ...(result.sectionId
          ? {
              sectionName:
                sections.find((row) => row._id === result.sectionId)?.name ?? "",
            }
          : {}),
        totalMax: result.totalMax,
        totalMarks: result.totalMarks,
        percentage: result.percentage,
        grade: result.grade,
        ...(result.points !== undefined ? { points: result.points } : {}),
        resultStatus: result.resultStatus,
        ...(result.rank !== undefined && settings.includeRank
          ? { rank: result.rank }
          : {}),
        subjectResults: result.subjectResults.map((row) => ({
          subjectName: row.subjectName,
          maxMarks: row.maxMarks,
          marks: row.marks,
          percentage: row.percentage,
          grade: row.grade,
          passed: row.passed,
        })),
      };
      await ctx.db.insert("reportCards", {
        organizationId: school.organizationId,
        schoolId: school._id,
        examId: exam._id,
        studentId: result.studentId,
        classId: result.classId,
        ...(result.sectionId ? { sectionId: result.sectionId } : {}),
        number,
        snapshot,
        generatedByUserId: context.access.userId,
        generatedAt: now,
        createdAt: now,
        updatedAt: now,
      });
      created += 1;
    }

    await auditSchool(ctx, context, {
      action: "exam.report_card.generated",
      resourceType: "reportCard",
      resourceId: exam._id,
      metadata: { created, skipped, incomplete },
    });
    return { ok: true, created, skipped, incomplete };
  },
});

export const reportCards = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    examId: v.optional(v.id("exams")),
    classId: v.optional(v.id("classes")),
    published: v.optional(v.boolean()),
    page: v.optional(v.number()),
    pageSize: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "exam.read",
    );
    const school = context.school;
    let rows = await ctx.db
      .query("reportCards")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    if (args.examId) rows = rows.filter((row) => row.examId === args.examId);
    if (args.classId) rows = rows.filter((row) => row.classId === args.classId);
    if (args.published !== undefined) {
      rows = rows.filter((row) =>
        args.published ? Boolean(row.publishedAt) : !row.publishedAt,
      );
    }
    rows.sort((a, b) => a.snapshot.studentName.localeCompare(b.snapshot.studentName));
    const page = paginate(rows, args.page ?? 1, args.pageSize ?? 25);
    return {
      ...page,
      items: page.items.map((row) => ({
        id: row._id,
        number: row.number,
        studentName: row.snapshot.studentName,
        admissionNumber: row.snapshot.admissionNumber,
        className: row.snapshot.className,
        sectionName: row.snapshot.sectionName ?? null,
        examName: row.snapshot.examName,
        percentage: row.snapshot.percentage,
        grade: row.snapshot.grade,
        resultStatus: row.snapshot.resultStatus,
        rank: row.snapshot.rank ?? null,
        generatedAt: row.generatedAt,
        publishedAt: row.publishedAt ?? null,
      })),
      canGenerate: context.permissions.has("exam.report_card.manage"),
      canPublish: context.permissions.has("exam.publish"),
    };
  },
});

export const reportCardDetail = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    reportCardId: v.id("reportCards"),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "exam.read",
    );
    const card = await ctx.db.get(args.reportCardId);
    if (!card || card.schoolId !== context.school._id) {
      throw appError("NOT_FOUND", "That report card is not available.");
    }
    return {
      id: card._id,
      number: card.number,
      snapshot: card.snapshot,
      remarks: card.remarks ?? "",
      generatedAt: card.generatedAt,
      publishedAt: card.publishedAt ?? null,
      school: {
        name: context.school.name,
        city: context.school.city ?? "",
        email: context.school.email ?? "",
        phone: context.school.phone ?? "",
      },
      canManage: context.permissions.has("exam.report_card.manage"),
      canPublish: context.permissions.has("exam.publish"),
    };
  },
});

export const updateReportCardRemarks = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    reportCardId: v.id("reportCards"),
    remarks: v.string(),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "exam.report_card.manage",
    );
    assertTenantWritable(context.organization, context.school);
    const card = await ctx.db.get(args.reportCardId);
    if (!card || card.schoolId !== context.school._id) {
      throw appError("NOT_FOUND", "That report card is not available.");
    }
    const remarks = optionalText(args.remarks, "Remarks", 500);
    await ctx.db.patch(card._id, {
      remarks,
      snapshot: { ...card.snapshot, ...(remarks ? { remarks } : {}) },
      updatedAt: Date.now(),
    });
    await auditSchool(ctx, context, {
      action: "exam.report_card.remarks_updated",
      resourceType: "reportCard",
      resourceId: card._id,
      metadata: { number: card.number },
    });
    return { ok: true };
  },
});

export const publishReportCards = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    examId: v.id("exams"),
    classId: v.optional(v.id("classes")),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "exam.publish",
    );
    assertTenantWritable(context.organization, context.school);
    const exam = await requireExam(ctx, context.school, args.examId);
    const rows = await ctx.db
      .query("reportCards")
      .withIndex("by_exam", (q) => q.eq("examId", exam._id))
      .collect();
    const now = Date.now();
    let published = 0;
    for (const row of rows) {
      if (row.publishedAt) continue;
      if (args.classId && row.classId !== args.classId) continue;
      await ctx.db.patch(row._id, { publishedAt: now, updatedAt: now });
      published += 1;
    }
    await auditSchool(ctx, context, {
      action: "exam.report_card.published",
      resourceType: "exam",
      resourceId: exam._id,
      metadata: { published },
    });
    return { ok: true, published };
  },
});

/* -------------------------------------------------------------------------- */
/* Dashboard and performance reports                                           */
/* -------------------------------------------------------------------------- */

export const examOverview = query({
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
      "exam.read",
    );
    const school = context.school;
    const years = await ctx.db
      .query("academicYears")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const activeYear = years.find((row) => row.isActive) ?? null;
    const yearFilter = args.academicYearId ?? activeYear?._id ?? null;

    const allExams = await ctx.db
      .query("exams")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const examsInScope = yearFilter
      ? allExams.filter((row) => row.academicYearId === yearFilter)
      : allExams;
    const examIds = new Set(examsInScope.map((row) => row._id));

    const subjects = await ctx.db
      .query("examSubjects")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const scopedSubjects = subjects.filter((row) => examIds.has(row.examId));

    const results = await ctx.db
      .query("examResults")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const scopedResults = results.filter((row) => examIds.has(row.examId));

    const cards = await ctx.db
      .query("reportCards")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const scopedCards = cards.filter((row) => examIds.has(row.examId));

    const classes = await ctx.db
      .query("classes")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const classNames = new Map(classes.map((row) => [row._id, row.name]));

    const now = Date.now();
    const byStatus = (status: string) =>
      examsInScope.filter((row) => row.status === status).length;
    const marksBy = (status: string) =>
      scopedSubjects.filter(
        (row) => row.status === "active" && row.marksStatus === status,
      ).length;

    const incompleteClasses: {
      examId: Id<"exams">;
      examName: string;
      className: string;
      pendingSubjects: number;
    }[] = [];
    for (const exam of examsInScope) {
      if (exam.status === "cancelled") continue;
      for (const classId of exam.classIds) {
        const own = scopedSubjects.filter(
          (row) =>
            row.examId === exam._id &&
            row.classId === classId &&
            row.status === "active",
        );
        if (own.length === 0) continue;
        const pending = own.filter((row) => row.marksStatus !== "published").length;
        if (pending > 0) {
          incompleteClasses.push({
            examId: exam._id,
            examName: exam.name,
            className: classNames.get(classId) ?? "Unknown class",
            pendingSubjects: pending,
          });
        }
      }
    }

    const upcoming = examsInScope
      .filter(
        (row) => row.startDate >= now && row.status !== "cancelled",
      )
      .sort((a, b) => a.startDate - b.startDate)
      .slice(0, 5)
      .map((row) => ({
        id: row._id,
        name: row.name,
        startDate: row.startDate,
        endDate: row.endDate,
        status: row.status,
      }));

    return {
      empty: examsInScope.length === 0,
      exams: {
        total: examsInScope.length,
        draft: byStatus("draft"),
        published: byStatus("published"),
        completed: byStatus("completed"),
        cancelled: byStatus("cancelled"),
        upcoming: examsInScope.filter(
          (row) => row.startDate >= now && row.status !== "cancelled",
        ).length,
      },
      schedule: {
        subjects: scopedSubjects.filter((row) => row.status === "active").length,
        draft: marksBy("draft"),
        submitted: marksBy("submitted"),
        approved: marksBy("approved"),
        published: marksBy("published"),
        completionPercent:
          scopedSubjects.filter((row) => row.status === "active").length === 0
            ? null
            : Math.round(
                (marksBy("published") * 10_000) /
                  scopedSubjects.filter((row) => row.status === "active").length,
              ),
      },
      pendingReview: marksBy("submitted"),
      pendingPublication: marksBy("approved"),
      resultsComputedExams: examsInScope.filter((row) => row.resultComputedAt)
        .length,
      results: {
        total: scopedResults.length,
        pass: scopedResults.filter((row) => row.resultStatus === "pass").length,
        fail: scopedResults.filter((row) => row.resultStatus === "fail").length,
        incomplete: scopedResults.filter(
          (row) => row.resultStatus === "incomplete",
        ).length,
      },
      reportCards: {
        generated: scopedCards.length,
        published: scopedCards.filter((row) => row.publishedAt).length,
        pending: scopedCards.filter((row) => !row.publishedAt).length,
      },
      incompleteClasses: incompleteClasses.slice(0, 20),
      upcoming,
      filters: {
        years: years
          .sort((a, b) => b.startDate - a.startDate)
          .map((row) => ({
            id: row._id,
            name: row.name,
            isActive: row.isActive,
          })),
        selectedYearId: yearFilter,
      },
      canManage: context.permissions.has("exam.schedule.manage"),
      canPublish: context.permissions.has("exam.publish"),
      canGenerateReportCards: context.permissions.has(
        "exam.report_card.manage",
      ),
    };
  },
});

export const examReports = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    examId: v.id("exams"),
    classId: v.optional(v.id("classes")),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "exam.report",
    );
    const school = context.school;
    const exam = await requireExam(ctx, school, args.examId);
    const classes = await ctx.db
      .query("classes")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const students = await ctx.db
      .query("students")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const studentNames = new Map(
      students.map((row) => [row._id, `${row.firstName} ${row.lastName}`]),
    );
    let rows = await ctx.db
      .query("examResults")
      .withIndex("by_exam", (q) => q.eq("examId", exam._id))
      .collect();
    if (args.classId) rows = rows.filter((row) => row.classId === args.classId);

    const completed = rows.filter((row) => row.resultStatus !== "incomplete");
    const pass = rows.filter((row) => row.resultStatus === "pass").length;
    const fail = rows.filter((row) => row.resultStatus === "fail").length;
    const classNames = new Map(classes.map((row) => [row._id, row.name]));

    const subjectMap = new Map<
      string,
      { total: number; passed: number; percentageSum: number }
    >();
    for (const row of completed) {
      for (const subject of row.subjectResults) {
        const bucket = subjectMap.get(subject.subjectName) ?? {
          total: 0,
          passed: 0,
          percentageSum: 0,
        };
        bucket.total += 1;
        bucket.percentageSum += subject.percentage;
        if (subject.passed) bucket.passed += 1;
        subjectMap.set(subject.subjectName, bucket);
      }
    }

    const gradeCounts = new Map<string, number>();
    for (const row of rows) {
      gradeCounts.set(row.grade, (gradeCounts.get(row.grade) ?? 0) + 1);
    }

    const classMap = new Map<
      string,
      { total: number; pass: number; percentageSum: number }
    >();
    for (const row of rows) {
      const name = classNames.get(row.classId) ?? "Unknown class";
      const bucket = classMap.get(name) ?? { total: 0, pass: 0, percentageSum: 0 };
      bucket.total += 1;
      bucket.percentageSum += row.percentage;
      if (row.resultStatus === "pass") bucket.pass += 1;
      classMap.set(name, bucket);
    }

    return {
      computed: rows.length > 0,
      exam: {
        id: exam._id,
        name: exam.name,
        code: exam.code,
        status: exam.status,
        resultComputedAt: exam.resultComputedAt ?? null,
      },
      summary: {
        students: rows.length,
        pass,
        fail,
        incomplete: rows.filter((row) => row.resultStatus === "incomplete")
          .length,
        /** Pass rate uses completed results only; incomplete results are excluded. */
        passPercent:
          pass + fail === 0 ? null : Math.round((pass * 10_000) / (pass + fail)),
        averagePercent:
          completed.length === 0
            ? null
            : Math.round(
                completed.reduce((sum, row) => sum + row.percentage, 0) /
                  completed.length,
              ),
        highestPercent:
          completed.length === 0
            ? null
            : Math.max(...completed.map((row) => row.percentage)),
      },
      bySubject: [...subjectMap.entries()]
        .map(([subjectName, bucket]) => ({
          subjectName,
          students: bucket.total,
          averagePercent: Math.round(bucket.percentageSum / bucket.total),
          passPercent: Math.round((bucket.passed * 10_000) / bucket.total),
        }))
        .sort((a, b) => b.averagePercent - a.averagePercent),
      byClass: [...classMap.entries()]
        .map(([className, bucket]) => ({
          className,
          students: bucket.total,
          averagePercent: Math.round(bucket.percentageSum / bucket.total),
          passPercent:
            bucket.total === 0
              ? 0
              : Math.round((bucket.pass * 10_000) / bucket.total),
        }))
        .sort((a, b) => b.averagePercent - a.averagePercent),
      gradeDistribution: [...gradeCounts.entries()]
        .map(([grade, count]) => ({ grade, count }))
        .sort((a, b) => b.count - a.count || a.grade.localeCompare(b.grade)),
      toppers: [...completed]
        .sort(
          (a, b) =>
            (a.rank ?? 9_999) - (b.rank ?? 9_999) ||
            b.percentage - a.percentage,
        )
        .slice(0, 5)
        .map((row) => ({
          studentName: studentNames.get(row.studentId) ?? "Unknown student",
          className: classNames.get(row.classId) ?? "",
          percentage: row.percentage,
          grade: row.grade,
          rank: row.rank ?? null,
        })),
    };
  },
});

