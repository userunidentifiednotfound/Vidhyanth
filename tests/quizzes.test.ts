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
const MINUTE = 60_000;

/**
 * School-local wall-clock parts for an epoch instant. The test school's
 * timezone is forced to UTC in setup, so these map 1:1 back to epoch values
 * through the server's conversion.
 */
function when(offsetMs: number) {
  const value = Math.floor((Date.now() + offsetMs) / MINUTE) * MINUTE;
  const iso = new Date(value).toISOString();
  return { date: iso.slice(0, 10), time: iso.slice(11, 16), ms: value };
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
  sectionAId: Id<"sections">;
  sectionBId: Id<"sections">;
  subjectId: Id<"subjects">;
  otherSubjectId: Id<"subjects">;
  studentAId: Id<"students">;
  studentBId: Id<"students">;
  guardianAId: Id<"studentGuardians">;
}

async function makeUser(t: Tester, email: string, name = "Quiz Person") {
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
  base: { t: Tester; owner: Identity; tenant: Tenant },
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
    clientRequestId: `quiz-${first}-${Math.random()}`,
  });
  return student.studentId as Id<"students">;
}

async function setupBase(label = "Alpha"): Promise<Base> {
  const t = convexTest(schema, modules);
  const ownerId = await makeUser(t, `owner-${label.toLowerCase()}@quiz.test`, `${label} Owner`);
  const tenant = await provision(t, ownerId, label);
  const owner = t.withIdentity({ subject: ownerId });

  // Deterministic scheduling: the server converts school-local wall time to
  // epoch using the school timezone, pinned to UTC for these tests.
  await t.run(async (ctx) => {
    await ctx.db.patch(tenant.schoolId, { timezone: "UTC" });
  });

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
  const subject = await owner.mutation(api.academics.createSubject, {
    organizationId: tenant.organizationId,
    schoolId: tenant.schoolId,
    name: "Mathematics",
    code: "MATH",
    description: "",
    curriculum: "",
    classIds: [cls.classId],
  });
  const otherSubject = await owner.mutation(api.academics.createSubject, {
    organizationId: tenant.organizationId,
    schoolId: tenant.schoolId,
    name: "Science",
    code: "SCI",
    description: "",
    curriculum: "",
    classIds: [cls.classId],
  });

  const core: Base = {
    t,
    ownerId,
    owner,
    tenant,
    yearId: year.academicYearId as Id<"academicYears">,
    classId: cls.classId as Id<"classes">,
    sectionAId: sectionA.sectionId as Id<"sections">,
    sectionBId: sectionB.sectionId as Id<"sections">,
    subjectId: subject.subjectId as Id<"subjects">,
    otherSubjectId: otherSubject.subjectId as Id<"subjects">,
    studentAId: null as unknown as Id<"students">,
    studentBId: null as unknown as Id<"students">,
    guardianAId: null as unknown as Id<"studentGuardians">,
  };

  core.studentAId = await registerStudent(core, "Aarav", "Sharma", "aarav.g@quiz.test");
  core.studentBId = await registerStudent(core, "Isha", "Patel", "isha.g@quiz.test");
  for (const studentId of [core.studentAId, core.studentBId]) {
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
  core.guardianAId = await t.run(async (ctx) => {
    const guardians = await ctx.db
      .query("studentGuardians")
      .withIndex("by_student", (q) => q.eq("studentId", core.studentAId))
      .collect();
    return guardians[0]._id;
  });
  return core;
}

async function makeMember(
  base: Base,
  email: string,
  roleKey = "teacher",
  name = "Teaching Staff",
): Promise<{ userId: Id<"users">; identity: Identity; membershipId: Id<"memberships"> }> {
  const userId = await makeUser(base.t, email, name);
  const membershipId = await addSchoolMembership(base.t, {
    userId,
    organizationId: base.tenant.organizationId,
    schoolId: base.tenant.schoolId,
    roleKey,
  });
  return { userId, identity: base.t.withIdentity({ subject: userId }), membershipId };
}

/** Class-teacher of section A (and subject teacher of the quiz subject). */
async function makeTeacher(base: Base, email = "teacher@quiz.test") {
  const teacher = await makeMember(base, email, "teacher");
  await base.t.run(async (ctx) => {
    await ctx.db.patch(base.sectionAId, {
      classTeacherMembershipId: teacher.membershipId,
    });
  });
  return teacher;
}

async function linkStudent(base: Base, email: string) {
  const userId = await makeUser(base.t, email, "Linked Student");
  const identity = base.t.withIdentity({ subject: userId });
  const invitation = await base.owner.mutation(internal.portals.prepareLinkInvitation, {
    organizationId: base.tenant.organizationId,
    schoolId: base.tenant.schoolId,
    kind: "student",
    studentId: base.studentAId,
    email,
  });
  await identity.mutation(api.portals.acceptLinkInvitation, { token: invitation.token });
  return identity;
}

async function linkGuardian(base: Base, email: string) {
  const userId = await makeUser(base.t, email, "Linked Guardian");
  const identity = base.t.withIdentity({ subject: userId });
  const invitation = await base.owner.mutation(internal.portals.prepareLinkInvitation, {
    organizationId: base.tenant.organizationId,
    schoolId: base.tenant.schoolId,
    kind: "guardian",
    studentId: base.studentAId,
    guardianId: base.guardianAId,
    email,
  });
  await identity.mutation(api.portals.acceptLinkInvitation, { token: invitation.token });
  return identity;
}

function quizArgs(base: Base, overrides: Record<string, unknown> = {}) {
  const open = when(-1 * MINUTE);
  const close = when(60 * MINUTE);
  return {
    organizationId: base.tenant.organizationId,
    schoolId: base.tenant.schoolId,
    academicYearId: base.yearId,
    classId: base.classId,
    sectionId: base.sectionAId,
    subjectId: base.subjectId,
    title: "Week 4 — Algebra practice",
    category: "weekly_test" as const,
    startDate: open.date,
    startTime: open.time,
    endDate: close.date,
    endTime: close.time,
    durationMinutes: 15,
    maxAttempts: 1,
    graceMinutes: 0,
    shuffleQuestions: false,
    shuffleOptions: false,
    reviewAllowed: true,
    releaseMode: "after_review" as const,
    ...overrides,
  };
}

/** A five-question mix covering every objective type plus a manual one. */
function mixedQuestions() {
  return [
    {
      type: "single" as const,
      text: "What is 7 x 8?",
      marks: 2,
      options: [
        { id: "a", text: "54" },
        { id: "b", text: "56" },
        { id: "c", text: "63" },
      ],
      correctOptionIds: ["b"],
    },
    {
      type: "multiple" as const,
      text: "Which are even?",
      marks: 4,
      options: [
        { id: "a", text: "2" },
        { id: "b", text: "3" },
        { id: "c", text: "4" },
      ],
      correctOptionIds: ["a", "c"],
    },
    {
      type: "true_false" as const,
      text: "The earth is flat.",
      marks: 1,
      correctOptionIds: ["false"],
    },
    {
      type: "fill_blank" as const,
      text: "Capital of France is ____.",
      marks: 2,
      acceptedAnswers: ["Paris"],
    },
    {
      type: "short_answer" as const,
      text: "Explain your working for 7 x 8.",
      marks: 6,
    },
  ];
}

const FULL_TOTAL = 15; // 9 objective + 6 manual

async function createPublishedQuiz(
  base: Base,
  overrides: Record<string, unknown> = {},
  questionOverrides: Record<string, unknown> = {},
) {
  const created = await base.owner.mutation(api.quizzes.createQuiz, quizArgs(base, overrides));
  await base.owner.mutation(api.quizzes.setQuizQuestions, {
    organizationId: base.tenant.organizationId,
    schoolId: base.tenant.schoolId,
    quizId: created.quizId,
    questions: mixedQuestions(),
    ...questionOverrides,
  });
  await base.owner.mutation(api.quizzes.publishQuiz, {
    organizationId: base.tenant.organizationId,
    schoolId: base.tenant.schoolId,
    quizId: created.quizId,
  });
  return created.quizId as Id<"quizzes">;
}

/* -------------------------------------------------------------------------- */
/* Quiz creation, validation and publication                                 */
/* -------------------------------------------------------------------------- */

describe("quiz creation and publication", () => {
  it("creates a draft with school-timezone scheduling and computes totals", async () => {
    const base = await setupBase();

    const created = await base.owner.mutation(api.quizzes.createQuiz, quizArgs(base));
    const row = await base.t.run((ctx) => ctx.db.get(created.quizId));
    expect(row?.status).toBe("draft");
    expect(row?.timezone).toBe("UTC");
    // Local wall time → epoch conversion happens on the server.
    const open = when(-1 * MINUTE);
    expect(row?.startsAt).toBe(Date.parse(`${open.date}T${open.time}:00Z`));

    await base.owner.mutation(api.quizzes.setQuizQuestions, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      quizId: created.quizId,
      questions: mixedQuestions(),
    });
    const detail = await base.owner.query(api.quizzes.facultyQuizDetail, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      quizId: created.quizId,
    });
    expect(detail.quiz.questionCount).toBe(5);
    expect(detail.quiz.totalMarks).toBe(FULL_TOTAL);
    expect(detail.counts.eligible).toBe(2); // both enrolled students
    // Teacher view carries the answer key.
    expect(detail.questions[0].correctOptionIds).toEqual(["b"]);

    const published = await base.owner.mutation(api.quizzes.publishQuiz, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      quizId: created.quizId,
    });
    expect(published.status).toBe("published");
    expect(published.totalMarks).toBe(FULL_TOTAL);
  });

  it("converts wall times using the school timezone, not the browser", async () => {
    const base = await setupBase();
    // Same wall clock, but the school sits in IST (+05:30).
    await base.t.run(async (ctx) => {
      await ctx.db.patch(base.tenant.schoolId, { timezone: "Asia/Kolkata" });
    });
    const created = await base.owner.mutation(
      api.quizzes.createQuiz,
      quizArgs(base, { startDate: "2026-07-15", startTime: "10:00", endDate: "2026-07-15", endTime: "11:00" }),
    );
    const row = await base.t.run((ctx) => ctx.db.get(created.quizId));
    expect(row?.startsAt).toBe(Date.UTC(2026, 6, 15, 4, 30));
    expect(row?.timezone).toBe("Asia/Kolkata");
  });

  it("rejects invalid questions and empty publication", async () => {
    const base = await setupBase();
    const created = await base.owner.mutation(api.quizzes.createQuiz, quizArgs(base));

    // Publishing with no questions is refused.
    await expect(
      base.owner.mutation(api.quizzes.publishQuiz, {
        organizationId: base.tenant.organizationId,
        schoolId: base.tenant.schoolId,
        quizId: created.quizId,
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    // Single choice with two "correct" answers.
    await expect(
      base.owner.mutation(api.quizzes.setQuizQuestions, {
        organizationId: base.tenant.organizationId,
        schoolId: base.tenant.schoolId,
        quizId: created.quizId,
        questions: [
          {
            type: "single",
            text: "Pick one",
            marks: 1,
            options: [
              { id: "a", text: "A" },
              { id: "b", text: "B" },
            ],
            correctOptionIds: ["a", "b"],
          },
        ],
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    // Correct answer that is not one of the options.
    await expect(
      base.owner.mutation(api.quizzes.setQuizQuestions, {
        organizationId: base.tenant.organizationId,
        schoolId: base.tenant.schoolId,
        quizId: created.quizId,
        questions: [
          {
            type: "single",
            text: "Pick one",
            marks: 1,
            options: [
              { id: "a", text: "A" },
              { id: "b", text: "B" },
            ],
            correctOptionIds: ["z"],
          },
        ],
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    // Fill-in-the-blank with no accepted answers.
    await expect(
      base.owner.mutation(api.quizzes.setQuizQuestions, {
        organizationId: base.tenant.organizationId,
        schoolId: base.tenant.schoolId,
        quizId: created.quizId,
        questions: [{ type: "fill_blank", text: "Complete this", marks: 1 }],
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });
  });

  it("scopes authoring to the teacher's assigned section and subject", async () => {
    const base = await setupBase();
    const teacher = await makeTeacher(base);
    const otherTeacher = await makeMember(base, "other-teacher@quiz.test");

    // Class teacher of section A may author there.
    const ok = await teacher.identity.mutation(api.quizzes.createQuiz, quizArgs(base));
    expect(ok.quizId).toBeTruthy();

    // Section B belongs to nobody yet — no assignment, no class teaching.
    await expect(
      teacher.identity.mutation(
        api.quizzes.createQuiz,
        quizArgs(base, { sectionId: base.sectionBId }),
      ),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });

    // A teacher with no assignment at all cannot author.
    await expect(
      otherTeacher.identity.mutation(api.quizzes.createQuiz, quizArgs(base)),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });

    // Academic scope references must belong to this school.
    await expect(
      teacher.identity.mutation(
        api.quizzes.createQuiz,
        quizArgs(base, { subjectId: base.otherSubjectId, sectionId: base.sectionBId }),
      ),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });
  });

  it("freezes published quizzes: questions and timing become immutable", async () => {
    const base = await setupBase();
    const quizId = await createPublishedQuiz(base);

    await expect(
      base.owner.mutation(api.quizzes.setQuizQuestions, {
        organizationId: base.tenant.organizationId,
        schoolId: base.tenant.schoolId,
        quizId,
        questions: mixedQuestions(),
      }),
    ).rejects.toMatchObject({ data: { code: "CONFLICT" } });

    const late = when(90 * MINUTE);
    await expect(
      base.owner.mutation(api.quizzes.updateQuiz, {
        organizationId: base.tenant.organizationId,
        schoolId: base.tenant.schoolId,
        quizId,
        endDate: late.date,
        endTime: late.time,
        startDate: when(-1 * MINUTE).date,
        startTime: when(-1 * MINUTE).time,
      }),
    ).rejects.toMatchObject({ data: { code: "CONFLICT" } });

    // Non-grading metadata may still be corrected.
    const updated = await base.owner.mutation(api.quizzes.updateQuiz, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      quizId,
      title: "Week 4 — Algebra practice (corrected)",
      instructions: "Show all working.",
    });
    expect(updated.quizId).toBe(quizId);
    const row = await base.t.run((ctx) => ctx.db.get(quizId));
    expect(row?.title).toBe("Week 4 — Algebra practice (corrected)");
    expect(row?.instructions).toBe("Show all working.");
  });

  it("keeps bank edits from changing a published quiz snapshot", async () => {
    const base = await setupBase();
    const bankQuestionId = await base.owner.mutation(api.quizzes.bankCreate, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      subjectId: base.subjectId,
      topic: "Multiplication",
      question: {
        type: "single",
        text: "What is 7 x 8?",
        marks: 2,
        options: [
          { id: "a", text: "54" },
          { id: "b", text: "56" },
        ],
        correctOptionIds: ["b"],
      },
    });

    const created = await base.owner.mutation(api.quizzes.createQuiz, quizArgs(base));
    await base.owner.mutation(api.quizzes.setQuizQuestions, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      quizId: created.quizId,
      questions: [
        {
          type: "single",
          text: "What is 7 x 8?",
          marks: 2,
          options: [
            { id: "a", text: "54" },
            { id: "b", text: "56" },
          ],
          correctOptionIds: ["b"],
          sourceBankQuestionId: bankQuestionId.id,
        },
      ],
    });
    await base.owner.mutation(api.quizzes.publishQuiz, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      quizId: created.quizId,
    });

    // Editing the bank question never rewrites the published snapshot.
    await base.owner.mutation(api.quizzes.bankUpdate, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      bankQuestionId: bankQuestionId.id,
      question: {
        type: "single",
        text: "What is 6 x 9 now?",
        marks: 2,
        options: [
          { id: "a", text: "54" },
          { id: "b", text: "56" },
        ],
        correctOptionIds: ["a"],
      },
    });

    const detail = await base.owner.query(api.quizzes.facultyQuizDetail, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      quizId: created.quizId,
    });
    expect(detail.questions[0].text).toBe("What is 7 x 8?");
    expect(detail.questions[0].correctOptionIds).toEqual(["b"]);

    // Bank questions are visible to staff, never to students.
    const bank = await base.owner.query(api.quizzes.bankList, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
    });
    expect(bank.items).toHaveLength(1);
    expect(bank.canManage).toBe(true);
  });
});

/* -------------------------------------------------------------------------- */
/* Student attempts                                                          */
/* -------------------------------------------------------------------------- */

async function quizQuestionIds(t: Tester, quizId: Id<"quizzes">): Promise<string[]> {
  const rows = await t.run(async (ctx) => {
    const all = await ctx.db
      .query("quizQuestions")
      .withIndex("by_quiz", (q) => q.eq("quizId", quizId))
      .collect();
    return all.sort((a, b) => a.order - b.order);
  });
  return rows.map((row) => row._id as string);
}

describe("student attempts", () => {
  it("lets an eligible student start, resume, save and submit idempotently", async () => {
    const base = await setupBase();
    const student = await linkStudent(base, "aarav1@quiz.test");
    const quizId = await createPublishedQuiz(base);
    const ids = await quizQuestionIds(base.t, quizId);
    const args = {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      quizId,
    };

    // Before starting: metadata only, no questions, no keys.
    const before = await student.query(api.quizzes.studentQuizDetail, args);
    expect(before.questions).toHaveLength(0);
    expect(before.activeAttempt).toBeNull();
    expect(before.canStart).toBe(true);
    expect(before.result).toBeNull();

    const started = await student.mutation(api.quizzes.studentStartAttempt, args);
    expect(started.status).toBe("in_progress");
    // Duplicate start resumes the same attempt instead of creating another.
    const duplicate = await student.mutation(api.quizzes.studentStartAttempt, args);
    expect(duplicate.attemptId).toBe(started.attemptId);
    expect(duplicate.resumed).toBe(true);

    const attempts = await base.t.run(async (ctx) =>
      ctx.db
        .query("quizAttempts")
        .withIndex("by_quiz", (q) => q.eq("quizId", quizId))
        .collect(),
    );
    expect(attempts).toHaveLength(1);

    // Running attempt exposes questions but never the answer key.
    const running = await student.query(api.quizzes.studentQuizDetail, args);
    expect(running.questions).toHaveLength(5);
    for (const question of running.questions) {
      expect(question.correctOptionIds).toEqual([]);
      expect(question.acceptedAnswers).toEqual([]);
      expect(question.explanation).toBeNull();
    }

    await student.mutation(api.quizzes.studentSaveAnswer, {
      ...args,
      attemptId: started.attemptId,
      questionId: ids[0],
      answer: "b",
    });
    await student.mutation(api.quizzes.studentSaveAnswer, {
      ...args,
      attemptId: started.attemptId,
      questionId: ids[1],
      answer: ["a", "c"],
    });

    const resumed = await student.query(api.quizzes.studentQuizDetail, args);
    expect(resumed.activeAttempt?.answers).toMatchObject({
      [ids[0]]: "b",
      [ids[1]]: ["a", "c"],
    });

    // A forged option id is rejected by the server.
    await expect(
      student.mutation(api.quizzes.studentSaveAnswer, {
        ...args,
        attemptId: started.attemptId,
        questionId: ids[0],
        answer: "not-an-option",
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    const submitted = await student.mutation(api.quizzes.studentSubmitAttempt, {
      ...args,
      attemptId: started.attemptId,
    });
    expect(submitted.status).toBe("submitted");
    expect(submitted.gradingStatus).toBe("pending");
    expect(submitted.totalAwarded).toBeNull();

    // Repeated submit is idempotent: same outcome, no second grading pass.
    const again = await student.mutation(api.quizzes.studentSubmitAttempt, {
      ...args,
      attemptId: started.attemptId,
    });
    expect(again.duplicate).toBe(true);
    expect(again.submittedAt).toBe(submitted.submittedAt);

    // Submitted answers are frozen.
    await expect(
      student.mutation(api.quizzes.studentSaveAnswer, {
        ...args,
        attemptId: started.attemptId,
        questionId: ids[0],
        answer: "a",
      }),
    ).rejects.toMatchObject({ data: { code: "CONFLICT" } });

    const row = await base.t.run((ctx) => ctx.db.get(started.attemptId));
    // Only two answers were saved: 2 (single) + 4 (multiple) = 6, and
    // unanswered objective questions score zero.
    expect(row?.autoScore).toBe(6);
    expect(row?.manualGrades).toHaveLength(1);
    expect(row?.manualGrades[0].awarded).toBeNull();
    expect(row?.totalAwarded).toBeUndefined(); // pending ≠ zero
  });

  it("enforces eligibility, windows, attempt limits and deadlines", async () => {
    const base = await setupBase();
    const student = await linkStudent(base, "aarav2@quiz.test");
    const args = (quizId: Id<"quizzes">) => ({
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      quizId,
    });

    // Not open yet.
    const future = await base.owner.mutation(
      api.quizzes.createQuiz,
      quizArgs(base, {
        startDate: when(60 * MINUTE).date,
        startTime: when(60 * MINUTE).time,
        endDate: when(120 * MINUTE).date,
        endTime: when(120 * MINUTE).time,
      }),
    );
    await base.owner.mutation(api.quizzes.setQuizQuestions, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      quizId: future.quizId,
      questions: mixedQuestions(),
    });
    await base.owner.mutation(api.quizzes.publishQuiz, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      quizId: future.quizId,
    });
    await expect(
      student.mutation(api.quizzes.studentStartAttempt, args(future.quizId)),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    // Quiz for another section: this student is not enrolled there.
    const sectionBQuiz = await base.owner.mutation(
      api.quizzes.createQuiz,
      quizArgs(base, { sectionId: base.sectionBId }),
    );
    await base.owner.mutation(api.quizzes.setQuizQuestions, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      quizId: sectionBQuiz.quizId,
      questions: mixedQuestions(),
    });
    await base.owner.mutation(api.quizzes.publishQuiz, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      quizId: sectionBQuiz.quizId,
    });
    await expect(
      student.mutation(api.quizzes.studentStartAttempt, args(sectionBQuiz.quizId)),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });

    // Attempt limit: one attempt, then the door closes.
    const limited = await createPublishedQuiz(base, { maxAttempts: 1 });
    const first = await student.mutation(api.quizzes.studentStartAttempt, args(limited));
    await student.mutation(api.quizzes.studentSubmitAttempt, {
      ...args(limited),
      attemptId: first.attemptId,
    });
    await expect(
      student.mutation(api.quizzes.studentStartAttempt, args(limited)),
    ).rejects.toMatchObject({ data: { code: "CONFLICT" } });

    // An expired attempt still consumes its slot (no unlimited retries).
    const consumed = await createPublishedQuiz(base, { maxAttempts: 1 });
    const consumedAttempt = await student.mutation(
      api.quizzes.studentStartAttempt,
      args(consumed),
    );
    await base.t.run(async (ctx) => {
      await ctx.db.patch(consumedAttempt.attemptId, {
        expiresAt: Date.now() - 1000,
      });
    });
    await expect(
      student.mutation(api.quizzes.studentSaveAnswer, {
        ...args(consumed),
        attemptId: consumedAttempt.attemptId,
        questionId: (await quizQuestionIds(base.t, consumed))[0],
        answer: "b",
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });
    await expect(
      student.mutation(api.quizzes.studentStartAttempt, args(consumed)),
    ).rejects.toMatchObject({ data: { code: "CONFLICT" } });

    // Expiry is persisted when the student moves on to a fresh attempt.
    const twoAttempts = await createPublishedQuiz(base, { maxAttempts: 2 });
    const firstTry = await student.mutation(
      api.quizzes.studentStartAttempt,
      args(twoAttempts),
    );
    await base.t.run(async (ctx) => {
      await ctx.db.patch(firstTry.attemptId, { expiresAt: Date.now() - 1000 });
    });
    await expect(
      student.mutation(api.quizzes.studentSaveAnswer, {
        ...args(twoAttempts),
        attemptId: firstTry.attemptId,
        questionId: (await quizQuestionIds(base.t, twoAttempts))[0],
        answer: "b",
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });
    const secondTry = await student.mutation(
      api.quizzes.studentStartAttempt,
      args(twoAttempts),
    );
    expect(secondTry.attemptId).not.toBe(firstTry.attemptId);
    const firstRow = await base.t.run((ctx) => ctx.db.get(firstTry.attemptId));
    expect(firstRow?.status).toBe("expired");
    await student.mutation(api.quizzes.studentSubmitAttempt, {
      ...args(twoAttempts),
      attemptId: secondTry.attemptId,
    });
    await expect(
      student.mutation(api.quizzes.studentStartAttempt, args(twoAttempts)),
    ).rejects.toMatchObject({ data: { code: "CONFLICT" } });

    // Closed quiz refuses new attempts.
    const closed = await createPublishedQuiz(base);
    await base.owner.mutation(api.quizzes.closeQuiz, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      quizId: closed,
    });
    await expect(
      student.mutation(api.quizzes.studentStartAttempt, args(closed)),
    ).rejects.toMatchObject({ data: { code: "CONFLICT" } });
  });

  it("collapses concurrent starts into a single attempt", async () => {
    const base = await setupBase();
    const student = await linkStudent(base, "aarav3@quiz.test");
    const quizId = await createPublishedQuiz(base, { maxAttempts: 3 });
    const args = {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      quizId,
    };

    const results = await Promise.all([
      student.mutation(api.quizzes.studentStartAttempt, args),
      student.mutation(api.quizzes.studentStartAttempt, args),
      student.mutation(api.quizzes.studentStartAttempt, args),
      student.mutation(api.quizzes.studentStartAttempt, args),
    ]);
    const unique = new Set(results.map((result) => result.attemptId));
    expect(unique.size).toBe(1);

    const rows = await base.t.run(async (ctx) =>
      ctx.db
        .query("quizAttempts")
        .withIndex("by_quiz", (q) => q.eq("quizId", quizId))
        .collect(),
    );
    expect(rows).toHaveLength(1);
  });

  it("grades objective questions on the server and keeps manual work pending", async () => {
    const base = await setupBase();
    const student = await linkStudent(base, "aarav4@quiz.test");
    const quizId = await createPublishedQuiz(base, { maxAttempts: 2 });
    const ids = await quizQuestionIds(base.t, quizId);
    const args = {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      quizId,
    };

    const attempt = await student.mutation(api.quizzes.studentStartAttempt, args);
    const answers: [number, string | string[]][] = [
      [0, "b"], // single — correct (+2)
      [1, ["a"]], // multiple — partial, all-or-nothing (0)
      [2, "false"], // true/false — correct (+1)
      [3, "  PaRiS  "], // fill-blank — normalization (+2)
      [4, "7 x 8 = 56"], // short answer — manual
    ];
    for (const [position, answer] of answers) {
      await student.mutation(api.quizzes.studentSaveAnswer, {
        ...args,
        attemptId: attempt.attemptId,
        questionId: ids[position],
        answer,
      });
    }
    const submitted = await student.mutation(api.quizzes.studentSubmitAttempt, {
      ...args,
      attemptId: attempt.attemptId,
    });
    expect(submitted.gradingStatus).toBe("pending");

    const row = await base.t.run((ctx) => ctx.db.get(attempt.attemptId));
    expect(row?.autoScore).toBe(5); // 2 + 0 + 1 + 2

    // Teacher grading view carries the student's saved answers.
    const grading = await base.owner.query(api.quizzes.gradingDetail, {
      ...args,
      attemptId: attempt.attemptId,
    });
    expect(grading.attempt.answers[ids[4]]).toBe("7 x 8 = 56");
    const manualId = grading.questions.find((q) => q.type === "short_answer")!.id;

    // Marks outside the question's range, or grading objective questions,
    // are rejected.
    await expect(
      base.owner.mutation(api.quizzes.gradeAttempt, {
        ...args,
        attemptId: attempt.attemptId,
        grades: [{ questionId: manualId, awarded: 99 }],
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });
    await expect(
      base.owner.mutation(api.quizzes.gradeAttempt, {
        ...args,
        attemptId: attempt.attemptId,
        grades: [{ questionId: ids[0], awarded: 2 }],
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    const graded = await base.owner.mutation(api.quizzes.gradeAttempt, {
      ...args,
      attemptId: attempt.attemptId,
      grades: [{ questionId: manualId, awarded: 6, feedback: "Clear working." }],
      overallFeedback: "Good attempt.",
    });
    expect(graded.gradingStatus).toBe("complete");

    const finalRow = await base.t.run((ctx) => ctx.db.get(attempt.attemptId));
    expect(finalRow?.totalAwarded).toBe(11); // 5 objective + 6 manual

    // Grading is audited.
    const audits = await base.t.run(async (ctx) =>
      ctx.db
        .query("auditLogs")
        .withIndex("by_action_created", (q) => q.eq("action", "quiz.grade"))
        .collect(),
    );
    expect(audits.length).toBeGreaterThanOrEqual(1);
  });

  it("never lets a student touch another student's attempt or grade", async () => {
    const base = await setupBase();
    const studentA = await linkStudent(base, "aarav5@quiz.test");
    const studentBUserId = await makeUser(base.t, "isha5@quiz.test", "Isha Patel");
    const studentB = base.t.withIdentity({ subject: studentBUserId });
    const inviteB = await base.owner.mutation(internal.portals.prepareLinkInvitation, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      kind: "student",
      studentId: base.studentBId,
      email: "isha5@quiz.test",
    });
    await studentB.mutation(api.portals.acceptLinkInvitation, { token: inviteB.token });

    const quizId = await createPublishedQuiz(base);
    const args = {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      quizId,
    };
    const attemptA = await studentA.mutation(api.quizzes.studentStartAttempt, args);

    // Student B has their own scope; A's attempt id does not resolve for them.
    await expect(
      studentB.mutation(api.quizzes.studentSaveAnswer, {
        ...args,
        attemptId: attemptA.attemptId,
        questionId: (await quizQuestionIds(base.t, quizId))[0],
        answer: "b",
      }),
    ).rejects.toMatchObject({ data: { code: "NOT_FOUND" } });
    await expect(
      studentB.mutation(api.quizzes.studentSubmitAttempt, {
        ...args,
        attemptId: attemptA.attemptId,
      }),
    ).rejects.toMatchObject({ data: { code: "NOT_FOUND" } });

    // Students hold no grading, reporting or authoring permissions.
    await expect(
      studentA.query(api.quizzes.facultyQuizList, {
        organizationId: base.tenant.organizationId,
        schoolId: base.tenant.schoolId,
      }),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });
    await expect(
      studentA.mutation(api.quizzes.gradeAttempt, {
        ...args,
        attemptId: attemptA.attemptId,
        grades: [],
      }),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });
    await expect(
      studentA.query(api.quizzes.quizReport, args),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });
  });
});

/* -------------------------------------------------------------------------- */
/* Results, release policy, parents                                           */
/* -------------------------------------------------------------------------- */

describe("quiz results and release policy", () => {
  it("releases only after review, once every manual grade exists", async () => {
    const base = await setupBase();
    const student = await linkStudent(base, "aarav6@quiz.test");
    const quizId = await createPublishedQuiz(base, { releaseMode: "after_review" });
    const ids = await quizQuestionIds(base.t, quizId);
    const args = {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      quizId,
    };

    const attempt = await student.mutation(api.quizzes.studentStartAttempt, args);
    const fullAnswers: [number, string | string[]][] = [
      [0, "b"],
      [1, ["a", "c"]],
      [2, "false"],
      [3, "  paris "],
      [4, "7 x 8 = 56"],
    ];
    for (const [position, answer] of fullAnswers) {
      await student.mutation(api.quizzes.studentSaveAnswer, {
        ...args,
        attemptId: attempt.attemptId,
        questionId: ids[position],
        answer,
      });
    }
    await student.mutation(api.quizzes.studentSubmitAttempt, {
      ...args,
      attemptId: attempt.attemptId,
    });

    // Nothing is visible before release.
    const beforeRelease = await student.query(api.quizzes.studentQuizDetail, args);
    expect(beforeRelease.result).toBeNull();
    expect(beforeRelease.questions).toHaveLength(0); // no attempt running, no leak

    // Releasing with an unfinished manual grade is refused.
    await expect(
      base.owner.mutation(api.quizzes.releaseResults, args),
    ).rejects.toMatchObject({ data: { code: "CONFLICT" } });

    const manualId = (
      await base.owner.query(api.quizzes.gradingDetail, {
        ...args,
        attemptId: attempt.attemptId,
      })
    ).questions.find((question) => question.type === "short_answer")!.id;
    await base.owner.mutation(api.quizzes.gradeAttempt, {
      ...args,
      attemptId: attempt.attemptId,
      grades: [{ questionId: manualId, awarded: 6, feedback: "Nicely done." }],
      overallFeedback: "Strong week.",
    });

    const released = await base.owner.mutation(api.quizzes.releaseResults, args);
    expect(released.resultsPublishedAt).toBeGreaterThan(0);

    const after = await student.query(api.quizzes.studentQuizDetail, args);
    expect(after.result).not.toBeNull();
    expect(after.result!.totalAwarded).toBe(15);
    expect(after.result!.percentageBps).toBe(10000);
    expect(after.result!.correctCount).toBe(4);
    expect(after.result!.pendingManualCount).toBe(0);
    expect(after.result!.feedback).toBe("Strong week.");
    // reviewAllowed=true: keys are revealed only now, after release.
    const single = after.result!.review.find((item) =>
      item.correctAnswer?.includes("b"),
    );
    expect(single).toBeTruthy();

    const audits = await base.t.run(async (ctx) =>
      ctx.db
        .query("auditLogs")
        .withIndex("by_action_created", (q) =>
          q.eq("action", "quiz.results.release"),
        )
        .collect(),
    );
    expect(audits).toHaveLength(1);
  });

  it("auto-releases immediate-mode quizzes and hides keys when review is off", async () => {
    const base = await setupBase();
    const student = await linkStudent(base, "aarav7@quiz.test");

    // Immediate release, review disabled: score yes, answer key never.
    const quizId = await createPublishedQuiz(base, {
      releaseMode: "immediate",
      reviewAllowed: false,
    });
    const ids = await quizQuestionIds(base.t, quizId);
    const args = {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      quizId,
    };
    const attempt = await student.mutation(api.quizzes.studentStartAttempt, args);
    await student.mutation(api.quizzes.studentSaveAnswer, {
      ...args,
      attemptId: attempt.attemptId,
      questionId: ids[0],
      answer: "b",
    });
    await student.mutation(api.quizzes.studentSubmitAttempt, {
      ...args,
      attemptId: attempt.attemptId,
    });

    // Manual grading is pending, so no final total exists yet — and none is
    // faked as zero.
    const pending = await student.query(api.quizzes.studentQuizDetail, args);
    expect(pending.result).toBeNull(); // grading incomplete → not released yet

    const grading = await base.owner.query(api.quizzes.gradingDetail, {
      ...args,
      attemptId: attempt.attemptId,
    });
    const manualId = grading.questions.find((q) => q.type === "short_answer")!.id;
    await base.owner.mutation(api.quizzes.gradeAttempt, {
      ...args,
      attemptId: attempt.attemptId,
      grades: [{ questionId: manualId, awarded: 0 }],
    });

    // Immediate mode: released the moment grading completes. Only the single
    // choice question was answered, so the score is 2 (unanswered objective
    // questions score zero; the manual answer was graded 0).
    const released = await student.query(api.quizzes.studentQuizDetail, args);
    expect(released.result).not.toBeNull();
    expect(released.result!.totalAwarded).toBe(2);
    for (const item of released.result!.review) {
      expect(item.correctAnswer).toBeNull();
      expect(item.explanation).toBeNull();
    }
  });

  it("shows parents only released results for verified linked children", async () => {
    const base = await setupBase();
    const student = await linkStudent(base, "aarav8@quiz.test");
    const parent = await linkGuardian(base, "aarav.g@quiz.test");
    const quizId = await createPublishedQuiz(base, { releaseMode: "immediate" });
    const ids = await quizQuestionIds(base.t, quizId);
    const studentArgs = {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      quizId,
    };

    const attempt = await student.mutation(api.quizzes.studentStartAttempt, studentArgs);
    await student.mutation(api.quizzes.studentSaveAnswer, {
      ...studentArgs,
      attemptId: attempt.attemptId,
      questionId: ids[0],
      answer: "b",
    });
    await student.mutation(api.quizzes.studentSubmitAttempt, {
      ...studentArgs,
      attemptId: attempt.attemptId,
    });
    const grading = await base.owner.query(api.quizzes.gradingDetail, {
      ...studentArgs,
      attemptId: attempt.attemptId,
    });
    const manualId = grading.questions.find((q) => q.type === "short_answer")!.id;
    await base.owner.mutation(api.quizzes.gradeAttempt, {
      ...studentArgs,
      attemptId: attempt.attemptId,
      grades: [{ questionId: manualId, awarded: 6 }],
    });

    const parentArgs = {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      studentId: base.studentAId,
    };
    // Released (immediate + fully graded) → visible to the verified guardian.
    const visible = await parent.query(api.quizzes.parentChildQuizzes, parentArgs);
    expect(visible.items).toHaveLength(1);
    // 2 objective points (one answered question) + 6 manual points graded.
    expect(visible.items[0].totalAwarded).toBe(8);
    // The response shape carries no answers or keys.
    expect(Object.keys(visible.items[0]).sort()).not.toContain("answers");

    // Another family's child is unreachable through this guardian's link.
    await expect(
      parent.query(api.quizzes.parentChildQuizzes, {
        ...parentArgs,
        studentId: base.studentBId,
      }),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });

    // Unauthenticated callers get nothing.
    await expect(base.t.query(api.quizzes.parentChildQuizzes, parentArgs)).rejects
      .toMatchObject({ data: { code: "UNAUTHENTICATED" } });
  });
});

/* -------------------------------------------------------------------------- */
/* Security, tenant isolation and reports                                     */
/* -------------------------------------------------------------------------- */

describe("quiz security and reports", () => {
  it("rejects anonymous and cross-tenant access everywhere", async () => {
    const base = await setupBase();
    const quizId = await createPublishedQuiz(base);
    const args = {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      quizId,
    };

    await expect(
      base.t.query(api.quizzes.facultyQuizList, {
        organizationId: base.tenant.organizationId,
        schoolId: base.tenant.schoolId,
      }),
    ).rejects.toMatchObject({ data: { code: "UNAUTHENTICATED" } });
    await expect(base.t.mutation(api.quizzes.studentStartAttempt, args)).rejects
      .toMatchObject({ data: { code: "UNAUTHENTICATED" } });
    await expect(base.t.query(api.quizzes.quizReport, args)).rejects.toMatchObject({
      data: { code: "UNAUTHENTICATED" },
    });

    // Another tenant's owner cannot reach this school's quizzes at all.
    const otherOwnerId = await makeUser(base.t, "owner-beta@quiz.test", "Beta Owner");
    const otherTenant = await provision(base.t, otherOwnerId, "Beta");
    const otherOwner = base.t.withIdentity({ subject: otherOwnerId });
    const rejected = { data: { code: expect.stringMatching(/FORBIDDEN|NOT_FOUND/) } };
    await expect(
      otherOwner.query(api.quizzes.facultyQuizList, {
        organizationId: otherTenant.organizationId,
        schoolId: base.tenant.schoolId,
      }),
    ).rejects.toMatchObject(rejected);
    await expect(otherOwner.query(api.quizzes.quizReport, args)).rejects.toMatchObject(
      rejected,
    );
  });

  it("limits teachers to the sections and subjects they actually teach", async () => {
    const base = await setupBase();
    const teacherA = await makeTeacher(base, "teacher-a@quiz.test");
    const teacherB = await makeMember(base, "teacher-b@quiz.test", "teacher");

    // Owner (academic.manage) authors quizzes for both sections.
    const quizA = await createPublishedQuiz(base);
    const quizB = await createPublishedQuiz(base, { sectionId: base.sectionBId });

    const list = await teacherA.identity.query(api.quizzes.facultyQuizList, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
    });
    expect(list.items.map((item) => item.id)).toContain(quizA);
    expect(list.items.map((item) => item.id)).not.toContain(quizB);

    // Section B's quiz is invisible to the section A class teacher.
    const argsB = {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      quizId: quizB,
    };
    await expect(
      teacherA.identity.query(api.quizzes.facultyQuizDetail, argsB),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });
    await expect(teacherA.identity.query(api.quizzes.quizReport, argsB)).rejects
      .toMatchObject({ data: { code: "FORBIDDEN" } });

    // A read-only auditor role has report permission but no teaching scope.
    const auditor = await makeMember(base, "auditor@quiz.test", "auditor");
    await expect(
      auditor.identity.query(api.quizzes.quizReport, {
        organizationId: base.tenant.organizationId,
        schoolId: base.tenant.schoolId,
        quizId: quizA,
      }),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });

    // A teacher without any assignment sees an honest empty scope.
    const empty = await teacherB.identity.query(api.quizzes.facultyQuizList, {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
    });
    expect(empty.hasScope).toBe(false);
    expect(empty.items).toHaveLength(0);
  });

  it("reports participation with explicit denominators and exports CSV", async () => {
    const base = await setupBase();
    const student = await linkStudent(base, "aarav9@quiz.test");
    // Single auto-graded question so grading completes at submission.
    const quizId = await createPublishedQuiz(base, {
      releaseMode: "immediate",
    }, {
      questions: [
        {
          type: "single",
          text: "What is 7 x 8?",
          marks: 5,
          options: [
            { id: "a", text: "54" },
            { id: "b", text: "56" },
          ],
          correctOptionIds: ["b"],
        },
      ],
    });
    const ids = await quizQuestionIds(base.t, quizId);
    const args = {
      organizationId: base.tenant.organizationId,
      schoolId: base.tenant.schoolId,
      quizId,
    };
    const attempt = await student.mutation(api.quizzes.studentStartAttempt, args);
    await student.mutation(api.quizzes.studentSaveAnswer, {
      ...args,
      attemptId: attempt.attemptId,
      questionId: ids[0],
      answer: "b",
    });
    await student.mutation(api.quizzes.studentSubmitAttempt, {
      ...args,
      attemptId: attempt.attemptId,
    });

    const report = await base.owner.query(api.quizzes.quizReport, args);
    expect(report.denominators).toMatchObject({
      eligible: 2,
      started: 1,
      submitted: 1,
      graded: 1,
      pendingGrading: 0,
      missing: 1, // the student who never started — never counted as zero
    });
    expect(report.scores).toMatchObject({ average: 5, highest: 5, lowest: 5 });
    expect(report.questionStats[0]).toMatchObject({
      answered: 1,
      correct: 1,
      correctRateBps: 10000,
    });
    const missingRow = report.rows.find((row) => row.attemptState === "not_started");
    expect(missingRow?.awarded).toBeNull();

    const csv = await base.owner.mutation(api.quizzes.quizReportCsv, args);
    expect(csv.rowCount).toBe(2);
    expect(csv.csv.split("\n")).toHaveLength(3); // header + 2 students
    expect(csv.csv).toContain("Aarav Sharma");
    const exports = await base.t.run(async (ctx) =>
      ctx.db
        .query("auditLogs")
        .withIndex("by_action_created", (q) => q.eq("action", "quiz.export"))
        .collect(),
    );
    expect(exports).toHaveLength(1);
  });
});
