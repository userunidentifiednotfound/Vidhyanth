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

const YEAR_START = Date.UTC(2026, 3, 1);
const YEAR_END = Date.UTC(2027, 2, 31);
const EXAM_START = Date.UTC(2026, 8, 10);
const EXAM_END = Date.UTC(2026, 8, 20);
const EXAM_DAY = Date.UTC(2026, 8, 15);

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
  subjectAId: Id<"subjects">;
  subjectBId: Id<"subjects">;
  examTypeId: Id<"examTypes">;
  scaleId: Id<"gradeScales">;
}

async function makeUser(t: Tester, email: string, name = "Exam Person") {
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
    `owner-${label.toLowerCase()}@exams.test`,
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
          email: `${first.toLowerCase()}.guardian@exams.test`,
          isPrimary: true,
          isEmergency: true,
          isAuthorizedPickup: true,
        },
      ],
      clientRequestId: `exam-${first}-${Math.random()}`,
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

  const subjectA = await owner.mutation(api.academics.createSubject, {
    organizationId: tenant.organizationId,
    schoolId: tenant.schoolId,
    name: "Mathematics",
    code: "MATH",
    description: "",
    curriculum: "",
    classIds: [cls.classId],
  });
  const subjectB = await owner.mutation(api.academics.createSubject, {
    organizationId: tenant.organizationId,
    schoolId: tenant.schoolId,
    name: "Science",
    code: "SCI",
    description: "",
    curriculum: "",
    classIds: [cls.classId],
  });

  const type = await owner.mutation(api.examinations.createExamType, {
    organizationId: tenant.organizationId,
    schoolId: tenant.schoolId,
    name: "Midterm Examination",
    code: "MIDTERM",
    description: "Term assessment",
  });
  const scale = await owner.mutation(api.examinations.createGradeScale, {
    organizationId: tenant.organizationId,
    schoolId: tenant.schoolId,
    name: "Standard scale",
    isDefault: true,
    bands: [
      { grade: "A", minPercent: 9_000, maxPercent: 10_000 },
      { grade: "B", minPercent: 7_500, maxPercent: 9_000 },
      { grade: "C", minPercent: 6_000, maxPercent: 7_500 },
      { grade: "D", minPercent: 3_300, maxPercent: 6_000 },
      { grade: "F", minPercent: 0, maxPercent: 3_300 },
    ],
  });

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
    subjectAId: subjectA.subjectId,
    subjectBId: subjectB.subjectId,
    examTypeId: type.typeId,
    scaleId: scale.scaleId,
  };
}

async function makeExam(base: Base, overrides: Record<string, unknown> = {}) {
  const result = await base.owner.mutation(api.examinations.createExam, {
    organizationId: base.tenant.organizationId,
    schoolId: base.tenant.schoolId,
    academicYearId: base.yearId,
    examTypeId: base.examTypeId,
    name: "Midterm Examination",
    code: "MID-01",
    startDate: EXAM_START,
    endDate: EXAM_END,
    classIds: [base.classId],
    defaultMaxMarks: 100,
    defaultPassingMarks: 33,
    ...overrides,
  });
  return result.examId;
}

async function addPaper(
  base: Base,
  examId: Id<"exams">,
  subjectId: Id<"subjects">,
  overrides: Record<string, unknown> = {},
) {
  return await base.owner.mutation(api.examinations.createExamSubject, {
    organizationId: base.tenant.organizationId,
    schoolId: base.tenant.schoolId,
    examId,
    classId: base.classId,
    subjectId,
    examDate: EXAM_DAY,
    startMinutes: 540,
    durationMinutes: 120,
    maxMarks: 100,
    passingMarks: 33,
    ...overrides,
  });
}

async function publishExam(base: Base, examId: Id<"exams">) {
  return await base.owner.mutation(api.examinations.setExamStatus, {
    organizationId: base.tenant.organizationId,
    schoolId: base.tenant.schoolId,
    examId,
    status: "published",
  });
}

async function sheet(base: Base, examSubjectId: Id<"examSubjects">) {
  return await base.owner.query(api.examinations.marksSheet, {
    organizationId: base.tenant.organizationId,
    schoolId: base.tenant.schoolId,
    examSubjectId,
  });
}

async function saveMarks(
  base: Base,
  examSubjectId: Id<"examSubjects">,
  values: Record<string, number | null>,
  as: Identity = base.owner,
) {
  const view = await sheet(base, examSubjectId);
  const component = view.components[0];
  return await as.mutation(api.examinations.saveMarks, {
    organizationId: base.tenant.organizationId,
    schoolId: base.tenant.schoolId,
    examSubjectId,
    entries: Object.entries(values).map(([studentId, marks]) => ({
      studentId: studentId as Id<"students">,
      componentId: component.id,
      marks,
    })),
  });
}

async function review(
  base: Base,
  examSubjectId: Id<"examSubjects">,
  decision: "approved" | "returned",
  note?: string,
  as: Identity = base.owner,
) {
  return await as.mutation(api.examinations.reviewMarks, {
    organizationId: base.tenant.organizationId,
    schoolId: base.tenant.schoolId,
    examSubjectId,
    decision,
    ...(note ? { note } : {}),
  });
}

async function publishMarks(
  base: Base,
  examSubjectId: Id<"examSubjects">,
  as: Identity = base.owner,
) {
  return await as.mutation(api.examinations.publishMarks, {
    organizationId: base.tenant.organizationId,
    schoolId: base.tenant.schoolId,
    examSubjectId,
  });
}

/** Saves, submits, approves and publishes one paper with the given marks. */
async function completePaper(
  base: Base,
  examSubjectId: Id<"examSubjects">,
  values: Record<string, number | null>,
) {
  await saveMarks(base, examSubjectId, values);
  await base.owner.mutation(api.examinations.submitMarks, {
    organizationId: base.tenant.organizationId,
    schoolId: base.tenant.schoolId,
    examSubjectId,
  });
  await review(base, examSubjectId, "approved");
  await publishMarks(base, examSubjectId);
}

function mentions(actions: string[], action: string) {
  expect(actions).toContain(action);
}

/* -------------------------------------------------------------------------- */
/* Configuration                                                              */
/* -------------------------------------------------------------------------- */

describe("examination types", () => {
  it("creates types with unique codes and archives them", async () => {
    const base = await setupBase();
    const list = await base.owner.query(api.examinations.examTypes, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
    });
    expect(list.items).toHaveLength(1);
    expect(list.canManage).toBe(true);

    await expect(
      base.owner.mutation(api.examinations.createExamType, {
        organizationId: base.tenant.organizationId,
        schoolId: base.tenant.schoolId,
        name: "Unit test",
        code: "MIDTERM",
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    await base.owner.mutation(api.examinations.updateExamType, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      typeId: base.examTypeId,
      status: "inactive",
    });
    await expect(makeExam(base)).rejects.toMatchObject({
      data: { code: "VALIDATION" },
    });
  });
});

describe("grade scales", () => {
  it("rejects gaps, overlaps and empty bands", async () => {
    const base = await setupBase();
    await expect(
      base.owner.mutation(api.examinations.createGradeScale, {
        organizationId: base.tenant.organizationId,
        schoolId: base.tenant.schoolId,
        name: "Gapped",
        bands: [
          { grade: "A", minPercent: 8_000, maxPercent: 10_000 },
        ],
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    await expect(
      base.owner.mutation(api.examinations.createGradeScale, {
        organizationId: base.tenant.organizationId,
        schoolId: base.tenant.schoolId,
        name: "Short",
        bands: [
          { grade: "A", minPercent: 0, maxPercent: 5_000 },
          { grade: "B", minPercent: 6_000, maxPercent: 10_000 },
        ],
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    await expect(
      base.owner.mutation(api.examinations.createGradeScale, {
        organizationId: base.tenant.organizationId,
        schoolId: base.tenant.schoolId,
        name: "Duplicate grade",
        bands: [
          { grade: "A", minPercent: 0, maxPercent: 5_000 },
          { grade: "A", minPercent: 5_000, maxPercent: 10_000 },
        ],
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    const settings = await base.owner.query(api.examinations.examSettings, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
    });
    expect(settings.defaultGradeScaleId).toBe(base.scaleId);
    expect(settings.canManage).toBe(true);
  });
});

describe("examination configuration", () => {
  it("validates dates, classes and codes", async () => {
    const base = await setupBase();
    await expect(
      makeExam(base, { endDate: EXAM_START - 86_400_000 }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    await expect(
      makeExam(base, { startDate: YEAR_START - 30 * 86_400_000 }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    const other = await setupBase(base.t, "Beta");
    await expect(
      makeExam(base, { classIds: [other.classId] }),
    ).rejects.toMatchObject({ data: { code: "NOT_FOUND" } });

    await makeExam(base);
    await expect(makeExam(base)).rejects.toMatchObject({
      data: { code: "VALIDATION" },
    });
  });
});

/* -------------------------------------------------------------------------- */
/* Schedule                                                                   */
/* -------------------------------------------------------------------------- */

describe("examination schedule", () => {
  it("schedules subjects with a default theory component and validates scope", async () => {
    const base = await setupBase();
    const examId = await makeExam(base);

    const unlinked = await base.owner.mutation(api.academics.createSubject, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      name: "History",
      code: "HIST",
      description: "",
      curriculum: "",
      classIds: [],
    });
    await expect(
      addPaper(base, examId, unlinked.subjectId),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    const paper = await addPaper(base, examId, base.subjectAId);
    const components = await base.owner.query(
      api.examinations.examComponents,
      {
        organizationId: base.tenant.organizationId,
        schoolId: base.tenant.schoolId,
        examSubjectId: paper.examSubjectId,
      },
    );
    expect(components.items).toHaveLength(1);
    expect(components.items[0]).toMatchObject({
      name: "Theory",
      maxMarks: 100,
      passingMarks: 33,
      kind: "theory",
    });
    expect(components.totalMaxMarks).toBe(100);

    await expect(
      addPaper(base, examId, base.subjectAId),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    await expect(
      addPaper(base, examId, base.subjectBId, {
        examDate: EXAM_DAY + 86_400_000,
      }),
    ).resolves.toMatchObject({ ok: true });

    await expect(
      addPaper(base, examId, base.subjectBId, {
        examDate: EXAM_DAY + 2 * 86_400_000,
        startMinutes: 600,
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    await expect(
      addPaper(base, examId, base.subjectBId, {
        examDate: EXAM_START - 86_400_000,
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });
  });

  it("prevents overlapping papers for the same class", async () => {
    const base = await setupBase();
    const examId = await makeExam(base);
    await addPaper(base, examId, base.subjectAId, { startMinutes: 540 });

    await expect(
      addPaper(base, examId, base.subjectBId, {
        startMinutes: 600,
        durationMinutes: 60,
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    await expect(
      addPaper(base, examId, base.subjectBId, {
        startMinutes: 720,
        durationMinutes: 60,
      }),
    ).resolves.toMatchObject({ ok: true });
  });

  it("publishes only with a schedule and then locks the scope", async () => {
    const base = await setupBase();
    const examId = await makeExam(base);
    await expect(publishExam(base, examId)).rejects.toMatchObject({
      data: { code: "VALIDATION" },
    });

    await addPaper(base, examId, base.subjectAId);
    await publishExam(base, examId);

    await expect(
      addPaper(base, examId, base.subjectBId, {
        startMinutes: 900,
        durationMinutes: 60,
      }),
    ).rejects.toMatchObject({ data: { code: "CONFLICT" } });

    await expect(
      base.owner.mutation(api.examinations.updateExam, {
        organizationId: base.tenant.organizationId,
        schoolId: base.tenant.schoolId,
        examId,
        name: "Renamed",
      }),
    ).rejects.toMatchObject({ data: { code: "CONFLICT" } });
  });
});

describe("assessment components", () => {
  it("keeps component maximums equal to the paper maximum", async () => {
    const base = await setupBase();
    const examId = await makeExam(base);
    const paper = await addPaper(base, examId, base.subjectAId);
    const view = await base.owner.query(api.examinations.examComponents, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      examSubjectId: paper.examSubjectId,
    });
    const theoryId = view.items[0].id;

    await expect(
      base.owner.mutation(api.examinations.createExamComponent, {
        organizationId: base.tenant.organizationId,
        schoolId: base.tenant.schoolId,
        examSubjectId: paper.examSubjectId,
        name: "Practical",
        kind: "practical",
        maxMarks: 20,
        passingMarks: 7,
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    await base.owner.mutation(api.examinations.updateExamComponent, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      componentId: theoryId,
      maxMarks: 80,
    });
    await base.owner.mutation(api.examinations.createExamComponent, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      examSubjectId: paper.examSubjectId,
      name: "Practical",
      kind: "practical",
      maxMarks: 20,
      passingMarks: 7,
    });

    const after = await base.owner.query(api.examinations.examComponents, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      examSubjectId: paper.examSubjectId,
    });
    expect(after.items).toHaveLength(2);
    expect(after.totalMaxMarks).toBe(100);
  });
});

/* -------------------------------------------------------------------------- */
/* Marks                                                                      */
/* -------------------------------------------------------------------------- */

describe("marks entry and workflow", () => {
  it("requires a published examination and enrolled students", async () => {
    const base = await setupBase();
    const examId = await makeExam(base);
    const paper = await addPaper(base, examId, base.subjectAId);

    await expect(
      saveMarks(base, paper.examSubjectId, { [base.studentAId]: 80 }),
    ).rejects.toMatchObject({ data: { code: "CONFLICT" } });

    await publishExam(base, examId);

    const outsider = await base.owner.mutation(api.students.registerStudent, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      firstName: "Unenrolled",
      lastName: "Child",
      guardians: [
        {
          fullName: "Guardian",
          relationship: "Mother",
          phone: "+91 90000 00000",
          isPrimary: true,
          isEmergency: false,
          isAuthorizedPickup: false,
        },
      ],
      clientRequestId: `outsider-${Math.random()}`,
    });
    await expect(
      saveMarks(base, paper.examSubjectId, { [outsider.studentId]: 50 }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    await expect(
      saveMarks(base, paper.examSubjectId, { [base.studentAId]: 101 }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    await expect(
      saveMarks(base, paper.examSubjectId, {
        [base.studentAId]: 80,
        [base.studentBId]: null,
      }),
    ).resolves.toMatchObject({ ok: true, saved: 2 });

    const view = await sheet(base, paper.examSubjectId);
    expect(view.complete).toBe(true);
    expect(view.students.find((row) => row.studentId === base.studentAId)?.total).toBe(80);
    expect(view.students.find((row) => row.studentId === base.studentBId)?.total).toBe(0);
  });

  it("submits, returns, approves and publishes exactly once", async () => {
    const base = await setupBase();
    const examId = await makeExam(base);
    const paper = await addPaper(base, examId, base.subjectAId);
    await publishExam(base, examId);

    await expect(
      base.owner.mutation(api.examinations.submitMarks, {
        organizationId: base.tenant.organizationId,
        schoolId: base.tenant.schoolId,
        examSubjectId: paper.examSubjectId,
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    await saveMarks(base, paper.examSubjectId, {
      [base.studentAId]: 70,
      [base.studentBId]: 40,
    });
    await base.owner.mutation(api.examinations.submitMarks, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      examSubjectId: paper.examSubjectId,
    });

    await expect(
      saveMarks(base, paper.examSubjectId, { [base.studentAId]: 75 }),
    ).rejects.toMatchObject({ data: { code: "CONFLICT" } });

    await expect(
      review(base, paper.examSubjectId, "returned"),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    await review(base, paper.examSubjectId, "returned", "Check question 4");
    let view = await sheet(base, paper.examSubjectId);
    expect(view.examSubject.marksStatus).toBe("draft");
    expect(view.examSubject.reviewNote).toBe("Check question 4");

    await base.owner.mutation(api.examinations.submitMarks, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      examSubjectId: paper.examSubjectId,
    });
    await review(base, paper.examSubjectId, "approved");
    await publishMarks(base, paper.examSubjectId);

    view = await sheet(base, paper.examSubjectId);
    expect(view.examSubject.marksStatus).toBe("published");
    expect(view.canEnter).toBe(false);

    await expect(
      publishMarks(base, paper.examSubjectId),
    ).rejects.toMatchObject({ data: { code: "CONFLICT" } });
  });
});

/* -------------------------------------------------------------------------- */
/* Results and report cards                                                   */
/* -------------------------------------------------------------------------- */

async function completeExam(base: Base) {
  const examId = await makeExam(base);
  const paperA = await addPaper(base, examId, base.subjectAId);
  const paperB = await addPaper(base, examId, base.subjectBId, {
    startMinutes: 720,
  });
  await publishExam(base, examId);
  await completePaper(base, paperA.examSubjectId, {
    [base.studentAId]: 90,
    [base.studentBId]: 20,
  });
  await completePaper(base, paperB.examSubjectId, {
    [base.studentAId]: 80,
    [base.studentBId]: 25,
  });
  return { examId, paperA, paperB };
}

describe("result computation", () => {
  it("computes percentages, grades, ranks and pass/fail from published marks", async () => {
    const base = await setupBase();
    const { examId } = await completeExam(base);

    const computed = await base.owner.mutation(api.examinations.computeResults, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      examId,
    });
    expect(computed).toMatchObject({ computed: 2, incomplete: 0 });

    const results = await base.owner.query(api.examinations.examResults, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      examId,
    });
    const top = results.items.find((row) => row.studentId === base.studentAId);
    const bottom = results.items.find((row) => row.studentId === base.studentBId);
    expect(top).toMatchObject({
      totalMax: 200,
      totalMarks: 170,
      percentage: 8_500,
      grade: "B",
      rank: 1,
      resultStatus: "pass",
    });
    expect(bottom).toMatchObject({
      totalMarks: 45,
      percentage: 2_250,
      grade: "F",
      rank: 2,
      resultStatus: "fail",
    });
    expect(results.summary).toMatchObject({
      total: 2,
      pass: 1,
      fail: 1,
      incomplete: 0,
      passPercent: 5_000,
      averagePercent: 5_375,
    });
  });

  it("refuses to compute from unpublished marks", async () => {
    const base = await setupBase();
    const examId = await makeExam(base);
    const paperA = await addPaper(base, examId, base.subjectAId);
    const paperB = await addPaper(base, examId, base.subjectBId, {
      startMinutes: 720,
    });
    await publishExam(base, examId);
    await completePaper(base, paperA.examSubjectId, {
      [base.studentAId]: 90,
      [base.studentBId]: 20,
    });
    await saveMarks(base, paperB.examSubjectId, {
      [base.studentAId]: 80,
      [base.studentBId]: 25,
    });

    await expect(
      base.owner.mutation(api.examinations.computeResults, {
        organizationId: base.tenant.organizationId,
        schoolId: base.tenant.schoolId,
        examId,
      }),
    ).rejects.toMatchObject({ data: { code: "CONFLICT" } });
  });
});

describe("report cards", () => {
  it("generates idempotent snapshots and publishes them", async () => {
    const base = await setupBase();
    const { examId } = await completeExam(base);

    await expect(
      base.owner.mutation(api.examinations.generateReportCards, {
        organizationId: base.tenant.organizationId,
        schoolId: base.tenant.schoolId,
        examId,
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    await base.owner.mutation(api.examinations.computeResults, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      examId,
    });

    const first = await base.owner.mutation(
      api.examinations.generateReportCards,
      {
        organizationId: base.tenant.organizationId,
        schoolId: base.tenant.schoolId,
        examId,
      },
    );
    expect(first).toMatchObject({ created: 2, skipped: 0, incomplete: 0 });

    const second = await base.owner.mutation(
      api.examinations.generateReportCards,
      {
        organizationId: base.tenant.organizationId,
        schoolId: base.tenant.schoolId,
        examId,
      },
    );
    expect(second).toMatchObject({ created: 0, skipped: 2 });

    const cards = await base.owner.query(api.examinations.reportCards, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      examId,
    });
    expect(cards.items).toHaveLength(2);
    for (const card of cards.items) {
      expect(card.number).toMatch(/^RC-\d{6}$/);
    }

    const published = await base.owner.mutation(
      api.examinations.publishReportCards,
      {
        organizationId: base.tenant.organizationId,
        schoolId: base.tenant.schoolId,
        examId,
      },
    );
    expect(published.published).toBe(2);

    const card = cards.items.find((row) => row.rank === 1)!;
    const detail = await base.owner.query(api.examinations.reportCardDetail, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      reportCardId: card.id,
    });
    expect(detail.snapshot).toMatchObject({
      studentName: "Aarav Sharma",
      className: "Grade 5",
      grade: "B",
      resultStatus: "pass",
      rank: 1,
    });
    expect(detail.snapshot.subjectResults).toHaveLength(2);
    expect(detail.publishedAt).not.toBeNull();

    await base.owner.mutation(api.examinations.updateReportCardRemarks, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      reportCardId: card.id,
      remarks: "Excellent progress",
    });
    const updated = await base.owner.query(
      api.examinations.reportCardDetail,
      {
        organizationId: base.tenant.organizationId,
        schoolId: base.tenant.schoolId,
        reportCardId: card.id,
      },
    );
    expect(updated.remarks).toBe("Excellent progress");

    // A later grade-scale change must not rewrite an issued report card.
    await base.owner.mutation(api.examinations.updateGradeScale, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      scaleId: base.scaleId,
      bands: [{ grade: "Z", minPercent: 0, maxPercent: 10_000 }],
    });
    const historical = await base.owner.query(
      api.examinations.reportCardDetail,
      {
        organizationId: base.tenant.organizationId,
        schoolId: base.tenant.schoolId,
        reportCardId: card.id,
      },
    );
    expect(historical.snapshot.grade).toBe("B");
  });
});

/* -------------------------------------------------------------------------- */
/* Dashboard and reports                                                      */
/* -------------------------------------------------------------------------- */

describe("examination dashboard and reports", () => {
  it("shows an honest empty state before any examination exists", async () => {
    const base = await setupBase();
    const overview = await base.owner.query(api.examinations.examOverview, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
    });
    expect(overview.empty).toBe(true);
    expect(overview.exams.total).toBe(0);
    expect(overview.schedule.completionPercent).toBeNull();
    expect(overview.results.total).toBe(0);
  });

  it("reports real marks progress and performance", async () => {
    const base = await setupBase();
    const { examId } = await completeExam(base);
    await base.owner.mutation(api.examinations.computeResults, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      examId,
    });

    const overview = await base.owner.query(api.examinations.examOverview, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
    });
    expect(overview.empty).toBe(false);
    expect(overview.exams.total).toBe(1);
    expect(overview.schedule).toMatchObject({
      subjects: 2,
      published: 2,
      draft: 0,
      submitted: 0,
      approved: 0,
      completionPercent: 10_000,
    });
    expect(overview.results).toMatchObject({
      total: 2,
      pass: 1,
      fail: 1,
      incomplete: 0,
    });
    expect(overview.incompleteClasses).toHaveLength(0);

    const reports = await base.owner.query(api.examinations.examReports, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      examId,
    });
    expect(reports.computed).toBe(true);
    expect(reports.summary).toMatchObject({
      students: 2,
      pass: 1,
      fail: 1,
      incomplete: 0,
      passPercent: 5_000,
      averagePercent: 5_375,
      highestPercent: 8_500,
    });
    expect(reports.bySubject).toHaveLength(2);
    expect(reports.byClass[0]).toMatchObject({
      className: "Grade 5",
      students: 2,
      passPercent: 5_000,
    });
    expect(reports.toppers[0]).toMatchObject({
      studentName: "Aarav Sharma",
      grade: "B",
      rank: 1,
    });
    expect(reports.gradeDistribution).toEqual(
      expect.arrayContaining([
        { grade: "B", count: 1 },
        { grade: "F", count: 1 },
      ]),
    );
  });
});

/* -------------------------------------------------------------------------- */
/* Authorization and isolation                                                */
/* -------------------------------------------------------------------------- */

describe("examination access control", () => {
  it("rejects unauthenticated access", async () => {
    const base = await setupBase();
    await expect(
      base.t.query(api.examinations.examOverview, {
        organizationId: base.tenant.organizationId,
        schoolId: base.tenant.schoolId,
      }),
    ).rejects.toMatchObject({ data: { code: "UNAUTHENTICATED" } });
  });

  it("separates marks entry from review and publication", async () => {
    const base = await setupBase();
    const examId = await makeExam(base);
    const paper = await addPaper(base, examId, base.subjectAId);
    await publishExam(base, examId);

    const teacherId = await makeUser(
      base.t,
      "teacher@exams.test",
      "Tara Teacher",
    );
    await addSchoolMembership(base.t, {
      userId: teacherId,
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      roleKey: "teacher",
    });
    const teacher = base.t.withIdentity({ subject: teacherId });

    const principalId = await makeUser(
      base.t,
      "principal@exams.test",
      "Priya Principal",
    );
    await addSchoolMembership(base.t, {
      userId: principalId,
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      roleKey: "principal",
    });
    const principal = base.t.withIdentity({ subject: principalId });

    await saveMarks(
      base,
      paper.examSubjectId,
      { [base.studentAId]: 88, [base.studentBId]: 34 },
      teacher,
    );

    await expect(
      teacher.mutation(api.examinations.reviewMarks, {
        organizationId: base.tenant.organizationId,
        schoolId: base.tenant.schoolId,
        examSubjectId: paper.examSubjectId,
        decision: "approved",
      }),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });

    await teacher.mutation(api.examinations.submitMarks, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      examSubjectId: paper.examSubjectId,
    });

    await expect(
      principal.mutation(api.examinations.saveMarks, {
        organizationId: base.tenant.organizationId,
        schoolId: base.tenant.schoolId,
        examSubjectId: paper.examSubjectId,
        entries: [
          {
            studentId: base.studentAId,
            componentId: (await sheet(base, paper.examSubjectId)).components[0].id,
            marks: 10,
          },
        ],
      }),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });

    await review(base, paper.examSubjectId, "approved", undefined, principal);
    await publishMarks(base, paper.examSubjectId, principal);

    await expect(
      teacher.mutation(api.examinations.createExam, {
        organizationId: base.tenant.organizationId,
        schoolId: base.tenant.schoolId,
        academicYearId: base.yearId,
        examTypeId: base.examTypeId,
        name: "Teacher exam",
        code: "T-1",
        startDate: EXAM_START,
        endDate: EXAM_END,
        classIds: [base.classId],
        defaultMaxMarks: 100,
        defaultPassingMarks: 33,
      }),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });
  });

  it("keeps examinations, marks and report cards inside one school", async () => {
    const base = await setupBase();
    const { examId } = await completeExam(base);
    await base.owner.mutation(api.examinations.computeResults, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      examId,
    });
    await base.owner.mutation(api.examinations.generateReportCards, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      examId,
    });
    const beta = await setupBase(base.t, "Beta");
    const cards = await base.owner.query(api.examinations.reportCards, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      examId,
    });

    await expect(
      beta.owner.query(api.examinations.examDetail, {
        organizationId: beta.tenant.organizationId,
        schoolId: beta.tenant.schoolId,
        examId,
      }),
    ).rejects.toMatchObject({ data: { code: "NOT_FOUND" } });

    await expect(
      beta.owner.query(api.examinations.examSchedule, {
        organizationId: beta.tenant.organizationId,
        schoolId: beta.tenant.schoolId,
        examId,
      }),
    ).rejects.toMatchObject({ data: { code: "NOT_FOUND" } });

    await expect(
      beta.owner.query(api.examinations.reportCardDetail, {
        organizationId: beta.tenant.organizationId,
        schoolId: beta.tenant.schoolId,
        reportCardId: cards.items[0].id,
      }),
    ).rejects.toMatchObject({ data: { code: "NOT_FOUND" } });

    await expect(
      beta.owner.query(api.examinations.examOverview, {
        organizationId: base.tenant.organizationId,
        schoolId: base.tenant.schoolId,
      }),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });

    const betaOverview = await beta.owner.query(
      api.examinations.examOverview,
      {
        organizationId: beta.tenant.organizationId,
        schoolId: beta.tenant.schoolId,
      },
    );
    expect(betaOverview.exams.total).toBe(0);
  });

  it("persists audit events across the examination workflow", async () => {
    const base = await setupBase();
    const { examId } = await completeExam(base);
    await base.owner.mutation(api.examinations.computeResults, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      examId,
    });
    await base.owner.mutation(api.examinations.generateReportCards, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      examId,
    });

    const actions = await base.t.run(async (ctx) => {
      const rows = await ctx.db.query("auditLogs").collect();
      return rows.map((row) => row.action);
    });
    mentions(actions, "exam.type.created");
    mentions(actions, "exam.grade_scale.created");
    mentions(actions, "exam.created");
    mentions(actions, "exam.schedule.created");
    mentions(actions, "exam.marks.saved");
    mentions(actions, "exam.marks.submitted");
    mentions(actions, "exam.marks.approved");
    mentions(actions, "exam.marks.published");
    mentions(actions, "exam.results.computed");
    mentions(actions, "exam.report_card.generated");
  });
});
