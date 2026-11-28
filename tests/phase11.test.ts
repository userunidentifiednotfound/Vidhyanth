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

const DAY_MS = 24 * 60 * 60 * 1000;
const YEAR_START = Date.UTC(2026, 3, 1);
const YEAR_END = Date.UTC(2027, 2, 31);

interface Tenant {
  organizationId: Id<"organizations">;
  schoolId: Id<"schools">;
  branchId: Id<"branches">;
}

async function makeUser(t: Tester, email: string, name = "Test Person") {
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

/** The provisioning owner already has a membership; only add one if missing. */
async function membershipIdFor(
  t: Tester,
  tenant: Tenant,
  userId: Id<"users">,
  roleKey = "principal",
) {
  const existing = await t.run(async (ctx) => {
    const rows = await ctx.db
      .query("memberships")
      .withIndex("by_school", (q) => q.eq("schoolId", tenant.schoolId))
      .collect();
    return rows.find((row) => row.userId === userId)?._id ?? null;
  });
  if (existing) return existing;
  return await addSchoolMembership(t, {
    userId,
    organizationId: tenant.organizationId,
    schoolId: tenant.schoolId,
    roleKey,
  });
}

interface TimetableBase {
  t: Tester;
  owner: ReturnType<Tester["withIdentity"]>;
  tenant: Tenant;
  yearId: Id<"academicYears">;
  termId: Id<"terms">;
  classId: Id<"classes">;
  sectionId: Id<"sections">;
  subjectId: Id<"subjects">;
  otherSubjectId: Id<"subjects">;
  periodStructureId: Id<"periodStructures">;
  facultyMembershipId: Id<"memberships">;
}

/** Year, term, class, section, subjects, period structure and a faculty member. */
async function timetableFixtures(
  t: Tester,
  owner: ReturnType<Tester["withIdentity"]>,
  tenant: Tenant,
  ownerId: Id<"users">,
) {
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

  const term = await owner.mutation(api.academics.createTerm, {
    organizationId: tenant.organizationId,
    schoolId: tenant.schoolId,
    academicYearId: year.academicYearId,
    name: "Term 1",
    startDate: YEAR_START,
    endDate: Date.UTC(2026, 10, 31),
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

  const subject = await owner.mutation(api.academics.createSubject, {
    organizationId: tenant.organizationId,
    schoolId: tenant.schoolId,
    name: "Mathematics",
    code: "MATH",
    curriculum: "CBSE",
    description: "Numbers",
    classIds: [cls.classId],
  });

  const otherSubject = await owner.mutation(api.academics.createSubject, {
    organizationId: tenant.organizationId,
    schoolId: tenant.schoolId,
    name: "Science",
    code: "SCI",
    curriculum: "CBSE",
    description: "Matter",
    classIds: [cls.classId],
  });

  const facultyMembershipId = await membershipIdFor(t, tenant, ownerId);

  // No mutation creates period structures yet, so the fixture is inserted
  // directly. Two 45-minute periods, Monday to Friday.
  const periodStructureId = await t.run(async (ctx) =>
    ctx.db.insert("periodStructures", {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      name: "Standard day",
      startsOnMonday: true,
      workingDays: [1, 2, 3, 4, 5],
      schoolStartMinutes: 480,
      schoolEndMinutes: 575,
      periods: [
        { number: 1, label: "Period 1", startMinutes: 480, endMinutes: 525 },
        { number: 2, label: "Period 2", startMinutes: 530, endMinutes: 575 },
      ],
      breaks: [],
      status: "active",
      createdAt: Date.now(),
      updatedAt: Date.now(),
    }),
  );

  return {
    yearId: year.academicYearId,
    termId: term.termId,
    classId: cls.classId,
    sectionId: section.sectionId,
    subjectId: subject.subjectId,
    otherSubjectId: otherSubject.subjectId,
    periodStructureId,
    facultyMembershipId,
  };
}

async function setupTimetable(label = "Alpha"): Promise<TimetableBase> {
  const t = convexTest(schema, modules);
  const ownerId = await makeUser(
    t,
    `owner-${label.toLowerCase()}-tt@phase11.test`,
    `${label} Owner`,
  );
  const tenant = await provision(t, ownerId, label);
  const owner = t.withIdentity({ subject: ownerId });
  const fixtures = await timetableFixtures(t, owner, tenant, ownerId);
  return { t, owner, tenant, ...fixtures };
}

function baseArgs(base: TimetableBase) {
  return {
    organizationId: base.tenant.organizationId,
    schoolId: base.tenant.schoolId,
  };
}

/* -------------------------------------------------------------------------- */
/* Timetable validation and publication                                        */
/* -------------------------------------------------------------------------- */

describe("timetable validation and publication", () => {
  it("detects conflicts, publishes a clean draft and exposes the published timetable", async () => {
    const base = await setupTimetable();
    const args = baseArgs(base);

    const draft = await base.owner.mutation(api.timetable.createTimetableVersion, {
      ...args,
      academicYearId: base.yearId,
      termId: base.termId,
      classId: base.classId,
      sectionId: base.sectionId,
      periodStructureId: base.periodStructureId,
    });
    expect(draft.created).toBe(true);

    const first = await base.owner.mutation(api.timetable.saveTimetableEntry, {
      ...args,
      timetableVersionId: draft.timetableVersionId,
      facultyMembershipId: base.facultyMembershipId,
      subjectId: base.subjectId,
      yearWeekday: 1,
      periodNumber: 1,
      sessionMinutes: 45,
    });
    expect(first.updated).toBe(false);

    // Saving the identical lesson again updates it instead of duplicating.
    const repeat = await base.owner.mutation(api.timetable.saveTimetableEntry, {
      ...args,
      timetableVersionId: draft.timetableVersionId,
      facultyMembershipId: base.facultyMembershipId,
      subjectId: base.subjectId,
      yearWeekday: 1,
      periodNumber: 1,
      sessionMinutes: 45,
      notes: "Bring worksheets",
    });
    expect(repeat.updated).toBe(true);

    // A second lesson for the same section and teacher in the same slot clashes.
    await base.owner.mutation(api.timetable.saveTimetableEntry, {
      ...args,
      timetableVersionId: draft.timetableVersionId,
      facultyMembershipId: base.facultyMembershipId,
      subjectId: base.otherSubjectId,
      yearWeekday: 1,
      periodNumber: 1,
      sessionMinutes: 45,
    });

    const conflicted = await base.owner.mutation(api.timetable.validateTimetable, {
      ...args,
      timetableVersionId: draft.timetableVersionId,
    });
    expect(conflicted.valid).toBe(false);
    const types = conflicted.problems.map((problem) => problem.type);
    expect(types).toContain("faculty_overlap");
    expect(types).toContain("section_overlap");

    await expect(
      base.owner.mutation(api.timetable.publishTimetable, {
        ...args,
        timetableVersionId: draft.timetableVersionId,
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    // Remove the clashing lesson and publish for real.
    const entries = await base.t.run(async (ctx) =>
      ctx.db
        .query("timetableAssignments")
        .withIndex("by_timetable", (q) =>
          q.eq("timetableVersionId", draft.timetableVersionId),
        )
        .collect(),
    );
    const clashing = entries.find((entry) => entry.subjectId === base.otherSubjectId);
    expect(clashing).toBeTruthy();
    await base.owner.mutation(api.timetable.removeTimetableEntry, {
      ...args,
      assignmentId: clashing!._id,
    });

    const clean = await base.owner.mutation(api.timetable.validateTimetable, {
      ...args,
      timetableVersionId: draft.timetableVersionId,
    });
    expect(clean.valid).toBe(true);

    const published = await base.owner.mutation(api.timetable.publishTimetable, {
      ...args,
      timetableVersionId: draft.timetableVersionId,
      name: "Term 1 timetable",
    });

    const view = await base.owner.query(api.timetable.publishedTimetable, {
      ...args,
      academicYearId: base.yearId,
      termId: base.termId,
      classId: base.classId,
      sectionId: base.sectionId,
    });
    expect(view).not.toBeNull();
    expect(view!.version.id).toBe(published.publishedVersionId);
    expect(view!.version.status).toBe("published");
    // The lesson rows follow the published version, so it is not an empty shell.
    expect(view!.entries).toHaveLength(1);
    expect(view!.entries[0].subjectId).toBe(base.subjectId);

    const availability = await base.owner.query(
      api.timetable.periodWiseAvailableFor,
      {
        ...args,
        academicYearId: base.yearId,
        termId: base.termId,
        classId: base.classId,
        sectionId: base.sectionId,
      },
    );
    expect(availability.available).toBe(true);
    if (availability.available) {
      expect(availability.periodSlots).toHaveLength(1);
    }

    const audit = await base.owner.query(api.school.auditLogs, {
      ...args,
      search: "timetable.published",
    });
    expect(
      audit.items.some((item) => item.action === "timetable.published"),
    ).toBe(true);

    // Published entries can no longer be edited or deleted.
    const publishedEntry = view!.entries[0];
    await expect(
      base.owner.mutation(api.timetable.removeTimetableEntry, {
        ...args,
        assignmentId: publishedEntry.id as Id<"timetableAssignments">,
      }),
    ).rejects.toMatchObject({ data: { code: "NOT_FOUND" } });
  });

  it("refuses to publish a draft that has no lessons", async () => {
    const base = await setupTimetable("Beta");
    const args = baseArgs(base);

    const draft = await base.owner.mutation(api.timetable.createTimetableVersion, {
      ...args,
      academicYearId: base.yearId,
      termId: base.termId,
      classId: base.classId,
      sectionId: base.sectionId,
      periodStructureId: base.periodStructureId,
    });

    const validation = await base.owner.mutation(api.timetable.validateTimetable, {
      ...args,
      timetableVersionId: draft.timetableVersionId,
    });
    expect(validation.valid).toBe(false);
    expect(validation.problems.map((p) => p.type)).toContain("no_entries");

    await expect(
      base.owner.mutation(api.timetable.publishTimetable, {
        ...args,
        timetableVersionId: draft.timetableVersionId,
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });
  });

  it("archives the previous published version and records it in history", async () => {
    const base = await setupTimetable("Gamma");
    const args = baseArgs(base);

    const saveDraft = async () => {
      const draft = await base.owner.mutation(api.timetable.createTimetableVersion, {
        ...args,
        academicYearId: base.yearId,
        termId: base.termId,
        classId: base.classId,
        sectionId: base.sectionId,
        periodStructureId: base.periodStructureId,
      });
      await base.owner.mutation(api.timetable.saveTimetableEntry, {
        ...args,
        timetableVersionId: draft.timetableVersionId,
        facultyMembershipId: base.facultyMembershipId,
        subjectId: base.subjectId,
        yearWeekday: 2,
        periodNumber: 1,
        sessionMinutes: 45,
      });
      return draft.timetableVersionId;
    };

    const firstDraft = await saveDraft();
    const firstPublish = await base.owner.mutation(api.timetable.publishTimetable, {
      ...args,
      timetableVersionId: firstDraft,
    });

    const secondDraft = await saveDraft();
    const secondPublish = await base.owner.mutation(api.timetable.publishTimetable, {
      ...args,
      timetableVersionId: secondDraft,
    });

    expect(secondPublish.supersededVersionId).toBe(firstPublish.publishedVersionId);
    expect(secondPublish.publishedVersionId).not.toBe(
      firstPublish.publishedVersionId,
    );

    const rows = await base.t.run(async (ctx) => {
      const first = await ctx.db.get(firstPublish.publishedVersionId);
      const second = await ctx.db.get(secondPublish.publishedVersionId);
      return { first, second };
    });
    expect(rows.first?.status).toBe("archived");
    expect(rows.second?.status).toBe("published");
    expect(rows.second?.previousVersionId).toBe(firstPublish.publishedVersionId);

    // Entries were never duplicated onto the old published version.
    const firstEntries = await base.t.run(async (ctx) =>
      ctx.db
        .query("timetableAssignments")
        .withIndex("by_timetable", (q) =>
          q.eq("timetableVersionId", firstPublish.publishedVersionId),
        )
        .collect(),
    );
    expect(firstEntries).toHaveLength(1);

    const history = await base.owner.query(api.timetable.timetableVersionHistory, {
      ...args,
      academicYearId: base.yearId,
      termId: base.termId,
      classId: base.classId,
      sectionId: base.sectionId,
    });
    expect(history.history.length).toBeGreaterThanOrEqual(2);
    expect(
      history.history.some((row) => row.id === firstPublish.publishedVersionId),
    ).toBe(true);
    expect(
      history.history.some((row) => row.id === secondPublish.publishedVersionId),
    ).toBe(true);
    expect(history.history.every((row) => row.status !== "draft")).toBe(true);
  });
});

interface HrBase {
  t: Tester;
  owner: ReturnType<Tester["withIdentity"]>;
  tenant: Tenant;
  membershipId: Id<"memberships">;
  employmentId: Id<"staffEmployment">;
}

/** Owner, one staff membership and an active employment record. */
async function setupHr(label = "Alpha"): Promise<HrBase> {
  const t = convexTest(schema, modules);
  const ownerId = await makeUser(
    t,
    `owner-${label.toLowerCase()}-hr@phase11.test`,
    `${label} Owner`,
  );
  const tenant = await provision(t, ownerId, label);
  const owner = t.withIdentity({ subject: ownerId });

  const staffUserId = await makeUser(
    t,
    `staff-${label.toLowerCase()}@phase11.test`,
    `${label} Staff`,
  );
  const membershipId = await addSchoolMembership(t, {
    userId: staffUserId,
    organizationId: tenant.organizationId,
    schoolId: tenant.schoolId,
    roleKey: "teacher",
  });

  const employment = await owner.mutation(api.hr.createStaffEmployment, {
    organizationId: tenant.organizationId,
    schoolId: tenant.schoolId,
    membershipId,
    data: {
      employmentType: "permanent",
      department: "Mathematics",
      designation: "Teacher",
      startDate: YEAR_START,
    },
  });

  return {
    t,
    owner,
    tenant,
    membershipId,
    employmentId: employment.employmentId,
  };
}

function hrArgs(base: HrBase) {
  return {
    organizationId: base.tenant.organizationId,
    schoolId: base.tenant.schoolId,
  };
}

/* -------------------------------------------------------------------------- */
/* Payroll                                                                     */
/* -------------------------------------------------------------------------- */

describe("payroll periods and approval", () => {
  it("computes integer pay once, blocks duplicate runs and approves the period", async () => {
    const hr = await setupHr("Pay");
    const args = hrArgs(hr);

    await hr.owner.mutation(api.hr.createSalaryComponent, {
      ...args,
      name: "Basic pay",
      code: "BASIC",
      category: "earnings",
      isPercentage: false,
      valueMinor: 100000,
    });
    await hr.owner.mutation(api.hr.createSalaryComponent, {
      ...args,
      name: "House rent",
      code: "HRA",
      category: "earnings",
      isPercentage: true,
      valueMinor: 1000,
    });
    await hr.owner.mutation(api.hr.createSalaryComponent, {
      ...args,
      name: "Provident fund",
      code: "PF",
      category: "deduction",
      isPercentage: false,
      valueMinor: 5000,
    });
    const components = await hr.owner.query(api.hr.salaryComponents, args);
    const idOf = (code: string) => {
      const found = components.find((entry) => entry.code === code);
      if (!found) throw new Error(`missing salary component ${code}`);
      return found.id;
    };

    await hr.owner.mutation(api.hr.createSalaryStructure, {
      ...args,
      employeeId: hr.employmentId,
      effectiveFrom: YEAR_START,
      components: [
        { salaryComponentId: idOf("BASIC"), amountMinor: 100000, isDeduction: false },
        { salaryComponentId: idOf("HRA"), amountMinor: 1000, isDeduction: false },
        { salaryComponentId: idOf("PF"), amountMinor: 5000, isDeduction: true },
      ],
    });
    const structures = await hr.owner.query(api.hr.salaryStructures, args);
    expect(structures).toHaveLength(1);
    // Basic pay is the fixed earnings of the structure.
    expect(structures[0].basicSalaryMinor).toBe(100000);

    await hr.owner.mutation(api.hr.createPayrollPeriod, {
      ...args,
      name: "April 2026",
      startOn: Date.UTC(2026, 3, 1),
      endOn: Date.UTC(2026, 3, 30),
    });
    const periods = await hr.owner.query(api.hr.payrollPeriods, args);
    const period = periods.find((entry) => entry.name === "April 2026");
    expect(period).toBeTruthy();

    const created = await hr.owner.mutation(api.hr.createPayrollRun, {
      ...args,
      periodId: period!.id,
      note: "Monthly payroll",
    });
    expect(created.employeeCount).toBe(1);
    expect(created.runId).toBeTruthy();

    // Running the same period again must not create a second payable row.
    const repeat = await hr.owner.mutation(api.hr.createPayrollRun, {
      ...args,
      periodId: period!.id,
    });
    expect(repeat.employeeCount).toBe(0);
    expect(repeat.runIds).toHaveLength(0);

    await hr.owner.mutation(api.hr.preparePayrollRun, {
      ...args,
      runId: created.runId!,
    });

    const detail = await hr.owner.query(api.hr.payrollRunDetail, {
      ...args,
      runId: created.runId!,
    });
    expect(detail.entries).toHaveLength(1);
    const row = detail.entries[0];
    // 100000 basic + 10% HRA = 110000 gross, less 5000 PF.
    expect(row.grossEarningsMinor).toBe(110000);
    expect(row.totalDeductionsMinor).toBe(5000);
    expect(row.netPayMinor).toBe(105000);
    expect(
      [row.grossEarningsMinor, row.totalDeductionsMinor, row.netPayMinor].every(
        (value) => Number.isInteger(value),
      ),
    ).toBe(true);

    await hr.owner.mutation(api.hr.approvePayrollRun, {
      ...args,
      runId: created.runId!,
    });

    const afterApproval = await hr.owner.query(api.hr.payrollRunDetail, {
      ...args,
      runId: created.runId!,
    });
    expect(afterApproval.status).toBe("approved");
    expect(afterApproval.entries[0].status).toBe("approved");
    // The stored snapshot still matches what the approval froze.
    expect(afterApproval.entries[0].snapshot).toEqual(row.snapshot);

    const runs = await hr.owner.query(api.hr.payrollRuns, {
      ...args,
      status: "all",
    });
    expect(runs.items).toHaveLength(1);
    expect(runs.items[0].status).toBe("approved");
    expect(runs.items[0].employeeCount).toBe(1);
    expect(runs.items[0].totalNetMinor).toBe(105000);

    const periodAfter = (await hr.owner.query(api.hr.payrollPeriods, args)).find(
      (entry) => entry.id === period!.id,
    );
    expect(periodAfter?.status).toBe("approved");

    const audit = await hr.owner.query(api.school.auditLogs, {
      ...args,
      search: "payroll",
    });
    expect(
      audit.items.some((item) => item.action === "hr.payroll_run_approved"),
    ).toBe(true);
  });

  it("refuses to approve a period while any employee row is still draft", async () => {
    const hr = await setupHr("DraftPay");
    const args = hrArgs(hr);

    const addStructure = async (
      employmentId: Id<"staffEmployment">,
      componentCode: string,
    ) => {
      await hr.owner.mutation(api.hr.createSalaryComponent, {
        ...args,
        name: `Basic pay ${componentCode}`,
        code: componentCode,
        category: "earnings",
        isPercentage: false,
        valueMinor: 50000,
      });
      const components = await hr.owner.query(api.hr.salaryComponents, args);
      const created = components.find((entry) => entry.code === componentCode);
      if (!created) throw new Error(`missing component ${componentCode}`);
      await hr.owner.mutation(api.hr.createSalaryStructure, {
        ...args,
        employeeId: employmentId,
        effectiveFrom: YEAR_START,
        components: [
          {
            salaryComponentId: created.id,
            amountMinor: 50000,
            isDeduction: false,
          },
        ],
      });
    };

    await addStructure(hr.employmentId, "BASICA");

    await hr.owner.mutation(api.hr.createPayrollPeriod, {
      ...args,
      name: "May 2026",
      startOn: Date.UTC(2026, 4, 1),
      endOn: Date.UTC(2026, 4, 31),
    });
    const period = (await hr.owner.query(api.hr.payrollPeriods, args)).find(
      (entry) => entry.name === "May 2026",
    )!;

    const first = await hr.owner.mutation(api.hr.createPayrollRun, {
      ...args,
      periodId: period.id,
    });
    expect(first.employeeCount).toBe(1);
    await hr.owner.mutation(api.hr.preparePayrollRun, {
      ...args,
      runId: first.runId!,
    });

    // A second employee joins after the run was prepared.
    const lateUserId = await makeUser(hr.t, "late-draft@phase11.test", "Late Staff");
    const lateMembershipId = await addSchoolMembership(hr.t, {
      userId: lateUserId,
      organizationId: hr.tenant.organizationId,
      schoolId: hr.tenant.schoolId,
      roleKey: "teacher",
    });
    const lateEmployment = await hr.owner.mutation(api.hr.createStaffEmployment, {
      ...args,
      membershipId: lateMembershipId,
      data: {
        employmentType: "permanent",
        department: "Science",
        designation: "Teacher",
        startDate: YEAR_START,
      },
    });
    await addStructure(lateEmployment.employmentId, "BASICB");

    const second = await hr.owner.mutation(api.hr.createPayrollRun, {
      ...args,
      periodId: period.id,
    });
    expect(second.employeeCount).toBe(1);
    const lateRunId = second.runIds[0];

    // The new row is still draft, so approval must be refused.
    await expect(
      hr.owner.mutation(api.hr.approvePayrollRun, { ...args, runId: lateRunId }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    await hr.owner.mutation(api.hr.preparePayrollRun, {
      ...args,
      runId: lateRunId,
    });
    await hr.owner.mutation(api.hr.approvePayrollRun, {
      ...args,
      runId: lateRunId,
    });

    const detail = await hr.owner.query(api.hr.payrollRunDetail, {
      ...args,
      runId: lateRunId,
    });
    expect(detail.status).toBe("approved");
    expect(detail.entries).toHaveLength(2);
    expect(detail.entries.every((entry) => entry.status === "approved")).toBe(
      true,
    );
  });
});

/* -------------------------------------------------------------------------- */
/* Leave balances                                                              */
/* -------------------------------------------------------------------------- */

describe("leave balance calculations", () => {
  it("derives approved and pending days from persisted requests only", async () => {
    const hr = await setupHr("Leave");
    const args = hrArgs(hr);

    await hr.owner.mutation(api.hr.createStaffLeaveType, {
      ...args,
      name: "Annual leave",
      code: "AL",
      annualAllowanceDays: 10,
      allowPartialDays: false,
      requiresApproval: true,
      requiresReason: true,
    });
    const types = await hr.owner.query(api.hr.staffLeaveTypes, args);
    const leaveType = types.find((entry) => entry.code === "AL");
    expect(leaveType).toBeTruthy();

    const start = Date.now() + 7 * DAY_MS;
    const end = start + 2 * DAY_MS;
    const created = await hr.owner.mutation(api.hr.createStaffLeaveRequest, {
      ...args,
      employmentId: hr.employmentId,
      leaveTypeId: leaveType!.id,
      startDate: start,
      endDate: end,
      reason: "Family commitment",
    });
    expect(created.status).toBe("pending");

    const pending = await hr.owner.query(api.hr.staffLeaveBalances, {
      ...args,
      employmentId: hr.employmentId,
    });
    const pendingRow = pending.balances.find(
      (entry) => entry.leaveTypeId === leaveType!.id,
    )!;
    expect(pendingRow.approvedDays).toBe(0);
    expect(pendingRow.pendingDays).toBe(3);
    expect(pendingRow.remainingDays).toBe(7);

    await hr.owner.mutation(api.hr.approveLeaveRequest, {
      ...args,
      requestId: created.requestId,
      approve: true,
      note: "Approved by principal",
    });

    const approved = await hr.owner.query(api.hr.staffLeaveBalances, {
      ...args,
      employmentId: hr.employmentId,
    });
    const approvedRow = approved.balances.find(
      (entry) => entry.leaveTypeId === leaveType!.id,
    )!;
    expect(approvedRow.approvedDays).toBe(3);
    expect(approvedRow.pendingDays).toBe(0);
    expect(approvedRow.remainingDays).toBe(7);

    const audit = await hr.owner.query(api.school.auditLogs, {
      ...args,
      search: "leave",
    });
    expect(
      audit.items.some((item) => item.action === "hr.leave_approved"),
    ).toBe(true);
  });
});

/* -------------------------------------------------------------------------- */
/* Staff attendance dates                                                      */
/* -------------------------------------------------------------------------- */

describe("staff attendance date handling", () => {
  it("stores ISO day keys, upserts per day and rejects future dates", async () => {
    const hr = await setupHr("Attend");
    const args = hrArgs(hr);
    const today = Date.now();
    const todayKey = new Date(
      Date.UTC(
        new Date(today).getUTCFullYear(),
        new Date(today).getUTCMonth(),
        new Date(today).getUTCDate(),
      ),
    )
      .toISOString()
      .slice(0, 10);

    await hr.owner.mutation(api.hr.saveStaffAttendance, {
      ...args,
      date: today,
      records: [
        { employeeMembershipId: hr.membershipId, status: "present", note: "On time" },
      ],
    });

    const day = await hr.owner.query(api.hr.staffAttendance, {
      ...args,
      date: today,
    });
    expect(day.date).toBe(todayKey);
    expect(day.records).toHaveLength(1);
    expect(day.records[0].status).toBe("present");

    // Another calendar day has no records.
    const otherDay = await hr.owner.query(api.hr.staffAttendance, {
      ...args,
      date: today + DAY_MS,
    });
    expect(otherDay.date).not.toBe(todayKey);
    expect(otherDay.records).toHaveLength(0);

    // Saving the same day again updates the record instead of duplicating it.
    await hr.owner.mutation(api.hr.saveStaffAttendance, {
      ...args,
      date: today,
      records: [{ employeeMembershipId: hr.membershipId, status: "late" }],
    });
    const upserted = await hr.owner.query(api.hr.staffAttendance, {
      ...args,
      date: today,
    });
    expect(upserted.records).toHaveLength(1);
    expect(upserted.records[0].status).toBe("late");

    // Future dates are rejected.
    await expect(
      hr.owner.mutation(api.hr.saveStaffAttendance, {
        ...args,
        date: today + DAY_MS,
        records: [{ employeeMembershipId: hr.membershipId, status: "absent" }],
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    const report = await hr.owner.query(api.hr.staffAttendanceReport, {
      ...args,
      startDate: today - DAY_MS,
      endDate: today + DAY_MS,
    });
    expect(report.schoolDays).toEqual([todayKey]);
    expect(report.records).toHaveLength(1);
    expect(report.records[0].recordedDays).toBe(1);
    expect(report.records[0].totalDays).toBe(1);
    // Late still counts as attended: 1 of 1 recorded day.
    expect(report.records[0].attendanceBp).toBe(10000);
    expect(report.records[0].present).toBe(0);
    expect(report.records[0].late).toBe(1);
  });
});

/* -------------------------------------------------------------------------- */
/* Substitute assignments                                                      */
/* -------------------------------------------------------------------------- */

describe("substitute assignment conflicts", () => {
  it("validates the lesson scope, the date and double booking", async () => {
    const base = await setupTimetable("Subs");
    const args = baseArgs(base);

    const standInId = await makeUser(
      base.t,
      "standin@phase11.test",
      "Stand-in Teacher",
    );
    const substituteMembershipId = await addSchoolMembership(base.t, {
      userId: standInId,
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      roleKey: "teacher",
    });

    const effectiveDate = Date.now() + 2 * DAY_MS;
    const lesson = {
      absentFacultyMembershipId: base.facultyMembershipId,
      substituteFacultyMembershipId: substituteMembershipId,
      classId: base.classId,
      sectionId: base.sectionId,
      subjectId: base.subjectId,
      yearWeekday: 1,
      periodNumber: 1,
      effectiveDate,
      reason: "Sick leave",
    };

    const first = await base.owner.mutation(
      api.hr.createSubstituteAssignment,
      { ...args, ...lesson },
    );
    expect(first.assignmentId).toBeTruthy();

    // The same lesson slot cannot be covered twice.
    await expect(
      base.owner.mutation(api.hr.createSubstituteAssignment, {
        ...args,
        ...lesson,
      }),
    ).rejects.toMatchObject({ data: { code: "CONFLICT" } });

    // A different period on the same date is fine.
    const otherPeriod = await base.owner.mutation(
      api.hr.createSubstituteAssignment,
      { ...args, ...lesson, periodNumber: 2 },
    );
    expect(otherPeriod.assignmentId).toBeTruthy();

    // Assignments cannot start in the past.
    await expect(
      base.owner.mutation(api.hr.createSubstituteAssignment, {
        ...args,
        ...lesson,
        periodNumber: 3,
        effectiveDate: Date.now() - DAY_MS,
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    // The section must belong to the selected class.
    const otherClass = await base.owner.mutation(api.academics.createClass, {
      ...args,
      academicYearId: base.yearId,
      branchId: base.tenant.branchId,
      name: "Grade 6",
      code: "G6",
      displayOrder: 6,
    });
    await expect(
      base.owner.mutation(api.hr.createSubstituteAssignment, {
        ...args,
        ...lesson,
        periodNumber: 4,
        classId: otherClass.classId,
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    const list = await base.owner.query(api.hr.substituteAssignments, args);
    expect(list.items).toHaveLength(2);
    expect(
      list.items.every(
        (item) => item.classId === base.classId && item.effectiveDate > 0,
      ),
    ).toBe(true);
  });
});

/* -------------------------------------------------------------------------- */
/* Tenant isolation                                                            */
/* -------------------------------------------------------------------------- */

describe("tenant isolation for hr and timetable", () => {
  it("blocks another tenant from reading or publishing these records", async () => {
    // Both tenants live in one database so their ids really differ.
    const t = convexTest(schema, modules);

    const alphaOwnerId = await makeUser(t, "iso-alpha@phase11.test", "Alpha Owner");
    const alphaTenant = await provision(t, alphaOwnerId, "IsoAlpha");
    const alphaOwner = t.withIdentity({ subject: alphaOwnerId });
    const alphaFixtures = await timetableFixtures(
      t,
      alphaOwner,
      alphaTenant,
      alphaOwnerId,
    );

    const betaOwnerId = await makeUser(t, "iso-beta@phase11.test", "Beta Owner");
    const betaTenant = await provision(t, betaOwnerId, "IsoBeta");
    const betaOwner = t.withIdentity({ subject: betaOwnerId });
    const betaFixtures = await timetableFixtures(
      t,
      betaOwner,
      betaTenant,
      betaOwnerId,
    );

    const alphaArgs = {
      organizationId: alphaTenant.organizationId,
      schoolId: alphaTenant.schoolId,
    };
    const betaArgs = {
      organizationId: betaTenant.organizationId,
      schoolId: betaTenant.schoolId,
    };
    expect(alphaArgs.schoolId).not.toBe(betaArgs.schoolId);

    // A beta owner has no membership in the alpha tenant.
    await expect(
      betaOwner.query(api.hr.staffEmployment, alphaArgs),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });

    await expect(
      betaOwner.query(api.timetable.timetableConfig, alphaArgs),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });

    const alphaDraft = await alphaOwner.mutation(
      api.timetable.createTimetableVersion,
      {
        ...alphaArgs,
        academicYearId: alphaFixtures.yearId,
        termId: alphaFixtures.termId,
        classId: alphaFixtures.classId,
        sectionId: alphaFixtures.sectionId,
        periodStructureId: alphaFixtures.periodStructureId,
      },
    );

    await expect(
      betaOwner.mutation(api.timetable.publishTimetable, {
        ...alphaArgs,
        timetableVersionId: alphaDraft.timetableVersionId,
      }),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });

    // An alpha owner cannot reach a beta version through alpha's own scope.
    const betaDraft = await betaOwner.mutation(
      api.timetable.createTimetableVersion,
      {
        ...betaArgs,
        academicYearId: betaFixtures.yearId,
        termId: betaFixtures.termId,
        classId: betaFixtures.classId,
        sectionId: betaFixtures.sectionId,
        periodStructureId: betaFixtures.periodStructureId,
      },
    );
    await expect(
      alphaOwner.mutation(api.timetable.publishTimetable, {
        ...alphaArgs,
        timetableVersionId: betaDraft.timetableVersionId,
      }),
    ).rejects.toMatchObject({ data: { code: "NOT_FOUND" } });

    // Unauthenticated callers are rejected outright.
    const anonymous = t.withIdentity({ subject: "not-a-user" });
    await expect(
      anonymous.query(api.hr.hrDashboard, alphaArgs),
    ).rejects.toBeTruthy();
  });
});
