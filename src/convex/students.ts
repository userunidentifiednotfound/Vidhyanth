import { v } from "convex/values";
import { Doc, Id } from "./_generated/dataModel";
import { MutationCtx, mutation, query } from "./_generated/server";
import { appError, appFieldErrors } from "./lib/errors";
import { requireEntitlement, requireUsageCapacity } from "./lib/subscription";
import {
  admissionsSettingsFor,
  ageInYears,
  createEnrollmentRecord,
  dateOfBirth,
  ENROLLMENT_TYPES,
  ENROLLMENT_STATUSES,
  generateStudentIdentifiers,
  IMPORT_MODES,
  ImportMode,
  normalizePhone,
  optionalBranchOfSchool,
  optionalIsoDate,
  optionalNormalizedEmail,
  optionalNormalizedPhone,
  optionalPersonName,
  optionalTrim,
  personName,
  recordAdmissionEvent,
  requireApplicationForStudent,
  requireStudent,
  sectionOccupancy,
  STUDENT_STATUSES,
} from "./lib/students";
import {
  assertTenantWritable,
  auditSchool,
  captureField,
  oneOf,
  optionalText,
  paginate,
  SchoolContext,
  schoolContext,
  text,
} from "./lib/school";

const MAX_IMPORT_ROWS = 100;
const MAX_EXPORT_ROWS = 2000;

/* -------------------------------------------------------------------------- */
/* Input shapes                                                                */
/* -------------------------------------------------------------------------- */

const guardianInput = v.object({
  fullName: v.string(),
  relationship: v.string(),
  phone: v.string(),
  email: v.optional(v.string()),
  addressLine1: v.optional(v.string()),
  city: v.optional(v.string()),
  state: v.optional(v.string()),
  postalCode: v.optional(v.string()),
  isPrimary: v.boolean(),
  isEmergency: v.boolean(),
  isAuthorizedPickup: v.boolean(),
});

interface GuardianInput {
  fullName: string;
  relationship: string;
  phone: string;
  email?: string;
  addressLine1?: string;
  city?: string;
  state?: string;
  postalCode?: string;
  isPrimary: boolean;
  isEmergency: boolean;
  isAuthorizedPickup: boolean;
}

interface StudentFields {
  firstName: string;
  middleName?: string;
  lastName: string;
  preferredName?: string;
  dateOfBirth?: number;
  gender?: string;
  primaryLanguage?: string;
  phone?: string;
  email?: string;
  addressLine1?: string;
  addressLine2?: string;
  city?: string;
  state?: string;
  postalCode?: string;
  country?: string;
  emergencyContactName?: string;
  emergencyContactPhone?: string;
  emergencyContactRelationship?: string;
}

function validateStudentFields(
  input: {
    firstName: string;
    middleName?: string;
    lastName: string;
    preferredName?: string;
    dateOfBirth?: number | null;
    gender?: string;
    primaryLanguage?: string;
    phone?: string;
    email?: string;
    addressLine1?: string;
    addressLine2?: string;
    city?: string;
    state?: string;
    postalCode?: string;
    country?: string;
    emergencyContactName?: string;
    emergencyContactPhone?: string;
    emergencyContactRelationship?: string;
  },
  minimumAgeYears?: number,
): StudentFields {
  const errors: Record<string, string> = {};
  const firstName = captureField(
    errors,
    "firstName",
    () => personName(input.firstName, "First name"),
    "",
  );
  const lastName = captureField(
    errors,
    "lastName",
    () => personName(input.lastName, "Last name"),
    "",
  );
  const middleName = captureField(
    errors,
    "middleName",
    () => optionalPersonName(input.middleName, "Middle name"),
    undefined,
  );
  const preferredName = captureField(
    errors,
    "preferredName",
    () => optionalPersonName(input.preferredName, "Preferred name"),
    undefined,
  );
  const dob = captureField(
    errors,
    "dateOfBirth",
    () =>
      input.dateOfBirth === null || input.dateOfBirth === undefined
        ? undefined
        : dateOfBirth(input.dateOfBirth),
    undefined,
  );
  const gender = captureField(
    errors,
    "gender",
    () => optionalText(input.gender, "Gender", 40),
    undefined,
  );
  const primaryLanguage = captureField(
    errors,
    "primaryLanguage",
    () => optionalText(input.primaryLanguage, "Primary language", 60),
    undefined,
  );
  const phone = captureField(
    errors,
    "phone",
    () => optionalNormalizedPhone(input.phone, "Student phone"),
    undefined,
  );
  const email = captureField(
    errors,
    "email",
    () => optionalNormalizedEmail(input.email, "Student email"),
    undefined,
  );
  const addressLine1 = captureField(
    errors,
    "addressLine1",
    () => optionalText(input.addressLine1, "Address line 1", 160),
    undefined,
  );
  const addressLine2 = captureField(
    errors,
    "addressLine2",
    () => optionalText(input.addressLine2, "Address line 2", 160),
    undefined,
  );
  const city = captureField(
    errors,
    "city",
    () => optionalText(input.city, "City", 80),
    undefined,
  );
  const state = captureField(
    errors,
    "state",
    () => optionalText(input.state, "State", 80),
    undefined,
  );
  const postalCode = captureField(
    errors,
    "postalCode",
    () => optionalText(input.postalCode, "Postal code", 16),
    undefined,
  );
  const country = captureField(
    errors,
    "country",
    () => optionalText(input.country, "Country", 80),
    undefined,
  );
  const emergencyContactName = captureField(
    errors,
    "emergencyContactName",
    () => optionalPersonName(input.emergencyContactName, "Emergency contact name", 120),
    undefined,
  );
  const emergencyContactPhone = captureField(
    errors,
    "emergencyContactPhone",
    () => optionalNormalizedPhone(input.emergencyContactPhone, "Emergency contact phone"),
    undefined,
  );
  const emergencyContactRelationship = captureField(
    errors,
    "emergencyContactRelationship",
    () =>
      optionalText(
        input.emergencyContactRelationship,
        "Emergency contact relationship",
        60,
      ),
    undefined,
  );

  if (minimumAgeYears !== undefined && minimumAgeYears > 0) {
    if (dob === undefined) {
      if (!errors.dateOfBirth) {
        errors.dateOfBirth = `Date of birth is required by this school's minimum age of ${minimumAgeYears}.`;
      }
    } else if (ageInYears(dob) < minimumAgeYears) {
      errors.dateOfBirth = `The student must be at least ${minimumAgeYears} years old.`;
    }
  }

  if (Object.keys(errors).length > 0) appFieldErrors(errors);

  return {
    firstName,
    lastName,
    ...(middleName ? { middleName } : {}),
    ...(preferredName ? { preferredName } : {}),
    ...(dob !== undefined ? { dateOfBirth: dob } : {}),
    ...(gender ? { gender } : {}),
    ...(primaryLanguage ? { primaryLanguage } : {}),
    ...(phone ? { phone } : {}),
    ...(email ? { email } : {}),
    ...(addressLine1 ? { addressLine1 } : {}),
    ...(addressLine2 ? { addressLine2 } : {}),
    ...(city ? { city } : {}),
    ...(state ? { state } : {}),
    ...(postalCode ? { postalCode } : {}),
    ...(country ? { country } : {}),
    ...(emergencyContactName ? { emergencyContactName } : {}),
    ...(emergencyContactPhone ? { emergencyContactPhone } : {}),
    ...(emergencyContactRelationship ? { emergencyContactRelationship } : {}),
  };
}

function validateGuardians(
  raw: GuardianInput[] | undefined,
  requireGuardian: boolean,
): GuardianInput[] {
  const list = raw ?? [];
  if (list.length > 5) {
    appFieldErrors({ guardians: "Add at most five guardians." });
  }
  if (requireGuardian && list.length === 0) {
    appFieldErrors({ guardians: "Add at least one parent or guardian." });
  }
  const cleaned: GuardianInput[] = [];
  const errors: Record<string, string> = {};
  list.forEach((guardian, index) => {
    const prefix = `guardians.${index}`;
    try {
      cleaned.push({
        fullName: personName(guardian.fullName, "Guardian name", 120),
        relationship: text(guardian.relationship, "Relationship", 2, 60),
        phone: normalizePhone(guardian.phone, "Guardian phone"),
        ...(optionalNormalizedEmail(guardian.email, "Guardian email")
          ? { email: optionalNormalizedEmail(guardian.email, "Guardian email") }
          : {}),
        ...(optionalTrim(guardian.addressLine1, "Guardian address", 160)
          ? { addressLine1: optionalTrim(guardian.addressLine1, "Guardian address", 160) }
          : {}),
        ...(optionalTrim(guardian.city, "Guardian city", 80)
          ? { city: optionalTrim(guardian.city, "Guardian city", 80) }
          : {}),
        ...(optionalTrim(guardian.state, "Guardian state", 80)
          ? { state: optionalTrim(guardian.state, "Guardian state", 80) }
          : {}),
        ...(optionalTrim(guardian.postalCode, "Guardian postal code", 16)
          ? { postalCode: optionalTrim(guardian.postalCode, "Guardian postal code", 16) }
          : {}),
        isPrimary: guardian.isPrimary,
        isEmergency: guardian.isEmergency,
        isAuthorizedPickup: guardian.isAuthorizedPickup,
      });
    } catch {
      errors[prefix] = "Complete this guardian's name, relationship and phone.";
    }
  });
  if (Object.keys(errors).length > 0) appFieldErrors(errors);

  if (cleaned.length > 0 && !cleaned.some((guardian) => guardian.isPrimary)) {
    cleaned[0] = { ...cleaned[0], isPrimary: true };
  }
  let primarySeen = false;
  return cleaned.map((guardian) => {
    if (!guardian.isPrimary) return guardian;
    if (primarySeen) return { ...guardian, isPrimary: false };
    primarySeen = true;
    return guardian;
  });
}

async function replaceGuardians(
  ctx: MutationCtx,
  school: Doc<"schools">,
  studentId: Id<"students">,
  guardians: GuardianInput[],
): Promise<void> {
  const existing = await ctx.db
    .query("studentGuardians")
    .withIndex("by_student", (q) => q.eq("studentId", studentId))
    .collect();
  for (const row of existing) {
    await ctx.db.delete(row._id);
  }
  const now = Date.now();
  for (const guardian of guardians) {
    await ctx.db.insert("studentGuardians", {
      organizationId: school.organizationId,
      schoolId: school._id,
      studentId,
      fullName: guardian.fullName,
      relationship: guardian.relationship,
      phone: guardian.phone,
      email: guardian.email,
      addressLine1: guardian.addressLine1,
      city: guardian.city,
      state: guardian.state,
      postalCode: guardian.postalCode,
      isPrimary: guardian.isPrimary,
      isEmergency: guardian.isEmergency,
      isAuthorizedPickup: guardian.isAuthorizedPickup,
      createdAt: now,
      updatedAt: now,
    });
  }
}

/* -------------------------------------------------------------------------- */
/* Directory and profile                                                       */
/* -------------------------------------------------------------------------- */

export const students = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    academicYearId: v.optional(v.id("academicYears")),
    classId: v.optional(v.id("classes")),
    sectionId: v.optional(v.id("sections")),
    status: v.optional(v.string()),
    search: v.optional(v.string()),
    sort: v.optional(v.string()),
    page: v.optional(v.number()),
    pageSize: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "student.read",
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
      .query("students")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const enrollments = await ctx.db
      .query("enrollments")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const admissionsSettings = await admissionsSettingsFor(ctx, school);

    const yearNames = new Map(years.map((year) => [year._id, year.name]));
    const classNames = new Map(classes.map((entry) => [entry._id, entry.name]));
    const sectionNames = new Map(sections.map((entry) => [entry._id, entry.name]));

    const yearFilter = args.academicYearId;
    const relevantPlacements = enrollments.filter(
      (entry) =>
        entry.status === "active" &&
        (!yearFilter || entry.academicYearId === yearFilter),
    );
    const placementFiltered = relevantPlacements.filter((entry) => {
      if (args.classId && entry.classId !== args.classId) return false;
      if (args.sectionId && entry.sectionId !== args.sectionId) return false;
      return true;
    });

    const search = (args.search ?? "").trim().toLowerCase();
    const status = args.status && args.status !== "all" ? args.status : null;

    const filtered = rows.filter((entry) => {
      if (status && entry.status !== status) return false;
      if ((args.classId || args.sectionId) && yearFilter) {
        if (!placementFiltered.some((placement) => placement.studentId === entry._id)) {
          return false;
        }
      } else if (args.classId || args.sectionId) {
        if (!placementFiltered.some((placement) => placement.studentId === entry._id)) {
          return false;
        }
      }
      if (!search) return true;
      return `${entry.admissionNumber} ${entry.studentNumber} ${entry.firstName} ${entry.middleName ?? ""} ${entry.lastName} ${entry.preferredName ?? ""}`
        .toLowerCase()
        .includes(search);
    });

    const sort = args.sort ?? "name";
    filtered.sort((a, b) => {
      if (sort === "newest") return b.createdAt - a.createdAt;
      if (sort === "admission") {
        return a.admissionNumber.localeCompare(b.admissionNumber);
      }
      return `${a.firstName} ${a.lastName}`.localeCompare(`${b.firstName} ${b.lastName}`);
    });

    const page = paginate(filtered, args.page ?? 1, args.pageSize ?? 20);
    const activePlacement = new Map<Id<"students">, Doc<"enrollments">>();
    for (const placement of [...enrollments]
      .filter((entry) => entry.status === "active")
      .sort((a, b) => b.createdAt - a.createdAt)) {
      if (!activePlacement.has(placement.studentId)) {
        activePlacement.set(placement.studentId, placement);
      }
    }

    return {
      ...page,
      items: page.items.map((entry) => {
        const placement = yearFilter
          ? relevantPlacements.find((row) => row.studentId === entry._id) ??
            activePlacement.get(entry._id)
          : activePlacement.get(entry._id);
        return {
          id: entry._id,
          admissionNumber: entry.admissionNumber,
          studentNumber: entry.studentNumber,
          name: `${entry.firstName} ${entry.lastName}`,
          firstName: entry.firstName,
          lastName: entry.lastName,
          status: entry.status,
          academicYearId: placement?.academicYearId ?? null,
          yearName: placement ? yearNames.get(placement.academicYearId) ?? null : null,
          classId: placement?.classId ?? null,
          className: placement ? classNames.get(placement.classId) ?? null : null,
          sectionId: placement?.sectionId ?? null,
          sectionName: placement ? sectionNames.get(placement.sectionId) ?? null : null,
          createdAt: entry.createdAt,
        };
      }),
      filters: {
        years: years
          .sort((a, b) => b.startDate - a.startDate)
          .map((year) => ({ id: year._id, name: year.name, isActive: year.isActive })),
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
          })),
      },
      counts: {
        total: rows.length,
        active: rows.filter((entry) => entry.status === "active").length,
        archived: rows.filter((entry) => entry.status === "archived").length,
        unenrolled: rows.filter(
          (entry) =>
            entry.status === "active" &&
            !relevantPlacements.some((placement) => placement.studentId === entry._id),
        ).length,
      },
      can: {
        create: context.permissions.has("student.create"),
        import: context.permissions.has("student.import"),
        export: context.permissions.has("student.export"),
        configure: context.permissions.has("settings.manage"),
      },
      settings: { requireGuardian: admissionsSettings.requireGuardian },
    };
  },
});

export const student = query({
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
      "student.read",
    );
    const { school } = context;
    const row = await requireStudent(ctx, school, args.studentId);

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
    const guardians = await ctx.db
      .query("studentGuardians")
      .withIndex("by_student", (q) => q.eq("studentId", row._id))
      .collect();
    const enrollments = await ctx.db
      .query("enrollments")
      .withIndex("by_student", (q) => q.eq("studentId", row._id))
      .collect();
    const applications = await ctx.db
      .query("admissionApplications")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const linkedApplications = applications.filter(
      (entry) => entry.convertedStudentId === row._id,
    );
    const yearNames = new Map(years.map((year) => [year._id, year.name]));
    const classNames = new Map(classes.map((entry) => [entry._id, entry.name]));
    const sectionNames = new Map(sections.map((entry) => [entry._id, entry.name]));

    const documents = [];
    for (const application of linkedApplications) {
      const rows = await ctx.db
        .query("applicationDocuments")
        .withIndex("by_application", (q) => q.eq("applicationId", application._id))
        .collect();
      for (const document of rows) {
        documents.push({
          id: document._id,
          applicationReference: application.reference,
          name: document.name,
          required: document.required,
          status: document.status,
        });
      }
    }

    const auditRows = await ctx.db
      .query("auditLogs")
      .withIndex("by_organization_created", (q) =>
        q.eq("organizationId", school.organizationId),
      )
      .order("desc")
      .take(300);
    const activity = auditRows
      .filter(
        (entry) =>
          entry.schoolId === school._id && entry.resourceId === row._id,
      )
      .slice(0, 25)
      .map((entry) => ({
        id: entry._id,
        action: entry.action,
        outcome: entry.outcome,
        createdAt: entry.createdAt,
      }));

    return {
      student: {
        id: row._id,
        admissionNumber: row.admissionNumber,
        studentNumber: row.studentNumber,
        firstName: row.firstName,
        middleName: row.middleName ?? null,
        lastName: row.lastName,
        preferredName: row.preferredName ?? null,
        fullName: `${row.firstName} ${row.lastName}`,
        photoUrl: row.photoStorageId
          ? await ctx.storage.getUrl(row.photoStorageId)
          : null,
        dateOfBirth: row.dateOfBirth ?? null,
        gender: row.gender ?? null,
        primaryLanguage: row.primaryLanguage ?? null,
        phone: row.phone ?? null,
        email: row.email ?? null,
        addressLine1: row.addressLine1 ?? null,
        addressLine2: row.addressLine2 ?? null,
        city: row.city ?? null,
        state: row.state ?? null,
        postalCode: row.postalCode ?? null,
        country: row.country ?? null,
        emergencyContactName: row.emergencyContactName ?? null,
        emergencyContactPhone: row.emergencyContactPhone ?? null,
        emergencyContactRelationship: row.emergencyContactRelationship ?? null,
        status: row.status,
        applicationId: row.applicationId ?? null,
        branchId: row.branchId ?? null,
        archivedAt: row.archivedAt ?? null,
        archivedReason: row.archivedReason ?? null,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      },
      guardians: guardians
        .sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary))
        .map((guardian) => ({
          id: guardian._id,
          fullName: guardian.fullName,
          relationship: guardian.relationship,
          phone: guardian.phone,
          email: guardian.email ?? null,
          addressLine1: guardian.addressLine1 ?? null,
          city: guardian.city ?? null,
          state: guardian.state ?? null,
          postalCode: guardian.postalCode ?? null,
          isPrimary: guardian.isPrimary,
          isEmergency: guardian.isEmergency,
          isAuthorizedPickup: guardian.isAuthorizedPickup,
        })),
      enrollments: enrollments
        .sort((a, b) => b.enrollmentDate - a.enrollmentDate)
        .map((entry) => ({
          id: entry._id,
          academicYearId: entry.academicYearId,
          yearName: yearNames.get(entry.academicYearId) ?? "Unknown year",
          classId: entry.classId,
          className: classNames.get(entry.classId) ?? "Unknown class",
          sectionId: entry.sectionId,
          sectionName: sectionNames.get(entry.sectionId) ?? "Unknown section",
          enrollmentDate: entry.enrollmentDate,
          status: entry.status,
          enrollmentType: entry.enrollmentType,
          createdAt: entry.createdAt,
        })),
      admissions: linkedApplications.map((entry) => ({
        id: entry._id,
        reference: entry.reference,
        status: entry.status,
        academicYearId: entry.academicYearId,
        yearName: yearNames.get(entry.academicYearId) ?? "Unknown year",
        submittedAt: entry.submittedAt ?? null,
        decisionAt: entry.decisionAt ?? null,
      })),
      documents,
      activity,
      can: {
        update: context.permissions.has("student.update") && row.status !== "archived",
        archive: context.permissions.has("student.archive"),
        enroll: context.permissions.has("enrollment.create"),
        export: context.permissions.has("student.export"),
      },
    };
  },
});

export const studentOptions = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    academicYearId: v.optional(v.id("academicYears")),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "enrollment.read",
    );
    const { school } = context;
    const students = await ctx.db
      .query("students")
      .withIndex("by_school_status", (q) =>
        q.eq("schoolId", school._id).eq("status", "active"),
      )
      .collect();
    const enrollments = await ctx.db
      .query("enrollments")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const activeThisYear = new Set(
      enrollments
        .filter(
          (entry) =>
            entry.status === "active" &&
            (!args.academicYearId || entry.academicYearId === args.academicYearId),
        )
        .map((entry) => entry.studentId),
    );
    return students
      .sort((a, b) => `${a.firstName} ${a.lastName}`.localeCompare(`${b.firstName} ${b.lastName}`))
      .map((entry) => ({
        id: entry._id,
        name: `${entry.firstName} ${entry.lastName}`,
        admissionNumber: entry.admissionNumber,
        alreadyEnrolled: activeThisYear.has(entry._id),
      }));
  },
});

/* -------------------------------------------------------------------------- */
/* Registration and updates                                                    */
/* -------------------------------------------------------------------------- */

async function registrationApplication(
  ctx: MutationCtx,
  context: SchoolContext,
  applicationId: Id<"admissionApplications">,
): Promise<Doc<"admissionApplications">> {
  return await requireApplicationForStudent(
    ctx,
    context.school,
    applicationId,
  );
}

export const registerStudent = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    firstName: v.string(),
    middleName: v.optional(v.string()),
    lastName: v.string(),
    preferredName: v.optional(v.string()),
    dateOfBirth: v.optional(v.union(v.number(), v.null())),
    gender: v.optional(v.string()),
    primaryLanguage: v.optional(v.string()),
    phone: v.optional(v.string()),
    email: v.optional(v.string()),
    addressLine1: v.optional(v.string()),
    addressLine2: v.optional(v.string()),
    city: v.optional(v.string()),
    state: v.optional(v.string()),
    postalCode: v.optional(v.string()),
    country: v.optional(v.string()),
    emergencyContactName: v.optional(v.string()),
    emergencyContactPhone: v.optional(v.string()),
    emergencyContactRelationship: v.optional(v.string()),
    branchId: v.optional(v.union(v.id("branches"), v.null())),
    applicationId: v.optional(v.id("admissionApplications")),
    guardians: v.optional(v.array(guardianInput)),
    enrollment: v.optional(
      v.object({
        academicYearId: v.id("academicYears"),
        classId: v.id("classes"),
        sectionId: v.id("sections"),
        enrollmentDate: v.optional(v.union(v.number(), v.null())),
        enrollmentType: v.optional(v.string()),
      }),
    ),
    clientRequestId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "student.create",
    );
    assertTenantWritable(context.organization, context.school);
    // Subscription usage limit: counted from live records inside this
    // transaction, so concurrent registrations cannot race past a hard cap.
    await requireUsageCapacity(ctx, args.organizationId, "students");

    if (args.clientRequestId) {
      const existing = await ctx.db
        .query("students")
        .withIndex("by_school_request", (q) =>
          q
            .eq("schoolId", context.school._id)
            .eq("clientRequestId", args.clientRequestId),
        )
        .unique();
      if (existing) {
        return {
          studentId: existing._id,
          admissionNumber: existing.admissionNumber,
          studentNumber: existing.studentNumber,
          duplicate: true,
          enrollmentId: null,
        };
      }
    }

    const settings = await admissionsSettingsFor(ctx, context.school);
    const fields = validateStudentFields(args, settings.minimumAgeYears);
    const guardians = validateGuardians(args.guardians, settings.requireGuardian);
    const branchId = await optionalBranchOfSchool(
      ctx,
      context.school,
      args.branchId ?? undefined,
    );

    let application: Doc<"admissionApplications"> | null = null;
    if (args.applicationId) {
      application = await registrationApplication(ctx, context, args.applicationId);
      if (application.convertedStudentId) {
        throw appError(
          "CONFLICT",
          "That application has already been converted to a student.",
        );
      }
      if (application.status !== "approved") {
        throw appError(
          "CONFLICT",
          "Only an approved application can be converted to a student record.",
        );
      }
      if (
        application.studentFirstName !== fields.firstName ||
        application.studentLastName !== fields.lastName
      ) {
        // Names may legitimately be corrected during registration, so this is
        // recorded rather than blocked.
      }
    }

    if (args.enrollment && !context.permissions.has("enrollment.create")) {
      throw appError(
        "FORBIDDEN",
        "You do not have permission to create an enrollment.",
      );
    }
    if (args.enrollment && application) {
      if (args.enrollment.academicYearId !== application.academicYearId) {
        appFieldErrors({
          academicYearId:
            "The enrollment must use the academic year requested on the application.",
        });
      }
      if (
        application.classId &&
        args.enrollment.classId !== application.classId
      ) {
        appFieldErrors({
          classId:
            "Register the student in the class approved on the application, or update the application first.",
        });
      }
    }

    // The identifier's academic-year component should name the year the
    // student belongs to: the placement year when enrolling now, otherwise the
    // year the approved application requested, otherwise the calendar year
    // (direct registration with no year attached yet).
    const identifierYearId =
      args.enrollment?.academicYearId ?? application?.academicYearId ?? null;
    const identifiers = await generateStudentIdentifiers(
      ctx,
      context.school,
      identifierYearId ? await ctx.db.get(identifierYearId) : null,
    );

    const now = Date.now();
    const studentId = await ctx.db.insert("students", {
      organizationId: context.school.organizationId,
      schoolId: context.school._id,
      branchId,
      admissionNumber: identifiers.admissionNumber,
      studentNumber: identifiers.studentNumber,
      firstName: fields.firstName,
      middleName: fields.middleName,
      lastName: fields.lastName,
      preferredName: fields.preferredName,
      dateOfBirth: fields.dateOfBirth,
      gender: fields.gender,
      primaryLanguage: fields.primaryLanguage,
      phone: fields.phone,
      email: fields.email,
      addressLine1: fields.addressLine1,
      addressLine2: fields.addressLine2,
      city: fields.city,
      state: fields.state,
      postalCode: fields.postalCode,
      country: fields.country,
      emergencyContactName: fields.emergencyContactName,
      emergencyContactPhone: fields.emergencyContactPhone,
      emergencyContactRelationship: fields.emergencyContactRelationship,
      status: "active",
      applicationId: application?._id,
      clientRequestId: args.clientRequestId,
      createdByUserId: context.access.userId,
      createdAt: now,
      updatedAt: now,
    });

    await replaceGuardians(ctx, context.school, studentId, guardians);

    let enrollmentId: Id<"enrollments"> | null = null;
    if (args.enrollment) {
      const enrollmentType = oneOf(
        args.enrollment.enrollmentType ?? "new",
        ENROLLMENT_TYPES,
        "Enrollment type",
      );
      enrollmentId = await createEnrollmentRecord(ctx, context, {
        studentId,
        academicYearId: args.enrollment.academicYearId,
        classId: args.enrollment.classId,
        sectionId: args.enrollment.sectionId,
        ...(args.enrollment.enrollmentDate === null ||
        args.enrollment.enrollmentDate === undefined
          ? {}
          : { enrollmentDate: args.enrollment.enrollmentDate }),
        enrollmentType,
      });
      await auditSchool(ctx, context, {
        action: "enrollment.created",
        resourceType: "enrollment",
        resourceId: enrollmentId,
        metadata: { studentId, admissionNumber: identifiers.admissionNumber },
      });
    }

    if (application) {
      await ctx.db.patch(application._id, {
        status: "converted",
        convertedStudentId: studentId,
        updatedAt: now,
      });
      await recordAdmissionEvent(ctx, context, {
        applicationId: application._id,
        type: "converted",
        fromStatus: application.status,
        toStatus: "converted",
        note: `Student ${identifiers.admissionNumber} registered`,
      });
      await auditSchool(ctx, context, {
        action: "admissions.application.converted",
        resourceType: "admissionApplication",
        resourceId: application._id,
        metadata: { admissionNumber: identifiers.admissionNumber },
      });
      if (application.enquiryId) {
        const enquiryRow = await ctx.db.get(application.enquiryId);
        if (enquiryRow && enquiryRow.schoolId === context.school._id) {
          await ctx.db.patch(enquiryRow._id, {
            convertedStudentId: studentId,
            updatedAt: now,
          });
        }
      }
    }

    await auditSchool(ctx, context, {
      action: "student.registered",
      resourceType: "student",
      resourceId: studentId,
      branchId,
      metadata: {
        admissionNumber: identifiers.admissionNumber,
        studentNumber: identifiers.studentNumber,
        applicationId: application?._id ?? null,
      },
    });
    await auditSchool(ctx, context, {
      action: "student.admission_number.assigned",
      resourceType: "student",
      resourceId: studentId,
      metadata: { admissionNumber: identifiers.admissionNumber },
    });

    return {
      studentId,
      admissionNumber: identifiers.admissionNumber,
      studentNumber: identifiers.studentNumber,
      duplicate: false,
      enrollmentId,
    };
  },
});

export const updateStudent = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    studentId: v.id("students"),
    firstName: v.string(),
    middleName: v.optional(v.string()),
    lastName: v.string(),
    preferredName: v.optional(v.string()),
    dateOfBirth: v.optional(v.union(v.number(), v.null())),
    gender: v.optional(v.string()),
    primaryLanguage: v.optional(v.string()),
    phone: v.optional(v.string()),
    email: v.optional(v.string()),
    addressLine1: v.optional(v.string()),
    addressLine2: v.optional(v.string()),
    city: v.optional(v.string()),
    state: v.optional(v.string()),
    postalCode: v.optional(v.string()),
    country: v.optional(v.string()),
    emergencyContactName: v.optional(v.string()),
    emergencyContactPhone: v.optional(v.string()),
    emergencyContactRelationship: v.optional(v.string()),
    branchId: v.optional(v.union(v.id("branches"), v.null())),
    guardians: v.optional(v.array(guardianInput)),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "student.update",
    );
    assertTenantWritable(context.organization, context.school);
    const existing = await requireStudent(ctx, context.school, args.studentId);
    if (existing.status === "archived") {
      throw appError(
        "CONFLICT",
        "An archived student is read-only. Restore the record before editing.",
      );
    }
    const settings = await admissionsSettingsFor(ctx, context.school);
    const fields = validateStudentFields(args, settings.minimumAgeYears);
    const guardians =
      args.guardians === undefined
        ? null
        : validateGuardians(args.guardians, settings.requireGuardian);
    const branchId = await optionalBranchOfSchool(
      ctx,
      context.school,
      args.branchId ?? undefined,
    );

    const changed: string[] = [];
    const compareKeys: (keyof StudentFields)[] = [
      "firstName",
      "middleName",
      "lastName",
      "preferredName",
      "dateOfBirth",
      "gender",
      "primaryLanguage",
      "phone",
      "email",
      "addressLine1",
      "addressLine2",
      "city",
      "state",
      "postalCode",
      "country",
      "emergencyContactName",
      "emergencyContactPhone",
      "emergencyContactRelationship",
    ];
    for (const key of compareKeys) {
      if ((existing[key] ?? undefined) !== (fields[key] ?? undefined)) {
        changed.push(key);
      }
    }
    if ((existing.branchId ?? undefined) !== branchId) changed.push("branchId");

    await ctx.db.patch(existing._id, {
      ...fields,
      middleName: fields.middleName,
      preferredName: fields.preferredName,
      dateOfBirth: fields.dateOfBirth,
      gender: fields.gender,
      primaryLanguage: fields.primaryLanguage,
      phone: fields.phone,
      email: fields.email,
      addressLine1: fields.addressLine1,
      addressLine2: fields.addressLine2,
      city: fields.city,
      state: fields.state,
      postalCode: fields.postalCode,
      country: fields.country,
      emergencyContactName: fields.emergencyContactName,
      emergencyContactPhone: fields.emergencyContactPhone,
      emergencyContactRelationship: fields.emergencyContactRelationship,
      branchId,
      updatedAt: Date.now(),
    });
    if (guardians) {
      await replaceGuardians(ctx, context.school, existing._id, guardians);
      changed.push("guardians");
    }

    await auditSchool(ctx, context, {
      action: "student.updated",
      resourceType: "student",
      resourceId: existing._id,
      metadata: { fields: changed.join(",") || "none" },
    });
    return { studentId: existing._id, changed };
  },
});

export const setStudentStatus = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    studentId: v.id("students"),
    status: v.union(
      v.literal("active"),
      v.literal("inactive"),
      v.literal("graduated"),
      v.literal("transferred"),
      v.literal("archived"),
    ),
    reason: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "student.archive",
    );
    assertTenantWritable(context.organization, context.school);
    const existing = await requireStudent(ctx, context.school, args.studentId);
    const status = oneOf(args.status, STUDENT_STATUSES, "Student status");
    const reason = optionalText(args.reason, "Reason", 300);
    if (status === "archived" && (!reason || reason.length < 3)) {
      appFieldErrors({ reason: "Record a short reason for archiving this student." });
    }

    await ctx.db.patch(existing._id, {
      status,
      archivedAt: status === "archived" ? Date.now() : undefined,
      archivedReason: status === "archived" ? reason : undefined,
      updatedAt: Date.now(),
    });
    await auditSchool(ctx, context, {
      action:
        status === "archived"
          ? "student.archived"
          : status === "active" && existing.status === "archived"
            ? "student.restored"
            : "student.status_changed",
      resourceType: "student",
      resourceId: existing._id,
      metadata: { from: existing.status, to: status, reason: reason ?? null },
    });
    return { status };
  },
});

/* -------------------------------------------------------------------------- */
/* Photo                                                                       */
/* -------------------------------------------------------------------------- */

const STUDENT_PHOTO_TYPES = ["image/png", "image/jpeg", "image/webp"];
const MAX_STUDENT_PHOTO_BYTES = 4 * 1024 * 1024;

export const generateStudentPhotoUploadUrl = mutation({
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
      "student.update",
    );
    assertTenantWritable(context.organization, context.school);
    const existing = await requireStudent(ctx, context.school, args.studentId);
    if (existing.status === "archived") {
      throw appError("VALIDATION", "Restore the student before changing the photo.");
    }
    return { uploadUrl: await ctx.storage.generateUploadUrl() };
  },
});

/** Records an uploaded photo after checking its real type and size. */
export const setStudentPhoto = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    studentId: v.id("students"),
    storageId: v.id("_storage"),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "student.update",
    );
    assertTenantWritable(context.organization, context.school);
    const existing = await requireStudent(ctx, context.school, args.studentId);
    if (existing.status === "archived") {
      throw appError("VALIDATION", "Restore the student before changing the photo.");
    }

    const metadata = await ctx.db.system.get("_storage", args.storageId);
    if (!metadata) {
      throw appError("VALIDATION", "That upload was not found.");
    }
    let contentType = metadata.contentType ?? "";
    if (!contentType) {
      const blob = await ctx.storage.get(args.storageId);
      contentType = blob?.type ?? "";
    }
    if (!STUDENT_PHOTO_TYPES.includes(contentType)) {
      await ctx.storage.delete(args.storageId);
      throw appError(
        "VALIDATION",
        "Student photos must be a PNG, JPEG or WebP image.",
      );
    }
    if (metadata.size > MAX_STUDENT_PHOTO_BYTES) {
      await ctx.storage.delete(args.storageId);
      throw appError("VALIDATION", "Student photos must be 4 MB or smaller.");
    }

    const previous = existing.photoStorageId;
    await ctx.db.patch(existing._id, {
      photoStorageId: args.storageId,
      updatedAt: Date.now(),
    });
    if (previous && previous !== args.storageId) {
      await ctx.storage.delete(previous);
    }

    await auditSchool(ctx, context, {
      action: "student.photo_updated",
      resourceType: "student",
      resourceId: existing._id,
      metadata: { contentType, size: metadata.size },
    });
    return { ok: true, photoUrl: await ctx.storage.getUrl(args.storageId) };
  },
});

export const removeStudentPhoto = mutation({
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
      "student.update",
    );
    assertTenantWritable(context.organization, context.school);
    const existing = await requireStudent(ctx, context.school, args.studentId);
    if (existing.photoStorageId) {
      await ctx.storage.delete(existing.photoStorageId);
    }
    await ctx.db.patch(existing._id, {
      photoStorageId: undefined,
      updatedAt: Date.now(),
    });
    await auditSchool(ctx, context, {
      action: "student.photo_removed",
      resourceType: "student",
      resourceId: existing._id,
    });
    return { ok: true };
  },
});

/* -------------------------------------------------------------------------- */
/* Export                                                                      */
/* -------------------------------------------------------------------------- */

interface ExportFilters {
  academicYearId?: Id<"academicYears">;
  classId?: Id<"classes">;
  sectionId?: Id<"sections">;
  status?: string;
  search?: string;
}

function selectExportStudents(
  rows: Doc<"students">[],
  enrollments: Doc<"enrollments">[],
  filters: ExportFilters,
): Doc<"students">[] {
  const placements = enrollments.filter(
    (entry) =>
      entry.status === "active" &&
      (!filters.academicYearId || entry.academicYearId === filters.academicYearId) &&
      (!filters.classId || entry.classId === filters.classId) &&
      (!filters.sectionId || entry.sectionId === filters.sectionId),
  );
  const search = (filters.search ?? "").trim().toLowerCase();
  const status = filters.status && filters.status !== "all" ? filters.status : null;
  return rows.filter((entry) => {
    if (status && entry.status !== status) return false;
    if (
      (filters.classId || filters.sectionId) &&
      !placements.some((placement) => placement.studentId === entry._id)
    ) {
      return false;
    }
    if (!search) return true;
    return `${entry.admissionNumber} ${entry.firstName} ${entry.lastName}`
      .toLowerCase()
      .includes(search);
  });
}

export const studentExport = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    academicYearId: v.optional(v.id("academicYears")),
    classId: v.optional(v.id("classes")),
    sectionId: v.optional(v.id("sections")),
    status: v.optional(v.string()),
    search: v.optional(v.string()),
    includeGuardians: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "student.export",
    );
    // Subscription entitlement: exports are a plan-gated capability.
    await requireEntitlement(ctx, args.organizationId, "exports");
    const { school } = context;
    const rows = await ctx.db
      .query("students")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const enrollments = await ctx.db
      .query("enrollments")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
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

    const selected = selectExportStudents(rows, enrollments, args)
      .sort((a, b) => a.admissionNumber.localeCompare(b.admissionNumber))
      .slice(0, MAX_EXPORT_ROWS);

    const guardians = args.includeGuardians
      ? await ctx.db
          .query("studentGuardians")
          .withIndex("by_school", (q) => q.eq("schoolId", school._id))
          .collect()
      : [];
    const guardiansByStudent = new Map<Id<"students">, Doc<"studentGuardians">[]>();
    for (const guardian of guardians) {
      const list = guardiansByStudent.get(guardian.studentId) ?? [];
      list.push(guardian);
      guardiansByStudent.set(guardian.studentId, list);
    }

    const yearNames = new Map(years.map((year) => [year._id, year.name]));
    const classNames = new Map(classes.map((entry) => [entry._id, entry.name]));
    const sectionNames = new Map(sections.map((entry) => [entry._id, entry.name]));
    const placements = new Map<Id<"students">, Doc<"enrollments">>();
    for (const placement of [...enrollments]
      .filter((entry) => entry.status === "active")
      .sort((a, b) => b.createdAt - a.createdAt)) {
      if (!placements.has(placement.studentId)) {
        placements.set(placement.studentId, placement);
      }
    }

    return {
      rows: selected.map((entry) => {
        const placement = placements.get(entry._id);
        return {
          admissionNumber: entry.admissionNumber,
          studentNumber: entry.studentNumber,
          firstName: entry.firstName,
          middleName: entry.middleName ?? "",
          lastName: entry.lastName,
          dateOfBirth: entry.dateOfBirth
            ? new Date(entry.dateOfBirth).toISOString().slice(0, 10)
            : "",
          gender: entry.gender ?? "",
          primaryLanguage: entry.primaryLanguage ?? "",
          status: entry.status,
          academicYear: placement ? yearNames.get(placement.academicYearId) ?? "" : "",
          className: placement ? classNames.get(placement.classId) ?? "" : "",
          section: placement ? sectionNames.get(placement.sectionId) ?? "" : "",
          registrationDate: new Date(entry.createdAt).toISOString().slice(0, 10),
          primaryGuardian: args.includeGuardians
            ? (() => {
                const list = guardiansByStudent.get(entry._id) ?? [];
                const primary = list.find((item) => item.isPrimary) ?? list[0];
                return primary ? primary.fullName : "";
              })()
            : "",
          guardianPhone: args.includeGuardians
            ? (() => {
                const list = guardiansByStudent.get(entry._id) ?? [];
                const primary = list.find((item) => item.isPrimary) ?? list[0];
                return primary ? primary.phone : "";
              })()
            : "",
          guardianEmail: args.includeGuardians
            ? (() => {
                const list = guardiansByStudent.get(entry._id) ?? [];
                const primary = list.find((item) => item.isPrimary) ?? list[0];
                return primary?.email ?? "";
              })()
            : "",
        };
      }),
      total: selected.length,
      truncated: selected.length >= MAX_EXPORT_ROWS,
      includeGuardians: Boolean(args.includeGuardians),
      can: {
        includeGuardians: context.permissions.has("student.export"),
      },
    };
  },
});

export const recordExport = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    rowCount: v.number(),
    includeGuardians: v.boolean(),
    filters: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "student.export",
    );
    await auditSchool(ctx, context, {
      action: "student.exported",
      resourceType: "studentExport",
      metadata: {
        rowCount: Math.max(0, Math.trunc(args.rowCount)),
        includeGuardians: args.includeGuardians,
        filters: args.filters?.slice(0, 200) ?? null,
      },
    });
    return { ok: true };
  },
});

/* -------------------------------------------------------------------------- */
/* Bulk import                                                                 */
/* -------------------------------------------------------------------------- */

const importRowInput = v.object({
  firstName: v.string(),
  middleName: v.string(),
  lastName: v.string(),
  preferredName: v.string(),
  dateOfBirth: v.string(),
  gender: v.string(),
  primaryLanguage: v.string(),
  guardianName: v.string(),
  guardianRelationship: v.string(),
  guardianPhone: v.string(),
  guardianEmail: v.string(),
  addressLine1: v.string(),
  city: v.string(),
  state: v.string(),
  postalCode: v.string(),
  admissionNumber: v.string(),
});

interface ImportRowInput {
  firstName: string;
  middleName: string;
  lastName: string;
  preferredName: string;
  dateOfBirth: string;
  gender: string;
  primaryLanguage: string;
  guardianName: string;
  guardianRelationship: string;
  guardianPhone: string;
  guardianEmail: string;
  addressLine1: string;
  city: string;
  state: string;
  postalCode: string;
  admissionNumber: string;
}

interface PreparedImportRow {
  rowNumber: number;
  studentName: string;
  status: "ready" | "error";
  message?: string;
  admissionNumber?: string;
  fields?: StudentFields;
  guardian?: GuardianInput;
}

function prepareImportRows(
  rows: ImportRowInput[],
  existingKeys: Set<string>,
  existingAdmissionNumbers: Set<string>,
): PreparedImportRow[] {
  const fileKeys = new Map<string, number>();
  const fileAdmission = new Map<string, number>();
  const prepared: PreparedImportRow[] = [];

  rows.forEach((row, index) => {
    const rowNumber = index + 1;
    const messages: string[] = [];
    let firstName = "";
    let lastName = "";
    try {
      firstName = personName(row.firstName, "First name");
      lastName = personName(row.lastName, "Last name");
    } catch {
      messages.push("First and last name are required.");
    }
    const studentName = [firstName || row.firstName.trim(), lastName || row.lastName.trim()]
      .filter(Boolean)
      .join(" ") || `Row ${rowNumber}`;

    let dob: number | undefined;
    try {
      dob = optionalIsoDate(row.dateOfBirth, "Date of birth");
    } catch {
      messages.push("Date of birth must be a real date in YYYY-MM-DD format.");
    }

    let guardian: GuardianInput | undefined;
    if (row.guardianName.trim() || row.guardianPhone.trim()) {
      try {
        guardian = {
          fullName: personName(row.guardianName, "Guardian name", 120),
          relationship: text(row.guardianRelationship || "Guardian", "Relationship", 2, 60),
          phone: normalizePhone(row.guardianPhone, "Guardian phone"),
          ...(row.guardianEmail.trim()
            ? { email: optionalNormalizedEmail(row.guardianEmail, "Guardian email") }
            : {}),
          isPrimary: true,
          isEmergency: true,
          isAuthorizedPickup: false,
        };
      } catch {
        messages.push("Guardian name, relationship and phone must be valid together.");
      }
    }

    let admissionNumber: string | undefined;
    if (row.admissionNumber.trim()) {
      admissionNumber = row.admissionNumber.trim().toUpperCase();
      if (!/^[A-Z0-9][A-Z0-9/_.-]{0,39}$/.test(admissionNumber)) {
        messages.push("Admission number contains unsupported characters.");
      } else if (existingAdmissionNumbers.has(admissionNumber)) {
        messages.push("Admission number already belongs to another student.");
      } else if (fileAdmission.has(admissionNumber)) {
        messages.push(`Duplicate admission number of row ${fileAdmission.get(admissionNumber)}.`);
      } else {
        fileAdmission.set(admissionNumber, rowNumber);
      }
    }

    const key = `${firstName.toLowerCase()}|${lastName.toLowerCase()}|${dob ?? ""}`;
    if (firstName && lastName) {
      if (existingKeys.has(key)) {
        messages.push("A student with this name and date of birth already exists.");
      } else if (fileKeys.has(key)) {
        messages.push(`Duplicate of row ${fileKeys.get(key)} in this file.`);
      } else {
        fileKeys.set(key, rowNumber);
      }
    }

    const fields: StudentFields = {
      firstName,
      lastName,
      ...(row.middleName.trim() ? { middleName: row.middleName.trim() } : {}),
      ...(row.preferredName.trim() ? { preferredName: row.preferredName.trim() } : {}),
      ...(dob !== undefined ? { dateOfBirth: dob } : {}),
      ...(row.gender.trim() ? { gender: row.gender.trim() } : {}),
      ...(row.primaryLanguage.trim()
        ? { primaryLanguage: row.primaryLanguage.trim() }
        : {}),
      ...(row.addressLine1.trim() ? { addressLine1: row.addressLine1.trim() } : {}),
      ...(row.city.trim() ? { city: row.city.trim() } : {}),
      ...(row.state.trim() ? { state: row.state.trim() } : {}),
      ...(row.postalCode.trim() ? { postalCode: row.postalCode.trim() } : {}),
    };

    prepared.push({
      rowNumber,
      studentName,
      status: messages.length > 0 ? "error" : "ready",
      ...(messages.length > 0 ? { message: messages.join(" ") } : {}),
      ...(admissionNumber ? { admissionNumber } : {}),
      ...(messages.length === 0 ? { fields, guardian } : {}),
    });
  });

  return prepared;
}

export const validateImport = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    mode: v.union(
      v.literal("validate_only"),
      v.literal("create_students"),
      v.literal("create_and_enroll"),
    ),
    academicYearId: v.optional(v.id("academicYears")),
    classId: v.optional(v.id("classes")),
    sectionId: v.optional(v.id("sections")),
    rows: v.array(importRowInput),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "student.import",
    );
    assertTenantWritable(context.organization, context.school);
    if (args.rows.length === 0) {
      appFieldErrors({ file: "The file did not contain any data rows." });
    }
    if (args.rows.length > MAX_IMPORT_ROWS) {
      appFieldErrors({
        file: `Imports are limited to ${MAX_IMPORT_ROWS} rows per batch. Split the file and import again.`,
      });
    }

    const mode = oneOf(args.mode, IMPORT_MODES, "Import mode") as ImportMode;
    if (mode === "create_and_enroll") {
      if (!context.permissions.has("enrollment.create")) {
        throw appError(
          "FORBIDDEN",
          "You need enrollment permission to create enrollments during import.",
        );
      }
      if (!args.academicYearId || !args.classId || !args.sectionId) {
        appFieldErrors({
          enrollment: "Choose an academic year, class and section for enrollment.",
        });
      }
      const year = await ctx.db.get(args.academicYearId);
      if (!year || year.schoolId !== context.school._id) {
        appFieldErrors({ academicYearId: "Choose an academic year from this school." });
      }
    }

    const existing = await ctx.db
      .query("students")
      .withIndex("by_school", (q) => q.eq("schoolId", context.school._id))
      .collect();
    const existingKeys = new Set(
      existing.map(
        (entry) =>
          `${entry.firstName.toLowerCase()}|${entry.lastName.toLowerCase()}|${entry.dateOfBirth ?? ""}`,
      ),
    );
    const existingAdmissionNumbers = new Set(
      existing.map((entry) => entry.admissionNumber.toUpperCase()),
    );

    const prepared = prepareImportRows(args.rows, existingKeys, existingAdmissionNumbers);

    if (mode === "create_and_enroll" && args.sectionId) {
      const section = await ctx.db.get(args.sectionId);
      if (!section || section.schoolId !== context.school._id) {
        appFieldErrors({ sectionId: "Choose a section from this school." });
      }
      const ready = prepared.filter((row) => row.status === "ready");
      if (section.capacity !== undefined) {
        const occupied = await sectionOccupancy(ctx, context.school, section._id);
        let remaining = Math.max(0, section.capacity - occupied);
        for (const row of ready) {
          if (remaining <= 0) {
            row.status = "error";
            row.message = `Section is full (capacity ${section.capacity}).`;
          } else {
            remaining -= 1;
          }
        }
      }
    }

    const errorCount = prepared.filter((row) => row.status === "error").length;
    const readyCount = prepared.length - errorCount;
    const now = Date.now();
    const jobId = await ctx.db.insert("importJobs", {
      organizationId: context.school.organizationId,
      schoolId: context.school._id,
      createdByUserId: context.access.userId,
      mode,
      status: "validated",
      academicYearId: args.academicYearId,
      classId: args.classId,
      sectionId: args.sectionId,
      totalRows: prepared.length,
      successCount: 0,
      errorCount,
      createdAt: now,
    });

    for (const row of prepared) {
      await ctx.db.insert("importRows", {
        organizationId: context.school.organizationId,
        schoolId: context.school._id,
        jobId,
        rowNumber: row.rowNumber,
        studentName: row.studentName,
        status: row.status,
        message: row.message,
        admissionNumber: row.admissionNumber,
        data: JSON.stringify({
          fields: row.fields ?? null,
          guardian: row.guardian ?? null,
          admissionNumber: row.admissionNumber ?? null,
        }),
      });
    }

    await auditSchool(ctx, context, {
      action: "student.import.validated",
      resourceType: "importJob",
      resourceId: jobId,
      metadata: {
        mode,
        total: prepared.length,
        ready: readyCount,
        errors: errorCount,
      },
    });

    return {
      jobId,
      mode,
      summary: {
        total: prepared.length,
        ready: readyCount,
        errors: errorCount,
        maxRows: MAX_IMPORT_ROWS,
      },
      rows: prepared.map((row) => ({
        rowNumber: row.rowNumber,
        studentName: row.studentName,
        status: row.status,
        message: row.message ?? null,
        admissionNumber: row.admissionNumber ?? "Auto-generated",
      })),
    };
  },
});

export const commitImport = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    jobId: v.id("importJobs"),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "student.import",
    );
    assertTenantWritable(context.organization, context.school);
    const job = await ctx.db.get(args.jobId);
    if (!job || job.schoolId !== context.school._id) {
      throw appError("NOT_FOUND", "That import job is not available.");
    }

    const rows = await ctx.db
      .query("importRows")
      .withIndex("by_job", (q) => q.eq("jobId", job._id))
      .collect();

    if (job.status === "completed") {
      return {
        jobId: job._id,
        alreadyCompleted: true,
        summary: {
          total: job.totalRows,
          success: job.successCount,
          errors: job.errorCount,
        },
        rows: rows
          .sort((a, b) => a.rowNumber - b.rowNumber)
          .map((row) => ({
            rowNumber: row.rowNumber,
            studentName: row.studentName,
            status: row.status,
            message: row.message ?? null,
            admissionNumber: row.admissionNumber ?? null,
          })),
      };
    }

    if (job.mode === "validate_only") {
      throw appError(
        "VALIDATION",
        "This was a validation-only job. Upload and validate the file again in a creation mode.",
      );
    }
    if (job.mode === "create_and_enroll" && !context.permissions.has("enrollment.create")) {
      throw appError("FORBIDDEN", "You need enrollment permission for this import.");
    }
    if (job.errorCount > 0) {
      throw appError(
        "VALIDATION",
        "Fix the highlighted rows and validate the file again before importing.",
      );
    }

    if (job.mode === "create_and_enroll" && job.sectionId) {
      const section = await ctx.db.get(job.sectionId);
      if (!section || section.schoolId !== context.school._id) {
        throw appError("NOT_FOUND", "The import section is no longer available.");
      }
      if (section.capacity !== undefined) {
        const occupied = await sectionOccupancy(ctx, context.school, section._id);
        if (occupied + rows.length > section.capacity) {
          throw appError(
            "CONFLICT",
            `This import would exceed the section capacity of ${section.capacity}.`,
          );
        }
      }
    }

    const settings = await admissionsSettingsFor(ctx, context.school);
    let success = 0;
    const now = Date.now();

    for (const row of rows.sort((a, b) => a.rowNumber - b.rowNumber)) {
      if (row.status !== "ready") continue;
      const parsed = JSON.parse(row.data) as {
        fields: StudentFields | null;
        guardian: GuardianInput | null;
        admissionNumber: string | null;
      };
      if (!parsed.fields) {
        await ctx.db.patch(row._id, {
          status: "error",
          message: "Row could not be re-validated.",
        });
        continue;
      }
      const fields = validateStudentFields(
        {
          ...parsed.fields,
          dateOfBirth: parsed.fields.dateOfBirth ?? null,
        },
        settings.minimumAgeYears,
      );
      const guardians = validateGuardians(
        parsed.guardian ? [parsed.guardian] : [],
        settings.requireGuardian,
      );

      const identifiers = await generateStudentIdentifiers(
        ctx,
        context.school,
        job.academicYearId ? await ctx.db.get(job.academicYearId) : null,
      );
      if (parsed.admissionNumber) {
        const collision = await ctx.db
          .query("students")
          .withIndex("by_school_admission_number", (q) =>
            q
              .eq("schoolId", context.school._id)
              .eq("admissionNumber", parsed.admissionNumber as string),
          )
          .unique();
        if (collision) {
          await ctx.db.patch(row._id, {
            status: "error",
            message: "Admission number was taken by another registration.",
          });
          continue;
        }
      }

      const studentId = await ctx.db.insert("students", {
        organizationId: context.school.organizationId,
        schoolId: context.school._id,
        admissionNumber: parsed.admissionNumber ?? identifiers.admissionNumber,
        studentNumber: identifiers.studentNumber,
        firstName: fields.firstName,
        middleName: fields.middleName,
        lastName: fields.lastName,
        preferredName: fields.preferredName,
        dateOfBirth: fields.dateOfBirth,
        gender: fields.gender,
        primaryLanguage: fields.primaryLanguage,
        phone: fields.phone,
        email: fields.email,
        addressLine1: fields.addressLine1,
        city: fields.city,
        state: fields.state,
        postalCode: fields.postalCode,
        status: "active",
        clientRequestId: `import:${job._id}:${row.rowNumber}`,
        createdByUserId: context.access.userId,
        createdAt: now,
        updatedAt: now,
      });
      await replaceGuardians(ctx, context.school, studentId, guardians);

      if (job.mode === "create_and_enroll" && job.academicYearId && job.classId && job.sectionId) {
        await createEnrollmentRecord(ctx, context, {
          studentId,
          academicYearId: job.academicYearId,
          classId: job.classId,
          sectionId: job.sectionId,
          enrollmentType: "new",
        });
      }

      await ctx.db.patch(row._id, {
        status: "created",
        studentId,
        admissionNumber: parsed.admissionNumber ?? identifiers.admissionNumber,
        message: "Created",
      });
      success += 1;
    }

    await ctx.db.patch(job._id, {
      status: "completed",
      successCount: success,
      errorCount: rows.length - success,
      completedAt: Date.now(),
    });

    await auditSchool(ctx, context, {
      action: "student.import.completed",
      resourceType: "importJob",
      resourceId: job._id,
      metadata: {
        mode: job.mode,
        success,
        failed: rows.length - success,
      },
    });

    const finished = await ctx.db
      .query("importRows")
      .withIndex("by_job", (q) => q.eq("jobId", job._id))
      .collect();

    return {
      jobId: job._id,
      alreadyCompleted: false,
      summary: { total: rows.length, success, errors: rows.length - success },
      rows: finished
        .sort((a, b) => a.rowNumber - b.rowNumber)
        .map((row) => ({
          rowNumber: row.rowNumber,
          studentName: row.studentName,
          status: row.status,
          message: row.message ?? null,
          admissionNumber: row.admissionNumber ?? null,
        })),
    };
  },
});

export const importHistory = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
  },
  handler: async (ctx, args) => {
    await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "student.import",
    );
    return { maxRows: MAX_IMPORT_ROWS };
  },
});

/** Re-exported for the client's status labels; not a database table. */
export const studentStatuses = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
  },
  handler: async (ctx, args) => {
    await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "student.read",
    );
    return {
      statuses: [...STUDENT_STATUSES],
      enrollmentStatuses: [...ENROLLMENT_STATUSES],
      enrollmentTypes: [...ENROLLMENT_TYPES],
    };
  },
});
