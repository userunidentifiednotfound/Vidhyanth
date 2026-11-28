import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import schema from "../src/convex/schema";
import { api } from "../src/convex/_generated/api";
import { Id } from "../src/convex/_generated/dataModel";

const modules = import.meta.glob([
  "../src/convex/**/*.ts",
  "../src/convex/**/*.js",
]);

type Tester = ReturnType<typeof convexTest>;
type Identity = ReturnType<Tester["withIdentity"]>;

const DAY_MS = 24 * 60 * 60 * 1000;
const YEAR_START = Date.UTC(2026, 3, 1);
const YEAR_END = Date.UTC(2027, 2, 31);

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function tomorrowIso(): string {
  return new Date(Date.now() + DAY_MS).toISOString().slice(0, 10);
}

interface Tenant {
  organizationId: Id<"organizations">;
  schoolId: Id<"schools">;
  branchId: Id<"branches">;
}

interface Base {
  t: Tester;
  ownerId: Id<"users">;
  owner: Identity;
  tenant: Tenant;
  yearId: Id<"academicYears">;
  classId: Id<"classes">;
  sectionId: Id<"sections">;
  studentAId: Id<"students">;
  studentBId: Id<"students">;
}

async function makeUser(t: Tester, email: string, name = "Phase 7 Person") {
  return await t.run(async (ctx) =>
    ctx.db.insert("users", {
      name,
      email,
      status: "active",
      emailVerificationTime: Date.now(),
      updatedAt: Date.now(),
    }),
  );
}

async function provision(t: Tester, ownerId: Id<"users">, label = "Alpha") {
  const owner = t.withIdentity({ subject: ownerId });
  return await owner.mutation(api.organizations.createOrganization, {
    organizationName: `${label} Education Trust`,
    schoolName: `${label} Public School`,
    branchName: "Main Campus",
  });
}

async function addSchoolMembership(
  t: Tester,
  input: {
    userId: Id<"users">;
    organizationId: Id<"organizations">;
    schoolId: Id<"schools">;
    roleKey: string;
  },
) {
  return await t.run(async (ctx) => {
    const now = Date.now();
    const membershipId = await ctx.db.insert("memberships", {
      userId: input.userId,
      scope: "school",
      organizationId: input.organizationId,
      schoolId: input.schoolId,
      status: "active",
      createdAt: now,
      updatedAt: now,
    });
    const role = await ctx.db
      .query("roles")
      .withIndex("by_key", (q) => q.eq("key", input.roleKey))
      .unique();
    if (!role) throw new Error(`missing role ${input.roleKey}`);
    await ctx.db.insert("membershipRoles", {
      membershipId,
      roleId: role._id,
      roleKey: input.roleKey,
      organizationId: input.organizationId,
      schoolId: input.schoolId,
      assignedAt: now,
    });
    return membershipId;
  });
}

async function setupBase(
  t: Tester = convexTest(schema, modules),
  label = "Alpha",
): Promise<Base> {
  const ownerId = await makeUser(
    t,
    `owner-${label.toLowerCase()}@phase7.test`,
    `${label} Owner`,
  );
  const tenant = await provision(t, ownerId, label);
  const owner = t.withIdentity({ subject: ownerId });

  const year = await owner.mutation(api.academics.createAcademicYear, {
    organizationId: tenant.organizationId,
    schoolId: tenant.schoolId,
    name: "2026–2027",
    startDate: YEAR_START,
    endDate: YEAR_END,
  });
  await owner.mutation(api.academics.activateAcademicYear, {
    organizationId: tenant.organizationId,
    schoolId: tenant.schoolId,
    academicYearId: year.academicYearId,
  });
  const cls = await owner.mutation(api.academics.createClass, {
    organizationId: tenant.organizationId,
    schoolId: tenant.schoolId,
    academicYearId: year.academicYearId,
    branchId: tenant.branchId,
    name: "Grade 5",
    code: "G5",
    displayOrder: 5,
  });
  const section = await owner.mutation(api.academics.createSection, {
    organizationId: tenant.organizationId,
    schoolId: tenant.schoolId,
    classId: cls.classId,
    name: "A",
    capacity: 40,
    classTeacherMembershipId: null,
  });

  const studentIds: Id<"students">[] = [];
  for (const [first, last] of [
    ["Aarav", "Sharma"],
    ["Isha", "Patel"],
  ]) {
    const student = await owner.mutation(api.students.registerStudent, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      firstName: first,
      lastName: last,
      dateOfBirth: Date.UTC(2016, 5, 14),
      guardians: [
        {
          fullName: `${first} Guardian`,
          relationship: "Mother",
          phone: "+91 98765 43210",
          email: `${first.toLowerCase()}.guardian@phase7.test`,
          isPrimary: true,
          isEmergency: true,
          isAuthorizedPickup: true,
        },
      ],
      clientRequestId: `p7-${first}-${Math.random()}`,
    });
    studentIds.push(student.studentId);
    await owner.mutation(api.enrollments.createEnrollment, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      studentId: student.studentId,
      academicYearId: year.academicYearId,
      classId: cls.classId,
      sectionId: section.sectionId,
      enrollmentType: "new",
    });
  }

  return {
    t,
    ownerId,
    owner,
    tenant,
    yearId: year.academicYearId,
    classId: cls.classId,
    sectionId: section.sectionId,
    studentAId: studentIds[0],
    studentBId: studentIds[1],
  };
}

/* -------------------------------------------------------------------------- */
/* Attendance                                                                  */
/* -------------------------------------------------------------------------- */

describe("attendance", () => {
  it("loads the enrolled roster, saves idempotently and reports with explicit denominators", async () => {
    const base = await setupBase();
    const { owner, tenant, sectionId, studentAId, studentBId } = base;
    const date = todayIso();

    const roster = await owner.query(api.attendance.attendanceRoster, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      sectionId,
      date,
    });
    expect(roster.students).toHaveLength(2);
    expect(roster.sessionStatus).toBe("none");
    expect(roster.students.every((row) => row.status === null)).toBe(true);

    const first = await owner.mutation(api.attendance.saveAttendance, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      sectionId,
      date,
      marks: [
        { studentId: studentAId, status: "present" },
        { studentId: studentBId, status: "absent" },
      ],
    });
    expect(first.saved).toBe(2);

    // Saving again updates the same rows instead of duplicating them.
    await owner.mutation(api.attendance.saveAttendance, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      sectionId,
      date,
      marks: [
        { studentId: studentAId, status: "late" },
        { studentId: studentBId, status: "absent" },
      ],
    });
    const records = await base.t.run(async (ctx) =>
      ctx.db
        .query("attendanceRecords")
        .withIndex("by_section_date", (q) =>
          q.eq("schoolId", tenant.schoolId).eq("sectionId", sectionId).eq("date", date),
        )
        .collect(),
    );
    expect(records).toHaveLength(2);

    const after = await owner.query(api.attendance.attendanceRoster, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      sectionId,
      date,
    });
    expect(after.sessionStatus).toBe("open");
    const byStudent = new Map(after.students.map((row) => [row.studentId, row.status]));
    expect(byStudent.get(studentAId)).toBe("late");
    expect(byStudent.get(studentBId)).toBe("absent");

    // One recorded day: the denominator is the number of recorded days, not a
    // guessed number of school days.
    const report = await owner.query(api.attendance.attendanceReport, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      sectionId,
      from: date,
      to: date,
    });
    expect(report.rows).toHaveLength(2);
    expect(report.totals.recordedEntries).toBe(2);
    const aarav = report.rows.find((row) => row.studentId === studentAId)!;
    expect(aarav.totalDays).toBe(1);
    expect(aarav.lateDays).toBe(1);
    expect(aarav.attendanceBp).toBe(10000); // late counts as attended
    const isha = report.rows.find((row) => row.studentId === studentBId)!;
    expect(isha.absentDays).toBe(1);
    expect(isha.attendanceBp).toBe(0);
  });

  it("rejects invalid dates, future dates, duplicates and unenrolled students", async () => {
    const base = await setupBase();
    const { owner, tenant, sectionId, studentAId, studentBId } = base;

    await expect(
      owner.mutation(api.attendance.saveAttendance, {
        organizationId: tenant.organizationId,
        schoolId: tenant.schoolId,
        sectionId,
        date: "2026-02-30",
        marks: [{ studentId: studentAId, status: "present" }],
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    await expect(
      owner.mutation(api.attendance.saveAttendance, {
        organizationId: tenant.organizationId,
        schoolId: tenant.schoolId,
        sectionId,
        date: tomorrowIso(),
        marks: [{ studentId: studentAId, status: "present" }],
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    await expect(
      owner.mutation(api.attendance.saveAttendance, {
        organizationId: tenant.organizationId,
        schoolId: tenant.schoolId,
        sectionId,
        date: todayIso(),
        marks: [
          { studentId: studentAId, status: "present" },
          { studentId: studentAId, status: "absent" },
        ],
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    // A student with no enrollment in this section is not eligible.
    const stranger = await owner.mutation(api.students.registerStudent, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      firstName: "Noah",
      lastName: "Doe",
      dateOfBirth: Date.UTC(2016, 1, 1),
      guardians: [
        {
          fullName: "Dana Doe",
          relationship: "Father",
          phone: "+91 98765 43211",
          email: "dana.doe@phase7.test",
          isPrimary: true,
          isEmergency: true,
          isAuthorizedPickup: true,
        },
      ],
      clientRequestId: `p7-stranger-${Math.random()}`,
    });
    await expect(
      owner.mutation(api.attendance.saveAttendance, {
        organizationId: tenant.organizationId,
        schoolId: tenant.schoolId,
        sectionId,
        date: todayIso(),
        marks: [
          { studentId: studentAId, status: "present" },
          { studentId: stranger.studentId, status: "present" },
        ],
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    // Empty submissions are rejected too.
    await expect(
      owner.mutation(api.attendance.saveAttendance, {
        organizationId: tenant.organizationId,
        schoolId: tenant.schoolId,
        sectionId,
        date: todayIso(),
        marks: [],
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    // Sanity: a valid submission still works afterwards.
    const ok = await owner.mutation(api.attendance.saveAttendance, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      sectionId,
      date: todayIso(),
      marks: [
        { studentId: studentAId, status: "present" },
        { studentId: studentBId, status: "present" },
      ],
    });
    expect(ok.saved).toBe(2);
  });

  it("finalizes, requires a correction reason and reopens with a reason", async () => {
    const base = await setupBase();
    const { owner, tenant, sectionId, studentAId, studentBId } = base;
    const date = todayIso();

    // Nothing to finalize before the first submission.
    await expect(
      owner.mutation(api.attendance.finalizeAttendance, {
        organizationId: tenant.organizationId,
        schoolId: tenant.schoolId,
        sectionId,
        date,
      }),
    ).rejects.toMatchObject({ data: { code: "CONFLICT" } });

    await owner.mutation(api.attendance.saveAttendance, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      sectionId,
      date,
      marks: [
        { studentId: studentAId, status: "present" },
        { studentId: studentBId, status: "present" },
      ],
    });
    await owner.mutation(api.attendance.finalizeAttendance, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      sectionId,
      date,
    });
    await expect(
      owner.mutation(api.attendance.finalizeAttendance, {
        organizationId: tenant.organizationId,
        schoolId: tenant.schoolId,
        sectionId,
        date,
      }),
    ).rejects.toMatchObject({ data: { code: "CONFLICT" } });

    // Corrections on a finalized day need a reason.
    await expect(
      owner.mutation(api.attendance.saveAttendance, {
        organizationId: tenant.organizationId,
        schoolId: tenant.schoolId,
        sectionId,
        date,
        marks: [{ studentId: studentAId, status: "absent" }],
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    await owner.mutation(api.attendance.saveAttendance, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      sectionId,
      date,
      correctionReason: "Student left early, recorded as absent.",
      marks: [{ studentId: studentAId, status: "absent" }],
    });
    const roster = await owner.query(api.attendance.attendanceRoster, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      sectionId,
      date,
    });
    expect(roster.sessionStatus).toBe("finalized");
    const corrected = roster.students.find((row) => row.studentId === studentAId);
    expect(corrected?.status).toBe("absent");

    // Reopening requires a meaningful reason and cannot run twice.
    await expect(
      owner.mutation(api.attendance.reopenAttendance, {
        organizationId: tenant.organizationId,
        schoolId: tenant.schoolId,
        sectionId,
        date,
        reason: "no",
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    await owner.mutation(api.attendance.reopenAttendance, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      sectionId,
      date,
      reason: "Guardian requested a correction.",
    });
    const reopened = await owner.query(api.attendance.attendanceRoster, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      sectionId,
      date,
    });
    expect(reopened.sessionStatus).toBe("open");
    await expect(
      owner.mutation(api.attendance.reopenAttendance, {
        organizationId: tenant.organizationId,
        schoolId: tenant.schoolId,
        sectionId,
        date,
        reason: "Trying to reopen an open day",
      }),
    ).rejects.toMatchObject({ data: { code: "CONFLICT" } });

    // The correction was audited.
    const audit = await owner.query(api.school.auditLogs, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      page: 1,
      limit: 100,
    });
    const actions = audit.items.map((entry) => entry.action);
    expect(actions).toContain("attendance.submitted");
    expect(actions).toContain("attendance.finalized");
    expect(actions).toContain("attendance.corrected");
    expect(actions).toContain("attendance.reopened");
  });

  it("scopes entry-only teachers to their sections and blocks readers without entry permission", async () => {
    const base = await setupBase();
    const { t, tenant, sectionId, studentAId } = base;

    const teacherId = await makeUser(t, "teacher@phase7.test", "Tina Teacher");
    const teacherMembershipId = await addSchoolMembership(t, {
      userId: teacherId,
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      roleKey: "teacher",
    });
    const teacher = t.withIdentity({ subject: teacherId });

    // Without a class-teacher or faculty assignment the section is invisible.
    await expect(
      teacher.query(api.attendance.attendanceRoster, {
        organizationId: tenant.organizationId,
        schoolId: tenant.schoolId,
        sectionId,
        date: todayIso(),
      }),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });
    await expect(
      teacher.mutation(api.attendance.saveAttendance, {
        organizationId: tenant.organizationId,
        schoolId: tenant.schoolId,
        sectionId,
        date: todayIso(),
        marks: [{ studentId: studentAId, status: "present" }],
      }),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });

    // Once named class teacher, the same teacher can read and enter.
    await t.run(async (ctx) =>
      ctx.db.patch(sectionId, { classTeacherMembershipId: teacherMembershipId }),
    );
    const roster = await teacher.query(api.attendance.attendanceRoster, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      sectionId,
      date: todayIso(),
    });
    expect(roster.students).toHaveLength(2);
    expect(roster.editable).toBe(true);
    await teacher.mutation(api.attendance.saveAttendance, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      sectionId,
      date: todayIso(),
      marks: [{ studentId: studentAId, status: "present" }],
    });

    // Teachers still cannot finalize or reopen (no attendance.manage).
    await expect(
      teacher.mutation(api.attendance.finalizeAttendance, {
        organizationId: tenant.organizationId,
        schoolId: tenant.schoolId,
        sectionId,
        date: todayIso(),
      }),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });

    // A read-only auditor may read the report but never record attendance.
    const auditorId = await makeUser(t, "auditor@phase7.test", "Arun Auditor");
    await addSchoolMembership(t, {
      userId: auditorId,
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      roleKey: "auditor",
    });
    const auditor = t.withIdentity({ subject: auditorId });
    const report = await auditor.query(api.attendance.attendanceReport, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      from: todayIso(),
      to: todayIso(),
    });
    expect(report.totals.recordedEntries).toBeGreaterThan(0);
    await expect(
      auditor.mutation(api.attendance.saveAttendance, {
        organizationId: tenant.organizationId,
        schoolId: tenant.schoolId,
        sectionId,
        date: todayIso(),
        marks: [{ studentId: studentAId, status: "absent" }],
      }),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });

    // A parent has no attendance permission at all.
    const parentId = await makeUser(t, "parent@phase7.test", "Priya Parent");
    await addSchoolMembership(t, {
      userId: parentId,
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      roleKey: "parent",
    });
    const parent = t.withIdentity({ subject: parentId });
    await expect(
      parent.query(api.attendance.attendanceRoster, {
        organizationId: tenant.organizationId,
        schoolId: tenant.schoolId,
        sectionId,
        date: todayIso(),
      }),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });
  });

  it("rejects unauthenticated and cross-school attendance access", async () => {
    const t = convexTest(schema, modules);
    const alpha = await setupBase(t, "Alpha");
    const beta = await setupBase(t, "Beta");
    const date = todayIso();

    await expect(
      t.query(api.attendance.attendanceRoster, {
        organizationId: alpha.tenant.organizationId,
        schoolId: alpha.tenant.schoolId,
        sectionId: alpha.sectionId,
        date,
      }),
    ).rejects.toMatchObject({ data: { code: "UNAUTHENTICATED" } });

    // Beta's owner has no membership in Alpha's school.
    await expect(
      beta.owner.query(api.attendance.attendanceRoster, {
        organizationId: alpha.tenant.organizationId,
        schoolId: alpha.tenant.schoolId,
        sectionId: alpha.sectionId,
        date,
      }),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });

    // Even inside their own tenant, Alpha's section id is unknown.
    await expect(
      beta.owner.mutation(api.attendance.saveAttendance, {
        organizationId: beta.tenant.organizationId,
        schoolId: beta.tenant.schoolId,
        sectionId: alpha.sectionId,
        date,
        marks: [{ studentId: alpha.studentAId, status: "present" }],
      }),
    ).rejects.toMatchObject({ data: { code: "NOT_FOUND" } });
  });
});

/* -------------------------------------------------------------------------- */
/* Library                                                                     */
/* -------------------------------------------------------------------------- */

describe("library", () => {
  async function makeBook(
    base: Base,
    overrides: Record<string, unknown> = {},
  ) {
    return await base.owner.mutation(api.library.createLibraryBook, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      title: "The Hound of the Baskervilles",
      materialType: "book",
      authors: "Arthur Conan Doyle",
      publisher: "Grosset & Dunlap",
      ...overrides,
    });
  }

  async function copyIdsOf(base: Base, bookId: Id<"libraryBooks">) {
    return await base.t.run(async (ctx) => {
      const rows = await ctx.db
        .query("libraryCopies")
        .withIndex("by_book", (q) => q.eq("bookId", bookId))
        .collect();
      return rows.map((row) => row._id);
    });
  }

  it("keeps the catalogue separate from physical copies with unique accessions", async () => {
    const base = await setupBase();
    const created = await makeBook(base, { initialCopies: 2 });
    expect(created.copiesCreated).toBe(2);

    const detail = await base.owner.query(api.library.libraryBook, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      bookId: created.bookId,
    });
    expect(detail.copies).toHaveLength(2);
    const accessions = detail.copies.map((row) => row.accessionNumber);
    expect(new Set(accessions).size).toBe(2);

    // A duplicate accession number is rejected — accession numbers are unique.
    await expect(
      base.owner.mutation(api.library.addLibraryCopy, {
        organizationId: base.tenant.organizationId,
        schoolId: base.tenant.schoolId,
        bookId: created.bookId,
        accessionNumber: "ACC-00001",
        condition: "good",
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    // Adding a copy does not create a second catalogue entry.
    await base.owner.mutation(api.library.addLibraryCopy, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      bookId: created.bookId,
      accessionNumber: "ACC-90001",
      condition: "good",
      source: "Donation",
    });
    const books = await base.owner.query(api.library.libraryBooks, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      search: "Baskervilles",
    });
    expect(books.total).toBe(1);
    expect(books.items[0].totalCopies).toBe(3);
  });

  it("issues, renews and returns loans with limits, blocking double issues", async () => {
    const base = await setupBase();
    const book = await makeBook(base, { initialCopies: 2 });
    const copies = await copyIdsOf(base, book.bookId);
    expect(copies).toHaveLength(2);

    const args = {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
    };

    // Borrowing limit is configurable; set it to one active loan.
    await base.owner.mutation(api.library.updateLibrarySettings, {
      ...args,
      loanDays: 14,
      maxLoans: 1,
      maxRenewals: 1,
      finePerDayMinor: 250,
    });

    const loan = await base.owner.mutation(api.library.issueLoan, {
      ...args,
      copyId: copies[0],
      borrowerKind: "student",
      borrowerStudentId: base.studentAId,
    });
    expect(loan.dueAt).toBeGreaterThan(Date.now());

    // The same copy can never be issued twice.
    await expect(
      base.owner.mutation(api.library.issueLoan, {
        ...args,
        copyId: copies[0],
        borrowerKind: "student",
        borrowerStudentId: base.studentBId,
      }),
    ).rejects.toMatchObject({ data: { code: "CONFLICT" } });

    // The configured borrowing limit is enforced.
    await expect(
      base.owner.mutation(api.library.issueLoan, {
        ...args,
        copyId: copies[1],
        borrowerKind: "student",
        borrowerStudentId: base.studentAId,
      }),
    ).rejects.toMatchObject({ data: { code: "CONFLICT" } });

    // Renewals respect the configured renewal limit.
    await base.owner.mutation(api.library.updateLibrarySettings, {
      ...args,
      loanDays: 14,
      maxLoans: 3,
      maxRenewals: 1,
      finePerDayMinor: 250,
    });
    const renewed = await base.owner.mutation(api.library.renewLoan, {
      ...args,
      loanId: loan.loanId,
    });
    expect(renewed.renewedCount).toBe(1);
    await expect(
      base.owner.mutation(api.library.renewLoan, { ...args, loanId: loan.loanId }),
    ).rejects.toMatchObject({ data: { code: "CONFLICT" } });

    // An overdue loan cannot be renewed.
    await base.t.run(async (ctx) =>
      ctx.db.patch(loan.loanId, { dueAt: Date.now() - 3 * DAY_MS }),
    );
    await expect(
      base.owner.mutation(api.library.renewLoan, { ...args, loanId: loan.loanId }),
    ).rejects.toMatchObject({ data: { code: "CONFLICT" } });

    // Returning an overdue item records the fine in the library's own ledger.
    const returned = await base.owner.mutation(api.library.returnLoan, {
      ...args,
      loanId: loan.loanId,
      returnCondition: "fair",
    });
    expect(returned.daysOverdue).toBeGreaterThanOrEqual(3);
    expect(returned.fineAmountMinor).toBe(returned.daysOverdue * 250);

    // Returning the same loan again is rejected.
    await expect(
      base.owner.mutation(api.library.returnLoan, { ...args, loanId: loan.loanId }),
    ).rejects.toMatchObject({ data: { code: "CONFLICT" } });

    // The copy is available again, with the new condition recorded.
    const copyAfter = await base.t.run(async (ctx) => ctx.db.get(copies[0]));
    expect(copyAfter?.status).toBe("available");
    expect(copyAfter?.condition).toBe("fair");

    // Inventory history was recorded for issue, return and condition change.
    const events = await base.t.run(async (ctx) =>
      ctx.db
        .query("libraryInventoryEvents")
        .withIndex("by_school", (q) => q.eq("schoolId", base.tenant.schoolId))
        .collect(),
    );
    const types = events.map((row) => row.type);
    expect(types).toContain("acquired");
    expect(types).toContain("issued");
    expect(types).toContain("returned");
    expect(types).toContain("condition_changed");
  });

  it("resolves fines in the library ledger without touching school invoices", async () => {
    const base = await setupBase();
    const book = await makeBook(base, { initialCopies: 1 });
    const copies = await copyIdsOf(base, book.bookId);
    const args = {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
    };

    // Enable a daily fine; the library ledger is separate from finance.
    await base.owner.mutation(api.library.updateLibrarySettings, {
      ...args,
      loanDays: 14,
      maxLoans: 3,
      maxRenewals: 1,
      finePerDayMinor: 250,
    });

    const loan = await base.owner.mutation(api.library.issueLoan, {
      ...args,
      copyId: copies[0],
      borrowerKind: "student",
      borrowerStudentId: base.studentBId,
    });
    await base.t.run(async (ctx) =>
      ctx.db.patch(loan.loanId, { dueAt: Date.now() - 2 * DAY_MS }),
    );
    const returned = await base.owner.mutation(api.library.returnLoan, {
      ...args,
      loanId: loan.loanId,
    });
    expect(returned.fineAmountMinor).toBeGreaterThan(0);

    const fines = await base.owner.query(api.library.libraryFines, {
      ...args,
      status: "open",
    });
    expect(fines.total).toBe(1);
    expect(fines.items[0].amountMinor).toBe(returned.fineAmountMinor);

    const waived = await base.owner.mutation(api.library.resolveLibraryFine, {
      ...args,
      fineId: fines.items[0].id,
      action: "waived",
      note: "First-time borrower.",
    });
    expect(waived.status).toBe("waived");
    await expect(
      base.owner.mutation(api.library.resolveLibraryFine, {
        ...args,
        fineId: fines.items[0].id,
        action: "settled",
      }),
    ).rejects.toMatchObject({ data: { code: "CONFLICT" } });

    // The library ledger is separate from finance: no invoice or payment was
    // created by issuing, returning or fining.
    const financeRows = await base.t.run(async (ctx) => {
      const invoices = await ctx.db.query("invoices").collect();
      const payments = await ctx.db.query("payments").collect();
      return { invoices: invoices.length, payments: payments.length };
    });
    expect(financeRows.invoices).toBe(0);
    expect(financeRows.payments).toBe(0);
  });

  it("denies unauthorized users and cross-tenant catalogue access", async () => {
    const t = convexTest(schema, modules);
    const alpha = await setupBase(t, "Alpha");
    const beta = await setupBase(t, "Beta");
    const book = await makeBook(alpha, { initialCopies: 1 });
    const args = {
      organizationId: alpha.tenant.organizationId,
      schoolId: alpha.tenant.schoolId,
    };

    // Teachers, parents and students have no library permissions by default.
    const teacherId = await makeUser(t, "lib-teacher@phase7.test", "Teacher");
    await addSchoolMembership(t, {
      userId: teacherId,
      organizationId: alpha.tenant.organizationId,
      schoolId: alpha.tenant.schoolId,
      roleKey: "teacher",
    });
    const teacher = t.withIdentity({ subject: teacherId });
    await expect(teacher.query(api.library.libraryDashboard, args)).rejects.toMatchObject(
      { data: { code: "FORBIDDEN" } },
    );
    await expect(
      teacher.mutation(api.library.createLibraryBook, {
        ...args,
        title: "Sneaky",
        materialType: "book",
      }),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });

    // An auditor may read but never circulate or manage.
    const auditorId = await makeUser(t, "lib-auditor@phase7.test", "Auditor");
    await addSchoolMembership(t, {
      userId: auditorId,
      organizationId: alpha.tenant.organizationId,
      schoolId: alpha.tenant.schoolId,
      roleKey: "auditor",
    });
    const auditor = t.withIdentity({ subject: auditorId });
    const dashboard = await auditor.query(api.library.libraryDashboard, args);
    expect(dashboard.can.manage).toBe(false);
    const copies = await copyIdsOf(alpha, book.bookId);
    await expect(
      auditor.mutation(api.library.issueLoan, {
        ...args,
        copyId: copies[0],
        borrowerKind: "student",
        borrowerStudentId: alpha.studentAId,
      }),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });

    // Unauthenticated access is rejected outright.
    await expect(t.query(api.library.libraryBooks, args)).rejects.toMatchObject({
      data: { code: "UNAUTHENTICATED" },
    });

    // Another tenant cannot read or touch this school's catalogue.
    await expect(
      beta.owner.query(api.library.libraryBook, {
        organizationId: beta.tenant.organizationId,
        schoolId: beta.tenant.schoolId,
        bookId: book.bookId,
      }),
    ).rejects.toMatchObject({ data: { code: "NOT_FOUND" } });
    await expect(
      beta.owner.mutation(api.library.issueLoan, {
        organizationId: beta.tenant.organizationId,
        schoolId: beta.tenant.schoolId,
        copyId: copies[0],
        borrowerKind: "student",
        borrowerStudentId: alpha.studentAId,
      }),
    ).rejects.toMatchObject({ data: { code: "NOT_FOUND" } });
    await expect(beta.owner.query(api.library.libraryBooks, args)).rejects.toMatchObject(
      { data: { code: "FORBIDDEN" } },
    );
  });
});

/* -------------------------------------------------------------------------- */
/* Transport                                                                   */
/* -------------------------------------------------------------------------- */

describe("transport", () => {
  async function makeRoute(
    base: Base,
    overrides: Record<string, unknown> = {},
  ) {
    return await base.owner.mutation(api.transport.createTransportRoute, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      name: "North Loop",
      ...overrides,
    });
  }

  async function makeStop(
    base: Base,
    routeId: Id<"transportRoutes">,
    overrides: Record<string, unknown> = {},
  ) {
    return await base.owner.mutation(api.transport.createTransportStop, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      routeId,
      name: "Main Gate",
      sequence: 1,
      ...overrides,
    });
  }

  async function makeVehicle(
    base: Base,
    registrationNumber: string,
    capacity = 30,
  ) {
    return await base.owner.mutation(api.transport.createTransportVehicle, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      registrationNumber,
      vehicleType: "bus",
      capacity,
    });
  }

  it("creates routes and stops with ordered, unique sequences", async () => {
    const base = await setupBase();
    const args = {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
    };
    const route = await makeRoute(base, { capacity: 40, code: "R1" });

    await makeStop(base, route.routeId, { sequence: 1, name: "Gate" });
    await expect(
      makeStop(base, route.routeId, { sequence: 1, name: "Church Road" }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });
    await makeStop(base, route.routeId, {
      sequence: 2,
      name: "Church Road",
      pickupTimeMinutes: 450,
      dropTimeMinutes: 990,
    });

    const detail = await base.owner.query(api.transport.transportRouteDetail, {
      ...args,
      routeId: route.routeId,
    });
    expect(detail.stops.map((stop) => stop.sequence)).toEqual([1, 2]);
    expect(detail.route.capacity).toBe(40);

    // A stop cannot be attached to a route in another school.
    const beta = await setupBase(base.t, "Beta");
    const betaRoute = await makeRoute(beta, {});
    await expect(
      beta.owner.mutation(api.transport.createTransportStop, {
        organizationId: beta.tenant.organizationId,
        schoolId: beta.tenant.schoolId,
        routeId: route.routeId,
        name: "Intruder",
        sequence: 1,
      }),
    ).rejects.toMatchObject({ data: { code: "NOT_FOUND" } });
    expect(betaRoute.routeId).toBeTruthy();
  });

  it("assigns vehicles and personnel without conflicts", async () => {
    const base = await setupBase();
    const args = {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
    };
    const routeOne = await makeRoute(base, { name: "Route One" });
    const routeTwo = await makeRoute(base, { name: "Route Two" });
    const vehicleOne = await makeVehicle(base, "KA-01-AA-1111");
    const vehicleTwo = await makeVehicle(base, "KA-01-AA-2222");

    const driverId = await makeUser(base.t, "driver@phase7.test", "Dev Driver");
    const driverMembershipId = await addSchoolMembership(base.t, {
      userId: driverId,
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      roleKey: "teacher",
    });

    await base.owner.mutation(api.transport.assignTransportVehicle, {
      ...args,
      routeId: routeOne.routeId,
      vehicleId: vehicleOne.vehicleId,
      driverMembershipId,
    });

    // One active vehicle per route.
    await expect(
      base.owner.mutation(api.transport.assignTransportVehicle, {
        ...args,
        routeId: routeOne.routeId,
        vehicleId: vehicleTwo.vehicleId,
      }),
    ).rejects.toMatchObject({ data: { code: "CONFLICT" } });

    // One active route per vehicle.
    await expect(
      base.owner.mutation(api.transport.assignTransportVehicle, {
        ...args,
        routeId: routeTwo.routeId,
        vehicleId: vehicleOne.vehicleId,
      }),
    ).rejects.toMatchObject({ data: { code: "CONFLICT" } });

    await base.owner.mutation(api.transport.assignTransportVehicle, {
      ...args,
      routeId: routeTwo.routeId,
      vehicleId: vehicleTwo.vehicleId,
    });

    // The same driver cannot serve two routes at once: a third route with a
    // free vehicle still conflicts because the driver rides route one.
    const routeThree = await makeRoute(base, { name: "Route Three" });
    const vehicleThree = await makeVehicle(base, "KA-01-AA-3333");
    await expect(
      base.owner.mutation(api.transport.assignTransportVehicle, {
        ...args,
        routeId: routeThree.routeId,
        vehicleId: vehicleThree.vehicleId,
        driverMembershipId,
      }),
    ).rejects.toMatchObject({ data: { code: "CONFLICT" } });

    // Vehicles in maintenance cannot be assigned to routes.
    await base.owner.mutation(api.transport.setTransportVehicleStatus, {
      ...args,
      vehicleId: vehicleThree.vehicleId,
      status: "maintenance",
    });
    await expect(
      base.owner.mutation(api.transport.assignTransportVehicle, {
        ...args,
        routeId: routeThree.routeId,
        vehicleId: vehicleThree.vehicleId,
      }),
    ).rejects.toMatchObject({ data: { code: "CONFLICT" } });
  });

  it("assigns students within capacity, blocks duplicates and archives safely", async () => {
    const base = await setupBase();
    const args = {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
    };
    const routeOne = await makeRoute(base, { name: "Route One", capacity: 1 });
    const routeTwo = await makeRoute(base, { name: "Route Two", capacity: 5 });
    const stopOne = await makeStop(base, routeOne.routeId, { name: "Gate" });
    const stopTwo = await makeStop(base, routeTwo.routeId, {
      sequence: 1,
      name: "Lake Road",
    });

    const assignment = await base.owner.mutation(api.transport.assignTransportStudent, {
      ...args,
      studentId: base.studentAId,
      routeId: routeOne.routeId,
      stopId: stopOne.stopId,
      direction: "both",
    });
    expect(assignment.assignmentId).toBeTruthy();

    // Route capacity (1 seat) blocks the next student.
    await expect(
      base.owner.mutation(api.transport.assignTransportStudent, {
        ...args,
        studentId: base.studentBId,
        routeId: routeOne.routeId,
        stopId: stopOne.stopId,
        direction: "pickup",
      }),
    ).rejects.toMatchObject({ data: { code: "CONFLICT" } });

    // A student cannot hold overlapping directions on two routes.
    await expect(
      base.owner.mutation(api.transport.assignTransportStudent, {
        ...args,
        studentId: base.studentAId,
        routeId: routeTwo.routeId,
        stopId: stopTwo.stopId,
        direction: "pickup",
      }),
    ).rejects.toMatchObject({ data: { code: "CONFLICT" } });

    // The stop must belong to the chosen route.
    await expect(
      base.owner.mutation(api.transport.assignTransportStudent, {
        ...args,
        studentId: base.studentBId,
        routeId: routeTwo.routeId,
        stopId: stopOne.stopId,
        direction: "pickup",
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    // Ending the assignment frees the seat and allows a new placement.
    await base.owner.mutation(api.transport.endTransportStudentAssignment, {
      ...args,
      assignmentId: assignment.assignmentId,
      reason: "Family moved away.",
    });
    await base.owner.mutation(api.transport.assignTransportStudent, {
      ...args,
      studentId: base.studentAId,
      routeId: routeTwo.routeId,
      stopId: stopTwo.stopId,
      direction: "both",
    });
    await base.owner.mutation(api.transport.assignTransportStudent, {
      ...args,
      studentId: base.studentBId,
      routeId: routeOne.routeId,
      stopId: stopOne.stopId,
      direction: "pickup",
    });

    // History is preserved: the ended assignment stays in the database.
    const ended = await base.t.run(async (ctx) =>
      ctx.db.get(assignment.assignmentId),
    );
    expect(ended?.status).toBe("ended");

    // Archiving is blocked while students or vehicles are attached.
    await expect(
      base.owner.mutation(api.transport.setTransportRouteStatus, {
        ...args,
        routeId: routeOne.routeId,
        status: "archived",
      }),
    ).rejects.toMatchObject({ data: { code: "CONFLICT" } });
    await base.owner.mutation(api.transport.endTransportStudentAssignment, {
      ...args,
      assignmentId: (await currentAssignment(base, routeOne.routeId, base.studentBId)),
    });
    await base.owner.mutation(api.transport.setTransportRouteStatus, {
      ...args,
      routeId: routeOne.routeId,
      status: "archived",
    });
    const detail = await base.owner.query(api.transport.transportRouteDetail, {
      ...args,
      routeId: routeOne.routeId,
    });
    expect(detail.route.status).toBe("archived");

    // Reports reflect the real, configured capacity.
    const reports = await base.owner.query(api.transport.transportReports, args);
    const utilization = reports.routeUtilization.find(
      (row) => row.routeId === routeTwo.routeId,
    );
    expect(utilization).toBeTruthy();
    expect(utilization!.assigned).toBe(1);
    expect(utilization!.capacity).toBe(5);
    expect(utilization!.utilizationBp).toBe(2000); // 1 of 5 seats
    expect(reports.totals.activeAssignments).toBe(1);
    expect(reports.totals.endedAssignments).toBeGreaterThanOrEqual(1);
  });

  it("records, finalizes and reopens trip attendance from the real roster", async () => {
    const base = await setupBase();
    const args = {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
    };
    const routeOne = await makeRoute(base, { name: "Route One", capacity: 5 });
    const routeTwo = await makeRoute(base, { name: "Route Two", capacity: 5 });
    const stopOne = await makeStop(base, routeOne.routeId, { name: "Gate" });
    const stopTwo = await makeStop(base, routeTwo.routeId, {
      sequence: 1,
      name: "Lake Road",
    });
    const assignOne = await base.owner.mutation(api.transport.assignTransportStudent, {
      ...args,
      studentId: base.studentBId,
      routeId: routeOne.routeId,
      stopId: stopOne.stopId,
      direction: "both",
    });
    const assignTwo = await base.owner.mutation(api.transport.assignTransportStudent, {
      ...args,
      studentId: base.studentAId,
      routeId: routeTwo.routeId,
      stopId: stopTwo.stopId,
      direction: "both",
    });

    const date = todayIso();
    const trip = await base.owner.query(api.transport.transportTrip, {
      ...args,
      routeId: routeTwo.routeId,
      date,
      direction: "pickup",
    });
    expect(trip.students).toHaveLength(1);
    expect(trip.sessionStatus).toBe("none");
    expect(trip.editable).toBe(true);

    // Future trips cannot be recorded.
    await expect(
      base.owner.mutation(api.transport.saveTripAttendance, {
        ...args,
        routeId: routeTwo.routeId,
        date: tomorrowIso(),
        direction: "pickup",
        marks: [{ assignmentId: assignTwo.assignmentId, status: "present" }],
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    // Marks must belong to this route's eligible roster.
    await expect(
      base.owner.mutation(api.transport.saveTripAttendance, {
        ...args,
        routeId: routeTwo.routeId,
        date,
        direction: "pickup",
        marks: [{ assignmentId: assignOne.assignmentId, status: "present" }],
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    await base.owner.mutation(api.transport.saveTripAttendance, {
      ...args,
      routeId: routeTwo.routeId,
      date,
      direction: "pickup",
      marks: [
        { assignmentId: assignTwo.assignmentId, status: "late", notes: "Traffic" },
      ],
    });
    // Re-saving updates the same row instead of duplicating it.
    await base.owner.mutation(api.transport.saveTripAttendance, {
      ...args,
      routeId: routeTwo.routeId,
      date,
      direction: "pickup",
      marks: [{ assignmentId: assignTwo.assignmentId, status: "present" }],
    });
    const rows = await base.t.run(async (ctx) => {
      const trips = await ctx.db
        .query("transportTrips")
        .withIndex("by_school", (q) => q.eq("schoolId", base.tenant.schoolId))
        .collect();
      const records = await ctx.db.query("transportTripAttendance").collect();
      return { trips: trips.length, records: records.length };
    });
    expect(rows.trips).toBe(1);
    expect(rows.records).toBe(1);

    // Finalizing locks the trip.
    await base.owner.mutation(api.transport.finalizeTrip, {
      ...args,
      routeId: routeTwo.routeId,
      date,
      direction: "pickup",
    });
    const finalized = await base.owner.query(api.transport.transportTrip, {
      ...args,
      routeId: routeTwo.routeId,
      date,
      direction: "pickup",
    });
    expect(finalized.sessionStatus).toBe("finalized");
    expect(finalized.editable).toBe(false);
    await expect(
      base.owner.mutation(api.transport.saveTripAttendance, {
        ...args,
        routeId: routeTwo.routeId,
        date,
        direction: "pickup",
        marks: [{ assignmentId: assignTwo.assignmentId, status: "absent" }],
      }),
    ).rejects.toMatchObject({ data: { code: "CONFLICT" } });
    await expect(
      base.owner.mutation(api.transport.finalizeTrip, {
        ...args,
        routeId: routeTwo.routeId,
        date,
        direction: "pickup",
      }),
    ).rejects.toMatchObject({ data: { code: "CONFLICT" } });

    // Reopening requires a reason.
    await expect(
      base.owner.mutation(api.transport.reopenTrip, {
        ...args,
        routeId: routeTwo.routeId,
        date,
        direction: "pickup",
        reason: "no",
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });
    await base.owner.mutation(api.transport.reopenTrip, {
      ...args,
      routeId: routeTwo.routeId,
      date,
      direction: "pickup",
      reason: "Late bus list corrected by coordinator.",
    });
    await base.owner.mutation(api.transport.saveTripAttendance, {
      ...args,
      routeId: routeTwo.routeId,
      date,
      direction: "pickup",
      marks: [{ assignmentId: assignTwo.assignmentId, status: "absent" }],
    });

    // Trip history shows the recorded trip.
    const history = await base.owner.query(api.transport.transportTripHistory, args);
    expect(history.total).toBe(1);
    expect(history.items[0].recordedCount).toBe(1);
    expect(history.items[0].routeId).toBe(routeTwo.routeId);
  });

  it("enforces permissions and tenant isolation", async () => {
    const t = convexTest(schema, modules);
    const alpha = await setupBase(t, "Alpha");
    const beta = await setupBase(t, "Beta");
    const route = await makeRoute(alpha, { name: "Alpha Loop" });
    const alphaArgs = {
      organizationId: alpha.tenant.organizationId,
      schoolId: alpha.tenant.schoolId,
    };

    await expect(t.query(api.transport.transportRoutes, alphaArgs)).rejects.toMatchObject(
      { data: { code: "UNAUTHENTICATED" } },
    );

    // Teachers have no transport permissions by default.
    const teacherId = await makeUser(t, "tr-teacher@phase7.test", "Teacher");
    await addSchoolMembership(t, {
      userId: teacherId,
      organizationId: alpha.tenant.organizationId,
      schoolId: alpha.tenant.schoolId,
      roleKey: "teacher",
    });
    const teacher = t.withIdentity({ subject: teacherId });
    await expect(teacher.query(api.transport.transportRoutes, alphaArgs)).rejects.toMatchObject(
      { data: { code: "FORBIDDEN" } },
    );

    // An auditor can read but not manage.
    const auditorId = await makeUser(t, "tr-auditor@phase7.test", "Auditor");
    await addSchoolMembership(t, {
      userId: auditorId,
      organizationId: alpha.tenant.organizationId,
      schoolId: alpha.tenant.schoolId,
      roleKey: "auditor",
    });
    const auditor = t.withIdentity({ subject: auditorId });
    const routes = await auditor.query(api.transport.transportRoutes, alphaArgs);
    expect(routes.items.length).toBeGreaterThan(0);
    expect(routes.can.manage).toBe(false);
    await expect(
      auditor.mutation(api.transport.createTransportRoute, {
        ...alphaArgs,
        name: "Auditor Route",
      }),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });

    // Another tenant cannot read this school's routes.
    await expect(beta.owner.query(api.transport.transportRoutes, alphaArgs)).rejects.toMatchObject(
      { data: { code: "FORBIDDEN" } },
    );
    await expect(
      beta.owner.query(api.transport.transportRouteDetail, {
        organizationId: beta.tenant.organizationId,
        schoolId: beta.tenant.schoolId,
        routeId: route.routeId,
      }),
    ).rejects.toMatchObject({ data: { code: "NOT_FOUND" } });
    await expect(
      beta.owner.mutation(api.transport.setTransportRouteStatus, {
        organizationId: beta.tenant.organizationId,
        schoolId: beta.tenant.schoolId,
        routeId: route.routeId,
        status: "archived",
      }),
    ).rejects.toMatchObject({ data: { code: "NOT_FOUND" } });
  });
});

/** The active assignment id of a student on a route, or throws. */
async function currentAssignment(
  base: Base,
  routeId: Id<"transportRoutes">,
  studentId: Id<"students">,
): Promise<Id<"transportStudentAssignments">> {
  const found = await base.t.run(async (ctx) => {
    const rows = await ctx.db
      .query("transportStudentAssignments")
      .withIndex("by_route", (q) => q.eq("routeId", routeId))
      .collect();
    return rows.find(
      (row) => row.studentId === studentId && row.status === "active",
    );
  });
  if (!found) throw new Error("active assignment not found");
  return found._id;
}
