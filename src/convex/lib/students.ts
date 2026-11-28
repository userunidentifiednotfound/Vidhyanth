import { Doc, Id } from "../_generated/dataModel";
import { MutationCtx, QueryCtx } from "../_generated/server";
import { appError } from "./errors";
import {
  code,
  day,
  optionalEmail,
  optionalPhone,
  optionalText,
  SchoolContext,
  schoolContext,
} from "./school";
import type { AuthorizedAccess } from "./authz";
import type { PermissionKey } from "../rbac";

export type DbCtx = QueryCtx | MutationCtx;

/* -------------------------------------------------------------------------- */
/* Workflows                                                                   */
/* -------------------------------------------------------------------------- */

export const ENQUIRY_STATUSES = [
  "new",
  "contacted",
  "follow_up",
  "converted",
  "closed",
] as const;
export type EnquiryStatus = (typeof ENQUIRY_STATUSES)[number];

export const ENQUIRY_TRANSITIONS: Record<EnquiryStatus, EnquiryStatus[]> = {
  new: ["contacted", "follow_up", "converted", "closed"],
  contacted: ["follow_up", "converted", "closed"],
  follow_up: ["contacted", "converted", "closed"],
  converted: [],
  closed: [],
};

export const ENQUIRY_SOURCES = [
  "website",
  "phone",
  "referral",
  "walk_in",
  "event",
  "social",
  "other",
] as const;

export const CONTACT_METHODS = ["phone", "email", "whatsapp", "sms"] as const;

export const APPLICATION_STATUSES = [
  "draft",
  "submitted",
  "under_review",
  "documents_required",
  "approved",
  "waitlisted",
  "rejected",
  "withdrawn",
  "converted",
] as const;
export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];

/**
 * Server-side state machine. Transitions not listed here are impossible, even
 * through direct API calls that bypass the UI.
 */
export const APPLICATION_TRANSITIONS: Record<
  ApplicationStatus,
  ApplicationStatus[]
> = {
  draft: ["submitted", "withdrawn"],
  submitted: ["under_review", "documents_required", "withdrawn"],
  under_review: [
    "documents_required",
    "approved",
    "waitlisted",
    "rejected",
    "withdrawn",
  ],
  documents_required: ["under_review", "rejected", "withdrawn"],
  approved: ["converted", "withdrawn"],
  waitlisted: ["under_review", "approved", "rejected", "withdrawn"],
  rejected: [],
  withdrawn: [],
  converted: [],
};

export const REVIEW_TRANSITIONS: ApplicationStatus[] = [
  "under_review",
  "documents_required",
];

export const STUDENT_STATUSES = [
  "active",
  "inactive",
  "graduated",
  "transferred",
  "archived",
] as const;

export const ENROLLMENT_STATUSES = [
  "active",
  "completed",
  "withdrawn",
  "transferred",
] as const;

export const ENROLLMENT_TYPES = [
  "new",
  "promotion",
  "transfer",
  "repeating",
  "other",
] as const;

export const DOCUMENT_STATUSES = [
  "pending",
  "received",
  "verified",
  "waived",
] as const;

export const IMPORT_MODES = [
  "validate_only",
  "create_students",
  "create_and_enroll",
] as const;
export type ImportMode = (typeof IMPORT_MODES)[number];

/* -------------------------------------------------------------------------- */
/* Names, contacts and dates                                                   */
/* -------------------------------------------------------------------------- */

/**
 * Deliberately permissive: names may contain letters from any script, spaces,
 * apostrophes, hyphens and full stops. Digits and control characters are not
 * accepted, but no English-only or single-word rule is imposed.
 */
export function personName(value: string, label: string, max = 80): string {
  const cleaned = value.trim().replace(/\s+/g, " ");
  if (cleaned.length < 1 || cleaned.length > max) {
    throw appError("VALIDATION", `${label} must be 1–${max} characters.`);
  }
  const hasForbiddenCharacter =
    Array.from(cleaned).some((ch) => ch.charCodeAt(0) < 0x20) ||
    cleaned.includes("<") ||
    cleaned.includes(">");
  if (hasForbiddenCharacter || /\d/.test(cleaned)) {
    throw appError("VALIDATION", `${label} contains characters we cannot use.`);
  }
  return cleaned;
}

export function optionalPersonName(
  value: string | undefined,
  label: string,
  max = 80,
): string | undefined {
  if (value === undefined || value.trim() === "") return undefined;
  return personName(value, label, max);
}

export function normalizePhone(value: string, label = "Phone"): string {
  const phone = optionalPhone(value, label);
  if (!phone) {
    throw appError("VALIDATION", `${label} is required.`);
  }
  return phone.replace(/[\s()-]/g, "");
}

export function optionalNormalizedPhone(
  value: string | undefined,
  label = "Phone",
): string | undefined {
  if (!value || !value.trim()) return undefined;
  return normalizePhone(value, label);
}

export function normalizeEmail(value: string, label = "Email"): string {
  const email = optionalEmail(value, label);
  if (!email) {
    throw appError("VALIDATION", `${label} is required.`);
  }
  return email;
}

export function optionalNormalizedEmail(
  value: string | undefined,
  label = "Email",
): string | undefined {
  if (!value || !value.trim()) return undefined;
  return normalizeEmail(value, label);
}

/** Midnight UTC for a birth date; rejects future and implausible dates. */
export function dateOfBirth(value: number, label = "Date of birth"): number {
  const normalized = day(value, label);
  const now = Date.now();
  if (normalized > now) {
    throw appError("VALIDATION", `${label} cannot be in the future.`);
  }
  if (normalized < Date.UTC(1900, 0, 1)) {
    throw appError("VALIDATION", `${label} is not a plausible date.`);
  }
  return normalized;
}

export function optionalDateOfBirth(
  value: number | undefined,
  label = "Date of birth",
): number | undefined {
  if (value === undefined) return undefined;
  return dateOfBirth(value, label);
}

export function ageInYears(dob: number, at = Date.now()): number {
  const birth = new Date(dob);
  const today = new Date(at);
  let age = today.getUTCFullYear() - birth.getUTCFullYear();
  const beforeBirthday =
    today.getUTCMonth() < birth.getUTCMonth() ||
    (today.getUTCMonth() === birth.getUTCMonth() &&
      today.getUTCDate() < birth.getUTCDate());
  if (beforeBirthday) age -= 1;
  return age;
}

/* -------------------------------------------------------------------------- */
/* School-owned resources                                                      */
/* -------------------------------------------------------------------------- */

export async function requireAcademicYear(
  ctx: DbCtx,
  school: Doc<"schools">,
  academicYearId: Id<"academicYears">,
): Promise<Doc<"academicYears">> {
  const year = await ctx.db.get(academicYearId);
  if (!year || year.schoolId !== school._id) {
    throw appError("NOT_FOUND", "That academic year is not part of this school.");
  }
  return year;
}

export async function requireClass(
  ctx: DbCtx,
  school: Doc<"schools">,
  classId: Id<"classes">,
  academicYearId?: Id<"academicYears">,
): Promise<Doc<"classes">> {
  const entry = await ctx.db.get(classId);
  if (!entry || entry.schoolId !== school._id) {
    throw appError("NOT_FOUND", "That class is not part of this school.");
  }
  if (academicYearId && entry.academicYearId !== academicYearId) {
    throw appError("VALIDATION", "That class belongs to a different academic year.");
  }
  return entry;
}

export async function requireSection(
  ctx: DbCtx,
  school: Doc<"schools">,
  sectionId: Id<"sections">,
  input: {
    academicYearId?: Id<"academicYears">;
    classId?: Id<"classes">;
  } = {},
): Promise<Doc<"sections">> {
  const section = await ctx.db.get(sectionId);
  if (!section || section.schoolId !== school._id) {
    throw appError("NOT_FOUND", "That section is not part of this school.");
  }
  if (input.classId && section.classId !== input.classId) {
    throw appError("VALIDATION", "That section belongs to a different class.");
  }
  if (input.academicYearId && section.academicYearId !== input.academicYearId) {
    throw appError("VALIDATION", "That section belongs to a different academic year.");
  }
  return section;
}

export async function requireStudent(
  ctx: DbCtx,
  school: Doc<"schools">,
  studentId: Id<"students">,
): Promise<Doc<"students">> {
  const student = await ctx.db.get(studentId);
  if (!student || student.schoolId !== school._id) {
    throw appError("NOT_FOUND", "That student is not available.");
  }
  return student;
}

export async function requireApplicationForStudent(
  ctx: DbCtx,
  school: Doc<"schools">,
  applicationId: Id<"admissionApplications">,
): Promise<Doc<"admissionApplications">> {
  const application = await ctx.db.get(applicationId);
  if (!application || application.schoolId !== school._id) {
    throw appError("NOT_FOUND", "That application is not available.");
  }
  return application;
}

/** Branch is optional on a student, but it must belong to the same school. */
export async function optionalBranchOfSchool(
  ctx: DbCtx,
  school: Doc<"schools">,
  branchId: Id<"branches"> | undefined,
): Promise<Id<"branches"> | undefined> {
  if (!branchId) return undefined;
  const branch = await ctx.db.get(branchId);
  if (!branch || branch.schoolId !== school._id) {
    throw appError("VALIDATION", "That branch is not part of this school.");
  }
  return branchId;
}

/* -------------------------------------------------------------------------- */
/* Concurrency-safe identifiers                                                */
/* -------------------------------------------------------------------------- */

/**
 * Convex mutations are serializable: two transactions that read and write the
 * same counter cannot both commit, and the loser is retried automatically.
 * Allocating from this row therefore cannot hand the same number to two
 * concurrent registrations.
 */
export async function allocateSequence(
  ctx: MutationCtx,
  school: Doc<"schools">,
  key: string,
): Promise<number> {
  const existing = await ctx.db
    .query("idSequences")
    .withIndex("by_school_key", (q) =>
      q.eq("schoolId", school._id).eq("key", key),
    )
    .unique();
  if (!existing) {
    await ctx.db.insert("idSequences", {
      organizationId: school.organizationId,
      schoolId: school._id,
      key,
      value: 1,
      updatedAt: Date.now(),
    });
    return 1;
  }
  const next = existing.value + 1;
  await ctx.db.patch(existing._id, { value: next, updatedAt: Date.now() });
  return next;
}

export interface AdmissionsSettingsView {
  prefix: string;
  studentIdPrefix: string;
  includeAcademicYear: boolean;
  sequenceLength: number;
  separator: string;
  resetPolicy: "never" | "academic_year";
  minimumAgeYears?: number;
  requireGuardian: boolean;
  configured: boolean;
}

function defaultPrefix(school: Doc<"schools">): string {
  const source = (school.code || school.slug || "VYD").toUpperCase();
  const cleaned = source.replace(/[^A-Z0-9]/g, "").slice(0, 6);
  return cleaned || "VYD";
}

export function defaultAdmissionsSettings(
  school: Doc<"schools">,
): AdmissionsSettingsView {
  return {
    prefix: defaultPrefix(school),
    studentIdPrefix: "STU",
    includeAcademicYear: true,
    sequenceLength: 4,
    separator: "/",
    resetPolicy: "academic_year",
    requireGuardian: true,
    configured: false,
  };
}

export async function admissionsSettingsFor(
  ctx: DbCtx,
  school: Doc<"schools">,
): Promise<AdmissionsSettingsView> {
  const row = await ctx.db
    .query("admissionsSettings")
    .withIndex("by_school", (q) => q.eq("schoolId", school._id))
    .unique();
  if (!row) return defaultAdmissionsSettings(school);
  return {
    prefix: row.prefix,
    studentIdPrefix: row.studentIdPrefix,
    includeAcademicYear: row.includeAcademicYear,
    sequenceLength: row.sequenceLength,
    separator: row.separator,
    resetPolicy: row.resetPolicy,
    ...(row.minimumAgeYears !== undefined
      ? { minimumAgeYears: row.minimumAgeYears }
      : {}),
    requireGuardian: row.requireGuardian,
    configured: true,
  };
}

function yearLabel(
  settings: AdmissionsSettingsView,
  year: Doc<"academicYears"> | null,
): string {
  if (!settings.includeAcademicYear) return "";
  const startYear = year
    ? new Date(year.startDate).getUTCFullYear()
    : new Date().getUTCFullYear();
  return String(startYear);
}

export function formatIdentifier(
  settings: AdmissionsSettingsView,
  prefix: string,
  yearPart: string,
  sequence: number,
): string {
  const length = Math.min(Math.max(1, Math.trunc(settings.sequenceLength)), 8);
  const serial = String(sequence).padStart(length, "0");
  const parts = [prefix];
  if (yearPart) parts.push(yearPart);
  parts.push(serial);
  return parts.join(settings.separator);
}

/** Admission numbers are unique per school; sequence resets are configurable. */
export async function generateStudentIdentifiers(
  ctx: MutationCtx,
  school: Doc<"schools">,
  academicYear: Doc<"academicYears"> | null,
): Promise<{ admissionNumber: string; studentNumber: string }> {
  const settings = await admissionsSettingsFor(ctx, school);
  const yearPart = yearLabel(settings, academicYear);
  const scope = settings.resetPolicy === "academic_year" ? yearPart || "current" : "all";

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const admissionSeq = await allocateSequence(
      ctx,
      school,
      `admission:${scope}`,
    );
    const studentSeq = await allocateSequence(
      ctx,
      school,
      `student:${scope}`,
    );
    const admissionNumber = formatIdentifier(
      settings,
      settings.prefix,
      yearPart,
      admissionSeq,
    );
    const studentNumber = formatIdentifier(
      settings,
      settings.studentIdPrefix,
      yearPart,
      studentSeq,
    );

    const admissionTaken = await ctx.db
      .query("students")
      .withIndex("by_school_admission_number", (q) =>
        q.eq("schoolId", school._id).eq("admissionNumber", admissionNumber),
      )
      .unique();
    const studentTaken = await ctx.db
      .query("students")
      .withIndex("by_school_student_number", (q) =>
        q.eq("schoolId", school._id).eq("studentNumber", studentNumber),
      )
      .unique();
    if (!admissionTaken && !studentTaken) {
      return { admissionNumber, studentNumber };
    }
  }

  throw appError(
    "CONFLICT",
    "Could not allocate a unique admission number. Check the identifier settings.",
  );
}

export async function nextReference(
  ctx: MutationCtx,
  school: Doc<"schools">,
  kind: "enquiry" | "application",
): Promise<string> {
  const prefix = kind === "enquiry" ? "ENQ" : "APP";
  let candidate = "";
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const sequence = await allocateSequence(ctx, school, kind);
    candidate = `${prefix}-${String(sequence).padStart(6, "0")}`;
    const query =
      kind === "enquiry"
        ? ctx.db
            .query("admissionEnquiries")
            .withIndex("by_school_reference", (q) =>
              q.eq("schoolId", school._id).eq("reference", candidate),
            )
            .unique()
        : ctx.db
            .query("admissionApplications")
            .withIndex("by_school_reference", (q) =>
              q.eq("schoolId", school._id).eq("reference", candidate),
            )
            .unique();
    if (!(await query)) return candidate;
  }
  throw appError("CONFLICT", "Could not allocate a unique reference.");
}

/* -------------------------------------------------------------------------- */
/* Enrollment integrity                                                        */
/* -------------------------------------------------------------------------- */

/**
 * Counts active placements in a section. Capacity is checked and the new row
 * inserted inside the same serializable mutation: two concurrent enrollments
 * cannot both pass the check, because the loser's transaction is retried and
 * re-evaluated against the winner's row.
 */
/**
 * A per-section write lock. Every capacity-sensitive write touches this row, so
 * concurrent enrollments into the same section cannot both commit on the same
 * stale count; Convex retries the loser against the winner's rows.
 */
export async function lockSectionCapacity(
  ctx: MutationCtx,
  school: Doc<"schools">,
  sectionId: Id<"sections">,
): Promise<void> {
  await allocateSequence(ctx, school, `section-lock:${sectionId}`);
}

export async function sectionOccupancy(
  ctx: DbCtx,
  school: Doc<"schools">,
  sectionId: Id<"sections">,
): Promise<number> {
  const rows = await ctx.db
    .query("enrollments")
    .withIndex("by_section", (q) => q.eq("sectionId", sectionId))
    .collect();
  return rows.filter(
    (entry) => entry.schoolId === school._id && entry.status === "active",
  ).length;
}

export interface EnrollmentInput {
  studentId: Id<"students">;
  academicYearId: Id<"academicYears">;
  classId: Id<"classes">;
  sectionId: Id<"sections">;
  enrollmentDate?: number;
  enrollmentType?: (typeof ENROLLMENT_TYPES)[number];
  previousEnrollmentId?: Id<"enrollments">;
  note?: string;
}

export async function createEnrollmentRecord(
  ctx: MutationCtx,
  context: SchoolContext,
  input: EnrollmentInput,
): Promise<Id<"enrollments">> {
  const student = await requireStudent(ctx, context.school, input.studentId);
  if (student.status !== "active") {
    throw appError(
      "VALIDATION",
      "Only an active student can be enrolled. Restore the student record first.",
    );
  }

  const year = await requireAcademicYear(ctx, context.school, input.academicYearId);        if (year.status !== "active") {
      throw appError("CONFLICT", "Only an active academic year can accept enrollments.");
    }
  const classRow = await requireClass(
    ctx,
    context.school,
    input.classId,
    year._id,
  );
  if (classRow.status !== "active") {
    throw appError("VALIDATION", "That class is not active.");
  }
  const section = await requireSection(ctx, context.school, input.sectionId, {
    academicYearId: year._id,
    classId: classRow._id,
  });
  if (section.status !== "active") {
    throw appError("VALIDATION", "That section is not active.");
  }

  const existing = await ctx.db
    .query("enrollments")
    .withIndex("by_student_year", (q) =>
      q.eq("studentId", student._id).eq("academicYearId", year._id),
    )
    .collect();
  if (existing.some((entry) => entry.status === "active")) {
    throw appError(
      "CONFLICT",
      "This student already has an active enrollment for that academic year.",
    );
  }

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

  const now = Date.now();
  return await ctx.db.insert("enrollments", {
    organizationId: context.school.organizationId,
    schoolId: context.school._id,
    studentId: student._id,
    academicYearId: year._id,
    classId: classRow._id,
    sectionId: section._id,
    enrollmentDate: input.enrollmentDate
      ? day(input.enrollmentDate, "Enrollment date")
      : now,
    status: "active",
    enrollmentType: input.enrollmentType ?? "new",
    previousEnrollmentId: input.previousEnrollmentId,
    note: input.note,
    createdByUserId: context.access.userId,
    createdAt: now,
    updatedAt: now,
  });
}

/* -------------------------------------------------------------------------- */
/* Admission activity                                                          */
/* -------------------------------------------------------------------------- */

export async function recordAdmissionEvent(
  ctx: MutationCtx,
  context: { access: AuthorizedAccess; school: Doc<"schools"> },
  entry: {
    enquiryId?: Id<"admissionEnquiries">;
    applicationId?: Id<"admissionApplications">;
    type: string;
    fromStatus?: string;
    toStatus?: string;
    note?: string;
  },
): Promise<void> {
  await ctx.db.insert("admissionEvents", {
    organizationId: context.school.organizationId,
    schoolId: context.school._id,
    enquiryId: entry.enquiryId,
    applicationId: entry.applicationId,
    type: entry.type,
    fromStatus: entry.fromStatus,
    toStatus: entry.toStatus,
    note: entry.note,
    actorUserId: context.access.userId,
    createdAt: Date.now(),
  });
}

/** Copies active document requirements onto a new application. */
export async function seedApplicationDocuments(
  ctx: MutationCtx,
  school: Doc<"schools">,
  applicationId: Id<"admissionApplications">,
): Promise<void> {
  const requirements = await ctx.db
    .query("documentRequirements")
    .withIndex("by_school", (q) => q.eq("schoolId", school._id))
    .collect();
  const now = Date.now();
  for (const requirement of requirements) {
    if (requirement.status !== "active") continue;
    await ctx.db.insert("applicationDocuments", {
      organizationId: school.organizationId,
      schoolId: school._id,
      applicationId,
      requirementId: requirement._id,
      name: requirement.name,
      required: requirement.required,
      status: "pending",
      updatedAt: now,
    });
  }
}

/* -------------------------------------------------------------------------- */
/* Permission-aware helpers                                                    */
/* -------------------------------------------------------------------------- */

export async function phase5Context(
  ctx: DbCtx,
  organizationId: Id<"organizations">,
  schoolId: Id<"schools">,
  permission: PermissionKey,
): Promise<SchoolContext> {
  return await schoolContext(ctx, organizationId, schoolId, permission);
}

export function canUse(context: SchoolContext, permission: PermissionKey): boolean {
  return context.permissions.has(permission);
}

/** Validates a normalized importable code without exposing raw input. */
export function referenceCode(value: string, label: string): string {
  return code(value, label, 40);
}

export function optionalIsoDate(value: string, label: string): number | undefined {
  if (!value.trim()) return undefined;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value.trim())) {
    throw appError("VALIDATION", `${label} must use YYYY-MM-DD.`);
  }
  const parsed = Date.parse(`${value.trim()}T00:00:00.000Z`);
  if (!Number.isFinite(parsed)) {
    throw appError("VALIDATION", `${label} is not a valid date.`);
  }
  return day(parsed, label);
}

export function optionalTrim(
  value: string | undefined,
  label: string,
  max: number,
): string | undefined {
  return optionalText(value, label, max);
}
