import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import schema from "../src/convex/schema";
import { api, internal } from "../src/convex/_generated/api";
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

const GUARDIAN_A_EMAIL = "meera@portal.test";
const GUARDIAN_B_EMAIL = "ravi@portal.test";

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
  sectionAId: Id<"sections">;
  sectionBId: Id<"sections">;
  studentAId: Id<"students">;
  studentBId: Id<"students">;
  guardianAId: Id<"studentGuardians">;
  subjectId: Id<"subjects">;
  examTypeId: Id<"examTypes">;
}

async function makeUser(t: Tester, email: string, name = "Portal Person") {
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

async function registerStudent(
  base: {
    t: Tester;
    owner: Identity;
    tenant: Tenant;
  },
  first: string,
  last: string,
  guardianEmail: string,
) {
  const student = await base.owner.mutation(api.students.registerStudent, {
    organizationId: base.tenant.organizationId,
    schoolId: base.tenant.schoolId,
    firstName: first,
    lastName: last,
    dateOfBirth: Date.UTC(2016, 5, 14),
    guardians: [
      {
        fullName: `${first} Guardian`,
        relationship: "Mother",
        phone: "+91 98765 43210",
        email: guardianEmail,
        isPrimary: true,
        isEmergency: true,
        isAuthorizedPickup: true,
      },
    ],
    clientRequestId: `portal-${first}-${Math.random()}`,
  });
  return student.studentId as Id<"students">;
}

async function setupBase(
  t: Tester = convexTest(schema, modules),
  label = "Alpha",
): Promise<Base> {
  const ownerId = await makeUser(
    t,
    `owner-${label.toLowerCase()}@portal.test`,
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
  const sectionA = await owner.mutation(api.academics.createSection, {
    organizationId: tenant.organizationId,
    schoolId: tenant.schoolId,
    classId: cls.classId,
    name: "A",
    capacity: 40,
    classTeacherMembershipId: null,
  });
  const sectionB = await owner.mutation(api.academics.createSection, {
    organizationId: tenant.organizationId,
    schoolId: tenant.schoolId,
    classId: cls.classId,
    name: "B",
    capacity: 40,
    classTeacherMembershipId: null,
  });

  const core = {
    t,
    ownerId,
    owner,
    tenant,
    yearId: year.academicYearId as Id<"academicYears">,
    classId: cls.classId as Id<"classes">,
    sectionAId: sectionA.sectionId as Id<"sections">,
    sectionBId: sectionB.sectionId as Id<"sections">,
  };

  const studentAId = await registerStudent(core, "Aarav", "Sharma", GUARDIAN_A_EMAIL);
  const studentBId = await registerStudent(core, "Isha", "Patel", GUARDIAN_B_EMAIL);
  for (const studentId of [studentAId, studentBId]) {
    await owner.mutation(api.enrollments.createEnrollment, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      studentId,
      academicYearId: year.academicYearId,
      classId: cls.classId,
      sectionId: sectionA.sectionId,
      enrollmentType: "new",
    });
  }

  const guardianAId = await t.run(async (ctx) => {
    const guardians = await ctx.db
      .query("studentGuardians")
      .withIndex("by_student", (q) => q.eq("studentId", studentAId))
      .collect();
    return guardians[0]._id;
  });

  const subject = await owner.mutation(api.academics.createSubject, {
    organizationId: tenant.organizationId,
    schoolId: tenant.schoolId,
    name: "Mathematics",
    code: "MATH",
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
  await owner.mutation(api.examinations.createGradeScale, {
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
    ...core,
    studentAId,
    studentBId,
    guardianAId,
    subjectId: subject.subjectId as Id<"subjects">,
    examTypeId: type.typeId as Id<"examTypes">,
  };
}

async function invite(
  base: Base,
  input: {
    kind: "guardian" | "student";
    studentId: Id<"students">;
    email: string;
    guardianId?: Id<"studentGuardians">;
  },
  as: Identity = base.owner,
) {
  return await as.mutation(internal.portals.prepareLinkInvitation, {
    organizationId: base.tenant.organizationId,
    schoolId: base.tenant.schoolId,
    kind: input.kind,
    studentId: input.studentId,
    email: input.email,
    ...(input.guardianId ? { guardianId: input.guardianId } : {}),
  });
}

let examCounter = 0;
async function makeExam(
  base: Base,
  overrides: Record<string, unknown> = {},
): Promise<Id<"exams">> {
  examCounter += 1;
  const result = await base.owner.mutation(api.examinations.createExam, {
    organizationId: base.tenant.organizationId,
    schoolId: base.tenant.schoolId,
    academicYearId: base.yearId,
    examTypeId: base.examTypeId,
    name: "Midterm Examination",
    code: `MID-${String(examCounter).padStart(2, "0")}`,
    startDate: EXAM_START,
    endDate: EXAM_END,
    classIds: [base.classId],
    defaultMaxMarks: 100,
    defaultPassingMarks: 33,
    ...overrides,
  });
  return result.examId as Id<"exams">;
}

async function addPaper(
  base: Base,
  examId: Id<"exams">,
): Promise<Id<"examSubjects">> {
  const result = await base.owner.mutation(
    api.examinations.createExamSubject,
    {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      examId,
      classId: base.classId,
      subjectId: base.subjectId,
      examDate: EXAM_DAY,
      startMinutes: 540,
      durationMinutes: 120,
      maxMarks: 100,
      passingMarks: 33,
    },
  );
  return result.examSubjectId as Id<"examSubjects">;
}

/** Publishes the exam, then runs one paper through the full marks flow. */
async function runPaper(
  base: Base,
  examId: Id<"exams">,
  paperId: Id<"examSubjects">,
  values: Record<string, number | null>,
) {
  await base.owner.mutation(api.examinations.setExamStatus, {
    organizationId: base.tenant.organizationId,
    schoolId: base.tenant.schoolId,
    examId,
    status: "published",
  });

  const sheet = await base.owner.query(api.examinations.marksSheet, {
    organizationId: base.tenant.organizationId,
    schoolId: base.tenant.schoolId,
    examSubjectId: paperId,
  });
  const componentId = sheet.components[0].id as Id<"examComponents">;
  await base.owner.mutation(api.examinations.saveMarks, {
    organizationId: base.tenant.organizationId,
    schoolId: base.tenant.schoolId,
    examSubjectId: paperId,
    entries: Object.entries(values).map(([studentId, marks]) => ({
      studentId: studentId as Id<"students">,
      componentId,
      marks,
    })),
  });
  await base.owner.mutation(api.examinations.submitMarks, {
    organizationId: base.tenant.organizationId,
    schoolId: base.tenant.schoolId,
    examSubjectId: paperId,
  });
  await base.owner.mutation(api.examinations.reviewMarks, {
    organizationId: base.tenant.organizationId,
    schoolId: base.tenant.schoolId,
    examSubjectId: paperId,
    decision: "approved",
  });
  await base.owner.mutation(api.examinations.publishMarks, {
    organizationId: base.tenant.organizationId,
    schoolId: base.tenant.schoolId,
    examSubjectId: paperId,
  });
  await base.owner.mutation(api.examinations.computeResults, {
    organizationId: base.tenant.organizationId,
    schoolId: base.tenant.schoolId,
    examId,
  });
}

/** Marks → submit → approve → publish → results, with the exam published. */
async function completeExam(
  base: Base,
  valuesA: Record<string, number | null>,
): Promise<Id<"exams">> {
  const examId = await makeExam(base);
  const paperId = await addPaper(base, examId);
  await runPaper(base, examId, paperId, valuesA);
  return examId;
}


/* -------------------------------------------------------------------------- */
/* Account linking                                                            */
/* -------------------------------------------------------------------------- */

describe("portal account linking", () => {
  it("links a guardian to the intended student and opens the parent workspace", async () => {
    const base = await setupBase();
    const parentAId = await makeUser(base.t, GUARDIAN_A_EMAIL, "Meera Sharma");
    const parentA = base.t.withIdentity({ subject: parentAId });

    const invitation = await invite(base, {
      kind: "guardian",
      studentId: base.studentAId,
      guardianId: base.guardianAId,
      email: GUARDIAN_A_EMAIL,
    });
    expect(invitation.email).toBe(GUARDIAN_A_EMAIL);
    expect(invitation.roleLabel).toBe("Parent / Guardian");

    const accepted = await parentA.mutation(api.portals.acceptLinkInvitation, {
      token: invitation.token,
    });
    expect(accepted).toMatchObject({
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      kind: "guardian",
    });

    const links = await parentA.query(api.portals.myPortalLinks, {});
    expect(links.links).toHaveLength(1);
    expect(links.links[0]).toMatchObject({
      kind: "guardian",
      studentId: base.studentAId,
      studentName: "Aarav Sharma",
    });

    const overview = await parentA.query(api.portals.parentOverview, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
    });
    expect(overview.children).toHaveLength(1);
    expect(overview.children[0]).toMatchObject({
      studentId: base.studentAId,
      studentName: "Aarav Sharma",
      relationship: "Mother",
    });
    expect(overview.children[0].enrollment).toMatchObject({
      className: "Grade 5",
      sectionName: "A",
    });

    // Accepting created the school membership with the parent role.
    const roles = await base.t.run(async (ctx) => {
      const memberships = await ctx.db
        .query("memberships")
        .withIndex("by_user", (q) => q.eq("userId", parentAId))
        .collect();
      const grants = await ctx.db
        .query("membershipRoles")
        .withIndex("by_membership", (q) =>
          q.eq("membershipId", memberships[0]._id),
        )
        .collect();
      return grants.map((grant) => grant.roleKey);
    });
    expect(roles).toContain("parent");

    const audit = await base.t.run(async (ctx) => {
      const rows = await ctx.db.query("auditLogs").collect();
      return rows.map((row) => row.action);
    });
    expect(audit).toContain("portal_link.invitation.created");
    expect(audit).toContain("portal_link.accepted");
  });

  it("rejects acceptance by a different account and expired or reused tokens", async () => {
    const base = await setupBase();
    const parentAId = await makeUser(base.t, GUARDIAN_A_EMAIL, "Meera Sharma");
    const parentA = base.t.withIdentity({ subject: parentAId });
    const strangerId = await makeUser(base.t, "stranger@portal.test", "Stranger");
    const stranger = base.t.withIdentity({ subject: strangerId });

    const invitation = await invite(base, {
      kind: "guardian",
      studentId: base.studentAId,
      guardianId: base.guardianAId,
      email: GUARDIAN_A_EMAIL,
    });

    // Wrong identity.
    await expect(
      stranger.mutation(api.portals.acceptLinkInvitation, {
        token: invitation.token,
      }),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });

    // Still pending, so the intended recipient can accept.
    await parentA.mutation(api.portals.acceptLinkInvitation, {
      token: invitation.token,
    });

    // Single use: the same token cannot be redeemed again.
    await expect(
      parentA.mutation(api.portals.acceptLinkInvitation, {
        token: invitation.token,
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    // Expired invitations are rejected.
    const second = await invite(base, {
      kind: "guardian",
      studentId: base.studentAId,
      guardianId: base.guardianAId,
      email: GUARDIAN_A_EMAIL,
    }).catch(() => null);
    // A second invitation for an already-linked account is refused outright.
    expect(second).toBeNull();

    const guardiansB = await base.t.run(async (ctx) => {
      const rows = await ctx.db
        .query("studentGuardians")
        .withIndex("by_student", (q) => q.eq("studentId", base.studentBId))
        .collect();
      return rows.map((row) => row._id);
    });
    const third = await invite(base, {
      kind: "guardian",
      studentId: base.studentBId,
      guardianId: guardiansB[0],
      email: GUARDIAN_B_EMAIL,
    });
    await base.t.run(async (ctx) => {
      await ctx.db.patch(third.invitationId, { expiresAt: Date.now() - 1 });
    });
    await expect(
      base.t
        .withIdentity({ subject: await makeUser(base.t, GUARDIAN_B_EMAIL) })
        .mutation(api.portals.acceptLinkInvitation, { token: third.token }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });
  });

  it("revokes invitations and links immediately", async () => {
    const base = await setupBase();
    const parentAId = await makeUser(base.t, GUARDIAN_A_EMAIL, "Meera Sharma");
    const parentA = base.t.withIdentity({ subject: parentAId });

    const invitation = await invite(base, {
      kind: "guardian",
      studentId: base.studentAId,
      guardianId: base.guardianAId,
      email: GUARDIAN_A_EMAIL,
    });

    await base.owner.mutation(api.portals.revokeLinkInvitation, {
      invitationId: invitation.invitationId,
    });
    await expect(
      parentA.mutation(api.portals.acceptLinkInvitation, {
        token: invitation.token,
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    const second = await invite(base, {
      kind: "guardian",
      studentId: base.studentAId,
      guardianId: base.guardianAId,
      email: GUARDIAN_A_EMAIL,
    });
    await parentA.mutation(api.portals.acceptLinkInvitation, {
      token: second.token,
    });
    const before = await parentA.query(api.portals.parentOverview, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
    });
    expect(before.children).toHaveLength(1);

    const linkId = await base.t.run(async (ctx) => {
      const links = await ctx.db.query("portalLinks").collect();
      return links[0]._id;
    });
    await base.owner.mutation(api.portals.revokeLink, { linkId });

    const after = await parentA.query(api.portals.parentOverview, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
    });
    expect(after.children).toHaveLength(0);
    await expect(
      parentA.query(api.portals.parentChild, {
        organizationId: base.tenant.organizationId,
        schoolId: base.tenant.schoolId,
        studentId: base.studentAId,
      }),
    ).rejects.toMatchObject({ data: { code: "NOT_FOUND" } });
  });

  it("validates guardian email binding and management permissions", async () => {
    const base = await setupBase();

    // The guardian record already stores an email; a different one is refused.
    await expect(
      invite(base, {
        kind: "guardian",
        studentId: base.studentAId,
        guardianId: base.guardianAId,
        email: "other@portal.test",
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    // Guardian links must name a guardian record of that student.
    await expect(
      invite(base, {
        kind: "guardian",
        studentId: base.studentAId,
        email: GUARDIAN_A_EMAIL,
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    // A parent cannot manage links.
    const parentAId = await makeUser(base.t, GUARDIAN_A_EMAIL, "Meera Sharma");
    const parentA = base.t.withIdentity({ subject: parentAId });
    await expect(
      parentA.mutation(internal.portals.prepareLinkInvitation, {
        organizationId: base.tenant.organizationId,
        schoolId: base.tenant.schoolId,
        kind: "guardian",
        studentId: base.studentAId,
        guardianId: base.guardianAId,
        email: GUARDIAN_A_EMAIL,
      }),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });

    // Cross-school targets are rejected: school B's admin cannot link school
    // A's student.
    const otherOwnerId = await makeUser(base.t, "owner-beta@portal.test", "Beta Owner");
    const otherTenant = await provision(base.t, otherOwnerId, "Beta");
    const otherOwner = base.t.withIdentity({ subject: otherOwnerId });
    await expect(
      otherOwner.mutation(internal.portals.prepareLinkInvitation, {
        organizationId: otherTenant.organizationId,
        schoolId: otherTenant.schoolId,
        kind: "guardian",
        studentId: base.studentAId,
        guardianId: base.guardianAId,
        email: GUARDIAN_A_EMAIL,
      }),
    ).rejects.toMatchObject({ data: { code: "NOT_FOUND" } });
  });
});

/* -------------------------------------------------------------------------- */
/* Parent workspace                                                           */
/* -------------------------------------------------------------------------- */

describe("parent workspace", () => {
  it("shows only verified linked children and rejects forged student ids", async () => {
    const base = await setupBase();
    const parentAId = await makeUser(base.t, GUARDIAN_A_EMAIL, "Meera Sharma");
    const parentBId = await makeUser(base.t, GUARDIAN_B_EMAIL, "Ravi Patel");
    const parentA = base.t.withIdentity({ subject: parentAId });
    const parentB = base.t.withIdentity({ subject: parentBId });

    const inviteA = await invite(base, {
      kind: "guardian",
      studentId: base.studentAId,
      guardianId: base.guardianAId,
      email: GUARDIAN_A_EMAIL,
    });
    await parentA.mutation(api.portals.acceptLinkInvitation, {
      token: inviteA.token,
    });

    const guardiansB = await base.t.run(async (ctx) => {
      const rows = await ctx.db
        .query("studentGuardians")
        .withIndex("by_student", (q) => q.eq("studentId", base.studentBId))
        .collect();
      return rows.map((row) => row._id);
    });
    const inviteB = await invite(base, {
      kind: "guardian",
      studentId: base.studentBId,
      guardianId: guardiansB[0],
      email: GUARDIAN_B_EMAIL,
    });
    await parentB.mutation(api.portals.acceptLinkInvitation, {
      token: inviteB.token,
    });

    // Each parent sees exactly their own child.
    const overviewA = await parentA.query(api.portals.parentOverview, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
    });
    expect(overviewA.children.map((child) => child.studentId)).toEqual([
      base.studentAId,
    ]);

    // A forged student id never reaches another family's child.
    await expect(
      parentA.query(api.portals.parentChild, {
        organizationId: base.tenant.organizationId,
        schoolId: base.tenant.schoolId,
        studentId: base.studentBId,
      }),
    ).rejects.toMatchObject({ data: { code: "NOT_FOUND" } });
    await expect(
      parentA.query(api.portals.parentChildResults, {
        organizationId: base.tenant.organizationId,
        schoolId: base.tenant.schoolId,
        studentId: base.studentBId,
      }),
    ).rejects.toMatchObject({ data: { code: "NOT_FOUND" } });
    await expect(
      parentA.query(api.portals.parentChildFees, {
        organizationId: base.tenant.organizationId,
        schoolId: base.tenant.schoolId,
        studentId: base.studentBId,
      }),
    ).rejects.toMatchObject({ data: { code: "NOT_FOUND" } });
  });

  it("shows published results and report cards only", async () => {
    const base = await setupBase();
    const parentAId = await makeUser(base.t, GUARDIAN_A_EMAIL, "Meera Sharma");
    const parentA = base.t.withIdentity({ subject: parentAId });
    const invitation = await invite(base, {
      kind: "guardian",
      studentId: base.studentAId,
      guardianId: base.guardianAId,
      email: GUARDIAN_A_EMAIL,
    });
    await parentA.mutation(api.portals.acceptLinkInvitation, {
      token: invitation.token,
    });

    const examId = await makeExam(base);
    const paperId = await addPaper(base, examId);
    await base.owner.mutation(api.examinations.setExamStatus, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      examId,
      status: "published",
    });

    // Before any marks are published nothing is visible.
    let results = await parentA.query(api.portals.parentChildResults, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      studentId: base.studentAId,
    });
    expect(results.items).toHaveLength(0);

    const sheet = await base.owner.query(api.examinations.marksSheet, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      examSubjectId: paperId,
    });
    await base.owner.mutation(api.examinations.saveMarks, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      examSubjectId: paperId,
      entries: [
        {
          studentId: base.studentAId,
          componentId: sheet.components[0].id,
          marks: 82,
        },
        {
          studentId: base.studentBId,
          componentId: sheet.components[0].id,
          marks: 91,
        },
      ],
    });
    await base.owner.mutation(api.examinations.submitMarks, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      examSubjectId: paperId,
    });
    await base.owner.mutation(api.examinations.reviewMarks, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      examSubjectId: paperId,
      decision: "approved",
    });
    await base.owner.mutation(api.examinations.publishMarks, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      examSubjectId: paperId,
    });

    // Published marks without computed results are still not shown.
    results = await parentA.query(api.portals.parentChildResults, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      studentId: base.studentAId,
    });
    expect(results.items).toHaveLength(0);

    await base.owner.mutation(api.examinations.computeResults, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      examId,
    });

    results = await parentA.query(api.portals.parentChildResults, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      studentId: base.studentAId,
    });
    expect(results.items).toHaveLength(1);
    expect(results.items[0].subjectResults).toHaveLength(1);
    expect(results.items[0].totalMarks).toBe(82);

    // Report cards: hidden until published.
    await base.owner.mutation(api.examinations.generateReportCards, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      examId,
    });
    let cards = await parentA.query(api.portals.parentChildReportCards, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      studentId: base.studentAId,
    });
    expect(cards.items).toHaveLength(0);

    await base.owner.mutation(api.examinations.publishReportCards, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      examId,
    });
    cards = await parentA.query(api.portals.parentChildReportCards, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      studentId: base.studentAId,
    });
    expect(cards.items).toHaveLength(1);
    expect(cards.items[0].number).toMatch(/^RC-/);
  });

  it("exposes read-only fee data calculated by the server", async () => {
    const base = await setupBase();
    const parentAId = await makeUser(base.t, GUARDIAN_A_EMAIL, "Meera Sharma");
    const parentA = base.t.withIdentity({ subject: parentAId });
    const invitation = await invite(base, {
      kind: "guardian",
      studentId: base.studentAId,
      guardianId: base.guardianAId,
      email: GUARDIAN_A_EMAIL,
    });
    await parentA.mutation(api.portals.acceptLinkInvitation, {
      token: invitation.token,
    });

    const component = await base.owner.mutation(api.finance.createFeeComponent, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      name: "Tuition fee",
      code: "TUITION",
      category: "Academic",
      frequency: "annual",
      defaultAmountMinor: 50_000,
    });
    const structure = await base.owner.mutation(api.finance.createFeeStructure, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      academicYearId: base.yearId,
      classId: base.classId,
      name: "Grade 5 annual fees",
      components: [{ feeComponentId: component.componentId, amountMinor: 50_000 }],
    });
    // One issued invoice for Aarav, one draft for Isha.
    await base.owner.mutation(api.finance.generateInvoices, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      feeStructureId: structure.structureId,
      academicYearId: base.yearId,
      issue: true,
      studentId: base.studentAId,
    });
    await base.owner.mutation(api.finance.generateInvoices, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      feeStructureId: structure.structureId,
      academicYearId: base.yearId,
      issue: false,
      studentId: base.studentBId,
    });

    const issued = await base.t.run(async (ctx) => {
      const rows = await ctx.db
        .query("invoices")
        .withIndex("by_student", (q) => q.eq("studentId", base.studentAId))
        .collect();
      return rows[0];
    });

    // A partial payment recorded by the school.
    await base.owner.mutation(api.finance.recordPayment, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      invoiceId: issued._id,
      amountMinor: 20_000,
      method: "cash",
      paymentDate: Date.UTC(2026, 4, 10),
    });

    const fees = await parentA.query(api.portals.parentChildFees, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      studentId: base.studentAId,
    });
    expect(fees.invoices).toHaveLength(1);
    expect(fees.totals).toMatchObject({
      invoicedMinor: 50_000,
      paidMinor: 20_000,
      outstandingMinor: 30_000,
    });
    expect(fees.payments).toHaveLength(1);
    expect(fees.payments[0].method).toBe("cash");

    // The fee surface is read-only: no mutation exists on the parent API, and
    // the parent cannot record payments through finance endpoints.
    await expect(
      parentA.mutation(api.finance.recordPayment, {
        organizationId: base.tenant.organizationId,
        schoolId: base.tenant.schoolId,
        invoiceId: issued._id,
        amountMinor: 10_000,
        method: "cash",
        paymentDate: Date.UTC(2026, 4, 11),
      }),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });
  });

  it("requires authentication and membership in the exact school", async () => {
    const base = await setupBase();
    const parentAId = await makeUser(base.t, GUARDIAN_A_EMAIL, "Meera Sharma");
    const parentA = base.t.withIdentity({ subject: parentAId });
    const invitation = await invite(base, {
      kind: "guardian",
      studentId: base.studentAId,
      guardianId: base.guardianAId,
      email: GUARDIAN_A_EMAIL,
    });
    await parentA.mutation(api.portals.acceptLinkInvitation, {
      token: invitation.token,
    });

    // Unauthenticated.
    await expect(
      base.t.query(api.portals.parentOverview, {
        organizationId: base.tenant.organizationId,
        schoolId: base.tenant.schoolId,
      }),
    ).rejects.toMatchObject({ data: { code: "UNAUTHENTICATED" } });

    // Another tenant's school is unreachable even with a valid link here.
    const otherOwnerId = await makeUser(base.t, "owner-beta2@portal.test", "Beta2");
    const otherTenant = await provision(base.t, otherOwnerId, "Beta2");
    await expect(
      parentA.query(api.portals.parentOverview, {
        organizationId: otherTenant.organizationId,
        schoolId: otherTenant.schoolId,
      }),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });
  });
});

/* -------------------------------------------------------------------------- */
/* Student workspace                                                          */
/* -------------------------------------------------------------------------- */

describe("student workspace", () => {
  it("shows only the authenticated student's own published data", async () => {
    const base = await setupBase();
    const studentAUserId = await makeUser(
      base.t,
      "aarav@portal.test",
      "Aarav Sharma",
    );
    const studentA = base.t.withIdentity({ subject: studentAUserId });
    const invitation = await invite(base, {
      kind: "student",
      studentId: base.studentAId,
      email: "aarav@portal.test",
    });
    await studentA.mutation(api.portals.acceptLinkInvitation, {
      token: invitation.token,
    });

    const overview = await studentA.query(api.portals.studentOverview, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
    });
    expect(overview.student).toMatchObject({
      id: base.studentAId,
      name: "Aarav Sharma",
    });
    expect(overview.enrollment).toMatchObject({ className: "Grade 5" });

    await completeExam(base, {
      [base.studentAId]: 82,
      [base.studentBId]: 91,
    });

    const results = await studentA.query(api.portals.studentResults, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
    });
    expect(results.items).toHaveLength(1);
    expect(results.items[0].totalMarks).toBe(82);

    // Fees are opt-in and not granted to the default student role.
    await expect(
      studentA.query(api.portals.studentFees, {
        organizationId: base.tenant.organizationId,
        schoolId: base.tenant.schoolId,
      }),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });

    // Another student's account cannot read this workspace without a link.
    const studentBUserId = await makeUser(
      base.t,
      "isha@portal.test",
      "Isha Patel",
    );
    const studentB = base.t.withIdentity({ subject: studentBUserId });      await expect(
      studentB.query(api.portals.studentOverview, {
        organizationId: base.tenant.organizationId,
        schoolId: base.tenant.schoolId,
      }),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });
  });

  it("keeps report cards scoped to the authenticated student", async () => {
    const base = await setupBase();
    const studentAUserId = await makeUser(
      base.t,
      "aarav2@portal.test",
      "Aarav Sharma",
    );
    const studentA = base.t.withIdentity({ subject: studentAUserId });
    const invitation = await invite(base, {
      kind: "student",
      studentId: base.studentAId,
      email: "aarav2@portal.test",
    });
    await studentA.mutation(api.portals.acceptLinkInvitation, {
      token: invitation.token,
    });

    await completeExam(base, {
      [base.studentAId]: 75,
      [base.studentBId]: 88,
    });
    await base.owner.mutation(api.examinations.generateReportCards, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      examId: (
        await base.t.run(async (ctx) => (await ctx.db.query("exams").first())!._id)
      ),
    });
    await base.owner.mutation(api.examinations.publishReportCards, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      examId: (
        await base.t.run(async (ctx) => (await ctx.db.query("exams").first())!._id)
      ),
    });

    const cards = await studentA.query(api.portals.studentReportCards, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
    });
    expect(cards.items).toHaveLength(1);
    expect(cards.items[0].subjectResults.length).toBeGreaterThan(0);
  });
});

/* -------------------------------------------------------------------------- */
/* Faculty workspace                                                          */
/* -------------------------------------------------------------------------- */

describe("faculty workspace", () => {
  async function makeTeacher(
    base: Base,
    email: string,
    roleKey = "teacher",
  ): Promise<{ userId: Id<"users">; identity: Identity; membershipId: Id<"memberships"> }> {
    const userId = await makeUser(base.t, email, "Teaching Staff");
    const membershipId = await addSchoolMembership(base.t, {
      userId,
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      roleKey,
    });
    return { userId, identity: base.t.withIdentity({ subject: userId }), membershipId };
  }

  it("scopes classes, students and marks tasks to real assignments", async () => {
    const base = await setupBase();
    const teacher = await makeTeacher(base, "teacher1@portal.test");

    // Class-teacher assignment on section A only.
    await base.t.run(async (ctx) => {
      await ctx.db.patch(base.sectionAId, {
        classTeacherMembershipId: teacher.membershipId,
      });
    });

    // A student in section B is outside the teacher's scope.
    const studentCId = await registerStudent(
      base,
      "Chen",
      "Walker",
      "chen.guardian@portal.test",
    );
    await base.owner.mutation(api.enrollments.createEnrollment, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      studentId: studentCId,
      academicYearId: base.yearId,
      classId: base.classId,
      sectionId: base.sectionBId,
      enrollmentType: "new",
    });

    const overview = await teacher.identity.query(api.portals.facultyOverview, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
    });
    expect(overview.hasAssignments).toBe(true);
    expect(overview.classes).toHaveLength(1);
    expect(overview.classes[0].isClassTeacher).toBe(true);
    expect(overview.classes[0].studentCount).toBe(2);

    const rosterA = await teacher.identity.query(
      api.portals.facultyClassStudents,
      {
        organizationId: base.tenant.organizationId,
        schoolId: base.tenant.schoolId,
        sectionId: base.sectionAId,
      },
    );
    expect(rosterA.students.map((row) => row.studentId).sort()).toEqual(
      [base.studentAId, base.studentBId].sort(),
    );
    // The roster exposes minimal fields only.
    expect(Object.keys(rosterA.students[0]).sort()).toEqual(
      ["admissionNumber", "name", "status", "studentId"].sort(),
    );

    // Section B is not assigned to this teacher.
    await expect(
      teacher.identity.query(api.portals.facultyClassStudents, {
        organizationId: base.tenant.organizationId,
        schoolId: base.tenant.schoolId,
        sectionId: base.sectionBId,
      }),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });

    // Student detail is limited to the assigned class.
    const student = await teacher.identity.query(api.portals.facultyStudent, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      studentId: base.studentAId,
    });
    expect(student.student.id).toBe(base.studentAId);
    await expect(
      teacher.identity.query(api.portals.facultyStudent, {
        organizationId: base.tenant.organizationId,
        schoolId: base.tenant.schoolId,
        studentId: studentCId,
      }),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });
    // Marks tasks appear for assigned classes and disappear once published.
    const examId = await makeExam(base);
    const paperId = await addPaper(base, examId);

    // This class-level paper is inside the teacher's assigned class, so it
    // appears in the marks task list even though the school admin created the
    // paper. Publish the exam through the school admin and run the paper so
    // the faculty view can confirm post-publish result visibility.
    await runPaper(base, examId, paperId, {
      [base.studentAId]: 82,
      [base.studentBId]: 91,
      [studentCId]: 70,
    });
    const after = await teacher.identity.query(api.portals.facultyMarksTasks, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
    });
    expect(after.tasks).toHaveLength(0);

    // Published results for assigned classes are visible — and only those.
    const results = await teacher.identity.query(api.portals.facultyResults, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
    });
    expect(results.items.length).toBeGreaterThan(0);
    expect(
      results.items.some((row) => row.studentId === studentCId),
    ).toBe(false);
    expect(
      results.items.some((row) => row.studentId === base.studentAId),
    ).toBe(true);
  });

  it("shows an honest empty state for teachers without assignments", async () => {
    const base = await setupBase();
    const teacher = await makeTeacher(base, "teacher2@portal.test");

    const overview = await teacher.identity.query(api.portals.facultyOverview, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
    });
    expect(overview.hasAssignments).toBe(false);
    expect(overview.classes).toHaveLength(0);
    expect(overview.marksTasks).toHaveLength(0);

    await expect(
      teacher.identity.query(api.portals.facultyClassStudents, {
        organizationId: base.tenant.organizationId,
        schoolId: base.tenant.schoolId,
        sectionId: base.sectionAId,
      }),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });
  });

  it("enforces authentication and keeps link management out of faculty reach", async () => {
    const base = await setupBase();
    const teacher = await makeTeacher(base, "teacher3@portal.test");

    await expect(
      base.t.query(api.portals.facultyOverview, {
        organizationId: base.tenant.organizationId,
        schoolId: base.tenant.schoolId,
      }),
    ).rejects.toMatchObject({ data: { code: "UNAUTHENTICATED" } });

    await expect(
      teacher.identity.mutation(internal.portals.prepareLinkInvitation, {
        organizationId: base.tenant.organizationId,
        schoolId: base.tenant.schoolId,
        kind: "guardian",
        studentId: base.studentAId,
        guardianId: base.guardianAId,
        email: GUARDIAN_A_EMAIL,
      }),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });
  });
});
