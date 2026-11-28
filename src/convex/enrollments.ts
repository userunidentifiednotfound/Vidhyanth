import { v } from "convex/values";
import { Doc, Id } from "./_generated/dataModel";
import { mutation, query } from "./_generated/server";
import { appError, appFieldErrors } from "./lib/errors";
import {
  createEnrollmentRecord,
  ENROLLMENT_STATUSES,
  ENROLLMENT_TYPES,
  lockSectionCapacity,
  requireSection,
  requireStudent,
  sectionOccupancy,
} from "./lib/students";
import {
  assertTenantWritable,
  auditSchool,
  captureField,
  day,
  oneOf,
  optionalText,
  paginate,
  schoolContext,
} from "./lib/school";

function placementLabel(
  yearNames: Map<Id<"academicYears">, string>,
  classNames: Map<Id<"classes">, string>,
  sectionNames: Map<Id<"sections">, string>,
  entry: Doc<"enrollments">,
): { yearName: string; className: string; sectionName: string } {
  return {
    yearName: yearNames.get(entry.academicYearId) ?? "Unknown year",
    className: classNames.get(entry.classId) ?? "Unknown class",
    sectionName: sectionNames.get(entry.sectionId) ?? "Unknown section",
  };
}

export const enrollments = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    academicYearId: v.optional(v.id("academicYears")),
    classId: v.optional(v.id("classes")),
    sectionId: v.optional(v.id("sections")),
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
      "enrollment.read",
    );
    const { school } = context;

    const years = await ctx.db
      .query("academicYears")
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
    const students = await ctx.db
      .query("students")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const rows = await ctx.db
      .query("enrollments")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();

    const yearNames = new Map(years.map((year) => [year._id, year.name]));
    const classNames = new Map(classes.map((entry) => [entry._id, entry.name]));
    const sectionNames = new Map(sections.map((entry) => [entry._id, entry.name]));
    const studentNames = new Map(
      students.map((entry) => [
        entry._id,
        {
          name: `${entry.firstName} ${entry.lastName}`,
          admissionNumber: entry.admissionNumber,
          status: entry.status,
        },
      ]),
    );

    const status = args.status && args.status !== "all" ? args.status : null;
    const search = (args.search ?? "").trim().toLowerCase();
    const scoped = rows.filter(
      (entry) => !args.academicYearId || entry.academicYearId === args.academicYearId,
    );
    const filtered = scoped.filter((entry) => {
      if (status && entry.status !== status) return false;
      if (args.classId && entry.classId !== args.classId) return false;
      if (args.sectionId && entry.sectionId !== args.sectionId) return false;
      if (!search) return true;
      const student = studentNames.get(entry.studentId);
      return `${student?.name ?? ""} ${student?.admissionNumber ?? ""}`
        .toLowerCase()
        .includes(search);
    });
    filtered.sort((a, b) => b.enrollmentDate - a.enrollmentDate);
    const page = paginate(filtered, args.page ?? 1, args.pageSize ?? 20);

    const occupancy = new Map<Id<"sections">, number>();
    for (const entry of rows) {
      if (entry.status !== "active") continue;
      occupancy.set(entry.sectionId, (occupancy.get(entry.sectionId) ?? 0) + 1);
    }

    return {
      ...page,
      items: page.items.map((entry) => {
        const labels = placementLabel(yearNames, classNames, sectionNames, entry);
        const student = studentNames.get(entry.studentId);
        const section = sections.find((row) => row._id === entry.sectionId);
        return {
          id: entry._id,
          studentId: entry.studentId,
          studentName: student?.name ?? "Unknown student",
          admissionNumber: student?.admissionNumber ?? "—",
          studentStatus: student?.status ?? "unknown",
          academicYearId: entry.academicYearId,
          yearName: labels.yearName,
          classId: entry.classId,
          className: labels.className,
          sectionId: entry.sectionId,
          sectionName: labels.sectionName,
          enrollmentDate: entry.enrollmentDate,
          status: entry.status,
          enrollmentType: entry.enrollmentType,
          createdAt: entry.createdAt,
          capacity: section?.capacity ?? null,
          occupied: occupancy.get(entry.sectionId) ?? 0,
        };
      }),
      filters: {
        years: years
          .sort((a, b) => b.startDate - a.startDate)
          .map((year) => ({
            id: year._id,
            name: year.name,
            status: year.status,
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
            capacity: entry.capacity ?? null,
            occupied: occupancy.get(entry._id) ?? 0,
            status: entry.status,
          })),
      },
      counts: {
        total: scoped.length,
        active: scoped.filter((entry) => entry.status === "active").length,
        completed: scoped.filter((entry) => entry.status === "completed").length,
        withdrawn: scoped.filter((entry) => entry.status === "withdrawn").length,
      },
      can: {
        create: context.permissions.has("enrollment.create"),
        update: context.permissions.has("enrollment.update"),
      },
    };
  },
});

export const enrollmentOptions = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "enrollment.read",
    );
    const { school } = context;
    const years = await ctx.db
      .query("academicYears")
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
    const rows = await ctx.db
      .query("enrollments")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const occupancy = new Map<Id<"sections">, number>();
    for (const entry of rows) {
      if (entry.status !== "active") continue;
      occupancy.set(entry.sectionId, (occupancy.get(entry.sectionId) ?? 0) + 1);
    }
    return {
      years: years
        .filter((year) => year.status !== "completed")
        .sort((a, b) => b.startDate - a.startDate)
        .map((year) => ({
          id: year._id,
          name: year.name,
          isActive: year.isActive,
          status: year.status,
        })),
      classes: classes
        .filter((entry) => entry.status === "active")
        .sort((a, b) => a.displayOrder - b.displayOrder || a.name.localeCompare(b.name))
        .map((entry) => ({
          id: entry._id,
          name: entry.name,
          academicYearId: entry.academicYearId,
        })),
      sections: sections
        .filter((entry) => entry.status === "active")
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((entry) => ({
          id: entry._id,
          name: entry.name,
          classId: entry.classId,
          academicYearId: entry.academicYearId,
          capacity: entry.capacity ?? null,
          occupied: occupancy.get(entry._id) ?? 0,
        })),
      can: {
        create: context.permissions.has("enrollment.create"),
        update: context.permissions.has("enrollment.update"),
      },
    };
  },
});

export const createEnrollment = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    studentId: v.id("students"),
    academicYearId: v.id("academicYears"),
    classId: v.id("classes"),
    sectionId: v.id("sections"),
    enrollmentDate: v.optional(v.union(v.number(), v.null())),
    enrollmentType: v.optional(v.string()),
    note: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "enrollment.create",
    );
    assertTenantWritable(context.organization, context.school);
    const enrollmentType = oneOf(
      args.enrollmentType ?? "new",
      ENROLLMENT_TYPES,
      "Enrollment type",
    );
    const note = optionalText(args.note, "Note", 500);
    const student = await requireStudent(ctx, context.school, args.studentId);

    const enrollmentId = await createEnrollmentRecord(ctx, context, {
      studentId: args.studentId,
      academicYearId: args.academicYearId,
      classId: args.classId,
      sectionId: args.sectionId,
      ...(args.enrollmentDate === null || args.enrollmentDate === undefined
        ? {}
        : { enrollmentDate: args.enrollmentDate }),
      enrollmentType,
      ...(note ? { note } : {}),
    });

    await auditSchool(ctx, context, {
      action: "enrollment.created",
      resourceType: "enrollment",
      resourceId: enrollmentId,
      metadata: {
        studentId: student._id,
        admissionNumber: student.admissionNumber,
        academicYearId: args.academicYearId,
        classId: args.classId,
        sectionId: args.sectionId,
        type: enrollmentType,
      },
    });
    return { enrollmentId };
  },
});

export const updateEnrollment = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    enrollmentId: v.id("enrollments"),
    classId: v.id("classes"),
    sectionId: v.id("sections"),
    enrollmentDate: v.number(),
    enrollmentType: v.string(),
    note: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "enrollment.update",
    );
    assertTenantWritable(context.organization, context.school);
    const existing = await ctx.db.get(args.enrollmentId);
    if (!existing || existing.schoolId !== context.school._id) {
      throw appError("NOT_FOUND", "That enrollment is not available.");
    }
    if (existing.status !== "active") {
      throw appError(
        "CONFLICT",
        "Historical enrollments are preserved and cannot be rewritten.",
      );
    }
    const errors: Record<string, string> = {};
    const enrollmentDate = captureField(
      errors,
      "enrollmentDate",
      () => day(args.enrollmentDate, "Enrollment date"),
      existing.enrollmentDate,
    );
    const enrollmentType = captureField(
      errors,
      "enrollmentType",
      () => oneOf(args.enrollmentType, ENROLLMENT_TYPES, "Enrollment type"),
      existing.enrollmentType,
    );
    const note = captureField(
      errors,
      "note",
      () => optionalText(args.note, "Note", 500),
      undefined,
    );
    if (Object.keys(errors).length > 0) appFieldErrors(errors);

    const year = await ctx.db.get(existing.academicYearId);
    if (!year || year.schoolId !== context.school._id || year.status === "closed") {
      throw appError("CONFLICT", "This academic year is closed.");
    }
    const classRow = await ctx.db.get(args.classId);
    if (
      !classRow ||
      classRow.schoolId !== context.school._id ||
      classRow.academicYearId !== year._id ||
      classRow.status !== "active"
    ) {
      appFieldErrors({ classId: "Choose an active class from the same academic year." });
    }
    const section = await ctx.db.get(args.sectionId);
    if (
      !section ||
      section.schoolId !== context.school._id ||
      section.classId !== classRow._id ||
      section.academicYearId !== year._id ||
      section.status !== "active"
    ) {
      appFieldErrors({ sectionId: "Choose an active section of the selected class." });
    }

    if (section._id !== existing.sectionId) {
      if (section.capacity !== undefined) {
        await lockSectionCapacity(ctx, context.school, section._id);
        const occupied = await sectionOccupancy(ctx, context.school, section._id);
        if (occupied >= section.capacity) {
          throw appError(
            "CONFLICT",
            `${section.name} is full (${section.capacity} places). Choose another section.`,
          );
        }
      }
    }

    await ctx.db.patch(existing._id, {
      classId: classRow._id,
      sectionId: section._id,
      enrollmentDate,
      enrollmentType,
      note,
      updatedAt: Date.now(),
    });
    await auditSchool(ctx, context, {
      action: "enrollment.updated",
      resourceType: "enrollment",
      resourceId: existing._id,
      metadata: {
        academicYearId: year._id,
        classId: classRow._id,
        sectionId: section._id,
        fromSectionId: existing.sectionId,
      },
    });
    return { enrollmentId: existing._id };
  },
});

export const setEnrollmentStatus = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    enrollmentId: v.id("enrollments"),
    status: v.string(),
    note: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "enrollment.update",
    );
    assertTenantWritable(context.organization, context.school);
    const existing = await ctx.db.get(args.enrollmentId);
    if (!existing || existing.schoolId !== context.school._id) {
      throw appError("NOT_FOUND", "That enrollment is not available.");
    }
    const status = oneOf(args.status, ENROLLMENT_STATUSES, "Enrollment status");
    const note = optionalText(args.note, "Note", 500);

    if (status === "active" && existing.status !== "active") {
      const year = await ctx.db.get(existing.academicYearId);
      if (!year || year.status === "closed") {
        throw appError("CONFLICT", "This academic year is closed.");
      }
      const siblings = await ctx.db
        .query("enrollments")
        .withIndex("by_student_year", (q) =>
          q
            .eq("studentId", existing.studentId)
            .eq("academicYearId", existing.academicYearId),
        )
        .collect();
      if (siblings.some((row) => row._id !== existing._id && row.status === "active")) {
        throw appError(
          "CONFLICT",
          "Another active enrollment already exists for that academic year.",
        );
      }
      const section = await requireSection(ctx, context.school, existing.sectionId, {
        academicYearId: existing.academicYearId,
        classId: existing.classId,
      });
      if (section.capacity !== undefined) {
        await lockSectionCapacity(ctx, context.school, section._id);
        const occupied = await sectionOccupancy(ctx, context.school, section._id);
        if (occupied >= section.capacity) {
          throw appError(
            "CONFLICT",
            `${section.name} is full (${section.capacity} places).`,
          );
        }
      }
    }

    await ctx.db.patch(existing._id, {
      status,
      note: note ?? existing.note,
      updatedAt: Date.now(),
    });
    await auditSchool(ctx, context, {
      action: "enrollment.status_changed",
      resourceType: "enrollment",
      resourceId: existing._id,
      metadata: { from: existing.status, to: status },
    });
    return { status };
  },
});
