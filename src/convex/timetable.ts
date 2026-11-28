import { v } from "convex/values";
import {
  Doc,
  Id,
} from "./_generated/dataModel";
import {
  mutation,
  query,
} from "./_generated/server";
import {
  auditSchool,
  overlaps,
  schoolContext,
} from "./lib/school";
import { appError } from "./lib/errors";

/* -------------------------------------------------------------------------- */
/* Shared helpers                                                                */
/* -------------------------------------------------------------------------- */

function validateWeekday(value: number, label = "Weekday"): number {
  if (!Number.isInteger(value) || value < 1 || value > 7) {
    throw appError("VALIDATION", `${label} must be a whole number from 1 (Monday) to 7 (Sunday).`);
  }
  return value;
}

async function requirePeriodStructure(
  ctx: Parameters<typeof schoolContext>[0],
  school: Doc<"schools">,
  periodStructureId: Id<"periodStructures">,
): Promise<Doc<"periodStructures">> {
  const ps = await ctx.db.get(periodStructureId);
  if (!ps || ps.schoolId !== school._id || ps.organizationId !== school.organizationId) {
    throw appError("NOT_FOUND", "That period structure is not available.");
  }
  if (ps.status === "inactive") {
    throw appError("VALIDATION", "That period structure is inactive.");
  }
  return ps;
}

async function requireClass(
  ctx: Parameters<typeof schoolContext>[0],
  school: Doc<"schools">,
  classId: Id<"classes">,
): Promise<Doc<"classes">> {
  const entry = await ctx.db.get(classId);
  if (!entry || entry.schoolId !== school._id || entry.organizationId !== school.organizationId) {
    throw appError("NOT_FOUND", "That class is not available.");
  }
  return entry;
}

async function requireSection(
  ctx: Parameters<typeof schoolContext>[0],
  school: Doc<"schools">,
  sectionId: Id<"sections">,
): Promise<Doc<"sections">> {
  const section = await ctx.db.get(sectionId);
  if (!section || section.schoolId !== school._id || section.organizationId !== school.organizationId) {
    throw appError("NOT_FOUND", "That section is not available.");
  }
  return section;
}

async function requireAcademicYear(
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

async function requireTerm(
  ctx: Parameters<typeof schoolContext>[0],
  school: Doc<"schools">,
  termId: Id<"terms">,
): Promise<Doc<"terms">> {
  const term = await ctx.db.get(termId);
  if (!term || term.schoolId !== school._id || term.organizationId !== school.organizationId) {
    throw appError("NOT_FOUND", "That term is not available.");
  }
  return term;
}

async function requireMembership(
  ctx: Parameters<typeof schoolContext>[0],
  school: Doc<"schools">,
  membershipId: Id<"memberships">,
): Promise<Doc<"memberships">> {
  const membership = await ctx.db.get(membershipId);
  if (
    !membership ||
    membership.status !== "active" ||
    !membership.organizationId ||
    membership.organizationId !== school.organizationId
  ) {
    throw appError("NOT_FOUND", "That staff member is not available.");
  }
  if (membership.schoolId && membership.schoolId !== school._id) {
    throw appError("FORBIDDEN", "That staff member does not belong to this school.");
  }
  return membership;
}

async function requireSubject(
  ctx: Parameters<typeof schoolContext>[0],
  school: Doc<"schools">,
  subjectId: Id<"subjects">,
): Promise<Doc<"subjects">> {
  const subject = await ctx.db.get(subjectId);
  if (!subject || subject.schoolId !== school._id || subject.organizationId !== school.organizationId) {
    throw appError("NOT_FOUND", "That subject is not available.");
  }
  return subject;
}

/* -------------------------------------------------------------------------- */
/* Draft version creation                                                        */
/* -------------------------------------------------------------------------- */

/** A fresh draft version is created for every save/edit so the published
 * snapshot is never mutated by ordinary draft edits. */
export const createTimetableVersion = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    academicYearId: v.id("academicYears"),
    termId: v.id("terms"),
    classId: v.id("classes"),
    sectionId: v.id("sections"),
    periodStructureId: v.id("periodStructures"),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "timetable.create",
    );

    const sw = args.schoolId;
    const year = await requireAcademicYear(ctx, context.school, args.academicYearId);
    const term = await requireTerm(ctx, context.school, args.termId);
    const masterClass = await requireClass(ctx, context.school, args.classId);
    const section = await requireSection(ctx, context.school, args.sectionId);
    const ps = await requirePeriodStructure(ctx, context.school, args.periodStructureId);

    if (section.classId !== masterClass._id) {
      throw appError("VALIDATION", "That section does not belong to that class.");
    }
    if (year._id !== term.academicYearId) {
      throw appError("VALIDATION", "That term does not belong to that academic year.");
    }
    if (!ps.workingDays.includes(1)) {
      throw appError("VALIDATION", "The chosen period structure has no configured working days.");
    }

    const now = Date.now();

    const candidate = await ctx.db
      .query("timetableVersions")
      .withIndex("by_school", (q) => q.eq("schoolId", args.schoolId))
      .collect();
    const draft = candidate.find(
      (row) =>
        row.academicYearId === args.academicYearId &&
        row.termId === args.termId &&
        row.classId === args.classId &&
        row.sectionId === args.sectionId &&
        row.status === "draft",
    );
    if (draft) {
      return { timetableVersionId: draft._id, created: false };
    }

    const versionId = await ctx.db.insert("timetableVersions", {
      organizationId: context.school.organizationId,
      schoolId: sw,
      academicYearId: args.academicYearId,
      termId: args.termId,
      classId: args.classId,
      sectionId: args.sectionId,
      periodStructureId: args.periodStructureId,
      status: "draft",
      createdAt: now,
      updatedAt: now,
    });

    await auditSchool(ctx, context, {
      action: "timetable.draft.created",
      resourceType: "timetableVersion",
      resourceId: versionId,
      metadata: {
        academicYearId: args.academicYearId,
        termId: args.termId,
        classId: args.classId,
        sectionId: args.sectionId,
        periodStructureId: args.periodStructureId,
      },
    });

    return { timetableVersionId: versionId, created: true };
  },
});

/* -------------------------------------------------------------------------- */
/* Timetable editor queries                                                      */
/* -------------------------------------------------------------------------- */

export const timetableConfig = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "timetable.read",
    );
    const { school } = context;

    const periodStructures = await ctx.db
      .query("periodStructures")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const rooms = await ctx.db
      .query("rooms")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const resources = await ctx.db
      .query("resources")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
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
    const years = await ctx.db
      .query("academicYears")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const terms = await ctx.db
      .query("terms")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();

    const periodStructureOptions = periodStructures
      .filter((row) => row.status !== "inactive")
      .map((row) => ({
        id: row._id,
        name: row.name,
        academicYearId: row.academicYearId,
        workingDays: row.workingDays,
        schoolStartMinutes: row.schoolStartMinutes,
        schoolEndMinutes: row.schoolEndMinutes,
        periods: row.periods,
        breaks: row.breaks,
        status: row.status,
      }))
      .sort((a, b) => a.schoolStartMinutes - b.schoolStartMinutes);

    return {
      periodStructures: periodStructureOptions,
      rooms: rooms
        .filter((row) => row.status === "active")
        .map((row) => ({
          id: row._id,
          name: row.name,
          code: row.code,
          resourceType: row.resourceType,
          capacity: row.capacity,
          notes: row.notes,
        })),
      resources: resources
        .filter((row) => row.status === "active")
        .map((row) => ({
          id: row._id,
          name: row.name,
          code: row.code,
          resourceType: row.resourceType,
          capacity: row.capacity,
          notes: row.notes,
        })),
      subjects: subjects
        .filter((row) => row.status === "active")
        .map((row) => ({ id: row._id, name: row.name, code: row.code })),
      classes: classes
        .filter((row) => row.status === "active")
        .map((row) => ({
          id: row._id,
          name: row.name,
          code: row.code,
          academicYearId: row.academicYearId,
        })),
      sections: sections
        .filter((row) => row.status === "active")
        .map((row) => ({
          id: row._id,
          name: row.name,
          classId: row.classId,
          capacity: row.capacity,
        })),
      academicYears: years
        .sort((a, b) => b.startDate - a.startDate)
        .map((row) => ({
          id: row._id,
          name: row.name,
          status: row.status,
          isActive: row.isActive,
        })),
      terms: terms
        .sort((a, b) => a.startDate - b.startDate)
        .map((row) => ({
          id: row._id,
          name: row.name,
          academicYearId: row.academicYearId,
          status: row.status,
        })),
      canManage:
        context.permissions.has("academic.period_structure.manage") ||
        context.permissions.has("academic.resource.manage"),
    };
  },
});

type TeacherOption = {
  membershipId: Id<"memberships">;
  name: string;
  email: string;
  jobTitle: string | null;
};

export const facultyPicker = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    classId: v.id("classes"),
    excludeMembershipId: v.optional(v.id("memberships")),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "timetable.update",
    );
    const { school } = context;

    const cls = await requireClass(ctx, school, args.classId);

    const memberships = await ctx.db
      .query("memberships")
      .withIndex("by_organization_status", (q) =>
        q.eq("organizationId", school.organizationId).eq("status", "active"),
      )
      .collect();

    const teacherOptions: TeacherOption[] = [];
    const seen = new Set<string>();
    for (const membership of memberships) {
      if (!schoolMatchesMembership(membership, school)) continue;
      if (args.excludeMembershipId && membership._id === args.excludeMembershipId) continue;
      const user = await ctx.db.get(membership.userId);
      if (!user) continue;
      const key = membership._id;
      if (seen.has(key)) continue;
      seen.add(key);
      teacherOptions.push({
        membershipId: membership._id,
        name: user.name ?? "Unnamed member",
        email: user.email ?? "",
        jobTitle: membership.jobTitle ?? null,
      });
    }

    teacherOptions.sort((a, b) => a.name.localeCompare(b.name));

    return {
      class: { id: cls._id, name: cls.name },
      teachers: teacherOptions,
    };
  },
});

/* -------------------------------------------------------------------------- */
/* Timetable draft operations                                                    */
/* -------------------------------------------------------------------------- */

export const timetableDraftsFor = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "timetable.read",
    );

    const drafts = await ctx.db
      .query("timetableVersions")
      .withIndex("by_school_status", (q) =>
        q.eq("schoolId", args.schoolId).eq("status", "draft"),
      )
      .collect();
    const published = await ctx.db
      .query("timetableVersions")
      .withIndex("by_school_status", (q) =>
        q.eq("schoolId", args.schoolId).eq("status", "published"),
      )
      .collect();

    const years = await ctx.db
      .query("academicYears")
      .withIndex("by_school", (q) => q.eq("schoolId", args.schoolId))
      .collect();
    const terms = await ctx.db
      .query("terms")
      .withIndex("by_school", (q) => q.eq("schoolId", args.schoolId))
      .collect();
    const classNames = new Map<Id<"classes">, string>(
      (await ctx.db
        .query("classes")
        .withIndex("by_school", (q) => q.eq("schoolId", args.schoolId))
        .collect()).map((doc) => [doc._id, doc.name]),
    );

    const yearNames = new Map(years.map((y) => [y._id, y.name]));
    const termNames = new Map(terms.map((t) => [t._id, t.name]));

    const toRow = (row: Doc<"timetableVersions">) => ({
      id: row._id,
      academicYearId: row.academicYearId,
      academicYearName: yearNames.get(row.academicYearId) ?? "Unknown",
      termId: row.termId,
      termName: termNames.get(row.termId) ?? "Unknown",
      classId: row.classId,
      className: classNames.get(row.classId) ?? "Unknown",
      sectionId: row.sectionId,
      periodStructureId: row.periodStructureId,
      status: row.status,
      name: row.name,
      publishedAt: row.publishedAt,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    });

    return {
      drafts: drafts.map(toRow),
      published: published.map(toRow),
      canPublish: context.permissions.has("timetable.publish"),
      canArchive: context.permissions.has("timetable.archive"),
    };
  },
});

export const timetableDraft = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    timetableVersionId: v.id("timetableVersions"),
  },
  handler: async (ctx, args) => {
    await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "timetable.read",
    );

    const version = await ctx.db.get(args.timetableVersionId);
    if (!version || version.schoolId !== args.schoolId) {
      throw appError("NOT_FOUND", "That timetable is not available.");
    }
    if (version.status !== "draft") {
      throw appError("VALIDATION", "Only draft timetables can be edited here.");
    }

    const ps = await ctx.db.get(version.periodStructureId);

    const entries = await ctx.db
      .query("timetableAssignments")
      .withIndex("by_timetable", (q) => q.eq("timetableVersionId", args.timetableVersionId))
      .collect();
    const year = await ctx.db.get(version.academicYearId);
    const term = await ctx.db.get(version.termId);
    const masterClass = await ctx.db.get(version.classId);
    const section = version.sectionId ? await ctx.db.get(version.sectionId) : null;

    return {
      version: {
        id: version._id,
        academicYearId: version.academicYearId,
        academicYearName: year?.name ?? "Unknown",
        termId: version.termId,
        termName: term?.name ?? "Unknown",
        classId: version.classId,
        className: masterClass?.name ?? "Unknown",
        sectionId: version.sectionId,
        sectionName: section?.name ?? "Whole class",
        periodStructureId: version.periodStructureId,
        status: version.status,
        name: version.name,
        createdAt: version.createdAt,
        updatedAt: version.updatedAt,
      },
      periodStructure: ps
        ? {
            id: ps._id,
            name: ps.name,
            workingDays: ps.workingDays,
            schoolStartMinutes: ps.schoolStartMinutes,
            schoolEndMinutes: ps.schoolEndMinutes,
            periods: ps.periods,
            breaks: ps.breaks,
          }
        : null,
      entries: entries.map((entry) => ({
        id: entry._id,
        facultyMembershipId: entry.facultyMembershipId,
        subjectId: entry.subjectId,
        resourceId: entry.resourceId,
        yearWeekday: entry.yearWeekday ?? undefined,
        periodNumber: entry.periodNumber ?? undefined,
        sessionMinutes: entry.sessionMinutes ?? undefined,
        notes: entry.notes,
      })),
    };
  },
});

export const periodDayEntries = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    timetableVersionId: v.id("timetableVersions"),
    yearWeekday: v.number(),
  },
  handler: async (ctx, args) => {
    await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "timetable.read",
    );

    validateWeekday(args.yearWeekday, "Weekday");

    const version = await ctx.db.get(args.timetableVersionId);
    if (!version || version.schoolId !== args.schoolId || version.status !== "draft") {
      throw appError("NOT_FOUND", "That timetable is not available.");
    }
    const ps = await ctx.db.get(version.periodStructureId);
    if (!ps || !ps.workingDays.includes(args.yearWeekday)) {
      throw appError("VALIDATION", "That day is not part of the chosen period structure.");
    }

    const entries = await ctx.db
      .query("timetableAssignments")
      .withIndex("by_timetable", (q) => q.eq("timetableVersionId", args.timetableVersionId))
      .collect();
    const dayEntries = entries.filter(
      (entry) => entry.yearWeekday === args.yearWeekday,
    );
    const memberNames = new Map<string, string>();
    const subjectNames = new Map<string, string>();
    const subjectCodes = new Map<string, string>();
    const resourceNames = new Map<string, string>();
    for (const entry of dayEntries) {
      if (memberNames.has(entry.facultyMembershipId)) continue;
      const membership = await ctx.db.get(entry.facultyMembershipId);
      const user = membership ? await ctx.db.get(membership.userId) : null;
      memberNames.set(entry.facultyMembershipId, user?.name ?? "Unknown");
      if (subjectNames.has(entry.subjectId)) continue;
      const subject = await ctx.db.get(entry.subjectId);
      if (subject) {
        subjectNames.set(entry.subjectId, subject.name);
        subjectCodes.set(entry.subjectId, subject.code);
      }
      if (entry.resourceId && !resourceNames.has(entry.resourceId)) {
        const resource = await ctx.db.get(entry.resourceId);
        resourceNames.set(entry.resourceId, resource?.name ?? "Unknown");
      }
    }

    return {
      dayEntries: dayEntries.map((entry) => ({
        id: entry._id,
        facultyMembershipId: entry.facultyMembershipId,
        facultyName: memberNames.get(entry.facultyMembershipId) ?? "Unknown",
        subjectId: entry.subjectId,
        subjectName: subjectNames.get(entry.subjectId) ?? "Unknown",
        subjectCode: subjectCodes.get(entry.subjectId) ?? "",
        resourceId: entry.resourceId,
        resourceName: entry.resourceId ? resourceNames.get(entry.resourceId) ?? "Unknown" : null,
        periodNumber: entry.periodNumber ?? undefined,
        sessionMinutes: entry.sessionMinutes ?? undefined,
        notes: entry.notes,
      })),
    };
  },
});

export const timetableAssignments = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    timetableVersionId: v.id("timetableVersions"),
    yearWeekday: v.number(),
    periodNumber: v.number(),
  },
  handler: async (ctx, args) => {
    await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "timetable.read",
    );

    validateWeekday(args.yearWeekday, "Weekday");

    const version = await ctx.db.get(args.timetableVersionId);
    if (!version || version.schoolId !== args.schoolId || version.status !== "draft") {
      throw appError("NOT_FOUND", "That timetable is not available.");
    }

    const entries = await ctx.db
      .query("timetableAssignments")
      .withIndex("by_timetable", (q) => q.eq("timetableVersionId", args.timetableVersionId))
      .collect();
    const matches = entries.filter(
      (entry) =>
        entry.yearWeekday === args.yearWeekday && entry.periodNumber === args.periodNumber,
    );

    const memberNames = new Map<string, string>();
    const subjectNames = new Map<string, string>();
    const subjectCodes = new Map<string, string>();
    const resourceNames = new Map<string, string>();
    for (const entry of matches) {
      if (memberNames.has(entry.facultyMembershipId)) continue;
      const membership = await ctx.db.get(entry.facultyMembershipId);
      const user = membership ? await ctx.db.get(membership.userId) : null;
      memberNames.set(entry.facultyMembershipId, user?.name ?? "Unknown");
      if (subjectNames.has(entry.subjectId)) continue;
      const subject = await ctx.db.get(entry.subjectId);
      if (subject) {
        subjectNames.set(entry.subjectId, subject.name);
        subjectCodes.set(entry.subjectId, subject.code);
      }
      if (entry.resourceId && !resourceNames.has(entry.resourceId)) {
        const resource = await ctx.db.get(entry.resourceId);
        resourceNames.set(entry.resourceId, resource?.name ?? "Unknown");
      }
    }

    return {
      assignments: matches.map((entry) => ({
        id: entry._id,
        facultyMembershipId: entry.facultyMembershipId,
        facultyName: memberNames.get(entry.facultyMembershipId) ?? "Unknown",
        subjectId: entry.subjectId,
        subjectName: subjectNames.get(entry.subjectId) ?? "Unknown",
        subjectCode: subjectCodes.get(entry.subjectId) ?? "",
        resourceId: entry.resourceId,
        resourceName: entry.resourceId ? resourceNames.get(entry.resourceId) ?? "Unknown" : null,
        periodNumber: entry.periodNumber ?? undefined,
        sessionMinutes: entry.sessionMinutes ?? undefined,
        notes: entry.notes,
      })),
    };
  },
});

function schoolMatchesMembership(
  membership: Doc<"memberships">,
  school: Doc<"schools">,
): boolean {
  if (!membership.organizationId) return false;
  if (membership.organizationId !== school.organizationId) return false;
  if (membership.schoolId) return membership.schoolId === school._id;
  return true;
}

/* -------------------------------------------------------------------------- */
/* Save / remove draft entries                                                   */
/* -------------------------------------------------------------------------- */

export const saveTimetableEntry = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    timetableVersionId: v.id("timetableVersions"),
    facultyMembershipId: v.id("memberships"),
    subjectId: v.id("subjects"),
    resourceId: v.optional(v.id("resources")),
    yearWeekday: v.number(),
    periodNumber: v.number(),
    sessionMinutes: v.number(),
    notes: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "timetable.update",
    );

    const version = await ctx.db.get(args.timetableVersionId);
    if (!version || version.schoolId !== args.schoolId || version.status !== "draft") {
      throw appError("NOT_FOUND", "That timetable is not available.");
    }

    if (!version.sectionId) {
      throw appError("VALIDATION", "This timetable has no section to schedule.");
    }

    await requireMembership(ctx, context.school, args.facultyMembershipId);
    await requireSubject(ctx, context.school, args.subjectId);
    const resource = args.resourceId
      ? await ctx.db.get(args.resourceId)
      : null;
    if (args.resourceId && (!resource || resource.schoolId !== args.schoolId)) {
      throw appError("NOT_FOUND", "That resource is not available.");
    }
    if (resource && !resource.resourceType.includes("classroom") && !resource.resourceType.includes("laboratory")) {
      throw appError("VALIDATION", "Only classrooms and laboratories may be scheduled here.");
    }

    const ps = await requirePeriodStructure(ctx, context.school, version.periodStructureId);
    validateWeekday(args.yearWeekday, "Weekday");
    validateWeekday(args.periodNumber, "Period number");

    const period = ps.periods.find((period) => period.number === args.periodNumber);
    if (!period) {
      throw appError("VALIDATION", "That period number is not part of the chosen period structure.");
    }
    if (args.yearWeekday && !ps.workingDays.includes(args.yearWeekday)) {
      throw appError("VALIDATION", "That day is not part of the chosen period structure.");
    }

    if (args.sessionMinutes <= 0 || args.sessionMinutes > period.endMinutes - period.startMinutes) {
      throw appError("VALIDATION", "Session minutes must fit inside the chosen period.");
    }

    const existing = await ctx.db
      .query("timetableAssignments")
      .withIndex("by_timetable", (q) => q.eq("timetableVersionId", args.timetableVersionId))
      .collect();
    const duplicate = existing.find(
      (entry) =>
        entry.yearWeekday === args.yearWeekday &&
        entry.periodNumber === args.periodNumber &&
        entry.facultyMembershipId === args.facultyMembershipId &&
        entry.subjectId === args.subjectId &&
        entry.resourceId === args.resourceId,
    );
    if (duplicate) {
      await ctx.db.patch(duplicate._id, {
        sessionMinutes: args.sessionMinutes,
        notes: args.notes,
        updatedAt: Date.now(),
      });
      await auditSchool(ctx, context, {
        action: "timetable.entry.updated",
        resourceType: "timetableAssignment",
        resourceId: duplicate._id,
        metadata: {
          timetableVersionId: args.timetableVersionId,
          facultyMembershipId: args.facultyMembershipId,
          subjectId: args.subjectId,
          yearWeekday: args.yearWeekday,
          periodNumber: args.periodNumber,
        },
      });
      return { updated: true };
    }

    const now = Date.now();
    const assignmentId = await ctx.db.insert("timetableAssignments", {
      organizationId: context.school.organizationId,
      schoolId: args.schoolId,
      timetableVersionId: args.timetableVersionId,
      classId: version.classId,
      sectionId: version.sectionId,
      facultyMembershipId: args.facultyMembershipId,
      subjectId: args.subjectId,
      resourceId: args.resourceId,
      yearWeekday: args.yearWeekday,
      periodNumber: args.periodNumber,
      sessionMinutes: args.sessionMinutes,
      notes: args.notes,
      updatedAt: now,
    });

    await ctx.db.patch(args.timetableVersionId, { updatedAt: now });

    await auditSchool(ctx, context, {
      action: "timetable.entry.created",
      resourceType: "timetableAssignment",
      resourceId: assignmentId,
      metadata: {
        timetableVersionId: args.timetableVersionId,
        facultyMembershipId: args.facultyMembershipId,
        subjectId: args.subjectId,
        yearWeekday: args.yearWeekday,
        periodNumber: args.periodNumber,
      },
    });

    return { updated: false, assignmentId };
  },
});

export const removeTimetableEntry = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    assignmentId: v.id("timetableAssignments"),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "timetable.update",
    );

    const entry = await ctx.db.get(args.assignmentId);
    if (!entry) {
      throw appError("NOT_FOUND", "That timetable entry is not available.");
    }
    const version = await ctx.db.get(entry.timetableVersionId);
    if (!version || version.schoolId !== args.schoolId || version.status !== "draft") {
      throw appError("NOT_FOUND", "That timetable is not available.");
    }

    await ctx.db.delete(args.assignmentId);
    await ctx.db.patch(entry.timetableVersionId, { updatedAt: Date.now() });

    await auditSchool(ctx, context, {
      action: "timetable.entry.removed",
      resourceType: "timetableAssignment",
      resourceId: args.assignmentId,
      metadata: {
        timetableVersionId: entry.timetableVersionId,
        facultyMembershipId: entry.facultyMembershipId,
        subjectId: entry.subjectId,
        yearWeekday: entry.yearWeekday ?? undefined,
        periodNumber: entry.periodNumber ?? undefined,
      },
    });

    return { ok: true };
  },
});

/* -------------------------------------------------------------------------- */
/* Validation                                                                    */
/* -------------------------------------------------------------------------- */

async function validateTimetableForSchool(
  ctx: Parameters<typeof schoolContext>[0],
  school: Doc<"schools">,
  version: Doc<"timetableVersions">,
): Promise<{ valid: boolean; problems: Array<Record<string, unknown>> }> {
    const entries = await ctx.db
      .query("timetableAssignments")
      .withIndex("by_timetable", (q) => q.eq("timetableVersionId", version._id))
      .collect();
    const ps = await requirePeriodStructure(ctx, school, version.periodStructureId);

    const problems: Array<Record<string, unknown>> = [];

    if (entries.length === 0) {
      problems.push({
        type: "no_entries",
        message:
          "This timetable has no lessons yet. Add at least one lesson before publishing.",
      });
    }

    const sectionScheduled = new Map<string, Array<{ startMinutes: number; endMinutes: number; entryId: string; subjectId: string; subjectName: string; facultyMembershipId: string }>>();
    const facultyScheduled = new Map<string, Array<{ startMinutes: number; endMinutes: number; entryId: string }>>();
    const resourceScheduled = new Map<string, Array<{ startMinutes: number; endMinutes: number; entryId: string }>>();
    const memberNames = new Map<string, string>();
    const subjectNames = new Map<string, string>();

    for (const entry of entries) {
      const facultyMembershipId = entry.facultyMembershipId;
      if (!memberNames.has(facultyMembershipId)) {
        const membership = await ctx.db.get(facultyMembershipId);
        const user = membership ? await ctx.db.get(membership.userId) : null;
        memberNames.set(facultyMembershipId, user?.name ?? "Unknown");
      }
      if (!subjectNames.has(entry.subjectId)) {
        const subject = await ctx.db.get(entry.subjectId);
        subjectNames.set(entry.subjectId, subject?.name ?? "Unknown");
      }

      const startMinutes = ps.periods.find((period) => period.number === entry.periodNumber)?.startMinutes ?? 0;
      const endMinutes = startMinutes + entry.sessionMinutes;

      const key = `${entry.sectionId ?? entry.classId}:${entry.yearWeekday}:${entry.periodNumber}`;
      const facultyKey = `${facultyMembershipId}:${entry.yearWeekday}:${entry.periodNumber}`;
      const resourceKey = entry.resourceId ? `${entry.resourceId}:${entry.yearWeekday}:${entry.periodNumber}` : null;

      if (sectionScheduled.has(key)) {
        const existing = sectionScheduled.get(key)!;
        existing.forEach((scheduled) => {
          if (overlaps(scheduled.startMinutes, scheduled.endMinutes, startMinutes, endMinutes)) {
            problems.push({
              type: "section_overlap",
              day: entry.yearWeekday,
              period: entry.periodNumber,
              sectionId: entry.sectionId ?? null,
              conflictingEntryId: scheduled.entryId,
              conflictingSubject: subjectNames.get(scheduled.subjectId) ?? "Unknown",
              conflictingFaculty: memberNames.get(scheduled.facultyMembershipId) ?? "Unknown",
              message: `Section ${entry.sectionId ? "S" + entry.sectionId : "whole class"} already has ${subjectNames.get(scheduled.subjectId)} in this period.`,
            });
          }
        });
      } else {
        sectionScheduled.set(key, []);
      }
      sectionScheduled.get(key)!.push({
        startMinutes,
        endMinutes,
        entryId: entry._id,
        subjectId: entry.subjectId,
        subjectName: subjectNames.get(entry.subjectId) ?? "Unknown",
        facultyMembershipId,
      });

      if (facultyScheduled.has(facultyKey)) {
        const existing = facultyScheduled.get(facultyKey)!;
        existing.forEach((scheduled) => {
          if (overlaps(scheduled.startMinutes, scheduled.endMinutes, startMinutes, endMinutes)) {
            problems.push({
              type: "faculty_overlap",
              day: entry.yearWeekday,
              period: entry.periodNumber,
              facultyMembershipId,
              facultyName: memberNames.get(facultyMembershipId) ?? "Unknown",
              conflictingEntryId: scheduled.entryId,
              message: `${memberNames.get(facultyMembershipId)} already has a class in this period.`,
            });
          }
        });
      } else {
        facultyScheduled.set(facultyKey, []);
      }
      facultyScheduled.get(facultyKey)!.push({
        startMinutes,
        endMinutes,
        entryId: entry._id,
      });

      if (resourceKey && resourceScheduled.has(resourceKey)) {
        const existing = resourceScheduled.get(resourceKey)!;
        existing.forEach((scheduled) => {
          if (overlaps(scheduled.startMinutes, scheduled.endMinutes, startMinutes, endMinutes)) {
            problems.push({
              type: "resource_overlap",
              day: entry.yearWeekday,
              period: entry.periodNumber,
              resourceId: entry.resourceId,
              conflictingEntryId: scheduled.entryId,
              message: `Resource ${entry.resourceId} already has a class in this period.`,
            });
          }
        });
      } else if (resourceKey) {
        resourceScheduled.set(resourceKey, []);
      }
      if (resourceKey) {
        resourceScheduled.get(resourceKey)!.push({
          startMinutes,
          endMinutes,
          entryId: entry._id,
        });
      }
    }

    for (const entry of entries) {
      const facultyMembershipId = entry.facultyMembershipId;
      const availability = await ctx.db
        .query("facultyAvailability")
        .withIndex("by_school_faculty", (q) =>
          q.eq("schoolId", school._id).eq("facultyMembershipId", facultyMembershipId),
        )
        .collect();
      const relevant = availability.filter((row) => row.periodStructureId === version.periodStructureId && row.yearWeekday === entry.yearWeekday);
      for (const row of relevant) {
        if (row.isFullDayUnavailable || row.unavailablePeriodNumbers.includes(entry.periodNumber)) {
          problems.push({
            type: "faculty_unavailable",
            day: entry.yearWeekday,
            period: entry.periodNumber,
            facultyMembershipId,
            facultyName: memberNames.get(facultyMembershipId) ?? "Unknown",
            note: row.note,
            message: `${memberNames.get(facultyMembershipId)} is unavailable at this time.`,
          });
        }
      }
    }

  return {
    valid: problems.length === 0,
    problems,
  };
}

export const validateTimetable = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    timetableVersionId: v.id("timetableVersions"),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "timetable.validate",
    );

    const version = await ctx.db.get(args.timetableVersionId);
    if (!version || version.schoolId !== args.schoolId || version.status !== "draft") {
      throw appError("NOT_FOUND", "That timetable is not available.");
    }

    return await validateTimetableForSchool(ctx, context.school, version);
  },
});

/* -------------------------------------------------------------------------- */
/* Publication                                                                   */
/* -------------------------------------------------------------------------- */

export const publishTimetable = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    timetableVersionId: v.id("timetableVersions"),
    name: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "timetable.publish",
    );

    const version = await ctx.db.get(args.timetableVersionId);
    if (!version || version.schoolId !== args.schoolId) {
      throw appError("NOT_FOUND", "That timetable is not available.");
    }

    if (version.status === "published") {
      throw appError("CONFLICT", "That timetable is already published.");
    }
    if (version.status === "archived") {
      throw appError("VALIDATION", "Archived timetables cannot be republished directly.");
    }

    const validation = await validateTimetableForSchool(ctx, context.school, version);
    if (!validation.valid) {
      throw appError(
        "VALIDATION",
        `Cannot publish: ${validation.problems.length} problem${validation.problems.length === 1 ? "" : "s"} found.`,
      );
    }

    const previous = await ctx.db
      .query("timetableVersions")
      .withIndex("by_school_status", (q) =>
        q.eq("schoolId", args.schoolId).eq("status", "published"),
      )
      .collect();
    const current = previous.find(
      (row) =>
        row.academicYearId === version.academicYearId &&
        row.termId === version.termId &&
        row.classId === version.classId &&
        row.sectionId === version.sectionId,
    );
    if (current && current._id !== version._id) {
      await ctx.db.patch(current._id, { status: "archived", updatedAt: Date.now() });
      await auditSchool(ctx, context, {
        action: "timetable.version.superseded",
        resourceType: "timetableVersion",
        resourceId: current._id,
        metadata: {
          replacedByVersionId: version._id,
          academicYearId: version.academicYearId,
          termId: version.termId,
          classId: version.classId,
          sectionId: version.sectionId,
        },
      });
    }

    const now = Date.now();
    const publishedId = await ctx.db.insert("timetableVersions", {
      organizationId: context.school.organizationId,
      schoolId: args.schoolId,
      academicYearId: version.academicYearId,
      termId: version.termId,
      classId: version.classId,
      sectionId: version.sectionId,
      periodStructureId: version.periodStructureId,
      status: "published",
      name: args.name ?? version.name ?? undefined,
      publishedByUserId: context.access.userId,
      publishedAt: now,
      previousVersionId: current?._id ?? undefined,
      createdAt: now,
      updatedAt: now,
    });

    // Lesson rows move to the published version, so the published timetable
    // keeps its schedule and later draft edits can never touch it.
    const publishedEntries = await ctx.db
      .query("timetableAssignments")
      .withIndex("by_timetable", (q) =>
        q.eq("timetableVersionId", version._id),
      )
      .collect();
    for (const entry of publishedEntries) {
      await ctx.db.patch(entry._id, { timetableVersionId: publishedId });
    }

    await ctx.db.patch(version._id, { status: "archived", updatedAt: now });

    await auditSchool(ctx, context, {
      action: "timetable.published",
      resourceType: "timetableVersion",
      resourceId: publishedId,
      metadata: {
        academicYearId: version.academicYearId,
        termId: version.termId,
        classId: version.classId,
        sectionId: version.sectionId,
        sourceDraftId: version._id,
        previousVersionId: current?._id ?? undefined,
        name: args.name ?? version.name ?? undefined,
        entryCount: publishedEntries.length,
      },
    });

    return {
      publishedVersionId: publishedId,
      supersededVersionId: current?._id ?? null,
    };
  },
});

export const archiveTimetable = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    timetableVersionId: v.id("timetableVersions"),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "timetable.archive",
    );

    const version = await ctx.db.get(args.timetableVersionId);
    if (!version || version.schoolId !== args.schoolId) {
      throw appError("NOT_FOUND", "That timetable is not available.");
    }
    if (version.status !== "published") {
      throw appError("VALIDATION", "Only published timetables can be archived.");
    }

    await ctx.db.patch(args.timetableVersionId, { status: "archived", updatedAt: Date.now() });

    await auditSchool(ctx, context, {
      action: "timetable.archived",
      resourceType: "timetableVersion",
      resourceId: args.timetableVersionId,
      metadata: {
        academicYearId: version.academicYearId,
        termId: version.termId,
        classId: version.classId,
        sectionId: version.sectionId,
      },
    });

    return { ok: true };
  },
});

/* -------------------------------------------------------------------------- */
/* Published timetable + version history                                        */
/* -------------------------------------------------------------------------- */

export const publishedTimetable = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    academicYearId: v.id("academicYears"),
    termId: v.id("terms"),
    classId: v.id("classes"),
    sectionId: v.optional(v.id("sections")),
  },
  handler: async (ctx, args) => {
    await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "timetable.read",
    );

    const inScope = await ctx.db
      .query("timetableVersions")
      .withIndex("by_scope", (q) =>
        q.eq("academicYearId", args.academicYearId)
          .eq("termId", args.termId)
          .eq("classId", args.classId)
          .eq("sectionId", args.sectionId ?? undefined),
      )
      .collect();
    // Drafts and archived versions share this scope, so pick the published one.
    const version =
      inScope.find(
        (row) => row.schoolId === args.schoolId && row.status === "published",
      ) ?? null;
    if (!version) {
      return null;
    }

    const entries = await ctx.db
      .query("timetableAssignments")
      .withIndex("by_timetable", (q) => q.eq("timetableVersionId", version._id))
      .collect();
    const ps = await ctx.db.get(version.periodStructureId);
    const year = await ctx.db.get(version.academicYearId);
    const term = await ctx.db.get(version.termId);
    const masterClass = await ctx.db.get(version.classId);
    const section = version.sectionId ? await ctx.db.get(version.sectionId) : null;

    const memberNames = new Map<string, string>();
    const subjectNames = new Map<string, string>();
    const subjectCodes = new Map<string, string>();
    const resourceNames = new Map<string, string>();
    for (const entry of entries) {
      if (memberNames.has(entry.facultyMembershipId)) continue;
      const membership = await ctx.db.get(entry.facultyMembershipId);
      const user = membership ? await ctx.db.get(membership.userId) : null;
      memberNames.set(entry.facultyMembershipId, user?.name ?? "Unknown");
      if (subjectNames.has(entry.subjectId)) continue;
      const subject = await ctx.db.get(entry.subjectId);
      if (subject) {
        subjectNames.set(entry.subjectId, subject.name);
        subjectCodes.set(entry.subjectId, subject.code);
      }
      if (entry.resourceId && !resourceNames.has(entry.resourceId)) {
        const resource = await ctx.db.get(entry.resourceId);
        resourceNames.set(entry.resourceId, resource?.name ?? "Unknown");
      }
    }

    return {
      version: {
        id: version._id,
        academicYearId: version.academicYearId,
        academicYearName: year?.name ?? "Unknown",
        termId: version.termId,
        termName: term?.name ?? "Unknown",
        classId: version.classId,
        className: masterClass?.name ?? "Unknown",
        sectionId: version.sectionId,
        sectionName: section?.name ?? "Whole class",
        periodStructureId: version.periodStructureId,
        status: version.status,
        name: version.name,
        publishedByUserId: version.publishedByUserId,
        publishedAt: version.publishedAt,
        createdAt: version.createdAt,
        updatedAt: version.updatedAt,
      },
      periodStructure: ps
        ? {
            id: ps._id,
            name: ps.name,
            workingDays: ps.workingDays,
            schoolStartMinutes: ps.schoolStartMinutes,
            schoolEndMinutes: ps.schoolEndMinutes,
            periods: ps.periods,
            breaks: ps.breaks,
          }
        : null,
      entries: entries.map((entry) => ({
        id: entry._id,
        facultyMembershipId: entry.facultyMembershipId,
        facultyName: memberNames.get(entry.facultyMembershipId) ?? "Unknown",
        subjectId: entry.subjectId,
        subjectName: subjectNames.get(entry.subjectId) ?? "Unknown",
        subjectCode: subjectCodes.get(entry.subjectId) ?? "",
        resourceId: entry.resourceId,
        resourceName: entry.resourceId ? resourceNames.get(entry.resourceId) ?? "Unknown" : null,
        yearWeekday: entry.yearWeekday ?? undefined,
        periodNumber: entry.periodNumber ?? undefined,
        sessionMinutes: entry.sessionMinutes ?? undefined,
        notes: entry.notes,
      })),
    };
  },
});

export const timetableVersionHistory = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    academicYearId: v.id("academicYears"),
    termId: v.id("terms"),
    classId: v.id("classes"),
    sectionId: v.optional(v.id("sections")),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "timetable.read",
    );

    const versions = await ctx.db
      .query("timetableVersions")
      .withIndex("by_scope", (q) =>
        q.eq("academicYearId", args.academicYearId)
          .eq("termId", args.termId)
          .eq("classId", args.classId)            .eq("sectionId", args.sectionId),
      )
      .collect();
    const versionsInScope = versions.filter(
      (row) => row.schoolId === args.schoolId && row.status !== "draft",
    );
    const year = await ctx.db.get(args.academicYearId);
    const term = await ctx.db.get(args.termId);
    const masterClass = await ctx.db.get(args.classId);
    const section = args.sectionId ? await ctx.db.get(args.sectionId) : null;

    return {
      history: versionsInScope
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .map((row) => ({
          id: row._id,
          status: row.status,
          name: row.name,
          academicYearName: year?.name ?? "Unknown",
          termName: term?.name ?? "Unknown",
          className: masterClass?.name ?? "Unknown",
          sectionName: section?.name ?? "Whole class",
          periodStructureId: row.periodStructureId,
          publishedByUserId: row.publishedByUserId,
          publishedAt: row.publishedAt,
          previousVersionId: row.previousVersionId,
          createdAt: row.createdAt,
          updatedAt: row.updatedAt,
        })),
      canArchive: context.permissions.has("timetable.archive"),
    };
  },
});

/* -------------------------------------------------------------------------- */
/* Period-wise attendance availability                                          */
/* -------------------------------------------------------------------------- */

/** Because Phase 7 attendance does not yet derive periods from a published
 * timetable, this helper exists as the intended integration point. When a
 * school has a published timetable for the requested academic scope, callers
 * can resolve valid periods server-side instead of trusting client-supplied
 * period ids. Until then, daily attendance remains the only mode. */
export const periodWiseAvailableFor = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    academicYearId: v.id("academicYears"),
    termId: v.id("terms"),
    classId: v.id("classes"),
    sectionId: v.optional(v.id("sections")),
  },
  handler: async (ctx, args) => {
    await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "timetable.read",
    );

    const inScope = await ctx.db
      .query("timetableVersions")
      .withIndex("by_scope", (q) =>
        q.eq("academicYearId", args.academicYearId)
          .eq("termId", args.termId)
          .eq("classId", args.classId)
          .eq("sectionId", args.sectionId ?? undefined),
      )
      .collect();
    const version =
      inScope.find(
        (row) => row.schoolId === args.schoolId && row.status === "published",
      ) ?? null;

    if (!version) {
      return { available: false as const, reason: "No published timetable for this academic scope." };
    }

    const ps = await ctx.db.get(version.periodStructureId);
    const entries = await ctx.db
      .query("timetableAssignments")
      .withIndex("by_timetable", (q) => q.eq("timetableVersionId", version._id))
      .collect();

    const weekdaySet = new Set(ps?.workingDays ?? []);
    const periodsById = new Map<number, { number: number; label: string; startMinutes: number; endMinutes: number }>();
    if (ps) {
      for (const period of ps.periods) {
        periodsById.set(period.number, period);
      }
    }

    const periodSlots = entries
      .filter((entry) => weekdaySet.has(entry.yearWeekday))
      .map((entry) => {
        const period = periodsById.get(entry.periodNumber) ?? {
          number: entry.periodNumber,
          label: `Period ${entry.periodNumber}`,
          startMinutes: 0,
          endMinutes: 0,
        };
        const startMinutes = period.startMinutes;
        return {
          day: entry.yearWeekday,
          periodNumber: entry.periodNumber ?? undefined,
          label: period.label,
          startMinutes,
          endMinutes: startMinutes + entry.sessionMinutes,
          facultyMembershipId: entry.facultyMembershipId,
          subjectId: entry.subjectId,
          resourceId: entry.resourceId,
        };
      });

    return {
      available: true as const,
      versionId: version._id,
      classId: version.classId,
      sectionId: version.sectionId,
      periodStructureId: version.periodStructureId,
      publishedAt: version.publishedAt,
      periodSlots,
    };
  },
});
