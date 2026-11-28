/**
 * Phase 7 — attendance.
 *
 * School-day attendance is recorded per section per date against real active
 * enrollments. Every query and mutation runs through `schoolContext`, verifies
 * the school owns every referenced record, and audits state changes.
 *
 * Teachers holding `attendance.entry` (without `attendance.manage`) may only
 * read and write sections they actually cover — class-teacher sections and
 * active faculty assignments — so guessing another section's id never exposes
 * unrelated students.
 *
 * Period-wise attendance is gated on a genuinely published timetable; when the
 * Phase 6 timetable has not been published, `periodWiseAvailable` is false and
 * the UI must show an honest unavailable state instead of fabricating periods.
 */

import { v } from "convex/values";
import { Doc, Id } from "./_generated/dataModel";
import { MutationCtx, QueryCtx, mutation, query } from "./_generated/server";
import { appError, appFieldErrors } from "./lib/errors";
import {
  assertTenantWritable,
  auditSchool,
  oneOf,
  optionalText,
  paginate,
  schoolContext,
  SchoolContext,
} from "./lib/school";

type DbCtx = QueryCtx | MutationCtx;

const ATTENDANCE_STATUSES = ["present", "absent", "late", "leave"] as const;
type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[number];

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Validates a local calendar date in YYYY-MM-DD form. */
function dateString(value: string, label: string): string {
  if (!DATE_RE.test(value)) {
    throw appError("VALIDATION", `${label} must be formatted as YYYY-MM-DD.`);
  }
  const [y, m, d] = value.split("-").map(Number);
  const parsed = new Date(Date.UTC(y, m - 1, d));
  if (
    parsed.getUTCFullYear() !== y ||
    parsed.getUTCMonth() !== m - 1 ||
    parsed.getUTCDate() !== d
  ) {
    throw appError("VALIDATION", `${label} is not a real calendar date.`);
  }
  if (y < 2000 || y > 2200) {
    throw appError("VALIDATION", `${label} is outside the supported range.`);
  }
  return value;
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

interface AttendanceSettings {
  allowLate: boolean;
  allowLeave: boolean;
  requireCorrectionReason: boolean;
}

const DEFAULT_SETTINGS: AttendanceSettings = {
  allowLate: true,
  allowLeave: true,
  requireCorrectionReason: true,
};

async function settingsOf(
  ctx: DbCtx,
  schoolId: Id<"schools">,
): Promise<AttendanceSettings> {
  const row = await ctx.db
    .query("attendanceSettings")
    .withIndex("by_school", (q) => q.eq("schoolId", schoolId))
    .unique();
  return row
    ? {
        allowLate: row.allowLate,
        allowLeave: row.allowLeave,
        requireCorrectionReason: row.requireCorrectionReason,
      }
    : DEFAULT_SETTINGS;
}

/**
 * The signed-in user's membership for this school, used for assignment-based
 * scoping. Falls back to the first matched membership for organization-wide
 * administrators.
 */
function membershipIdFor(
  context: SchoolContext,
  schoolId: Id<"schools">,
): Id<"memberships"> | null {
  const matched = context.access.matched;
  if (matched.length === 0) return null;
  const exact = matched.find((entry) => entry.membership.schoolId === schoolId);
  return (exact ?? matched[0]).membership._id;
}

/**
 * Sections an entry-only teacher may touch: sections where they are the class
 * teacher plus active subject assignments for the current academic year (a
 * subject assignment without a section covers the whole class).
 */
async function coveredSectionsOf(
  ctx: DbCtx,
  school: Doc<"schools">,
  membershipId: Id<"memberships">,
  year: Doc<"academicYears"> | null,
): Promise<Set<Id<"sections">>> {
  const covered = new Set<Id<"sections">>();
  const sections = await ctx.db
    .query("sections")
    .withIndex("by_school", (q) => q.eq("schoolId", school._id))
    .collect();
  for (const section of sections) {
    if (section.status !== "active") continue;
    if (section.classTeacherMembershipId === membershipId) {
      covered.add(section._id);
    }
  }
  const assignments = await ctx.db
    .query("facultyAssignments")
    .withIndex("by_school_faculty", (q) =>
      q.eq("schoolId", school._id).eq("facultyMembershipId", membershipId),
    )
    .collect();
  for (const assignment of assignments) {
    if (assignment.status !== "active") continue;
    if (year && assignment.academicYearId !== year._id) continue;
    if (assignment.sectionId) {
      covered.add(assignment.sectionId);
      continue;
    }
    for (const section of sections) {
      if (
        section.status === "active" &&
        section.classId === assignment.classId
      ) {
        covered.add(section._id);
      }
    }
  }
  return covered;
}

async function activeYearOf(
  ctx: DbCtx,
  schoolId: Id<"schools">,
): Promise<Doc<"academicYears"> | null> {
  const years = await ctx.db
    .query("academicYears")
    .withIndex("by_school", (q) => q.eq("schoolId", schoolId))
    .collect();
  return (
    years.find((year) => year.isActive) ??
    [...years].sort((a, b) => b.startDate - a.startDate)[0] ??
    null
  );
}

async function requireSectionInSchool(
  ctx: DbCtx,
  school: Doc<"schools">,
  sectionId: Id<"sections">,
): Promise<Doc<"sections">> {
  const section = await ctx.db.get(sectionId);
  if (!section || section.schoolId !== school._id) {
    throw appError("NOT_FOUND", "That section is not available.");
  }
  return section;
}

/**
 * A user with entry but not manage may only touch covered sections. Pure
 * readers and managers are unrestricted within the school.
 */
function assertSectionEditable(
  context: SchoolContext,
  covered: Set<Id<"sections">> | null,
  sectionId: Id<"sections">,
): void {
  const canManage = context.permissions.has("attendance.manage");
  const canEnter = context.permissions.has("attendance.entry");
  if (canManage) return;
  if (!canEnter || !covered || !covered.has(sectionId)) {
    throw appError(
      "FORBIDDEN",
      "You can only record attendance for sections you are assigned to.",
    );
  }
}

async function sessionFor(
  ctx: DbCtx,
  schoolId: Id<"schools">,
  sectionId: Id<"sections">,
  date: string,
): Promise<Doc<"attendanceSessions"> | null> {
  const rows = await ctx.db
    .query("attendanceSessions")
    .withIndex("by_section_date", (q) =>
      q.eq("sectionId", sectionId).eq("date", date),
    )
    .collect();
  return rows.find((row) => row.schoolId === schoolId) ?? null;
}

/** Active enrollments in the section eligible on the given date. */
async function rosterOf(
  ctx: DbCtx,
  school: Doc<"schools">,
  section: Doc<"sections">,
  date: string,
): Promise<Doc<"enrollments">[]> {
  const rows = await ctx.db
    .query("enrollments")
    .withIndex("by_section", (q) => q.eq("sectionId", section._id))
    .collect();
  const eligible = rows.filter(
    (row) =>
      row.schoolId === school._id &&
      row.status === "active" &&
      // enrollmentDate is a timestamp; compare calendar days against the
      // requested YYYY-MM-DD date so a student enrolled that same day counts.
      new Date(row.enrollmentDate).toISOString().slice(0, 10) <= date,
  );
  const students = await ctx.db
    .query("students")
    .withIndex("by_school", (q) => q.eq("schoolId", school._id))
    .collect();
  const byId = new Map(students.map((entry) => [entry._id, entry]));
  return eligible
    .filter((row) => {
      const student = byId.get(row.studentId);
      return Boolean(student && student.status === "active");
    })
    .sort((a, b) => {
      const left = byId.get(a.studentId);
      const right = byId.get(b.studentId);
      return `${left?.firstName ?? ""}${left?.lastName ?? ""}`.localeCompare(
        `${right?.firstName ?? ""}${right?.lastName ?? ""}`,
      );
    });
}

/* -------------------------------------------------------------------------- */
/* Dashboard and settings                                                      */
/* -------------------------------------------------------------------------- */

export const attendanceDashboard = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "attendance.read",
    );
    const school = context.school;
    const today = todayIso();

    const sessions = await ctx.db
      .query("attendanceSessions")
      .withIndex("by_school_date", (q) =>
        q.eq("schoolId", school._id).eq("date", today),
      )
      .collect();
    const records = await ctx.db
      .query("attendanceRecords")
      .withIndex("by_school_date", (q) =>
        q.eq("schoolId", school._id).eq("date", today),
      )
      .collect();

    const byStatus = (status: AttendanceStatus) =>
      records.filter((row) => row.status === status).length;

    // Seven-day presence trend from real recorded rows only.
    const dates: string[] = [];
    for (let i = 6; i >= 0; i -= 1) {
      dates.push(
        new Date(Date.now() - i * 24 * 60 * 60 * 1000)
          .toISOString()
          .slice(0, 10),
      );
    }
    const trend = [];
    for (const date of dates) {
      const rows = await ctx.db
        .query("attendanceRecords")
        .withIndex("by_school_date", (q) =>
          q.eq("schoolId", school._id).eq("date", date),
        )
        .collect();
      trend.push({
        date,
        present: rows.filter(
          (row) => row.status === "present" || row.status === "late",
        ).length,
        absent: rows.filter((row) => row.status === "absent").length,
        recorded: rows.length,
      });
    }

    const publishedVersions = await ctx.db
      .query("timetableVersions")
      .withIndex("by_school_status", (q) =>
        q.eq("schoolId", school._id).eq("status", "published"),
      )
      .collect();

    const sections = await ctx.db
      .query("sections")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();

    return {
      today,
      sectionsActive: sections.filter((row) => row.status === "active").length,
      sessionsToday: sessions.length,
      sessionsFinalizedToday: sessions.filter(
        (row) => row.status === "finalized",
      ).length,
      recordsToday: records.length,
      presentToday: byStatus("present"),
      absentToday: byStatus("absent"),
      lateToday: byStatus("late"),
      leaveToday: byStatus("leave"),
      trend,
      periodWiseAvailable: publishedVersions.length > 0,
      periodWiseNotice:
        publishedVersions.length > 0
          ? null
          : "Period-wise attendance needs a published timetable. Once a timetable version is published for this school, period-wise attendance becomes available. Until then, only school-day attendance is available.",
      can: {
        entry: context.permissions.has("attendance.entry"),
        manage: context.permissions.has("attendance.manage"),
        report: context.permissions.has("attendance.report"),
      },
    };
  },
});

export const attendanceSettingsQuery = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "attendance.read",
    );
    const settings = await settingsOf(ctx, context.school._id);
    return {
      settings,
      canManage: context.permissions.has("attendance.manage"),
    };
  },
});

export const updateAttendanceSettings = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    allowLate: v.boolean(),
    allowLeave: v.boolean(),
    requireCorrectionReason: v.boolean(),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "attendance.manage",
    );
    assertTenantWritable(context.organization, context.school);
    const now = Date.now();
    const existing = await ctx.db
      .query("attendanceSettings")
      .withIndex("by_school", (q) => q.eq("schoolId", context.school._id))
      .unique();
    if (existing) {
      await ctx.db.patch(existing._id, {
        allowLate: args.allowLate,
        allowLeave: args.allowLeave,
        requireCorrectionReason: args.requireCorrectionReason,
        updatedByUserId: context.access.userId,
        updatedAt: now,
      });
    } else {
      await ctx.db.insert("attendanceSettings", {
        organizationId: context.school.organizationId,
        schoolId: context.school._id,
        allowLate: args.allowLate,
        allowLeave: args.allowLeave,
        requireCorrectionReason: args.requireCorrectionReason,
        updatedByUserId: context.access.userId,
        createdAt: now,
        updatedAt: now,
      });
    }
    await auditSchool(ctx, context, {
      action: "attendance.settings_updated",
      resourceType: "attendance_settings",
      resourceId: context.school._id,
      metadata: {
        allowLate: args.allowLate,
        allowLeave: args.allowLeave,
        requireCorrectionReason: args.requireCorrectionReason,
      },
    });
    return { ok: true };
  },
});

/* -------------------------------------------------------------------------- */
/* Rosters, day view, history and reports                                      */
/* -------------------------------------------------------------------------- */

export const attendanceRoster = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    sectionId: v.id("sections"),
    date: v.string(),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "attendance.read",
    );
    const date = dateString(args.date, "Date");
    const school = context.school;
    const section = await requireSectionInSchool(ctx, school, args.sectionId);

    const canManage = context.permissions.has("attendance.manage");
    const canEnter = context.permissions.has("attendance.entry");
    let covered: Set<Id<"sections">> | null = null;
    if (!canManage && canEnter) {
      const membershipId = membershipIdFor(context, school._id);
      const year = await activeYearOf(ctx, school._id);
      covered = membershipId
        ? await coveredSectionsOf(ctx, school, membershipId, year)
        : new Set();
      if (!covered.has(section._id)) {
        throw appError(
          "FORBIDDEN",
          "You can only read attendance for sections you are assigned to.",
        );
      }
    }

    const klass = await ctx.db.get(section.classId);
    const roster = await rosterOf(ctx, school, section, date);
    const students = await ctx.db
      .query("students")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const byId = new Map(students.map((entry) => [entry._id, entry]));

    const rows = await ctx.db
      .query("attendanceRecords")
      .withIndex("by_section_date", (q) =>
        q.eq("schoolId", school._id).eq("sectionId", section._id).eq("date", date),
      )
      .collect();
    const recordByStudent = new Map(
      rows
        .filter((row) => row.periodNumber === undefined)
        .map((row) => [row.studentId, row]),
    );

    const session = await sessionFor(ctx, school._id, section._id, date);
    const settings = await settingsOf(ctx, school._id);
    const finalized = session?.status === "finalized";
    // Finalized days stay editable only for managers (a correction needs a
    // reason, enforced by saveAttendance); open days are editable by managers
    // and by teachers covering the section.
    const editable =
      date <= todayIso() &&
      (canManage ||
        (canEnter && !finalized && Boolean(covered?.has(section._id))));

    return {
      date,
      section: {
        id: section._id,
        name: section.name,
        classId: section.classId,
        className: klass?.name ?? "Unknown class",
        academicYearId: section.academicYearId,
      },
      sessionStatus: session?.status ?? "none",
      submittedAt: session?.submittedAt ?? null,
      finalizedAt: session?.finalizedAt ?? null,
      settings,
      editable,
      canManage,
      students: roster.map((enrollment) => {
        const student = byId.get(enrollment.studentId);
        const record = recordByStudent.get(enrollment.studentId);
        return {
          studentId: enrollment.studentId,
          enrollmentId: enrollment._id,
          name: student
            ? `${student.firstName} ${student.lastName}`
            : "Unknown student",
          admissionNumber: student?.admissionNumber ?? "—",
          status: record?.status ?? null,
          notes: record?.notes ?? null,
          recordedAt: record?.recordedAt ?? null,
        };
      }),
    };
  },
});

export const attendanceDay = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    date: v.string(),
    classId: v.optional(v.id("classes")),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "attendance.read",
    );
    const date = dateString(args.date, "Date");
    const school = context.school;

    const canManage = context.permissions.has("attendance.manage");
    const canEnter = context.permissions.has("attendance.entry");
    let visible: Set<Id<"sections">> | null = null;
    if (!canManage && canEnter) {
      const membershipId = membershipIdFor(context, school._id);
      const year = await activeYearOf(ctx, school._id);
      visible = membershipId
        ? await coveredSectionsOf(ctx, school, membershipId, year)
        : new Set();
    }

    const sections = await ctx.db
      .query("sections")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const classes = await ctx.db
      .query("classes")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const classNames = new Map(classes.map((entry) => [entry._id, entry.name]));

    const records = await ctx.db
      .query("attendanceRecords")
      .withIndex("by_school_date", (q) =>
        q.eq("schoolId", school._id).eq("date", date),
      )
      .collect();
    const sessions = await ctx.db
      .query("attendanceSessions")
      .withIndex("by_school_date", (q) =>
        q.eq("schoolId", school._id).eq("date", date),
      )
      .collect();
    const sessionBySection = new Map(
      sessions.map((entry) => [entry.sectionId, entry]),
    );

    const rows = [];
    for (const section of sections) {
      if (section.status !== "active") continue;
      if (args.classId && section.classId !== args.classId) continue;
      if (visible && !visible.has(section._id)) continue;
      const sectionRecords = records.filter(
        (row) => row.sectionId === section._id,
      );
      const session = sessionBySection.get(section._id);
      rows.push({
        sectionId: section._id,
        sectionName: section.name,
        classId: section.classId,
        className: classNames.get(section.classId) ?? "Unknown class",
        sessionStatus: session?.status ?? "none",
        recordedCount: sectionRecords.length,
        presentCount: sectionRecords.filter(
          (row) => row.status === "present" || row.status === "late",
        ).length,
        absentCount: sectionRecords.filter((row) => row.status === "absent")
          .length,
      });
    }
    rows.sort(
      (a, b) =>
        a.className.localeCompare(b.className) ||
        a.sectionName.localeCompare(b.sectionName),
    );
    return {
      date,
      sections: rows,
      classes: classes
        .filter((entry) => entry.status === "active")
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((entry) => ({ id: entry._id, name: entry.name })),
    };
  },
});

export const attendanceHistory = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    studentId: v.optional(v.id("students")),
    sectionId: v.optional(v.id("sections")),
    status: v.optional(v.string()),
    from: v.optional(v.string()),
    to: v.optional(v.string()),
    page: v.optional(v.number()),
    pageSize: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "attendance.read",
    );
    const school = context.school;
    const from = args.from ? dateString(args.from, "From date") : null;
    const to = args.to ? dateString(args.to, "To date") : null;
    if (from && to && from > to) {
      throw appError("VALIDATION", "From date must be on or before To date.");
    }

    const records = await ctx.db
      .query("attendanceRecords")
      .withIndex(args.studentId ? "by_student" : "by_school", (q) =>
        args.studentId
          ? q.eq("studentId", args.studentId)
          : q.eq("schoolId", school._id),
      )
      .collect();
    const scoped = records.filter(
      (row) =>
        row.schoolId === school._id &&
        (!args.sectionId || row.sectionId === args.sectionId) &&
        (!args.status || args.status === "all" || row.status === args.status) &&
        (!from || row.date >= from) &&
        (!to || row.date <= to),
    );
    scoped.sort((a, b) => b.date.localeCompare(a.date) || b.updatedAt - a.updatedAt);

    const students = await ctx.db
      .query("students")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const studentNames = new Map(
      students.map((entry) => [
        entry._id,
        {
          name: `${entry.firstName} ${entry.lastName}`,
          admissionNumber: entry.admissionNumber,
        },
      ]),
    );
    const sections = await ctx.db
      .query("sections")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const sectionNames = new Map(
      sections.map((entry) => [entry._id, entry.name]),
    );

    const page = paginate(scoped, args.page ?? 1, args.pageSize ?? 25);
    return {
      ...page,
      items: page.items.map((row) => ({
        id: row._id,
        studentId: row.studentId,
        studentName:
          studentNames.get(row.studentId)?.name ?? "Unknown student",
        admissionNumber:
          studentNames.get(row.studentId)?.admissionNumber ?? "—",
        sectionId: row.sectionId,
        sectionName: sectionNames.get(row.sectionId) ?? "Unknown section",
        date: row.date,
        status: row.status,
        notes: row.notes ?? null,
        correctionReason: row.correctionReason ?? null,
        updatedAt: row.updatedAt,
      })),
    };
  },
});

export const attendanceReport = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    classId: v.optional(v.id("classes")),
    sectionId: v.optional(v.id("sections")),
    studentId: v.optional(v.id("students")),
    from: v.string(),
    to: v.string(),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "attendance.report",
    );
    const from = dateString(args.from, "From date");
    const to = dateString(args.to, "To date");
    if (from > to) {
      throw appError("VALIDATION", "From date must be on or before To date.");
    }
    const school = context.school;

    const records = await ctx.db
      .query("attendanceRecords")
      .withIndex(args.studentId ? "by_student" : "by_school", (q) =>
        args.studentId
          ? q.eq("studentId", args.studentId)
          : q.eq("schoolId", school._id),
      )
      .collect();
    const scoped = records.filter(
      (row) =>
        row.schoolId === school._id &&
        row.date >= from &&
        row.date <= to &&
        (!args.classId || row.classId === args.classId) &&
        (!args.sectionId || row.sectionId === args.sectionId) &&
        (!args.studentId || row.studentId === args.studentId),
    );

    // One bucket per student; the denominator is the number of distinct days
    // with at least one recorded session for that student in the range.
    const byStudent = new Map<
      Id<"students">,
      {
        present: number;
        absent: number;
        late: number;
        leave: number;
        days: Set<string>;
      }
    >();
    for (const row of scoped) {
      let bucket = byStudent.get(row.studentId);
      if (!bucket) {
        bucket = { present: 0, absent: 0, late: 0, leave: 0, days: new Set() };
        byStudent.set(row.studentId, bucket);
      }
      bucket[row.status] += 1;
      bucket.days.add(row.date);
    }

    const students = await ctx.db
      .query("students")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const studentNames = new Map(
      students.map((entry) => [
        entry._id,
        {
          name: `${entry.firstName} ${entry.lastName}`,
          admissionNumber: entry.admissionNumber,
        },
      ]),
    );
    const sections = await ctx.db
      .query("sections")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const sectionNames = new Map(
      sections.map((entry) => [entry._id, entry.name]),
    );
    // Derive each student's section from the recorded rows themselves — the
    // denominator already comes from these rows, so no enrollment scan runs.
    const sectionByStudent = new Map<Id<"students">, Id<"sections">>();
    for (const row of scoped) {
      if (row.sectionId && !sectionByStudent.has(row.studentId)) {
        sectionByStudent.set(row.studentId, row.sectionId);
      }
    }

    const rows = [...byStudent.entries()].map(([studentId, bucket]) => {
      const totalDays = bucket.days.size;
      const attended = bucket.present + bucket.late;
      return {
        studentId,
        studentName:
          studentNames.get(studentId)?.name ?? "Unknown student",
        admissionNumber:
          studentNames.get(studentId)?.admissionNumber ?? "—",
        sectionName: (() => {
          const sectionId = sectionByStudent.get(studentId);
          return sectionId ? (sectionNames.get(sectionId) ?? "—") : "—";
        })(),
        totalDays,
        presentDays: bucket.present,
        absentDays: bucket.absent,
        lateDays: bucket.late,
        leaveDays: bucket.leave,
        /** Basis points over explicit recorded days (10000 = 100%). */
        attendanceBp:
          totalDays === 0 ? 0 : Math.round((attended / totalDays) * 10000),
      };
    });
    rows.sort((a, b) => a.studentName.localeCompare(b.studentName));
    const truncated = rows.length > 2000;

    return {
      from,
      to,
      rows: rows.slice(0, 2000),
      truncated,
      totals: {
        students: rows.length,
        recordedEntries: scoped.length,
      },
    };
  },
});

/* -------------------------------------------------------------------------- */
/* Entry, corrections and finalization                                         */
/* -------------------------------------------------------------------------- */

export const saveAttendance = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    sectionId: v.id("sections"),
    date: v.string(),
    correctionReason: v.optional(v.string()),
    marks: v.array(
      v.object({
        studentId: v.id("students"),
        status: v.string(),
        notes: v.optional(v.string()),
      }),
    ),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "attendance.entry",
    );
    assertTenantWritable(context.organization, context.school);
    const date = dateString(args.date, "Date");
    if (date > todayIso()) {
      throw appError("VALIDATION", "Attendance cannot be recorded for a future date.");
    }
    const school = context.school;
    const section = await requireSectionInSchool(ctx, school, args.sectionId);
    if (section.status !== "active") {
      throw appError("CONFLICT", "Attendance can only be recorded for active sections.");
    }

    const canManage = context.permissions.has("attendance.manage");
    const canEnter = context.permissions.has("attendance.entry");
    let covered: Set<Id<"sections">> | null = null;
    if (!canManage && canEnter) {
      const membershipId = membershipIdFor(context, school._id);
      const year = await activeYearOf(ctx, school._id);
      covered = membershipId
        ? await coveredSectionsOf(ctx, school, membershipId, year)
        : new Set();
    }
    assertSectionEditable(context, covered, section._id);

    const settings = await settingsOf(ctx, school._id);
    const session = await sessionFor(ctx, school._id, section._id, date);
    const wasFinalized = session?.status === "finalized";
    const correctionReason = optionalText(
      args.correctionReason ?? "",
      "Correction reason",
      300,
    );
    if (wasFinalized && !canManage) {
      throw appError(
        "FORBIDDEN",
        "Attendance for this day is finalized. Only a manager can correct it.",
      );
    }
    if (wasFinalized && settings.requireCorrectionReason) {
      if (!correctionReason || correctionReason.length < 5) {
        appFieldErrors({
          correctionReason:
            "Corrections to finalized attendance need a reason (at least 5 characters).",
        });
      }
    }

    if (args.marks.length === 0) {
      appFieldErrors({ marks: "Add at least one student before saving." });
    }
    const seen = new Set<string>();
    for (const mark of args.marks) {
      const status = oneOf(mark.status, ATTENDANCE_STATUSES, "Status");
      if (status === "late" && !settings.allowLate) {
        appFieldErrors({
          status: "Late attendance is disabled in this school's settings.",
        });
      }
      if (status === "leave" && !settings.allowLeave) {
        appFieldErrors({
          status: "Authorized leave is disabled in this school's settings.",
        });
      }
      if (seen.has(mark.studentId)) {
        appFieldErrors({
          marks: "The same student appears more than once in this submission.",
        });
      }
      seen.add(mark.studentId);
    }

    // Every student must hold an active enrollment in this section today.
    const roster = await rosterOf(ctx, school, section, date);
    const enrollmentByStudent = new Map(
      roster.map((entry) => [entry.studentId, entry]),
    );
    for (const mark of args.marks) {
      if (!enrollmentByStudent.has(mark.studentId)) {
        appFieldErrors({
          marks:
            "One of the selected students is not enrolled in this section on that date.",
        });
      }
    }

    const existingRows = await ctx.db
      .query("attendanceRecords")
      .withIndex("by_section_date", (q) =>
        q.eq("schoolId", school._id).eq("sectionId", section._id).eq("date", date),
      )
      .collect();
    const existingByStudent = new Map(
      existingRows
        .filter((row) => row.periodNumber === undefined)
        .map((row) => [row.studentId, row]),
    );

    const now = Date.now();
    const counts: Record<string, number> = {};
    for (const mark of args.marks) {
      const status = oneOf(mark.status, ATTENDANCE_STATUSES, "Status");
      const notes = optionalText(mark.notes ?? "", "Notes", 300);
      const enrollment = enrollmentByStudent.get(mark.studentId);
      if (!enrollment) continue;
      const current = existingByStudent.get(mark.studentId);
      if (current) {
        await ctx.db.patch(current._id, {
          status,
          notes: notes || undefined,
          ...(wasFinalized && correctionReason
            ? { correctionReason }
            : {}),
          recordedByUserId: context.access.userId,
          updatedAt: now,
        });
      } else {
        await ctx.db.insert("attendanceRecords", {
          organizationId: school.organizationId,
          schoolId: school._id,
          academicYearId: section.academicYearId,
          classId: section.classId,
          sectionId: section._id,
          studentId: mark.studentId,
          enrollmentId: enrollment._id,
          date,
          status,
          notes: notes || undefined,
          ...(wasFinalized && correctionReason
            ? { correctionReason }
            : {}),
          recordedByUserId: context.access.userId,
          recordedAt: now,
          updatedAt: now,
        });
      }
      counts[status] = (counts[status] ?? 0) + 1;
    }

    let sessionId = session?._id;
    if (session) {
      await ctx.db.patch(session._id, {
        submittedAt: now,
        submittedByUserId: context.access.userId,
        updatedAt: now,
      });
    } else {
      sessionId = await ctx.db.insert("attendanceSessions", {
        organizationId: school.organizationId,
        schoolId: school._id,
        academicYearId: section.academicYearId,
        classId: section.classId,
        sectionId: section._id,
        date,
        status: "open",
        submittedAt: now,
        submittedByUserId: context.access.userId,
        createdAt: now,
        updatedAt: now,
      });
    }

    await auditSchool(ctx, context, {
      action: wasFinalized
        ? "attendance.corrected"
        : "attendance.submitted",
      resourceType: "attendance_session",
      resourceId: sessionId,
      metadata: {
        sectionId: section._id,
        date,
        saved: args.marks.length,
        counts,
        ...(correctionReason ? { correctionReason } : {}),
      },
    });
    return { sessionId, saved: args.marks.length };
  },
});

export const finalizeAttendance = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    sectionId: v.id("sections"),
    date: v.string(),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "attendance.manage",
    );
    assertTenantWritable(context.organization, context.school);
    const date = dateString(args.date, "Date");
    const school = context.school;
    const section = await requireSectionInSchool(ctx, school, args.sectionId);
    const session = await sessionFor(ctx, school._id, section._id, date);
    if (!session) {
      throw appError(
        "CONFLICT",
        "No attendance has been submitted for this section on that date.",
      );
    }
    if (session.status === "finalized") {
      throw appError("CONFLICT", "Attendance for this day is already finalized.");
    }
    const records = await ctx.db
      .query("attendanceRecords")
      .withIndex("by_section_date", (q) =>
        q.eq("schoolId", school._id).eq("sectionId", section._id).eq("date", date),
      )
      .collect();
    if (records.length === 0) {
      throw appError(
        "CONFLICT",
        "No attendance records exist for this section on that date.",
      );
    }
    const now = Date.now();
    await ctx.db.patch(session._id, {
      status: "finalized",
      finalizedAt: now,
      finalizedByUserId: context.access.userId,
      updatedAt: now,
    });
    await auditSchool(ctx, context, {
      action: "attendance.finalized",
      resourceType: "attendance_session",
      resourceId: session._id,
      metadata: { sectionId: section._id, date, records: records.length },
    });
    return { ok: true };
  },
});

export const reopenAttendance = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    sectionId: v.id("sections"),
    date: v.string(),
    reason: v.string(),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "attendance.manage",
    );
    assertTenantWritable(context.organization, context.school);
    const date = dateString(args.date, "Date");
    const reason = optionalText(args.reason, "Reason", 300);
    if (!reason || reason.length < 5) {
      appFieldErrors({
        reason: "Reopening finalized attendance needs a reason (at least 5 characters).",
      });
    }
    const school = context.school;
    const section = await requireSectionInSchool(ctx, school, args.sectionId);
    const session = await sessionFor(ctx, school._id, section._id, date);
    if (!session) {
      throw appError("NOT_FOUND", "That attendance session is not available.");
    }
    if (session.status !== "finalized") {
      throw appError("CONFLICT", "Attendance for this day is not finalized.");
    }
    const now = Date.now();
    await ctx.db.patch(session._id, {
      status: "open",
      finalizedAt: undefined,
      finalizedByUserId: undefined,
      updatedAt: now,
    });
    await auditSchool(ctx, context, {
      action: "attendance.reopened",
      resourceType: "attendance_session",
      resourceId: session._id,
      metadata: { sectionId: section._id, date, reason },
    });
    return { ok: true };
  },
});
