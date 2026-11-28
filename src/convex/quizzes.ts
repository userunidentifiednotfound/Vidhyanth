/**
 * Quizzes — weekly tests and class tests (short assessments).
 *
 * Deliberately separate from the Phase 9 examination engine: a quiz is one
 * teacher-authored assessment for one section with its own question snapshot,
 * attempts and grading, and its results never feed exam results or report
 * cards.
 *
 * Security and correctness model:
 *  - Teacher operations resolve the caller's school membership through
 *    `schoolContext` with a `quiz.*` permission, then verify the caller really
 *    teaches the quiz's class/section/subject (class teacher, active faculty
 *    assignment, or an academic administrator).
 *  - Student operations resolve the student record from the verified portal
 *    link — the client never supplies a student id or school id it is not
 *    already authorized for.
 *  - Answer keys live only in `quizQuestions` (and the question bank) and are
 *    stripped from every student/parent-facing response until review release.
 *  - Attempt windows, attempt limits, deadlines and grading are enforced on
 *    the server from the database clock. There is no background scheduler in
 *    this deployment: expiry of an idle attempt is applied lazily on the next
 *    server operation against that attempt (documented in QUIZZES.md).
 *  - Scheduling inputs are wall-clock times in the school's configured
 *    timezone and are converted to epoch milliseconds on the server, so the
 *    browser timezone never influences the attempt window.
 */

import { v } from "convex/values";
import { Doc, Id } from "./_generated/dataModel";
import { MutationCtx, QueryCtx, mutation, query } from "./_generated/server";
import { appError, appFieldErrors } from "./lib/errors";
import { SchoolContext, auditSchool, schoolContext } from "./lib/school";
import { requireEntitlement } from "./lib/subscription";

type DbCtx = QueryCtx | MutationCtx;

/* -------------------------------------------------------------------------- */
/* Validators                                                                 */
/* -------------------------------------------------------------------------- */

const questionTypeValidator = v.union(
  v.literal("single"),
  v.literal("multiple"),
  v.literal("true_false"),
  v.literal("short_answer"),
  v.literal("fill_blank"),
);

const optionValidator = v.object({ id: v.string(), text: v.string() });

const questionInputValidator = v.object({
  type: questionTypeValidator,
  text: v.string(),
  options: v.optional(v.array(optionValidator)),
  correctOptionIds: v.optional(v.array(v.string())),
  acceptedAnswers: v.optional(v.array(v.string())),
  marks: v.number(),
  explanation: v.optional(v.string()),
  sourceBankQuestionId: v.optional(v.id("quizBankQuestions")),
});

type QuestionInput = {
  type: "single" | "multiple" | "true_false" | "short_answer" | "fill_blank";
  text: string;
  options?: { id: string; text: string }[];
  correctOptionIds?: string[];
  acceptedAnswers?: string[];
  marks: number;
  explanation?: string;
  sourceBankQuestionId?: Id<"quizBankQuestions">;
};

export type StoredQuestion = {
  type: QuestionInput["type"];
  text: string;
  options: { id: string; text: string }[];
  correctOptionIds: string[];
  acceptedAnswers: string[];
  marks: number;
  explanation?: string;
  sourceBankQuestionId?: Id<"quizBankQuestions">;
};

const categoryValidator = v.union(
  v.literal("weekly_test"),
  v.literal("practice"),
  v.literal("chapter_test"),
  v.literal("class_test"),
);

/* -------------------------------------------------------------------------- */
/* Time — school timezone, never the browser clock                            */
/* -------------------------------------------------------------------------- */

const DEFAULT_TIMEZONE = "Asia/Kolkata";
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^\d{2}:\d{2}$/;

function schoolTimezone(school: Doc<"schools">): string {
  return school.timezone?.trim() || DEFAULT_TIMEZONE;
}

/** Offset of `timeZone` from UTC at the given instant, in milliseconds. */
function zoneOffsetMs(utcMs: number, timeZone: string): number {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const parts = formatter.formatToParts(new Date(utcMs));
  const get = (type: string) =>
    Number(parts.find((part) => part.type === type)?.value ?? "0");
  const asUtc = Date.UTC(
    get("year"),
    get("month") - 1,
    get("day"),
    get("hour"),
    get("minute"),
    get("second"),
  );
  return asUtc - utcMs;
}

/**
 * Converts a wall-clock date + time in `timeZone` to epoch milliseconds.
 * Two passes handle DST-ambiguous instants deterministically; school term
 * scheduling is never close enough to a DST edge for this to matter.
 */
export function localToUtc(date: string, time: string, timeZone: string): number {
  if (!DATE_RE.test(date)) {
    throw appFieldErrors({ startDate: "Use a date in YYYY-MM-DD format." });
  }
  if (!TIME_RE.test(time)) {
    throw appFieldErrors({ startTime: "Use a time in HH:MM format." });
  }
  const [year, month, day] = date.split("-").map(Number);
  const [hour, minute] = time.split(":").map(Number);
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    throw appFieldErrors({ startDate: "That date does not exist." });
  }
  if (hour > 23 || minute > 59) {
    throw appFieldErrors({ startTime: "That time does not exist." });
  }
  const naive = Date.UTC(year, month - 1, day, hour, minute, 0);
  let utc = naive - zoneOffsetMs(naive, timeZone);
  utc = naive - zoneOffsetMs(utc, timeZone);
  return utc;
}

/* -------------------------------------------------------------------------- */
/* Question validation                                                        */
/* -------------------------------------------------------------------------- */

const MAX_QUESTIONS = 100;
const MAX_QUESTION_CHARS = 4000;
const MAX_OPTION_CHARS = 500;
const MAX_OPTIONS = 8;
const MAX_ACCEPTED_ANSWERS = 10;
const MAX_MARKS_PER_QUESTION = 100;

function cleanQuestionText(value: string, label: string): string {
  const cleaned = value.trim().replace(/\s+/g, " ");
  if (cleaned.length < 2 || cleaned.length > MAX_QUESTION_CHARS) {
    throw appFieldErrors({
      [label]: "Question text must be between 2 and 4000 characters.",
    });
  }
  return cleaned;
}

/**
 * Documented normalization for accepted fill-in-the-blank answers: trim,
 * collapse internal whitespace to a single space and compare case-insensitively.
 * Matching is exact after normalization — no fuzzy or partial matching that
 * could silently award marks.
 */
export function normalizeAccepted(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLowerCase();
}

function validateQuestion(
  raw: QuestionInput,
  index: number,
): StoredQuestion {
  const where = `questions.${index}`;
  const text = cleanQuestionText(raw.text ?? "", where);

  if (!Number.isFinite(raw.marks) || raw.marks < 1 || raw.marks > MAX_MARKS_PER_QUESTION) {
    throw appFieldErrors({
      [`${where}.marks`]: `Marks must be between 1 and ${MAX_MARKS_PER_QUESTION}.`,
    });
  }
  if (!Number.isInteger(raw.marks)) {
    throw appFieldErrors({ [`${where}.marks`]: "Marks must be a whole number." });
  }

  const base: StoredQuestion = {
    type: raw.type,
    text,
    options: [],
    correctOptionIds: [],
    acceptedAnswers: [],
    marks: raw.marks,
    explanation: raw.explanation?.trim() || undefined,
    sourceBankQuestionId: raw.sourceBankQuestionId,
  };

  if (raw.type === "true_false") {
    if (raw.correctOptionIds?.length !== 1 || !["true", "false"].includes(raw.correctOptionIds[0])) {
      throw appFieldErrors({
        [`${where}.correctOptionIds`]: "True/false questions need one correct answer.",
      });
    }
    return {
      ...base,
      options: [
        { id: "true", text: "True" },
        { id: "false", text: "False" },
      ],
      correctOptionIds: [raw.correctOptionIds[0]],
    };
  }

  if (raw.type === "short_answer") {
    // Manually graded: no automatic correct answer by design.
    return base;
  }

  if (raw.type === "fill_blank") {
    const accepted = (raw.acceptedAnswers ?? [])
      .map((entry) => entry.trim())
      .filter((entry) => entry.length > 0);
    if (accepted.length === 0) {
      throw appFieldErrors({
        [`${where}.acceptedAnswers`]:
          "Fill-in-the-blank questions need at least one accepted answer.",
      });
    }
    if (accepted.length > MAX_ACCEPTED_ANSWERS) {
      throw appFieldErrors({
        [`${where}.acceptedAnswers`]: `At most ${MAX_ACCEPTED_ANSWERS} accepted answers.`,
      });
    }
    for (const entry of accepted) {
      if (entry.length > MAX_OPTION_CHARS) {
        throw appFieldErrors({
          [`${where}.acceptedAnswers`]: "Accepted answers are too long.",
        });
      }
    }
    return { ...base, acceptedAnswers: accepted };
  }

  // Objective option-based questions.
  const options = raw.options ?? [];
  if (options.length < 2 || options.length > MAX_OPTIONS) {
    throw appFieldErrors({
      [`${where}.options`]: `Provide between 2 and ${MAX_OPTIONS} options.`,
    });
  }
  const seenIds = new Set<string>();
  const normalizedOptions = options.map((option, optionIndex) => {
    const id = option.id?.trim();
    const optionText = option.text?.trim();
    if (!id || !optionText) {
      throw appFieldErrors({
        [`${where}.options`]: `Option ${optionIndex + 1} needs an id and text.`,
      });
      }
    if (seenIds.has(id)) {
      throw appFieldErrors({
        [`${where}.options`]: `Duplicate option id "${id}".`,
      });
    }
    if (optionText.length > MAX_OPTION_CHARS) {
      throw appFieldErrors({
        [`${where}.options`]: "Option text is too long.",
      });
    }
    seenIds.add(id);
    return { id, text: optionText };
  });

  const correct = raw.correctOptionIds ?? [];
  if (raw.type === "single" && correct.length !== 1) {
    throw appFieldErrors({
      [`${where}.correctOptionIds`]: "Multiple-choice questions need one correct option.",
    });
  }
  if (raw.type === "multiple" && correct.length < 2) {
    throw appFieldErrors({
      [`${where}.correctOptionIds`]:
        "Multiple-answer questions need at least two correct options.",
    });
  }
  for (const id of correct) {
    if (!seenIds.has(id)) {
      throw appFieldErrors({
        [`${where}.correctOptionIds`]: `Correct option "${id}" is not one of the options.`,
      });
    }
  }

  return { ...base, options: normalizedOptions, correctOptionIds: [...correct] };
}

function totalMarksOf(questions: StoredQuestion[]): number {
  return questions.reduce((sum, question) => sum + question.marks, 0);
}

/* -------------------------------------------------------------------------- */
/* Authorization contexts                                                     */
/* -------------------------------------------------------------------------- */

/**
 * School-scoped membership id for the caller in this school (mirrors the
 * faculty portal): used for class-teacher and faculty-assignment lookups.
 */
function membershipIdOf(context: SchoolContext): Id<"memberships"> {
  const matched = context.access.matched;
  const exact = matched.find(
    (entry) => entry.membership.schoolId === context.school._id,
  );
  if (exact) return exact.membership._id;
  if (matched.length > 0) return matched[0].membership._id;
  throw appError("FORBIDDEN", "You are not a member of this school.");
}

interface AcademicTarget {
  academicYearId: Id<"academicYears">;
  termId?: Id<"terms">;
  classId: Id<"classes">;
  sectionId: Id<"sections">;
  subjectId: Id<"subjects">;
}

/**
 * Validates that every academic reference belongs to the authorized school
 * and is internally consistent (section → class, class/section → year,
 * term → year). Used before creating or retargeting a quiz.
 */
async function validateAcademicScope(
  ctx: DbCtx,
  school: Doc<"schools">,
  target: AcademicTarget,
): Promise<void> {
  const year = await ctx.db.get(target.academicYearId);
  if (!year || year.schoolId !== school._id) {
    throw appFieldErrors({ academicYearId: "That academic year is not available." });
  }
  const cls = await ctx.db.get(target.classId);
  if (!cls || cls.schoolId !== school._id || cls.academicYearId !== year._id) {
    throw appFieldErrors({ classId: "That class is not available in this academic year." });
  }
  const section = await ctx.db.get(target.sectionId);
  if (
    !section ||
    section.schoolId !== school._id ||
    section.classId !== target.classId ||
    section.academicYearId !== year._id ||
    section.status !== "active"
  ) {
    throw appFieldErrors({ sectionId: "That section is not available in this class." });
  }
  const subject = await ctx.db.get(target.subjectId);
  if (!subject || subject.schoolId !== school._id) {
    throw appFieldErrors({ subjectId: "That subject is not available." });
  }
  if (target.termId) {
    const term = await ctx.db.get(target.termId);
    if (!term || term.schoolId !== school._id || term.academicYearId !== year._id) {
      throw appFieldErrors({ termId: "That term is not available in this academic year." });
    }
  }
}

/**
 * A teacher may author quizzes only for a section/subject they really teach:
 *  - they are the class teacher of the section, or
 *  - they hold an active faculty assignment for the same year (and term, when
 *    the quiz is term-scoped), class and subject covering the section, or
 *  - they hold `academic.manage` (school leadership/administration), which is
 *    checked separately by callers through `context.permissions`.
 */
/**
 * The caller's teaching scope as a reusable predicate input, so list queries
 * and per-quiz checks apply exactly the same rules.
 */
interface TeachingScope {
  isAdmin: boolean;
  classTeacherSections: Set<string>;
  assignments: Doc<"facultyAssignments">[];
}

async function teachingScopeOf(
  ctx: DbCtx,
  context: SchoolContext,
): Promise<TeachingScope> {
  const membershipId = membershipIdOf(context);
  const sections = await ctx.db
    .query("sections")
    .withIndex("by_school", (q) => q.eq("schoolId", context.school._id))
    .collect();
  const assignments = await ctx.db
    .query("facultyAssignments")
    .withIndex("by_school_faculty", (q) =>
      q.eq("schoolId", context.school._id).eq("facultyMembershipId", membershipId),
    )
    .collect();
  return {
    isAdmin: context.permissions.has("academic.manage"),
    classTeacherSections: new Set(
      sections
        .filter((section) => section.classTeacherMembershipId === membershipId)
        .map((section) => section._id as string),
    ),
    assignments,
  };
}

function scopeAllows(scope: TeachingScope, target: AcademicTarget): boolean {
  if (scope.isAdmin) return true;
  if (scope.classTeacherSections.has(target.sectionId as string)) return true;
  return scope.assignments.some(
    (assignment) =>
      assignment.status === "active" &&
      assignment.academicYearId === target.academicYearId &&
      assignment.classId === target.classId &&
      assignment.subjectId === target.subjectId &&
      (!assignment.sectionId || assignment.sectionId === target.sectionId) &&
      (!target.termId || assignment.termId === target.termId),
  );
}

async function assertTeachingScope(
  ctx: DbCtx,
  context: SchoolContext,
  target: AcademicTarget,
): Promise<void> {
  if (context.permissions.has("academic.manage")) return;

  const membershipId = membershipIdOf(context);
  const section = await ctx.db.get(target.sectionId);
  if (!section || section.schoolId !== context.school._id) {
    throw appError("NOT_FOUND", "That section is not available.");
  }
  if (section.classTeacherMembershipId === membershipId) return;

  const assignments = await ctx.db
    .query("facultyAssignments")
    .withIndex("by_school_faculty", (q) =>
      q.eq("schoolId", context.school._id).eq("facultyMembershipId", membershipId),
    )
    .collect();

  const authorized = assignments.some(
    (assignment) =>
      assignment.status === "active" &&
      assignment.academicYearId === target.academicYearId &&
      assignment.classId === target.classId &&
      assignment.subjectId === target.subjectId &&
      (!assignment.sectionId || assignment.sectionId === target.sectionId) &&
      (!target.termId || assignment.termId === target.termId),
  );
  if (!authorized) {
    throw appError(
      "FORBIDDEN",
      "You are not assigned to teach this class and subject, so you cannot manage quizzes for it.",
    );
  }
}

async function loadQuizOrThrow(
  ctx: DbCtx,
  schoolId: Id<"schools">,
  quizId: Id<"quizzes">,
): Promise<Doc<"quizzes">> {
  const quiz = await ctx.db.get(quizId);
  if (!quiz || quiz.schoolId !== schoolId) {
    throw appError("NOT_FOUND", "That quiz is not available at this school.");
  }
  return quiz;
}

async function quizQuestionsOf(
  ctx: DbCtx,
  quizId: Id<"quizzes">,
): Promise<Doc<"quizQuestions">[]> {
  const rows = await ctx.db
    .query("quizQuestions")
    .withIndex("by_quiz", (q) => q.eq("quizId", quizId))
    .collect();
  return rows.sort((a, b) => a.order - b.order);
}

/** Quiz access for a teacher/admin after `schoolContext` has passed. */
async function quizForTeacher(
  ctx: DbCtx,
  context: SchoolContext,
  quizId: Id<"quizzes">,
): Promise<Doc<"quizzes">> {
  const quiz = await loadQuizOrThrow(ctx, context.school._id, quizId);
  await assertTeachingScope(ctx, context, {
    academicYearId: quiz.academicYearId,
    termId: quiz.termId,
    classId: quiz.classId,
    sectionId: quiz.sectionId,
    subjectId: quiz.subjectId,
  });
  return quiz;
}

/* -------------------------------------------------------------------------- */
/* Student and parent contexts                                                */
/* -------------------------------------------------------------------------- */

interface StudentQuizContext {
  context: SchoolContext;
  link: Doc<"portalLinks">;
  student: Doc<"students">;
}

/** Resolves the linked student from the authenticated user — never from args. */
async function studentQuizContext(
  ctx: DbCtx,
  organizationId: Id<"organizations">,
  schoolId: Id<"schools">,
): Promise<StudentQuizContext> {
  const context = await schoolContext(ctx, organizationId, schoolId, "quiz.attempt");
  const links = await ctx.db
    .query("portalLinks")
    .withIndex("by_user", (q) => q.eq("userId", context.access.userId))
    .collect();
  const link = links.find(
    (entry) =>
      entry.status === "active" &&
      entry.schoolId === schoolId &&
      entry.kind === "student",
  );
  if (!link) {
    throw appError(
      "NOT_FOUND",
      "Your account is not linked to a student record. Contact your school administrator.",
    );
  }
  const student = await ctx.db.get(link.studentId);
  if (!student || student.schoolId !== schoolId) {
    throw appError("NOT_FOUND", "That student record is no longer available.");
  }
  return { context, link, student };
}

/**
 * The student's active enrollment matching the quiz's academic scope. A
 * student without a valid enrollment for exactly this class/section/year is
 * never eligible, whatever the client claims.
 */
async function eligibleEnrollmentOf(
  ctx: DbCtx,
  quiz: Doc<"quizzes">,
  studentId: Id<"students">,
): Promise<Doc<"enrollments">> {
  const rows = await ctx.db
    .query("enrollments")
    .withIndex("by_student", (q) => q.eq("studentId", studentId))
    .collect();
  const enrollment = rows.find(
    (row) =>
      row.schoolId === quiz.schoolId &&
      row.status === "active" &&
      row.academicYearId === quiz.academicYearId &&
      row.classId === quiz.classId &&
      row.sectionId === quiz.sectionId &&
      row.enrollmentDate <= quiz.endsAt,
  );
  if (!enrollment) {
    throw appError(
      "FORBIDDEN",
      "You are not enrolled in the class this quiz was published for.",
    );
  }
  return enrollment;
}

/* -------------------------------------------------------------------------- */
/* Teacher / admin mutations                                                  */
/* -------------------------------------------------------------------------- */

function cleanTitle(value: string, field = "title"): string {
  const cleaned = value.trim().replace(/\s+/g, " ");
  if (cleaned.length < 3 || cleaned.length > 200) {
    throw appFieldErrors({ [field]: "Title must be between 3 and 200 characters." });
  }
  return cleaned;
}

function cleanOptional(value: string | undefined, field: string, max: number) {
  if (value === undefined) return undefined;
  const cleaned = value.trim();
  if (!cleaned) return undefined;
  if (cleaned.length > max) {
    throw appFieldErrors({ [field]: `${field} must be at most ${max} characters.` });
  }
  return cleaned;
}

function intInRange(
  value: number,
  field: string,
  min: number,
  max: number,
): number {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw appFieldErrors({ [field]: `${field} must be a whole number between ${min} and ${max}.` });
  }
  return value;
}

export const createQuiz = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    academicYearId: v.id("academicYears"),
    termId: v.optional(v.id("terms")),
    classId: v.id("classes"),
    sectionId: v.id("sections"),
    subjectId: v.id("subjects"),
    title: v.string(),
    description: v.optional(v.string()),
    instructions: v.optional(v.string()),
    category: categoryValidator,
    startDate: v.string(),
    startTime: v.string(),
    endDate: v.string(),
    endTime: v.string(),
    durationMinutes: v.number(),
    maxAttempts: v.number(),
    graceMinutes: v.number(),
    shuffleQuestions: v.boolean(),
    shuffleOptions: v.boolean(),
    reviewAllowed: v.boolean(),
    releaseMode: v.union(v.literal("immediate"), v.literal("after_review")),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "quiz.manage",
    );
    await requireEntitlement(ctx, args.organizationId, "examinations");

    const target: AcademicTarget = {
      academicYearId: args.academicYearId,
      termId: args.termId,
      classId: args.classId,
      sectionId: args.sectionId,
      subjectId: args.subjectId,
    };
    await validateAcademicScope(ctx, context.school, target);
    await assertTeachingScope(ctx, context, target);

    const timezone = schoolTimezone(context.school);
    const startsAt = localToUtc(args.startDate, args.startTime, timezone);
    const endsAt = localToUtc(args.endDate, args.endTime, timezone);
    if (endsAt <= startsAt) {
      throw appFieldErrors({ endDate: "The end of the quiz must be after its start." });
    }

    const now = Date.now();
    const quizId = await ctx.db.insert("quizzes", {
      organizationId: args.organizationId,
      schoolId: args.schoolId,
      academicYearId: args.academicYearId,
      termId: args.termId,
      classId: args.classId,
      sectionId: args.sectionId,
      subjectId: args.subjectId,
      facultyMembershipId: membershipIdOf(context),
      createdById: context.access.userId,
      title: cleanTitle(args.title),
      description: cleanOptional(args.description, "description", 2000),
      instructions: cleanOptional(args.instructions, "instructions", 4000),
      category: args.category,
      status: "draft",
      timezone,
      startsAt,
      endsAt,
      durationMinutes: intInRange(args.durationMinutes, "durationMinutes", 1, 480),
      maxAttempts: intInRange(args.maxAttempts, "maxAttempts", 1, 5),
      graceMinutes: intInRange(args.graceMinutes, "graceMinutes", 0, 30),
      shuffleQuestions: args.shuffleQuestions,
      shuffleOptions: args.shuffleOptions,
      reviewAllowed: args.reviewAllowed,
      releaseMode: args.releaseMode,
      totalMarks: 0,
      questionCount: 0,
      createdAt: now,
      updatedAt: now,
    });

    await auditSchool(ctx, context, {
      action: "quiz.create",
      resourceType: "quiz",
      resourceId: quizId,
      metadata: { title: cleanTitle(args.title), sectionId: args.sectionId },
    });
    return { quizId };
  },
});

export const updateQuiz = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    quizId: v.id("quizzes"),
    title: v.optional(v.string()),
    description: v.optional(v.string()),
    instructions: v.optional(v.string()),
    startDate: v.optional(v.string()),
    startTime: v.optional(v.string()),
    endDate: v.optional(v.string()),
    endTime: v.optional(v.string()),
    durationMinutes: v.optional(v.number()),
    maxAttempts: v.optional(v.number()),
    graceMinutes: v.optional(v.number()),
    shuffleQuestions: v.optional(v.boolean()),
    shuffleOptions: v.optional(v.boolean()),
    reviewAllowed: v.optional(v.boolean()),
    releaseMode: v.optional(
      v.union(v.literal("immediate"), v.literal("after_review")),
    ),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "quiz.manage",
    );
    await requireEntitlement(ctx, args.organizationId, "examinations");
    const quiz = await quizForTeacher(ctx, context, args.quizId);

    /*
     * Published quizzes are not silently editable: only non-grading metadata
     * (title, description, instructions, release mode) may change. Timing,
     * targeting and attempt rules are frozen; a correction requires cancelling
     * and recreating, which preserves existing attempts and results.
     */
    const frozenFields = [
      "startDate",
      "startTime",
      "endDate",
      "endTime",
      "durationMinutes",
      "maxAttempts",
      "graceMinutes",
      "shuffleQuestions",
      "shuffleOptions",
      "reviewAllowed",
    ] as const;
    if (quiz.status !== "draft") {
      for (const field of frozenFields) {
        if (args[field] !== undefined) {
          throw appError(
            "CONFLICT",
            `A ${quiz.status} quiz cannot change its ${field}. Cancel it and create a replacement to preserve existing attempts.`,
          );
        }
      }
    }

    const timezone = schoolTimezone(context.school);
    const startDate = args.startDate ?? undefined;
    const startTime = args.startTime ?? undefined;
    const endDate = args.endDate ?? undefined;
    const endTime = args.endTime ?? undefined;
    const wantsTimeChange =
      startDate !== undefined ||
      startTime !== undefined ||
      endDate !== undefined ||
      endTime !== undefined;

    let startsAt = quiz.startsAt;
    let endsAt = quiz.endsAt;
    if (wantsTimeChange) {
      if (!startDate || !startTime || !endDate || !endTime) {
        throw appFieldErrors({
          startDate: "Provide the full schedule (date and time for start and end).",
        });
      }
      startsAt = localToUtc(startDate, startTime, timezone);
      endsAt = localToUtc(endDate, endTime, timezone);
      if (endsAt <= startsAt) {
        throw appFieldErrors({ endDate: "The end of the quiz must be after its start." });
      }
    }

    const patch: Partial<Doc<"quizzes">> = { updatedAt: Date.now() };
    if (args.title !== undefined) patch.title = cleanTitle(args.title);
    if (args.description !== undefined) {
      patch.description = cleanOptional(args.description, "description", 2000);
    }
    if (args.instructions !== undefined) {
      patch.instructions = cleanOptional(args.instructions, "instructions", 4000);
    }
    if (wantsTimeChange) {
      patch.startsAt = startsAt;
      patch.endsAt = endsAt;
    }
    if (args.durationMinutes !== undefined) {
      patch.durationMinutes = intInRange(args.durationMinutes, "durationMinutes", 1, 480);
    }
    if (args.maxAttempts !== undefined) {
      patch.maxAttempts = intInRange(args.maxAttempts, "maxAttempts", 1, 5);
    }
    if (args.graceMinutes !== undefined) {
      patch.graceMinutes = intInRange(args.graceMinutes, "graceMinutes", 0, 30);
    }
    if (args.shuffleQuestions !== undefined) patch.shuffleQuestions = args.shuffleQuestions;
    if (args.shuffleOptions !== undefined) patch.shuffleOptions = args.shuffleOptions;
    if (args.reviewAllowed !== undefined) patch.reviewAllowed = args.reviewAllowed;
    if (args.releaseMode !== undefined) patch.releaseMode = args.releaseMode;

    await ctx.db.patch(args.quizId, patch);
    await auditSchool(ctx, context, {
      action: "quiz.update",
      resourceType: "quiz",
      resourceId: args.quizId,
      metadata: { fields: Object.keys(patch).filter((key) => key !== "updatedAt") },
    });
    return { quizId: args.quizId };
  },
});

export const setQuizQuestions = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    quizId: v.id("quizzes"),
    questions: v.array(questionInputValidator),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "quiz.manage",
    );
    await requireEntitlement(ctx, args.organizationId, "examinations");
    const quiz = await quizForTeacher(ctx, context, args.quizId);
    if (quiz.status !== "draft") {
      throw appError(
        "CONFLICT",
        "Questions of a published quiz are frozen. Cancel and recreate the quiz to correct its questions; existing attempts are preserved.",
      );
    }
    if (args.questions.length > MAX_QUESTIONS) {
      throw appFieldErrors({ questions: `A quiz can hold at most ${MAX_QUESTIONS} questions.` });
    }

    const validated = args.questions.map((raw, index) => validateQuestion(raw, index));

    const existing = await quizQuestionsOf(ctx, args.quizId);
    for (const row of existing) await ctx.db.delete(row._id);

    const now = Date.now();
    for (const [index, question] of validated.entries()) {
      await ctx.db.insert("quizQuestions", {
        organizationId: args.organizationId,
        schoolId: args.schoolId,
        quizId: args.quizId,
        order: index,
        type: question.type,
        text: question.text,
        options: question.options,
        correctOptionIds: question.correctOptionIds,
        acceptedAnswers: question.acceptedAnswers,
        marks: question.marks,
        explanation: question.explanation,
        sourceBankQuestionId: question.sourceBankQuestionId,
        createdAt: now,
      });
    }

    const totalMarks = totalMarksOf(validated);
    await ctx.db.patch(args.quizId, {
      totalMarks,
      questionCount: validated.length,
      updatedAt: now,
    });
    await auditSchool(ctx, context, {
      action: "quiz.questions.set",
      resourceType: "quiz",
      resourceId: args.quizId,
      metadata: { questionCount: validated.length, totalMarks },
    });
    return { quizId: args.quizId, questionCount: validated.length, totalMarks };
  },
});

export const publishQuiz = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    quizId: v.id("quizzes"),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "quiz.publish",
    );
    const quiz = await quizForTeacher(ctx, context, args.quizId);
    if (quiz.status !== "draft") {
      throw appError("CONFLICT", "Only draft quizzes can be published.");
    }

    const questions = await quizQuestionsOf(ctx, args.quizId);
    if (questions.length === 0) {
      throw appError(
        "VALIDATION",
        "Add at least one question before publishing this quiz.",
      );
    }
    const totalMarks = questions.reduce((sum, row) => sum + row.marks, 0);
    const now = Date.now();
    if (quiz.endsAt <= now) {
      throw appError(
        "VALIDATION",
        "The quiz window has already ended. Reschedule it before publishing.",
      );
    }

    await ctx.db.patch(args.quizId, {
      status: "published",
      publishedAt: now,
      totalMarks,
      questionCount: questions.length,
      updatedAt: now,
    });
    await auditSchool(ctx, context, {
      action: "quiz.publish",
      resourceType: "quiz",
      resourceId: args.quizId,
      metadata: {
        questionCount: questions.length,
        totalMarks,
        startsAt: quiz.startsAt,
        endsAt: quiz.endsAt,
      },
    });
    return { quizId: args.quizId, status: "published" as const, totalMarks };
  },
});

export const closeQuiz = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    quizId: v.id("quizzes"),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "quiz.publish",
    );
    const quiz = await quizForTeacher(ctx, context, args.quizId);
    if (quiz.status !== "published") {
      throw appError("CONFLICT", "Only published quizzes can be closed.");
    }
    const now = Date.now();
    await ctx.db.patch(args.quizId, { status: "closed", closedAt: now, updatedAt: now });
    await auditSchool(ctx, context, {
      action: "quiz.close",
      resourceType: "quiz",
      resourceId: args.quizId,
      metadata: { closedAt: now },
    });
    return { quizId: args.quizId, status: "closed" as const };
  },
});

export const cancelQuiz = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    quizId: v.id("quizzes"),
    reason: v.string(),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "quiz.publish",
    );
    const quiz = await quizForTeacher(ctx, context, args.quizId);
    if (quiz.status === "cancelled" || quiz.status === "closed") {
      throw appError("CONFLICT", "That quiz is no longer open for cancellation.");
    }
    const reason = args.reason.trim();
    if (reason.length < 3 || reason.length > 300) {
      throw appFieldErrors({ reason: "Give a reason between 3 and 300 characters." });
    }
    const now = Date.now();
    // Attempts and submissions already recorded are preserved untouched.
    await ctx.db.patch(args.quizId, {
      status: "cancelled",
      cancelledAt: now,
      cancelReason: reason,
      updatedAt: now,
    });
    await auditSchool(ctx, context, {
      action: "quiz.cancel",
      resourceType: "quiz",
      resourceId: args.quizId,
      metadata: { reason },
    });
    return { quizId: args.quizId, status: "cancelled" as const };
  },
});

/* -------------------------------------------------------------------------- */
/* Question bank                                                             */
/* -------------------------------------------------------------------------- */

export const bankList = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    subjectId: v.optional(v.id("subjects")),
    type: v.optional(questionTypeValidator),
    search: v.optional(v.string()),
    includeArchived: v.optional(v.boolean()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "quiz.read",
    );
    const limit = Math.min(Math.max(args.limit ?? 50, 1), 200);
    let rows = await ctx.db
      .query("quizBankQuestions")
      .withIndex("by_school", (q) => q.eq("schoolId", args.schoolId))
      .order("desc")
      .take(500);
    if (args.subjectId) rows = rows.filter((row) => row.subjectId === args.subjectId);
    if (!args.includeArchived) rows = rows.filter((row) => row.status === "active");
    if (args.type) rows = rows.filter((row) => row.type === args.type);
    if (args.search?.trim()) {
      const needle = args.search.trim().toLowerCase();
      rows = rows.filter(
        (row) =>
          row.text.toLowerCase().includes(needle) ||
          (row.topic ?? "").toLowerCase().includes(needle),
      );
    }
    const subjects = await ctx.db
      .query("subjects")
      .withIndex("by_school", (q) => q.eq("schoolId", args.schoolId))
      .collect();
    const subjectNames = new Map(subjects.map((entry) => [entry._id, entry.name]));
    return {
      items: rows.slice(0, limit).map((row) => ({
        id: row._id,
        subjectId: row.subjectId,
        subjectName: subjectNames.get(row.subjectId) ?? "Subject",
        topic: row.topic ?? null,
        type: row.type,
        text: row.text,
        marks: row.marks,
        status: row.status,
        optionCount: row.options.length,
        updatedAt: row.updatedAt,
        // Full grading configuration: returned only to callers who hold
        // `quiz.read` (staff). Students never query the question bank.
        options: row.options,
        correctOptionIds: row.correctOptionIds,
        acceptedAnswers: row.acceptedAnswers,
      })),
      total: Math.min(rows.length, limit),
      hasMore: rows.length > limit,
      canManage: context.permissions.has("quiz.manage"),
    };
  },
});

export const bankCreate = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    subjectId: v.id("subjects"),
    classId: v.optional(v.id("classes")),
    topic: v.optional(v.string()),
    question: questionInputValidator,
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "quiz.manage",
    );
    await requireEntitlement(ctx, args.organizationId, "examinations");
    const subject = await ctx.db.get(args.subjectId);
    if (!subject || subject.schoolId !== args.schoolId) {
      throw appFieldErrors({ subjectId: "That subject is not available." });
    }
    if (args.classId) {
      const cls = await ctx.db.get(args.classId);
      if (!cls || cls.schoolId !== args.schoolId) {
        throw appFieldErrors({ classId: "That class is not available." });
      }
    }
    const question = validateQuestion(args.question, 0);
    const now = Date.now();
    const id = await ctx.db.insert("quizBankQuestions", {
      organizationId: args.organizationId,
      schoolId: args.schoolId,
      subjectId: args.subjectId,
      classId: args.classId,
      topic: args.topic?.trim() || undefined,
      type: question.type,
      text: question.text,
      options: question.options,
      correctOptionIds: question.correctOptionIds,
      acceptedAnswers: question.acceptedAnswers,
      marks: question.marks,
      status: "active",
      createdByUserId: context.access.userId,
      createdAt: now,
      updatedAt: now,
    });
    await auditSchool(ctx, context, {
      action: "quiz.bank.create",
      resourceType: "quizBankQuestion",
      resourceId: id,
      metadata: { subjectId: args.subjectId, type: question.type },
    });
    return { id };
  },
});

export const bankUpdate = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    bankQuestionId: v.id("quizBankQuestions"),
    question: questionInputValidator,
    topic: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "quiz.manage",
    );
    await requireEntitlement(ctx, args.organizationId, "examinations");
    const row = await ctx.db.get(args.bankQuestionId);
    if (!row || row.schoolId !== args.schoolId) {
      throw appError("NOT_FOUND", "That question is not available at this school.");
    }
    if (row.status === "archived") {
      throw appError("CONFLICT", "Archived questions cannot be edited. Restore it first.");
    }
    const question = validateQuestion(args.question, 0);
    // Bank edits never mutate quizzes: published quizzes hold their own
    // immutable snapshot copy (copied at setQuizQuestions time).
    await ctx.db.patch(args.bankQuestionId, {
      type: question.type,
      text: question.text,
      options: question.options,
      correctOptionIds: question.correctOptionIds,
      acceptedAnswers: question.acceptedAnswers,
      marks: question.marks,
      topic: args.topic?.trim() || undefined,
      updatedAt: Date.now(),
    });
    await auditSchool(ctx, context, {
      action: "quiz.bank.update",
      resourceType: "quizBankQuestion",
      resourceId: args.bankQuestionId,
      metadata: { type: question.type },
    });
    return { id: args.bankQuestionId };
  },
});

export const bankArchive = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    bankQuestionId: v.id("quizBankQuestions"),
    restore: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "quiz.manage",
    );
    await requireEntitlement(ctx, args.organizationId, "examinations");
    const row = await ctx.db.get(args.bankQuestionId);
    if (!row || row.schoolId !== args.schoolId) {
      throw appError("NOT_FOUND", "That question is not available at this school.");
    }
    const status = args.restore ? "active" : "archived";
    await ctx.db.patch(args.bankQuestionId, { status, updatedAt: Date.now() });
    await auditSchool(ctx, context, {
      action: args.restore ? "quiz.bank.restore" : "quiz.bank.archive",
      resourceType: "quizBankQuestion",
      resourceId: args.bankQuestionId,
      metadata: { status },
    });
    return { id: args.bankQuestionId, status };
  },
});

/* -------------------------------------------------------------------------- */
/* Faculty / teacher reads                                                    */
/* -------------------------------------------------------------------------- */

/** "upcoming" → not started, "open" → inside the window, "ended" → past. */
function windowStateOf(quiz: Doc<"quizzes">, now: number): "upcoming" | "open" | "ended" {
  if (quiz.status !== "published") return "upcoming";
  if (now < quiz.startsAt) return "upcoming";
  if (now > quiz.endsAt) return "ended";
  return "open";
}

/**
 * Authoring options scoped to what this caller may actually teach: the active
 * academic year, its terms, the classes/sections they cover and the subjects
 * they may assess there. The server re-validates the exact combination on
 * create, so this is a convenience filter, not the security boundary.
 */
export const quizOptions = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "quiz.read",
    );
    const scope = await teachingScopeOf(ctx, context);
    const years = await ctx.db
      .query("academicYears")
      .withIndex("by_school", (q) => q.eq("schoolId", args.schoolId))
      .collect();
    const year =
      years.find((entry) => entry.isActive) ??
      [...years].sort((a, b) => b.startDate - a.startDate)[0] ??
      null;
    if (!year) {
      return { ready: false, classes: [], subjects: [], terms: [], yearId: null };
    }

    const terms = await ctx.db
      .query("terms")
      .withIndex("by_year", (q) => q.eq("academicYearId", year._id))
      .collect();
    const classes = await ctx.db
      .query("classes")
      .withIndex("by_school_year", (q) =>
        q.eq("schoolId", args.schoolId).eq("academicYearId", year._id),
      )
      .collect();
    const sections = await ctx.db
      .query("sections")
      .withIndex("by_school", (q) => q.eq("schoolId", args.schoolId))
      .collect();
    const subjects = await ctx.db
      .query("subjects")
      .withIndex("by_school", (q) => q.eq("schoolId", args.schoolId))
      .collect();

    const activeAssignments = scope.assignments.filter(
      (assignment) => assignment.status === "active" && assignment.academicYearId === year._id,
    );
    const allSubjectIds = subjects
      .filter((subject) => subject.status === "active")
      .map((subject) => subject._id);

    const classRows = [];
    for (const cls of classes) {
      if (cls.status !== "active") continue;
      const classSections = sections.filter(
        (section) => section.classId === cls._id && section.status === "active",
      );
      const allowedSections = classSections.filter((section) => {
        if (scope.isAdmin || scope.classTeacherSections.has(section._id as string)) return true;
        return activeAssignments.some(
          (assignment) =>
            assignment.classId === cls._id &&
            (!assignment.sectionId || assignment.sectionId === section._id),
        );
      });
      if (allowedSections.length === 0) continue;
      const isClassTeacherOfAny = allowedSections.some((section) =>
        scope.classTeacherSections.has(section._id as string),
      );
      const subjectIds =
        scope.isAdmin || isClassTeacherOfAny
          ? allSubjectIds
          : Array.from(
              new Set(
                activeAssignments
                  .filter((assignment) => assignment.classId === cls._id)
                  .map((assignment) => assignment.subjectId),
              ),
            );
      classRows.push({
        id: cls._id,
        name: cls.name,
        sections: allowedSections.map((section) => ({
          id: section._id,
          name: section.name,
          isClassTeacher: scope.classTeacherSections.has(section._id as string),
        })),
        subjectIds,
      });
    }

    return {
      ready: true,
      yearId: year._id as Id<"academicYears">,
      yearName: year.name,
      timezone: schoolTimezone(context.school),
      classes: classRows,
      subjects: subjects
        .filter((subject) => subject.status === "active")
        .map((subject) => ({ id: subject._id, name: subject.name })),
      terms: terms.map((term) => ({ id: term._id, name: term.name })),
      canManage: context.permissions.has("quiz.manage"),
    };
  },
});

export const facultyQuizList = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "quiz.read",
    );
    const scope = await teachingScopeOf(ctx, context);
    const quizzes = await ctx.db
      .query("quizzes")
      .withIndex("by_school", (q) => q.eq("schoolId", args.schoolId))
      .order("desc")
      .take(200);

    const [classes, sections, subjects] = await Promise.all([
      ctx.db.query("classes").withIndex("by_school", (q) => q.eq("schoolId", args.schoolId)).collect(),
      ctx.db.query("sections").withIndex("by_school", (q) => q.eq("schoolId", args.schoolId)).collect(),
      ctx.db.query("subjects").withIndex("by_school", (q) => q.eq("schoolId", args.schoolId)).collect(),
    ]);
    const classNames = new Map(classes.map((entry) => [entry._id, entry.name]));
    const sectionNames = new Map(sections.map((entry) => [entry._id, entry.name]));
    const subjectNames = new Map(subjects.map((entry) => [entry._id, entry.name]));

    const now = Date.now();
    const items = [];
    for (const quiz of quizzes) {
      const target: AcademicTarget = {
        academicYearId: quiz.academicYearId,
        termId: quiz.termId,
        classId: quiz.classId,
        sectionId: quiz.sectionId,
        subjectId: quiz.subjectId,
      };
      if (!scopeAllows(scope, target)) continue;

      const attempts = await ctx.db
        .query("quizAttempts")
        .withIndex("by_quiz", (q) => q.eq("quizId", quiz._id))
        .collect();
      const startedStudents = new Set(
        attempts.filter((attempt) => attempt.status !== "expired").map((a) => a.studentId as string),
      );
      const submitted = attempts.filter((attempt) => attempt.status === "submitted");
      const pendingGrading = submitted.filter(
        (attempt) => attempt.gradingStatus === "pending",
      ).length;
      const enrollments = await ctx.db
        .query("enrollments")
        .withIndex("by_section", (q) => q.eq("sectionId", quiz.sectionId))
        .collect();
      const eligible = enrollments.filter(
        (row) =>
          row.status === "active" &&
          row.academicYearId === quiz.academicYearId &&
          row.enrollmentDate <= quiz.endsAt,
      ).length;

      items.push({
        id: quiz._id,
        title: quiz.title,
        category: quiz.category,
        status: quiz.status,
        windowState: windowStateOf(quiz, now),
        className: classNames.get(quiz.classId) ?? "Class",
        sectionName: sectionNames.get(quiz.sectionId) ?? "Section",
        subjectName: subjectNames.get(quiz.subjectId) ?? "Subject",
        startsAt: quiz.startsAt,
        endsAt: quiz.endsAt,
        durationMinutes: quiz.durationMinutes,
        totalMarks: quiz.totalMarks,
        questionCount: quiz.questionCount,
        maxAttempts: quiz.maxAttempts,
        releaseMode: quiz.releaseMode,
        resultsPublishedAt: quiz.resultsPublishedAt ?? null,
        counts: {
          eligible,
          started: startedStudents.size,
          submitted: submitted.length,
          pendingGrading,
        },
      });
    }
    items.sort((a, b) => b.startsAt - a.startsAt);
    return {
      items,
      canManage: context.permissions.has("quiz.manage"),
      canPublish: context.permissions.has("quiz.publish"),
      canGrade: context.permissions.has("quiz.grade"),
      canReport: context.permissions.has("quiz.report"),
      hasScope: scope.isAdmin || scope.classTeacherSections.size > 0 || scope.assignments.length > 0,
    };
  },
});

export const facultyQuizDetail = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    quizId: v.id("quizzes"),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "quiz.read",
    );
    const quiz = await quizForTeacher(ctx, context, args.quizId);
    const now = Date.now();

    const [questions, attempts, year, term, cls, section, subject, enrollments] =
      await Promise.all([
        quizQuestionsOf(ctx, args.quizId),
        ctx.db
          .query("quizAttempts")
          .withIndex("by_quiz", (q) => q.eq("quizId", args.quizId))
          .collect(),
        ctx.db.get(quiz.academicYearId),
        quiz.termId ? ctx.db.get(quiz.termId) : Promise.resolve(null),
        ctx.db.get(quiz.classId),
        ctx.db.get(quiz.sectionId),
        ctx.db.get(quiz.subjectId),
        ctx.db
          .query("enrollments")
          .withIndex("by_section", (q) => q.eq("sectionId", quiz.sectionId))
          .collect(),
      ]);

    const eligible = enrollments.filter(
      (row) =>
        row.status === "active" &&
        row.academicYearId === quiz.academicYearId &&
        row.enrollmentDate <= quiz.endsAt,
    );
    const studentIds = attempts.map((attempt) => attempt.studentId);
    const students = await Promise.all(
      Array.from(new Set(studentIds)).map((id) => ctx.db.get(id)),
    );
    const studentNames = new Map(
      students
        .filter((row): row is Doc<"students"> => Boolean(row))
        .map((row) => [row._id, `${row.firstName} ${row.lastName}`]),
    );

    const attemptsView = attempts
      .map((attempt) => ({
        id: attempt._id,
        studentId: attempt.studentId,
        studentName: studentNames.get(attempt.studentId) ?? "Student",
        attemptNumber: attempt.attemptNumber,
        status: attempt.status,
        startedAt: attempt.startedAt,
        expiresAt: attempt.expiresAt,
        submittedAt: attempt.submittedAt ?? null,
        gradingStatus: attempt.gradingStatus,
        totalAwarded: attempt.totalAwarded ?? null,
        releasedAt: attempt.releasedAt ?? null,
      }))
      .sort((a, b) => b.startedAt - a.startedAt)
      .slice(0, 200);

    const submittedCount = attempts.filter((a) => a.status === "submitted").length;
    const pendingGrading = attempts.filter(
      (a) => a.status === "submitted" && a.gradingStatus === "pending",
    ).length;

    return {
      quiz: {
        id: quiz._id,
        title: quiz.title,
        description: quiz.description ?? null,
        instructions: quiz.instructions ?? null,
        category: quiz.category,
        status: quiz.status,
        windowState: windowStateOf(quiz, now),
        timezone: quiz.timezone,
        academicYearId: quiz.academicYearId,
        termId: quiz.termId ?? null,
        classId: quiz.classId,
        sectionId: quiz.sectionId,
        subjectId: quiz.subjectId,
        startsAt: quiz.startsAt,
        endsAt: quiz.endsAt,
        durationMinutes: quiz.durationMinutes,
        maxAttempts: quiz.maxAttempts,
        graceMinutes: quiz.graceMinutes,
        shuffleQuestions: quiz.shuffleQuestions,
        shuffleOptions: quiz.shuffleOptions,
        reviewAllowed: quiz.reviewAllowed,
        releaseMode: quiz.releaseMode,
        totalMarks: quiz.totalMarks,
        questionCount: quiz.questionCount,
        publishedAt: quiz.publishedAt ?? null,
        closedAt: quiz.closedAt ?? null,
        cancelledAt: quiz.cancelledAt ?? null,
        cancelReason: quiz.cancelReason ?? null,
        resultsPublishedAt: quiz.resultsPublishedAt ?? null,
        updatedAt: quiz.updatedAt,
        academicYearName: year?.name ?? "—",
        termName: term && "name" in term ? term.name : null,
        className: cls?.name ?? "Class",
        sectionName: section?.name ?? "Section",
        subjectName: subject?.name ?? "Subject",
      },
      // Teacher view: includes the answer key. Never returned to students.
      questions: questions.map((row) => ({
        id: row._id,
        order: row.order,
        type: row.type,
        text: row.text,
        options: row.options,
        correctOptionIds: row.correctOptionIds,
        acceptedAnswers: row.acceptedAnswers,
        marks: row.marks,
        explanation: row.explanation ?? null,
        sourceBankQuestionId: row.sourceBankQuestionId ?? null,
      })),
      attempts: attemptsView,
      counts: {
        eligible: eligible.length,
        started: new Set(
          attempts.filter((a) => a.status !== "expired").map((a) => a.studentId as string),
        ).size,
        submitted: submittedCount,
        inProgress: attempts.filter((a) => a.status === "in_progress").length,
        expired: attempts.filter((a) => a.status === "expired").length,
        pendingGrading,
      },
      permissions: {
        canManage: context.permissions.has("quiz.manage"),
        canPublish: context.permissions.has("quiz.publish"),
        canGrade: context.permissions.has("quiz.grade"),
        canRelease: context.permissions.has("quiz.results"),
        canReport: context.permissions.has("quiz.report"),
      },
    };
  },
});

/* -------------------------------------------------------------------------- */
/* Grading and result publication                                             */
/* -------------------------------------------------------------------------- */

export const gradingQueue = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    quizId: v.optional(v.id("quizzes")),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "quiz.grade",
    );
    const scope = await teachingScopeOf(ctx, context);
    const quizzes = await ctx.db
      .query("quizzes")
      .withIndex("by_school", (q) => q.eq("schoolId", args.schoolId))
      .order("desc")
      .take(200);
    const visible = quizzes.filter(
      (quiz) =>
        (!args.quizId || quiz._id === args.quizId) &&
        quiz.status !== "cancelled" &&
        scopeAllows(scope, {
          academicYearId: quiz.academicYearId,
          termId: quiz.termId,
          classId: quiz.classId,
          sectionId: quiz.sectionId,
          subjectId: quiz.subjectId,
        }),
    );

    const queue = [];
    for (const quiz of visible) {
      const attempts = await ctx.db
        .query("quizAttempts")
        .withIndex("by_quiz", (q) => q.eq("quizId", quiz._id))
        .collect();
      const pending = attempts.filter(
        (attempt) => attempt.status === "submitted" && attempt.gradingStatus === "pending",
      );
      if (pending.length === 0) continue;
      const studentIds = Array.from(new Set(pending.map((attempt) => attempt.studentId)));
      const students = await Promise.all(studentIds.map((id) => ctx.db.get(id)));
      const names = new Map(
        students
          .filter((row): row is Doc<"students"> => Boolean(row))
          .map((row) => [row._id, `${row.firstName} ${row.lastName}`]),
      );
      queue.push({
        quizId: quiz._id,
        title: quiz.title,
        subjectName: (await ctx.db.get(quiz.subjectId))?.name ?? "Subject",
        className: (await ctx.db.get(quiz.classId))?.name ?? "Class",
        sectionName: (await ctx.db.get(quiz.sectionId))?.name ?? "Section",
        pendingCount: pending.length,
        attempts: pending
          .slice(0, 50)
          .map((attempt) => ({
            id: attempt._id,
            studentId: attempt.studentId,
            studentName: names.get(attempt.studentId) ?? "Student",
            submittedAt: attempt.submittedAt ?? attempt.startedAt,
            autoScore: attempt.autoScore ?? 0,
          })),
      });
    }
    return { items: queue };
  },
});

/** One submission for manual grading: student, questions, saved answers. */
export const gradingDetail = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    quizId: v.id("quizzes"),
    attemptId: v.id("quizAttempts"),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "quiz.grade",
    );
    const quiz = await quizForTeacher(ctx, context, args.quizId);
    const attempt = await ctx.db.get(args.attemptId);
    if (!attempt || attempt.quizId !== quiz._id || attempt.schoolId !== context.school._id) {
      throw appError("NOT_FOUND", "That submission is not available.");
    }
    const student = await ctx.db.get(attempt.studentId);
    const questions = await quizQuestionsOf(ctx, quiz._id);
    const manual = new Map(attempt.manualGrades.map((entry) => [entry.questionId, entry]));
    return {
      quiz: {
        id: quiz._id,
        title: quiz.title,
        totalMarks: quiz.totalMarks,
        status: quiz.status,
        releaseMode: quiz.releaseMode,
        resultsPublishedAt: quiz.resultsPublishedAt ?? null,
      },
      attempt: {
        id: attempt._id,
        studentId: attempt.studentId,
        studentName: student ? `${student.firstName} ${student.lastName}` : "Student",
        admissionNumber: student?.admissionNumber ?? "",
        attemptNumber: attempt.attemptNumber,
        status: attempt.status,
        startedAt: attempt.startedAt,
        submittedAt: attempt.submittedAt ?? null,
        autoScore: attempt.autoScore ?? 0,
        manualGrades: attempt.manualGrades,
        gradingStatus: attempt.gradingStatus,
        totalAwarded: attempt.totalAwarded ?? null,
        feedback: attempt.feedback ?? null,
        answers: attempt.answers,
      },
      questions: questions.map((row) => ({
        id: row._id,
        order: row.order,
        type: row.type,
        text: row.text,
        options: row.options,
        correctOptionIds: row.correctOptionIds,
        acceptedAnswers: row.acceptedAnswers,
        marks: row.marks,
        explanation: row.explanation ?? null,
        awarded: manual.get(row._id as string)?.awarded ?? null,
        answerFeedback: manual.get(row._id as string)?.feedback ?? null,
      })),
      permissions: { canRelease: context.permissions.has("quiz.results") },
    };
  },
});

export const gradeAttempt = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    quizId: v.id("quizzes"),
    attemptId: v.id("quizAttempts"),
    grades: v.array(
      v.object({
        questionId: v.string(),
        awarded: v.number(),
        feedback: v.optional(v.string()),
      }),
    ),
    overallFeedback: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "quiz.grade",
    );
    const quiz = await quizForTeacher(ctx, context, args.quizId);
    const attempt = await ctx.db.get(args.attemptId);
    if (!attempt || attempt.quizId !== quiz._id || attempt.schoolId !== context.school._id) {
      throw appError("NOT_FOUND", "That submission is not available.");
    }
    if (attempt.status !== "submitted") {
      throw appError("CONFLICT", "Only submitted attempts can be graded.");
    }

    const questions = await quizQuestionsOf(ctx, quiz._id);
    const questionById = new Map(questions.map((row) => [row._id as string, row]));
    const manualIds = questions
      .filter((row) => row.type === "short_answer")
      .map((row) => row._id as string);

    const merged = new Map<string, { awarded: number; feedback?: string }>();
    for (const existing of attempt.manualGrades) {
      if (existing.awarded !== null) {
        merged.set(existing.questionId, {
          awarded: existing.awarded,
          feedback: existing.feedback,
        });
      }
    }
    for (const grade of args.grades) {
      const question = questionById.get(grade.questionId);
      if (!question) {
        throw appFieldErrors({ grades: "That question is not part of this quiz." });
      }
      if (!manualIds.includes(grade.questionId)) {
        throw appFieldErrors({ grades: "Only manually graded questions can be scored here." });
      }
      if (!Number.isInteger(grade.awarded) || grade.awarded < 0 || grade.awarded > question.marks) {
        throw appFieldErrors({
          grades: `Mark for a question must be a whole number between 0 and ${question.marks}.`,
        });
      }
      merged.set(grade.questionId, {
        awarded: grade.awarded,
        feedback: grade.feedback?.trim() || undefined,
      });
    }

    const manualGrades = manualIds.map((questionId) => {
      const entry = merged.get(questionId);
      return {
        questionId,
        awarded: entry ? entry.awarded : null,
        feedback: entry?.feedback,
      };
    });
    const gradingComplete = manualGrades.every((entry) => entry.awarded !== null);
    const manualTotal = manualGrades.reduce(
      (sum, entry) => sum + (entry.awarded ?? 0),
      0,
    );
    const now = Date.now();

    await ctx.db.patch(args.attemptId, {
      manualGrades,
      gradingStatus: gradingComplete ? "complete" : "pending",
      // Deliberately null while grading is pending: an ungraded answer is not
      // a zero, and no final total is published that pretends otherwise.
      totalAwarded: gradingComplete ? (attempt.autoScore ?? 0) + manualTotal : undefined,
      feedback: args.overallFeedback?.trim() || attempt.feedback,
      gradedByUserId: context.access.userId,
      gradedAt: now,
      updatedAt: now,
    });

    await auditSchool(ctx, context, {
      action: "quiz.grade",
      resourceType: "quizAttempt",
      resourceId: args.attemptId,
      metadata: {
        quizId: quiz._id,
        gradedCount: args.grades.length,
        gradingComplete,
      },
    });
    return { attemptId: args.attemptId, gradingStatus: gradingComplete ? "complete" : "pending" };
  },
});

export const releaseResults = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    quizId: v.id("quizzes"),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "quiz.results",
    );
    const quiz = await quizForTeacher(ctx, context, args.quizId);
    if (quiz.status === "draft") {
      throw appError("CONFLICT", "Publish the quiz before releasing results.");
    }
    if (quiz.releaseMode !== "after_review") {
      throw appError(
        "CONFLICT",
        "This quiz releases results automatically once grading is complete.",
      );
    }
    const attempts = await ctx.db
      .query("quizAttempts")
      .withIndex("by_quiz", (q) => q.eq("quizId", quiz._id))
      .collect();
    const ungraded = attempts.filter(
      (attempt) => attempt.status === "submitted" && attempt.gradingStatus === "pending",
    ).length;
    if (ungraded > 0) {
      throw appError(
        "CONFLICT",
        `${ungraded} submission${ungraded === 1 ? " is" : "s are"} still awaiting manual grading. Finish grading before releasing results.`,
      );
    }
    const now = Date.now();
    await ctx.db.patch(quiz._id, { resultsPublishedAt: now, updatedAt: now });
    await auditSchool(ctx, context, {
      action: "quiz.results.release",
      resourceType: "quiz",
      resourceId: quiz._id,
      metadata: { submitted: attempts.filter((a) => a.status === "submitted").length },
    });
    return { quizId: quiz._id, resultsPublishedAt: now };
  },
});

/* -------------------------------------------------------------------------- */
/* Reports                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Server-side CSV cell escaping with spreadsheet-formula-injection guard
 * (mirrors `src/lib/csv.ts`, which is client-only).
 */
function csvCell(value: unknown): string {
  const text = value === null || value === undefined ? "" : String(value);
  const guarded = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return `"${guarded.replace(/"/g, '""')}"`;
}

const CSV_ROW_LIMIT = 2000;

/**
 * Participation and performance report. Every denominator is returned
 * explicitly; a missing attempt is reported as "missing", never as a scored
 * zero, because no reporting policy for that treatment exists.
 */
export const quizReport = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    quizId: v.id("quizzes"),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "quiz.report",
    );
    const quiz = await quizForTeacher(ctx, context, args.quizId);
    const questions = await quizQuestionsOf(ctx, quiz._id);
    const attempts = await ctx.db
      .query("quizAttempts")
      .withIndex("by_quiz", (q) => q.eq("quizId", quiz._id))
      .collect();
    const enrollments = await ctx.db
      .query("enrollments")
      .withIndex("by_section", (q) => q.eq("sectionId", quiz.sectionId))
      .collect();
    const eligible = enrollments.filter(
      (row) =>
        row.status === "active" &&
        row.academicYearId === quiz.academicYearId &&
        row.enrollmentDate <= quiz.endsAt,
    );

    const submitted = attempts.filter((attempt) => attempt.status === "submitted");
    const inProgress = attempts.filter((attempt) => attempt.status === "in_progress");
    const expired = attempts.filter((attempt) => attempt.status === "expired");
    const graded = submitted.filter((attempt) => attempt.gradingStatus === "complete");
    const pendingGrading = submitted.filter(
      (attempt) => attempt.gradingStatus === "pending",
    );
    const startedStudents = new Set(
      attempts.map((attempt) => attempt.studentId as string),
    );
    const missing = Math.max(0, eligible.length - startedStudents.size);

    const scores = graded
      .map((attempt) => attempt.totalAwarded ?? 0)
      .filter((value) => Number.isFinite(value));
    const average = scores.length
      ? Math.round((scores.reduce((sum, value) => sum + value, 0) / scores.length) * 100) / 100
      : null;

    const questionStats = questions.map((question) => {
      let answered = 0;
      let correct = 0;
      const manualGraded: number[] = [];
      for (const attempt of submitted) {
        const answer = attempt.answers[question._id as string];
        if (answer !== undefined) answered += 1;
        const evaluation = evaluateAnswer(question, answer);
        if (evaluation !== null && answer !== undefined) {
          if (evaluation) correct += 1;
        } else if (question.type === "short_answer") {
          const grade = attempt.manualGrades.find(
            (entry) => entry.questionId === (question._id as string),
          );
          if (grade && grade.awarded !== null) manualGraded.push(grade.awarded);
        }
      }
      return {
        questionId: question._id,
        order: question.order,
        type: question.type,
        text: question.text,
        marks: question.marks,
        answered,
        correct,
        // Denominator for objective questions is the number who answered it.
        correctRateBps: answered ? Math.round((correct / answered) * 10000) : null,
        manualGradedCount: manualGraded.length,
        manualAverage: manualGraded.length
          ? Math.round(
              (manualGraded.reduce((sum, value) => sum + value, 0) /
                manualGraded.length) *
                100,
            ) / 100
          : null,
      };
    });

    const studentIds = Array.from(new Set(attempts.map((a) => a.studentId)));
    const students = await Promise.all(studentIds.map((id) => ctx.db.get(id)));
    const names = new Map(
      students
        .filter((row): row is Doc<"students"> => Boolean(row))
        .map((row) => [row._id, `${row.firstName} ${row.lastName}`]),
    );

    const rows = eligible
      .map((enrollment) => {
        const own = attempts
          .filter((attempt) => attempt.studentId === enrollment.studentId)
          .sort((a, b) => b.attemptNumber - a.attemptNumber);
        const best = own
          .filter((attempt) => attempt.status === "submitted" && attempt.totalAwarded !== undefined)
          .map((attempt) => attempt.totalAwarded ?? 0)
          .sort((a, b) => b - a)[0];
        const latest = own[0];
        return {
          studentId: enrollment.studentId,
          studentName: names.get(enrollment.studentId) ?? "Student",
          attemptState: latest
            ? latest.status === "submitted"
              ? latest.gradingStatus === "pending"
                ? "grading_pending"
                : "submitted"
              : latest.status
            : "not_started",
          attemptCount: own.length,
          awarded: best ?? null,
        };
      })
      .sort((a, b) => a.studentName.localeCompare(b.studentName));

    return {
      quiz: {
        id: quiz._id,
        title: quiz.title,
        status: quiz.status,
        totalMarks: quiz.totalMarks,
        startsAt: quiz.startsAt,
        endsAt: quiz.endsAt,
        releaseMode: quiz.releaseMode,
        resultsPublishedAt: quiz.resultsPublishedAt ?? null,
      },
      // Explicit denominators: eligible = enrolled students in scope;
      // started = distinct students with at least one non-expired attempt;
      // submitted/graded count attempts; missing = eligible − started.
      denominators: {
        eligible: eligible.length,
        started: startedStudents.size,
        submitted: submitted.length,
        graded: graded.length,
        pendingGrading: pendingGrading.length,
        inProgress: inProgress.length,
        expired: expired.length,
        missing,
      },
      scores: {
        average,
        highest: scores.length ? Math.max(...scores) : null,
        lowest: scores.length ? Math.min(...scores) : null,
        scoredCount: scores.length,
        totalMarks: quiz.totalMarks,
      },
      questionStats,
      rows: rows.slice(0, CSV_ROW_LIMIT),
      rowsTruncated: rows.length > CSV_ROW_LIMIT,
    };
  },
});

export const quizReportCsv = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    quizId: v.id("quizzes"),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "quiz.report",
    );
    const quiz = await quizForTeacher(ctx, context, args.quizId);

    const attempts = await ctx.db
      .query("quizAttempts")
      .withIndex("by_quiz", (q) => q.eq("quizId", quiz._id))
      .collect();
    const enrollments = await ctx.db
      .query("enrollments")
      .withIndex("by_section", (q) => q.eq("sectionId", quiz.sectionId))
      .collect();
    const eligible = enrollments.filter(
      (row) =>
        row.status === "active" &&
        row.academicYearId === quiz.academicYearId &&
        row.enrollmentDate <= quiz.endsAt,
    );
    const studentIds = Array.from(
      new Set([...eligible.map((row) => row.studentId), ...attempts.map((a) => a.studentId)]),
    ).slice(0, CSV_ROW_LIMIT);
    const students = await Promise.all(studentIds.map((id) => ctx.db.get(id)));
    const names = new Map(
      students
        .filter((row): row is Doc<"students"> => Boolean(row))
        .map((row) => [
          row._id,
          { name: `${row.firstName} ${row.lastName}`, admission: row.admissionNumber },
        ]),
    );

    const header = [
      "Student",
      "Admission number",
      "Attempt state",
      "Attempts used",
      "Marks awarded",
      "Maximum marks",
      "Percentage",
    ];
    const lines = [header.map(csvCell).join(",")];
    for (const studentId of studentIds) {
      const own = attempts.filter((attempt) => attempt.studentId === studentId);
      const best = own
        .filter((attempt) => attempt.status === "submitted" && attempt.totalAwarded !== undefined)
        .map((attempt) => attempt.totalAwarded ?? 0)
        .sort((a, b) => b - a)[0];
      const latest = [...own].sort((a, b) => b.attemptNumber - a.attemptNumber)[0];
      const state = !latest
        ? "not_started"
        : latest.status === "submitted"
          ? latest.gradingStatus === "pending"
            ? "grading_pending"
            : "submitted"
          : latest.status;
      const info = names.get(studentId);
      const percentage =
        best !== undefined && quiz.totalMarks > 0
          ? Math.round((best / quiz.totalMarks) * 10000) / 100
          : null;
      lines.push(
        [
          info?.name ?? "Student",
          info?.admission ?? "",
          state,
          own.length,
          best ?? "",
          quiz.totalMarks,
          percentage ?? "",
        ]
          .map(csvCell)
          .join(","),
      );
    }

    const filename = `quiz-${quiz.title.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}.csv`;
    await auditSchool(ctx, context, {
      action: "quiz.export",
      resourceType: "quiz",
      resourceId: quiz._id,
      metadata: { rows: studentIds.length, filename },
    });
    return {
      filename,
      csv: lines.join("\n"),
      rowCount: studentIds.length,
      truncated: studentIds.length >= CSV_ROW_LIMIT,
    };
  },
});

/* -------------------------------------------------------------------------- */
/* Student API                                                               */
/* -------------------------------------------------------------------------- */

/**
 * Deterministic objective evaluation, used both when grading a submission and
 * when rendering a released review. `null` means the question is manually
 * graded. Multiple-answer questions are all-or-nothing (documented policy):
 * the submitted set must equal the correct set exactly.
 */
function evaluateAnswer(
  question: Doc<"quizQuestions"> | StoredQuestion,
  answer: string | string[] | undefined,
): boolean | null {
  if (question.type === "short_answer") return null;
  if (answer === undefined) return false;
  if (question.type === "multiple") {
    const submitted = Array.isArray(answer) ? [...answer].sort() : [];
    const correct = [...question.correctOptionIds].sort();
    return (
      submitted.length === correct.length &&
      submitted.every((value, index) => value === correct[index])
    );
  }
  if (Array.isArray(answer)) return false;
  if (question.type === "fill_blank") {
    const expected = question.acceptedAnswers.map(normalizeAccepted);
    return expected.includes(normalizeAccepted(answer));
  }
  return answer === question.correctOptionIds[0];
}

function hashSeed(text: string): number {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function mulberry32(seed: number) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Stable shuffle: the same seed always yields the same order, so reopening
 * an attempt (or a refresh) never reorders questions under the student. */
function shuffled<T>(items: T[], seedText: string): T[] {
  const random = mulberry32(hashSeed(seedText));
  const out = [...items];
  for (let index = out.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(random() * (index + 1));
    [out[index], out[swap]] = [out[swap], out[index]];
  }
  return out;
}

function isReleased(quiz: Doc<"quizzes">, attempt: Doc<"quizAttempts">): boolean {
  if (attempt.status !== "submitted" || attempt.gradingStatus !== "complete") {
    return false;
  }
  if (quiz.releaseMode === "immediate") return true;
  return quiz.resultsPublishedAt !== undefined;
}

/**
 * The student-facing result of a released attempt. Correct answers and
 * explanations are included only when the quiz allows review; answer keys are
 * never included for unreleased attempts.
 */
function resultViewOf(
  quiz: Doc<"quizzes">,
  questions: Doc<"quizQuestions">[],
  attempt: Doc<"quizAttempts">,
) {
  const manual = new Map(attempt.manualGrades.map((entry) => [entry.questionId, entry]));
  let correct = 0;
  let wrong = 0;
  let pendingManual = 0;
  const review = questions.map((question) => {
    const answer = attempt.answers[question._id as string];
    const evaluation = evaluateAnswer(question, answer);
    const grade = manual.get(question._id as string);
    let awarded: number | null = null;
    if (question.type === "short_answer") {
      awarded = grade && grade.awarded !== null ? grade.awarded : null;
      if (awarded === null) pendingManual += 1;
      correct += 0;
    } else if (evaluation) {
      correct += 1;
      awarded = question.marks;
    } else {
      wrong += 1;
      awarded = 0;
    }
    return {
      questionId: question._id,
      order: question.order,
      type: question.type,
      text: question.text,
      options: question.options,
      answer: answer ?? null,
      awarded,
      marks: question.marks,
      feedback: grade?.feedback ?? null,
      // Answer key only after review release is allowed by configuration.
      correctAnswer:
        quiz.reviewAllowed && question.type !== "short_answer"
          ? question.type === "fill_blank"
            ? question.acceptedAnswers
            : question.correctOptionIds
          : null,
      explanation: quiz.reviewAllowed ? question.explanation ?? null : null,
    };
  });

  const complete = attempt.gradingStatus === "complete";
  const totalAwarded = complete ? attempt.totalAwarded ?? 0 : null;
  const percentageBps =
    totalAwarded !== null && quiz.totalMarks > 0
      ? Math.round((totalAwarded / quiz.totalMarks) * 10000)
      : null;
  return {
    released: true,
    totalAwarded,
    totalMarks: quiz.totalMarks,
    percentageBps,
    correctCount: correct,
    wrongCount: wrong,
    pendingManualCount: pendingManual,
    feedback: attempt.feedback ?? null,
    submittedAt: attempt.submittedAt ?? null,
    gradedAt: attempt.gradedAt ?? null,
    review,
  };
}

function publicQuestionView(
  quiz: Doc<"quizzes">,
  rows: Doc<"quizQuestions">[],
  seed: string,
  revealKeys: boolean,
) {
  const ordered = quiz.shuffleQuestions ? shuffled(rows, seed) : rows;
  return ordered.map((row) => ({
    id: row._id,
    order: row.order,
    type: row.type,
    text: row.text,
    options: quiz.shuffleOptions ? shuffled(row.options, `${seed}:${row._id}`) : row.options,
    marks: row.marks,
    // The key itself is only ever present when review has been released.
    correctOptionIds: revealKeys ? row.correctOptionIds : [],
    acceptedAnswers: revealKeys ? row.acceptedAnswers : [],
    explanation: revealKeys ? row.explanation ?? null : null,
  }));
}

async function studentQuizLabels(
  ctx: DbCtx,
  schoolId: Id<"schools">,
) {
  const [classes, sections, subjects] = await Promise.all([
    ctx.db.query("classes").withIndex("by_school", (q) => q.eq("schoolId", schoolId)).collect(),
    ctx.db.query("sections").withIndex("by_school", (q) => q.eq("schoolId", schoolId)).collect(),
    ctx.db.query("subjects").withIndex("by_school", (q) => q.eq("schoolId", schoolId)).collect(),
  ]);
  return {
    classNames: new Map(classes.map((entry) => [entry._id, entry.name])),
    sectionNames: new Map(sections.map((entry) => [entry._id, entry.name])),
    subjectNames: new Map(subjects.map((entry) => [entry._id, entry.name])),
  };
}

async function studentEnrollmentsOf(
  ctx: DbCtx,
  schoolId: Id<"schools">,
  studentId: Id<"students">,
): Promise<Doc<"enrollments">[]> {
  const rows = await ctx.db
    .query("enrollments")
    .withIndex("by_student", (q) => q.eq("studentId", studentId))
    .collect();
  return rows.filter((row) => row.schoolId === schoolId && row.status === "active");
}

function quizMatchesEnrollment(
  quiz: Doc<"quizzes">,
  enrollments: Doc<"enrollments">[],
): boolean {
  return enrollments.some(
    (enrollment) =>
      enrollment.sectionId === quiz.sectionId &&
      enrollment.classId === quiz.classId &&
      enrollment.academicYearId === quiz.academicYearId &&
      enrollment.enrollmentDate <= quiz.endsAt,
  );
}

export const studentQuizList = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
  },
  handler: async (ctx, args) => {
    const { link } = await studentQuizContext(ctx, args.organizationId, args.schoolId);
    const enrollments = await studentEnrollmentsOf(
      ctx,
      args.schoolId,
      link.studentId,
    );
    const labels = await studentQuizLabels(ctx, args.schoolId);
    const quizzes = await ctx.db
      .query("quizzes")
      .withIndex("by_school", (q) => q.eq("schoolId", args.schoolId))
      .order("desc")
      .take(300);

    const now = Date.now();
    const items = [];
    for (const quiz of quizzes) {
      if (quiz.status !== "published" && quiz.status !== "closed") continue;
      if (!quizMatchesEnrollment(quiz, enrollments)) continue;

      const attempts = await ctx.db
        .query("quizAttempts")
        .withIndex("by_quiz_student", (q) =>
          q.eq("quizId", quiz._id).eq("studentId", link.studentId),
        )
        .collect();
      const live = attempts.filter(
        (attempt) => !(attempt.status === "in_progress" && now > attempt.expiresAt),
      );
      const inProgress = live.find((attempt) => attempt.status === "in_progress");
      const submitted = live.filter((attempt) => attempt.status === "submitted");
      const latest = [...live].sort((a, b) => b.attemptNumber - a.attemptNumber)[0];
      const releasedAttempt = submitted
        .filter((attempt) => isReleased(quiz, attempt))
        .sort((a, b) => b.attemptNumber - a.attemptNumber)[0];
      const windowState =
        quiz.status !== "published"
          ? "closed"
          : now < quiz.startsAt
            ? "upcoming"
            : now > quiz.endsAt
              ? "ended"
              : "open";

      items.push({
        id: quiz._id,
        title: quiz.title,
        category: quiz.category,
        status: quiz.status,
        windowState,
        subjectName: labels.subjectNames.get(quiz.subjectId) ?? "Subject",
        className: labels.classNames.get(quiz.classId) ?? "Class",
        sectionName: labels.sectionNames.get(quiz.sectionId) ?? "Section",
        startsAt: quiz.startsAt,
        endsAt: quiz.endsAt,
        durationMinutes: quiz.durationMinutes,
        totalMarks: quiz.totalMarks,
        questionCount: quiz.questionCount,
        maxAttempts: quiz.maxAttempts,
      attemptsUsed: attempts.length,
      attemptsRemaining: Math.max(0, quiz.maxAttempts - attempts.length),
      hasActiveAttempt: Boolean(inProgress),
        activeAttemptId: inProgress ? inProgress._id : null,
        hasSubmission: submitted.length > 0,
        latestState: latest
          ? latest.status === "submitted"
            ? latest.gradingStatus === "pending"
              ? "grading_pending"
              : "submitted"
            : latest.status
          : "not_started",
        released: Boolean(releasedAttempt),
        result: releasedAttempt
          ? {
              attemptId: releasedAttempt._id,
              totalAwarded: releasedAttempt.totalAwarded ?? null,
              totalMarks: quiz.totalMarks,
              percentageBps:
                releasedAttempt.totalAwarded !== undefined && quiz.totalMarks > 0
                  ? Math.round((releasedAttempt.totalAwarded / quiz.totalMarks) * 10000)
                  : null,
            }
          : null,
      });
    }
    items.sort((a, b) => b.startsAt - a.startsAt);
    return { items: items.slice(0, 60) };
  },
});

export const studentQuizDetail = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    quizId: v.id("quizzes"),
  },
  handler: async (ctx, args) => {
    const { context, link } = await studentQuizContext(
      ctx,
      args.organizationId,
      args.schoolId,
    );
    const quiz = await loadQuizOrThrow(ctx, args.schoolId, args.quizId);
    if (quiz.status !== "published" && quiz.status !== "closed") {
      throw appError("NOT_FOUND", "That quiz is not available.");
    }
    const enrollments = await studentEnrollmentsOf(
      ctx,
      args.schoolId,
      link.studentId,
    );
    if (!quizMatchesEnrollment(quiz, enrollments)) {
      throw appError("FORBIDDEN", "This quiz was not published for your class.");
    }

    const now = Date.now();
    const questions = await quizQuestionsOf(ctx, quiz._id);
    const attempts = await ctx.db
      .query("quizAttempts")
      .withIndex("by_quiz_student", (q) =>
        q.eq("quizId", quiz._id).eq("studentId", link.studentId),
      )
      .collect();

    // Lazy expiry: an idle in-progress attempt past its server deadline is
    // reported (and later enforced) as expired — there is no background job.
    const active =
      attempts.find(
        (attempt) => attempt.status === "in_progress" && now <= attempt.expiresAt,
      ) ?? null;
    const latestSubmitted = attempts
      .filter((attempt) => attempt.status === "submitted")
      .sort((a, b) => b.attemptNumber - a.attemptNumber)[0];
    const released = latestSubmitted && isReleased(quiz, latestSubmitted)
      ? latestSubmitted
      : null;
    const windowState =
      quiz.status !== "published"
        ? "closed"
        : now < quiz.startsAt
          ? "upcoming"
          : now > quiz.endsAt
            ? "ended"
            : "open";
    const [subject, cls, section] = await Promise.all([
      ctx.db.get(quiz.subjectId),
      ctx.db.get(quiz.classId),
      ctx.db.get(quiz.sectionId),
    ]);
    const revealKeys = Boolean(released && quiz.reviewAllowed);

    return {
      serverNow: now,
      timezone: context.school.timezone ?? quiz.timezone,
      quiz: {
        id: quiz._id,
        title: quiz.title,
        description: quiz.description ?? null,
        instructions: quiz.instructions ?? null,
        category: quiz.category,
        status: quiz.status,
        windowState,
        subjectName: subject?.name ?? "Subject",
        className: cls?.name ?? "Class",
        sectionName: section?.name ?? "Section",
        startsAt: quiz.startsAt,
        endsAt: quiz.endsAt,
        durationMinutes: quiz.durationMinutes,
        maxAttempts: quiz.maxAttempts,
        graceMinutes: quiz.graceMinutes,
        totalMarks: quiz.totalMarks,
        questionCount: quiz.questionCount,
        reviewAllowed: quiz.reviewAllowed,
        releaseMode: quiz.releaseMode,
        resultsPublishedAt: quiz.resultsPublishedAt ?? null,
      },
      // Questions are only exposed while an attempt is actually running, or
      // through the released review — never before the student starts.
      questions: active
        ? publicQuestionView(quiz, questions, active._id, revealKeys)
        : [],
      activeAttempt: active
        ? {
            id: active._id,
            attemptNumber: active.attemptNumber,
            startedAt: active.startedAt,
            expiresAt: active.expiresAt,
            answers: active.answers,
            answerSavedAt: active.answerSavedAt,
          }
        : null,
      attemptsUsed: attempts.length,
      attemptsRemaining: Math.max(0, quiz.maxAttempts - attempts.length),
      result: released ? resultViewOf(quiz, questions, released) : null,
      canStart:
        windowState === "open" &&
        quiz.status === "published" &&
        !active &&
        attempts.length < quiz.maxAttempts,
    };
  },
});

export const studentStartAttempt = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    quizId: v.id("quizzes"),
  },
  handler: async (ctx, args) => {
    const { context, link } = await studentQuizContext(
      ctx,
      args.organizationId,
      args.schoolId,
    );
    const quiz = await loadQuizOrThrow(ctx, args.schoolId, args.quizId);
    if (quiz.status !== "published") {
      throw appError("CONFLICT", "This quiz is not open for attempts.");
    }
    await eligibleEnrollmentOf(ctx, quiz, link.studentId);

    const now = Date.now();
    if (now < quiz.startsAt) {
      throw appError("VALIDATION", "This quiz has not opened yet.");
    }
    if (now > quiz.endsAt) {
      throw appError("VALIDATION", "The window for this quiz has closed.");
    }

    const attempts = await ctx.db
      .query("quizAttempts")
      .withIndex("by_quiz_student", (q) =>
        q.eq("quizId", quiz._id).eq("studentId", link.studentId),
      )
      .collect();

    const expiredIds = new Set<string>();
    for (const attempt of attempts) {
      if (attempt.status === "in_progress" && now > attempt.expiresAt) {
        await ctx.db.patch(attempt._id, { status: "expired", updatedAt: now });
        expiredIds.add(attempt._id as string);
      }
    }
    const active = attempts.find(
      (attempt) =>
        attempt.status === "in_progress" && !expiredIds.has(attempt._id as string),
    );
    if (active) {
      // Idempotent resume: restarting never creates a second live attempt.
      return { attemptId: active._id, status: "in_progress" as const, resumed: true };
    }
    // Expired attempts still consumed their slot: otherwise waiting out the
    // clock would grant unlimited retries and defeat the configured limit.
    if (attempts.length >= quiz.maxAttempts) {
      throw appError("CONFLICT", "You have used all your attempts for this quiz.");
    }

    const expiresAt = Math.min(
      now + quiz.durationMinutes * 60_000,
      quiz.endsAt + quiz.graceMinutes * 60_000,
    );
    const attemptId = await ctx.db.insert("quizAttempts", {
      organizationId: quiz.organizationId,
      schoolId: quiz.schoolId,
      quizId: quiz._id,
      studentId: link.studentId,
      enrollmentId: (await eligibleEnrollmentOf(ctx, quiz, link.studentId))._id,
      attemptNumber: attempts.length + 1,
      status: "in_progress",
      startedAt: now,
      expiresAt,
      answers: {},
      answerSavedAt: {},
      manualGrades: [],
      gradingStatus: "pending",
      createdAt: now,
      updatedAt: now,
    });
    await auditSchool(ctx, context, {
      action: "quiz.attempt.start",
      resourceType: "quizAttempt",
      resourceId: attemptId,
      metadata: { quizId: quiz._id, attemptNumber: attempts.length + 1 },
    });
    return { attemptId, status: "in_progress" as const, resumed: false };
  },
});

async function loadOwnedAttempt(
  ctx: DbCtx,
  context: SchoolContext,
  studentId: Id<"students">,
  quizId: Id<"quizzes">,
  attemptId: Id<"quizAttempts">,
): Promise<{ quiz: Doc<"quizzes">; attempt: Doc<"quizAttempts"> }> {
  const quiz = await loadQuizOrThrow(ctx, context.school._id, quizId);
  const attempt = await ctx.db.get(attemptId);
  // Ownership and tenant checks in one place: a forged attempt id from
  // another student, quiz or school never resolves.
  if (
    !attempt ||
    attempt.quizId !== quiz._id ||
    attempt.studentId !== studentId ||
    attempt.schoolId !== context.school._id
  ) {
    throw appError("NOT_FOUND", "That attempt is not available.");
  }
  return { quiz, attempt };
}

export const studentSaveAnswer = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    quizId: v.id("quizzes"),
    attemptId: v.id("quizAttempts"),
    questionId: v.string(),
    answer: v.union(v.string(), v.array(v.string())),
  },
  handler: async (ctx, args) => {
    const { context, link } = await studentQuizContext(
      ctx,
      args.organizationId,
      args.schoolId,
    );
    const { quiz, attempt } = await loadOwnedAttempt(
      ctx,
      context,
      link.studentId,
      args.quizId,
      args.attemptId,
    );
    const now = Date.now();
    if (attempt.status !== "in_progress") {
      throw appError("CONFLICT", "This attempt has already been submitted.");
    }
    if (now > attempt.expiresAt) {
      await ctx.db.patch(attempt._id, { status: "expired", updatedAt: now });
      throw appError("VALIDATION", "The time for this attempt has passed.");
    }
    if (quiz.status !== "published" || now < quiz.startsAt || now > quiz.endsAt + quiz.graceMinutes * 60_000) {
      throw appError("CONFLICT", "This quiz is not accepting answers right now.");
    }

    const questions = await quizQuestionsOf(ctx, quiz._id);
    const question = questions.find((row) => row._id === args.questionId);
    if (!question) {
      throw appFieldErrors({ questionId: "That question is not part of this quiz." });
    }

    const answers = { ...attempt.answers };
    const savedAt = { ...attempt.answerSavedAt };
    if (Array.isArray(args.answer)) {
      if (question.type !== "multiple") {
        throw appFieldErrors({ answer: "This question expects a single answer." });
      }
      const optionIds = new Set(question.options.map((option) => option.id));
      const unique = Array.from(new Set(args.answer));
      if (unique.length === 0 || unique.length > optionIds.size) {
        throw appFieldErrors({ answer: "Invalid selection for this question." });
      }
      for (const value of unique) {
        if (!optionIds.has(value)) {
          throw appFieldErrors({ answer: "That option does not exist." });
        }
      }
      answers[question._id as string] = unique;
    } else {
      const value = args.answer;
      if (question.type === "single" || question.type === "true_false") {
        if (!question.options.some((option) => option.id === value)) {
          throw appFieldErrors({ answer: "That option does not exist." });
        }
        answers[question._id as string] = value;
      } else if (question.type === "fill_blank") {
        if (value.length > 500) {
          throw appFieldErrors({ answer: "The answer is too long." });
        }
        if (value.trim()) answers[question._id as string] = value;
        else delete answers[question._id as string];
      } else {
        if (value.length > 4000) {
          throw appFieldErrors({ answer: "The answer is too long." });
        }
        if (value.trim()) answers[question._id as string] = value;
        else delete answers[question._id as string];
      }
    }

    savedAt[question._id as string] = now;
    await ctx.db.patch(attempt._id, { answers, answerSavedAt: savedAt, updatedAt: now });
    return { attemptId: attempt._id, savedAt: now, answeredCount: Object.keys(answers).length };
  },
});

export const studentSubmitAttempt = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    quizId: v.id("quizzes"),
    attemptId: v.id("quizAttempts"),
  },
  handler: async (ctx, args) => {
    const { context, link } = await studentQuizContext(
      ctx,
      args.organizationId,
      args.schoolId,
    );
    const { quiz, attempt } = await loadOwnedAttempt(
      ctx,
      context,
      link.studentId,
      args.quizId,
      args.attemptId,
    );
    const now = Date.now();

    // Idempotent: a repeated submit returns the stored outcome unchanged.
    if (attempt.status === "submitted") {
      return {
        attemptId: attempt._id,
        status: "submitted" as const,
        gradingStatus: attempt.gradingStatus,
        totalAwarded: attempt.totalAwarded ?? null,
        submittedAt: attempt.submittedAt ?? now,
        duplicate: true,
      };
    }
    if (attempt.status === "expired") {
      throw appError("VALIDATION", "This attempt expired before it was submitted.");
    }
    if (now > attempt.expiresAt) {
      await ctx.db.patch(attempt._id, { status: "expired", updatedAt: now });
      throw appError(
        "VALIDATION",
        "The time for this attempt has passed. Your saved answers were not submitted.",
      );
    }
    if (quiz.status !== "published" || now < quiz.startsAt || now > quiz.endsAt) {
      throw appError("CONFLICT", "This quiz is not accepting submissions right now.");
    }

    const questions = await quizQuestionsOf(ctx, quiz._id);
    let autoScore = 0;
    const manualGrades: { questionId: string; awarded: number | null }[] = [];
    for (const question of questions) {
      const answer = attempt.answers[question._id as string];
      const evaluation = evaluateAnswer(question, answer);
      if (evaluation === null) {
        // Manually graded: pending is NOT a zero.
        manualGrades.push({ questionId: question._id as string, awarded: null });
      } else if (evaluation) {
        autoScore += question.marks;
      }
    }
    const gradingStatus = manualGrades.length > 0 ? "pending" : "complete";

    await ctx.db.patch(attempt._id, {
      status: "submitted",
      submittedAt: now,
      autoScore,
      manualGrades,
      gradingStatus,
      // Only a final total when grading is already complete; otherwise null.
      totalAwarded: gradingStatus === "complete" ? autoScore : undefined,
      updatedAt: now,
    });
    await auditSchool(ctx, context, {
      action: "quiz.attempt.submit",
      resourceType: "quizAttempt",
      resourceId: attempt._id,
      metadata: {
        quizId: quiz._id,
        attemptNumber: attempt.attemptNumber,
        gradingStatus,
      },
    });
    return {
      attemptId: attempt._id,
      status: "submitted" as const,
      gradingStatus,
      totalAwarded: gradingStatus === "complete" ? autoScore : null,
      submittedAt: now,
      duplicate: false,
    };
  },
});

/* -------------------------------------------------------------------------- */
/* Parent API — read-only, verified linked children only                      */
/* -------------------------------------------------------------------------- */

export const parentChildQuizzes = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    studentId: v.id("students"),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "quiz.results",
    );
    const links = await ctx.db
      .query("portalLinks")
      .withIndex("by_user", (q) => q.eq("userId", context.access.userId))
      .collect();
    const link = links.find(
      (entry) =>
        entry.status === "active" &&
        entry.schoolId === args.schoolId &&
        entry.kind === "guardian" &&
        entry.studentId === args.studentId,
    );
    if (!link) {
      throw appError(
        "FORBIDDEN",
        "That student is not linked to your account as a verified child.",
      );
    }
    const student = await ctx.db.get(args.studentId);
    if (!student || student.schoolId !== args.schoolId) {
      throw appError("NOT_FOUND", "That student record is not available.");
    }

    const enrollments = await studentEnrollmentsOf(ctx, args.schoolId, args.studentId);
    const labels = await studentQuizLabels(ctx, args.schoolId);
    const quizzes = await ctx.db
      .query("quizzes")
      .withIndex("by_school", (q) => q.eq("schoolId", args.schoolId))
      .order("desc")
      .take(300);
    const attempts = await ctx.db
      .query("quizAttempts")
      .withIndex("by_student", (q) => q.eq("studentId", args.studentId))
      .collect();

    const items = [];
    for (const quiz of quizzes) {
      if (quiz.status !== "published" && quiz.status !== "closed") continue;
      if (!quizMatchesEnrollment(quiz, enrollments)) continue;
      const own = attempts
        .filter(
          (attempt) =>
            attempt.quizId === quiz._id &&
            attempt.status === "submitted" &&
            isReleased(quiz, attempt),
        )
        .sort((a, b) => b.attemptNumber - a.attemptNumber)[0];
      if (!own) continue;
      // Parents see only released outcomes: no in-progress answers, no answer
      // keys, no other student's data, no class-wide comparisons.
      items.push({
        quizId: quiz._id,
        title: quiz.title,
        category: quiz.category,
        subjectName: labels.subjectNames.get(quiz.subjectId) ?? "Subject",
        className: labels.classNames.get(quiz.classId) ?? "Class",
        sectionName: labels.sectionNames.get(quiz.sectionId) ?? "Section",
        quizDate: quiz.endsAt,
        totalMarks: quiz.totalMarks,
        totalAwarded: own.totalAwarded ?? null,
        percentageBps:
          own.totalAwarded !== undefined && quiz.totalMarks > 0
            ? Math.round((own.totalAwarded / quiz.totalMarks) * 10000)
            : null,
        feedback: own.feedback ?? null,
        gradedAt: own.gradedAt ?? null,
      });
    }
    items.sort((a, b) => b.quizDate - a.quizDate);
    return {
      studentName: `${student.firstName} ${student.lastName}`,
      items: items.slice(0, 60),
    };
  },
});
