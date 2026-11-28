import { v } from "convex/values";
import { Doc, Id } from "./_generated/dataModel";
import { MutationCtx, QueryCtx, mutation, query } from "./_generated/server";
import { appError, appFieldErrors } from "./lib/errors";
import {
  admissionsSettingsFor,
  APPLICATION_STATUSES,
  APPLICATION_TRANSITIONS,
  ApplicationStatus,
  CONTACT_METHODS,
  dateOfBirth,
  ENQUIRY_SOURCES,
  ENQUIRY_STATUSES,
  ENQUIRY_TRANSITIONS,
  EnquiryStatus,
  formatIdentifier,
  nextReference,
  normalizePhone,
  optionalNormalizedEmail,
  optionalPersonName,
  personName,
  recordAdmissionEvent,
  requireAcademicYear,
  requireClass,
  seedApplicationDocuments,
} from "./lib/students";
import {
  assertTenantWritable,
  auditSchool,
  captureField,
  day,
  oneOf,
  optionalText,
  paginate,
  SchoolContext,
  schoolContext,
  schoolMatchesMembership,
  text,
} from "./lib/school";

const PAGE_SIZE = 20;

/* -------------------------------------------------------------------------- */
/* Small helpers                                                               */
/* -------------------------------------------------------------------------- */

function fullName(row: {
  studentFirstName: string;
  studentMiddleName?: string;
  studentLastName: string;
}): string {
  return [row.studentFirstName, row.studentMiddleName, row.studentLastName]
    .filter(Boolean)
    .join(" ");
}

function statusText(value: string): string {
  const words = value.replace(/_/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

async function requireEnquiry(
  ctx: MutationCtx,
  school: Doc<"schools">,
  enquiryId: Id<"admissionEnquiries">,
): Promise<Doc<"admissionEnquiries">> {
  const enquiry = await ctx.db.get(enquiryId);
  if (!enquiry || enquiry.schoolId !== school._id) {
    throw appError("NOT_FOUND", "That enquiry is not available.");
  }
  return enquiry;
}

async function requireApplication(
  ctx: MutationCtx,
  school: Doc<"schools">,
  applicationId: Id<"admissionApplications">,
): Promise<Doc<"admissionApplications">> {
  const application = await ctx.db.get(applicationId);
  if (!application || application.schoolId !== school._id) {
    throw appError("NOT_FOUND", "That application is not available.");
  }
  return application;
}

async function requireAssignee(
  ctx: MutationCtx,
  school: Doc<"schools">,
  membershipId: Id<"memberships">,
): Promise<Doc<"memberships">> {
  const membership = await ctx.db.get(membershipId);
  if (
    !membership ||
    membership.status !== "active" ||
    !schoolMatchesMembership(membership, school)
  ) {
    throw appError(
      "VALIDATION",
      "The selected staff member does not have an active membership at this school.",
    );
  }
  return membership;
}

async function nameForMembership(
  ctx: QueryCtx | MutationCtx,
  membershipId: Id<"memberships">,
): Promise<string | null> {
  const membership = await ctx.db.get(membershipId);
  if (!membership) return null;
  const user = await ctx.db.get(membership.userId);
  return user?.name ?? user?.email ?? null;
}

function canTransitionWith(
  permissions: Set<string>,
  to: ApplicationStatus,
): boolean {
  if (to === "approved" || to === "waitlisted") {
    return permissions.has("admissions.approve");
  }
  if (to === "withdrawn") {
    return (
      permissions.has("admissions.reject") ||
      permissions.has("admissions.update")
    );
  }
  if (to === "rejected") {
    return permissions.has("admissions.reject");
  }
  if (to === "under_review" || to === "documents_required") {
    return permissions.has("admissions.review");
  }
  return permissions.has("admissions.update");
}

interface LeadDetails {
  studentFirstName: string;
  studentMiddleName?: string;
  studentLastName: string;
  preferredName?: string;
  dateOfBirth?: number;
  gender?: string;
  academicYearId: Id<"academicYears">;
  classId?: Id<"classes">;
  guardianName: string;
  guardianPhone: string;
  guardianEmail?: string;
  guardianRelationship?: string;
}

/** Creates an application, copies the checklist and links an enquiry atomically. */
async function createApplicationInternal(
  ctx: MutationCtx,
  context: SchoolContext,
  input: LeadDetails & {
    enquiryId?: Id<"admissionEnquiries">;
    guardianEmail?: string;
    reviewNotes?: string;
  },
): Promise<{ applicationId: Id<"admissionApplications">; reference: string }> {
  const reference = await nextReference(ctx, context.school, "application");
  const now = Date.now();
  const applicationId = await ctx.db.insert("admissionApplications", {
    organizationId: context.school.organizationId,
    schoolId: context.school._id,
    reference,
    enquiryId: input.enquiryId,
    studentFirstName: input.studentFirstName,
    studentMiddleName: input.studentMiddleName,
    studentLastName: input.studentLastName,
    preferredName: input.preferredName,
    dateOfBirth: input.dateOfBirth,
    gender: input.gender,
    academicYearId: input.academicYearId,
    classId: input.classId,
    guardianName: input.guardianName,
    guardianPhone: input.guardianPhone,
    guardianEmail: input.guardianEmail,
    guardianRelationship: input.guardianRelationship,
    status: "draft",
    reviewNotes: input.reviewNotes,
    createdByUserId: context.access.userId,
    createdAt: now,
    updatedAt: now,
  });

  await seedApplicationDocuments(ctx, context.school, applicationId);

  await ctx.db.insert("admissionEvents", {
    organizationId: context.school.organizationId,
    schoolId: context.school._id,
    enquiryId: input.enquiryId,
    applicationId,
    type: "created",
    toStatus: "draft",
    actorUserId: context.access.userId,
    createdAt: now,
  });

  await auditSchool(ctx, context, {
    action: "admissions.application.created",
    resourceType: "admissionApplication",
    resourceId: applicationId,
    metadata: { reference, enquiryId: input.enquiryId ?? null },
  });

  return { applicationId, reference };
}

/* -------------------------------------------------------------------------- */
/* Dashboard                                                                   */
/* -------------------------------------------------------------------------- */

export const dashboard = query({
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
      "admissions.read",
    );
    const { school } = context;

    const years = await ctx.db
      .query("academicYears")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const activeYear = years.find((year) => year.isActive) ?? null;
    const selectedYear = args.academicYearId
      ? await requireAcademicYear(ctx, school, args.academicYearId)
      : activeYear;
    const yearId = selectedYear?._id ?? null;

    const enquiries = await ctx.db
      .query("admissionEnquiries")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const applications = await ctx.db
      .query("admissionApplications")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const enrollments = await ctx.db
      .query("enrollments")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const classes = await ctx.db
      .query("classes")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const events = await ctx.db
      .query("admissionEvents")
      .withIndex("by_school_created", (q) => q.eq("schoolId", school._id))
      .collect();

    const scopedEnquiries = yearId
      ? enquiries.filter((entry) => entry.academicYearId === yearId)
      : enquiries;
    const scopedApplications = yearId
      ? applications.filter((entry) => entry.academicYearId === yearId)
      : applications;
    const scopedEnrollments = yearId
      ? enrollments.filter((entry) => entry.academicYearId === yearId)
      : enrollments;

    const now = Date.now();
    const recentCutoff = now - 30 * 24 * 60 * 60 * 1000;
    const recentEnrollments = scopedEnrollments.filter(
      (entry) => entry.createdAt >= recentCutoff && entry.status === "active",
    );

    const yearNames = new Map(years.map((year) => [year._id, year.name]));
    const classNames = new Map(classes.map((entry) => [entry._id, entry.name]));
    const actorCache = new Map<string, string>();
    const actorName = async (userId?: Id<"users">) => {
      if (!userId) return "System";
      const cached = actorCache.get(userId);
      if (cached) return cached;
      const user = await ctx.db.get(userId);
      const name = user?.name ?? user?.email ?? "Staff member";
      actorCache.set(userId, name);
      return name;
    };

    const sortedApplications = [...scopedApplications].sort(
      (a, b) => b.updatedAt - a.updatedAt,
    );
    const recentApplications = [];
    for (const entry of sortedApplications.slice(0, 6)) {
      recentApplications.push({
        id: entry._id,
        reference: entry.reference,
        studentName: fullName(entry),
        status: entry.status,
        yearName: yearNames.get(entry.academicYearId) ?? "Unknown year",
        className: entry.classId ? classNames.get(entry.classId) ?? null : null,
        updatedAt: entry.updatedAt,
      });
    }

    const reviewQueue = sortedApplications
      .filter(
        (entry) =>
          entry.status === "submitted" || entry.status === "under_review",
      )
      .sort((a, b) => (a.submittedAt ?? a.createdAt) - (b.submittedAt ?? b.createdAt))
      .slice(0, 6);

    const reviewItems = [];
    for (const entry of reviewQueue) {
      reviewItems.push({
        id: entry._id,
        reference: entry.reference,
        studentName: fullName(entry),
        status: entry.status,
        submittedAt: entry.submittedAt ?? entry.createdAt,
        guardianName: entry.guardianName,
      });
    }

    const activity = [];
    for (const event of [...events].sort((a, b) => b.createdAt - a.createdAt).slice(0, 8)) {
      activity.push({
        id: event._id,
        type: event.type,
        status: event.toStatus ?? null,
        note: event.note ?? null,
        actorName: await actorName(event.actorUserId),
        createdAt: event.createdAt,
        applicationId: event.applicationId ?? null,
        enquiryId: event.enquiryId ?? null,
      });
    }

    return {
      filters: {
        years: years
          .sort((a, b) => b.startDate - a.startDate)
          .map((year) => ({
            id: year._id,
            name: year.name,
            status: year.status,
            isActive: year.isActive,
          })),
        selectedYearId: yearId,
      },
      metrics: {
        newEnquiries: scopedEnquiries.filter((entry) => entry.status === "new").length,
        enquiriesInFollowUp: scopedEnquiries.filter(
          (entry) => entry.status === "follow_up",
        ).length,
        applicationsInProgress: scopedApplications.filter((entry) =>
          ["draft", "submitted", "under_review", "documents_required", "waitlisted"].includes(
            entry.status,
          ),
        ).length,
        awaitingReview: scopedApplications.filter(
          (entry) => entry.status === "submitted" || entry.status === "under_review",
        ).length,
        approved: scopedApplications.filter((entry) => entry.status === "approved").length,
        waitlisted: scopedApplications.filter((entry) => entry.status === "waitlisted")
          .length,
        recentlyEnrolled: recentEnrollments.length,
        totalStudents: scopedEnrollments
          .filter((entry) => entry.status === "active")
          .reduce((set, entry) => set.add(entry.studentId), new Set<Id<"students">>())
          .size,
      },
      recentApplications,
      reviewItems,
      activity,
      can: {
        createEnquiry: context.permissions.has("admissions.create"),
        createApplication: context.permissions.has("admissions.create"),
        registerStudent: context.permissions.has("student.create"),
        review: context.permissions.has("admissions.review"),
        configure: context.permissions.has("settings.manage"),
      },
    };
  },
});

/* -------------------------------------------------------------------------- */
/* Enquiries                                                                   */
/* -------------------------------------------------------------------------- */

export const enquiries = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    academicYearId: v.optional(v.id("academicYears")),
    classId: v.optional(v.id("classes")),
    status: v.optional(v.string()),
    source: v.optional(v.string()),
    assignedMembershipId: v.optional(v.id("memberships")),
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
      "admissions.read",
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
    const rows = await ctx.db
      .query("admissionEnquiries")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const memberships = await ctx.db
      .query("memberships")
      .withIndex("by_organization_status", (q) =>
        q.eq("organizationId", school.organizationId).eq("status", "active"),
      )
      .collect();

    const yearNames = new Map(years.map((year) => [year._id, year.name]));
    const classNames = new Map(classes.map((entry) => [entry._id, entry.name]));
    const staffOptions = [];
    for (const membership of memberships) {
      if (!schoolMatchesMembership(membership, school)) continue;
      const user = await ctx.db.get(membership.userId);
      staffOptions.push({
        id: membership._id,
        name: user?.name ?? user?.email ?? "Staff member",
        email: user?.email ?? "",
      });
    }
    const staffNames = new Map(staffOptions.map((entry) => [entry.id, entry.name]));

    const status = args.status && args.status !== "all" ? args.status : null;
    const source = args.source && args.source !== "all" ? args.source : null;
    const search = (args.search ?? "").trim().toLowerCase();

    const scoped = rows.filter(
      (entry) => !args.academicYearId || entry.academicYearId === args.academicYearId,
    );

    const filtered = scoped.filter((entry) => {
      if (status && entry.status !== status) return false;
      if (source && entry.source !== source) return false;
      if (args.classId && entry.classId !== args.classId) return false;
      if (
        args.assignedMembershipId &&
        entry.assignedMembershipId !== args.assignedMembershipId
      ) {
        return false;
      }
      if (!search) return true;
      return `${entry.reference} ${entry.studentFirstName} ${entry.studentLastName} ${entry.guardianName} ${entry.phone} ${entry.email ?? ""}`
        .toLowerCase()
        .includes(search);
    });

    const sort = args.sort ?? "recent";
    filtered.sort((a, b) => {
      if (sort === "oldest") return a.createdAt - b.createdAt;
      if (sort === "follow_up") {
        const aNext = a.nextContactAt ?? Number.MAX_SAFE_INTEGER;
        const bNext = b.nextContactAt ?? Number.MAX_SAFE_INTEGER;
        return aNext - bNext || b.updatedAt - a.updatedAt;
      }
      return b.updatedAt - a.updatedAt;
    });

    const page = paginate(filtered, args.page ?? 1, args.pageSize ?? PAGE_SIZE);

    return {
      ...page,
      items: page.items.map((entry) => ({
        id: entry._id,
        reference: entry.reference,
        studentName: `${entry.studentFirstName} ${entry.studentLastName}`,
        guardianName: entry.guardianName,
        phone: entry.phone,
        email: entry.email ?? null,
        academicYearId: entry.academicYearId,
        yearName: yearNames.get(entry.academicYearId) ?? "Unknown year",
        classId: entry.classId ?? null,
        className: entry.classId ? classNames.get(entry.classId) ?? null : null,
        source: entry.source,
        preferredContact: entry.preferredContact,
        status: entry.status,
        assignedMembershipId: entry.assignedMembershipId ?? null,
        assignedName: entry.assignedMembershipId
          ? staffNames.get(entry.assignedMembershipId) ?? null
          : null,
        nextContactAt: entry.nextContactAt ?? null,
        convertedApplicationId: entry.convertedApplicationId ?? null,
        createdAt: entry.createdAt,
        updatedAt: entry.updatedAt,
      })),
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
        staff: staffOptions.sort((a, b) => a.name.localeCompare(b.name)),
        statuses: [...ENQUIRY_STATUSES],
        sources: [...ENQUIRY_SOURCES],
      },
      counts: {
        total: scoped.length,
        byStatus: ENQUIRY_STATUSES.reduce<Record<string, number>>((map, key) => {
          map[key] = scoped.filter((entry) => entry.status === key).length;
          return map;
        }, {}),
      },
      can: {
        create: context.permissions.has("admissions.create"),
        update: context.permissions.has("admissions.update"),
        convert: context.permissions.has("admissions.create"),
      },
    };
  },
});

export const enquiry = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    enquiryId: v.id("admissionEnquiries"),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "admissions.read",
    );
    const { school } = context;

    const row = await ctx.db.get(args.enquiryId);
    if (!row || row.schoolId !== school._id) {
      throw appError("NOT_FOUND", "That enquiry is not available.");
    }
    const year = await ctx.db.get(row.academicYearId);
    const classRow = row.classId ? await ctx.db.get(row.classId) : null;
    const events = await ctx.db
      .query("admissionEvents")
      .withIndex("by_enquiry", (q) => q.eq("enquiryId", row._id))
      .collect();
    const convertedApplication = row.convertedApplicationId
      ? await ctx.db.get(row.convertedApplicationId)
      : null;
    const convertedStudent = row.convertedStudentId
      ? await ctx.db.get(row.convertedStudentId)
      : null;

    const staffOptions = [];
    const memberships = await ctx.db
      .query("memberships")
      .withIndex("by_organization_status", (q) =>
        q.eq("organizationId", school.organizationId).eq("status", "active"),
      )
      .collect();
    for (const membership of memberships) {
      if (!schoolMatchesMembership(membership, school)) continue;
      const user = await ctx.db.get(membership.userId);
      staffOptions.push({
        id: membership._id,
        name: user?.name ?? user?.email ?? "Staff member",
      });
    }

    return {
      enquiry: {
        id: row._id,
        reference: row.reference,
        studentFirstName: row.studentFirstName,
        studentLastName: row.studentLastName,
        studentName: `${row.studentFirstName} ${row.studentLastName}`,
        academicYearId: row.academicYearId,
        yearName: year?.name ?? "Unknown year",
        classId: row.classId ?? null,
        className: classRow?.name ?? null,
        guardianName: row.guardianName,
        phone: row.phone,
        email: row.email ?? null,
        preferredContact: row.preferredContact,
        source: row.source,
        notes: row.notes ?? null,
        assignedMembershipId: row.assignedMembershipId ?? null,
        assignedName: row.assignedMembershipId
          ? await nameForMembership(ctx, row.assignedMembershipId)
          : null,
        status: row.status,
        nextContactAt: row.nextContactAt ?? null,
        convertedApplicationId: row.convertedApplicationId ?? null,
        convertedStudentId: row.convertedStudentId ?? null,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      },
      application: convertedApplication
        ? {
            id: convertedApplication._id,
            reference: convertedApplication.reference,
            status: convertedApplication.status,
          }
        : null,
      student: convertedStudent
        ? {
            id: convertedStudent._id,
            admissionNumber: convertedStudent.admissionNumber,
            name: `${convertedStudent.firstName} ${convertedStudent.lastName}`,
          }
        : null,
      events: events
        .sort((a, b) => a.createdAt - b.createdAt)
        .map((event) => ({
          id: event._id,
          type: event.type,
          fromStatus: event.fromStatus ?? null,
          toStatus: event.toStatus ?? null,
          note: event.note ?? null,
          createdAt: event.createdAt,
        })),
      transitions: ENQUIRY_TRANSITIONS[row.status as EnquiryStatus] ?? [],
      staffOptions: staffOptions.sort((a, b) => a.name.localeCompare(b.name)),
      can: {
        update: context.permissions.has("admissions.update"),
        convert:
          context.permissions.has("admissions.create") &&
          row.status !== "converted" &&
          row.status !== "closed",
      },
    };
  },
});

function enquiryFields(
  input: {
    studentFirstName: string;
    studentLastName: string;
    academicYearId: Id<"academicYears">;
    classId?: Id<"classes"> | null;
    guardianName: string;
    phone: string;
    email?: string;
    preferredContact: string;
    source: string;
    notes?: string;
    assignedMembershipId?: Id<"memberships"> | null;
    nextContactAt?: number | null;
  },
) {
  const errors: Record<string, string> = {};
  const studentFirstName = captureField(
    errors,
    "studentFirstName",
    () => personName(input.studentFirstName, "Student first name"),
    "",
  );
  const studentLastName = captureField(
    errors,
    "studentLastName",
    () => personName(input.studentLastName, "Student last name"),
    "",
  );
  const guardianName = captureField(
    errors,
    "guardianName",
    () => personName(input.guardianName, "Guardian name", 120),
    "",
  );
  const phone = captureField(
    errors,
    "phone",
    () => normalizePhone(input.phone, "Contact phone"),
    "",
  );
  const email = captureField(
    errors,
    "email",
    () => optionalNormalizedEmail(input.email, "Email"),
    undefined,
  );
  const preferredContact = captureField(
    errors,
    "preferredContact",
    () => oneOf(input.preferredContact, CONTACT_METHODS, "Preferred contact"),
    "phone" as (typeof CONTACT_METHODS)[number],
  );
  const source = captureField(
    errors,
    "source",
    () => oneOf(input.source, ENQUIRY_SOURCES, "Enquiry source"),
    "website" as (typeof ENQUIRY_SOURCES)[number],
  );
  const notes = captureField(
    errors,
    "notes",
    () => optionalText(input.notes, "Notes", 2000),
    undefined,
  );
  const nextContactAt = captureField(
    errors,
    "nextContactAt",
    () =>
      input.nextContactAt === null || input.nextContactAt === undefined
        ? undefined
        : day(input.nextContactAt, "Next contact date"),
    undefined,
  );
  if (Object.keys(errors).length > 0) appFieldErrors(errors);
  return {
    studentFirstName,
    studentLastName,
    guardianName,
    phone,
    email,
    preferredContact,
    source,
    notes,
    nextContactAt,
  };
}

export const createEnquiry = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    studentFirstName: v.string(),
    studentLastName: v.string(),
    academicYearId: v.id("academicYears"),
    classId: v.optional(v.union(v.id("classes"), v.null())),
    guardianName: v.string(),
    phone: v.string(),
    email: v.optional(v.string()),
    preferredContact: v.string(),
    source: v.string(),
    notes: v.optional(v.string()),
    assignedMembershipId: v.optional(v.union(v.id("memberships"), v.null())),
    nextContactAt: v.optional(v.union(v.number(), v.null())),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "admissions.create",
    );
    assertTenantWritable(context.organization, context.school);
    const fields = enquiryFields(args);
    const year = await requireAcademicYear(ctx, context.school, args.academicYearId);
    if (args.classId) {
      await requireClass(ctx, context.school, args.classId, year._id);
    }
    if (args.assignedMembershipId) {
      await requireAssignee(ctx, context.school, args.assignedMembershipId);
    }
    const reference = await nextReference(ctx, context.school, "enquiry");
    const now = Date.now();
    const enquiryId = await ctx.db.insert("admissionEnquiries", {
      organizationId: context.school.organizationId,
      schoolId: context.school._id,
      reference,
      studentFirstName: fields.studentFirstName,
      studentLastName: fields.studentLastName,
      academicYearId: year._id,
      classId: args.classId ?? undefined,
      guardianName: fields.guardianName,
      phone: fields.phone,
      email: fields.email,
      preferredContact: fields.preferredContact,
      source: fields.source,
      notes: fields.notes,
      assignedMembershipId: args.assignedMembershipId ?? undefined,
      status: "new",
      nextContactAt: fields.nextContactAt,
      createdByUserId: context.access.userId,
      createdAt: now,
      updatedAt: now,
    });
    await recordAdmissionEvent(ctx, context, {
      enquiryId,
      type: "created",
      toStatus: "new",
      note: `Enquiry ${reference} registered`,
    });
    await auditSchool(ctx, context, {
      action: "admissions.enquiry.created",
      resourceType: "admissionEnquiry",
      resourceId: enquiryId,
      metadata: { reference, source: fields.source },
    });
    return { enquiryId, reference };
  },
});

export const updateEnquiry = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    enquiryId: v.id("admissionEnquiries"),
    studentFirstName: v.string(),
    studentLastName: v.string(),
    academicYearId: v.id("academicYears"),
    classId: v.optional(v.union(v.id("classes"), v.null())),
    guardianName: v.string(),
    phone: v.string(),
    email: v.optional(v.string()),
    preferredContact: v.string(),
    source: v.string(),
    notes: v.optional(v.string()),
    assignedMembershipId: v.optional(v.union(v.id("memberships"), v.null())),
    nextContactAt: v.optional(v.union(v.number(), v.null())),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "admissions.update",
    );
    assertTenantWritable(context.organization, context.school);
    const existing = await requireEnquiry(ctx, context.school, args.enquiryId);
    const fields = enquiryFields(args);
    const year = await requireAcademicYear(ctx, context.school, args.academicYearId);
    if (args.classId) {
      await requireClass(ctx, context.school, args.classId, year._id);
    }
    if (args.assignedMembershipId) {
      await requireAssignee(ctx, context.school, args.assignedMembershipId);
    }
    await ctx.db.patch(existing._id, {
      studentFirstName: fields.studentFirstName,
      studentLastName: fields.studentLastName,
      academicYearId: year._id,
      classId: args.classId ?? undefined,
      guardianName: fields.guardianName,
      phone: fields.phone,
      email: fields.email,
      preferredContact: fields.preferredContact,
      source: fields.source,
      notes: fields.notes,
      assignedMembershipId: args.assignedMembershipId ?? undefined,
      nextContactAt: fields.nextContactAt,
      updatedAt: Date.now(),
    });
    await recordAdmissionEvent(ctx, context, {
      enquiryId: existing._id,
      type: "updated",
      note: "Enquiry details updated",
    });
    await auditSchool(ctx, context, {
      action: "admissions.enquiry.updated",
      resourceType: "admissionEnquiry",
      resourceId: existing._id,
    });
    return { enquiryId: existing._id };
  },
});

export const setEnquiryStatus = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    enquiryId: v.id("admissionEnquiries"),
    status: v.string(),
    note: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "admissions.update",
    );
    assertTenantWritable(context.organization, context.school);
    const existing = await requireEnquiry(ctx, context.school, args.enquiryId);
    const next = oneOf(args.status, ENQUIRY_STATUSES, "Enquiry status");
    if (next === "converted") {
      throw appError(
        "VALIDATION",
        "Use the enquiry conversion action to create the application.",
      );
    }
    const allowed = ENQUIRY_TRANSITIONS[existing.status as EnquiryStatus] ?? [];
    if (!allowed.includes(next)) {
      throw appError(
        "CONFLICT",
        `An enquiry cannot move from ${statusText(existing.status)} to ${statusText(next)}.`,
      );
    }
    const note = optionalText(args.note, "Note", 1000);
    await ctx.db.patch(existing._id, {
      status: next,
      updatedAt: Date.now(),
    });
    await recordAdmissionEvent(ctx, context, {
      enquiryId: existing._id,
      type: "status_changed",
      fromStatus: existing.status,
      toStatus: next,
      note,
    });
    await auditSchool(ctx, context, {
      action: "admissions.enquiry.status_changed",
      resourceType: "admissionEnquiry",
      resourceId: existing._id,
      metadata: { from: existing.status, to: next },
    });
    return { status: next };
  },
});

export const addEnquiryNote = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    enquiryId: v.id("admissionEnquiries"),
    note: v.string(),
    nextContactAt: v.optional(v.union(v.number(), v.null())),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "admissions.update",
    );
    assertTenantWritable(context.organization, context.school);
    const existing = await requireEnquiry(ctx, context.school, args.enquiryId);
    const note = optionalText(args.note, "Note", 2000);
    if (!note || note.length < 2) {
      appFieldErrors({ note: "Write a short follow-up note." });
    }
    const nextContactAt =
      args.nextContactAt === null || args.nextContactAt === undefined
        ? undefined
        : day(args.nextContactAt, "Next contact date");
    await ctx.db.patch(existing._id, {
      nextContactAt,
      updatedAt: Date.now(),
    });
    await recordAdmissionEvent(ctx, context, {
      enquiryId: existing._id,
      type: "note",
      note,
    });
    await auditSchool(ctx, context, {
      action: "admissions.enquiry.note_added",
      resourceType: "admissionEnquiry",
      resourceId: existing._id,
    });
    return { ok: true };
  },
});

export const convertEnquiry = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    enquiryId: v.id("admissionEnquiries"),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "admissions.create",
    );
    assertTenantWritable(context.organization, context.school);
    const existing = await requireEnquiry(ctx, context.school, args.enquiryId);

    if (existing.convertedApplicationId || existing.status === "converted") {
      throw appError(
        "CONFLICT",
        "This enquiry has already been converted. Open the linked application instead.",
      );
    }
    const created = await createApplicationInternal(ctx, context, {
      studentFirstName: existing.studentFirstName,
      studentLastName: existing.studentLastName,
      academicYearId: existing.academicYearId,
      ...(existing.classId ? { classId: existing.classId } : {}),
      guardianName: existing.guardianName,
      guardianPhone: existing.phone,
      ...(existing.email ? { guardianEmail: existing.email } : {}),
      enquiryId: existing._id,
    });

    await ctx.db.patch(existing._id, {
      status: "converted",
      convertedApplicationId: created.applicationId,
      updatedAt: Date.now(),
    });
    await recordAdmissionEvent(ctx, context, {
      enquiryId: existing._id,
      applicationId: created.applicationId,
      type: "converted",
      fromStatus: existing.status,
      toStatus: "converted",
      note: `Converted to application ${created.reference}`,
    });
    await auditSchool(ctx, context, {
      action: "admissions.enquiry.converted",
      resourceType: "admissionEnquiry",
      resourceId: existing._id,
      metadata: { reference: created.reference },
    });
    return created;
  },
});

/* -------------------------------------------------------------------------- */
/* Applications                                                                */
/* -------------------------------------------------------------------------- */

export const applications = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    academicYearId: v.optional(v.id("academicYears")),
    classId: v.optional(v.id("classes")),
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
      "admissions.read",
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
    const rows = await ctx.db
      .query("admissionApplications")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();

    const yearNames = new Map(years.map((year) => [year._id, year.name]));
    const classNames = new Map(classes.map((entry) => [entry._id, entry.name]));

    const scoped = rows.filter(
      (entry) => !args.academicYearId || entry.academicYearId === args.academicYearId,
    );
    const status = args.status && args.status !== "all" ? args.status : null;
    const search = (args.search ?? "").trim().toLowerCase();

    const filtered = scoped.filter((entry) => {
      if (status && entry.status !== status) return false;
      if (args.classId && entry.classId !== args.classId) return false;
      if (!search) return true;
      return `${entry.reference} ${fullName(entry)} ${entry.guardianName} ${entry.guardianPhone} ${entry.guardianEmail ?? ""}`
        .toLowerCase()
        .includes(search);
    });

    const sort = args.sort ?? "recent";
    filtered.sort((a, b) =>
      sort === "oldest" ? a.createdAt - b.createdAt : b.updatedAt - a.updatedAt,
    );

    const page = paginate(filtered, args.page ?? 1, args.pageSize ?? PAGE_SIZE);

    return {
      ...page,
      items: page.items.map((entry) => ({
        id: entry._id,
        reference: entry.reference,
        studentName: fullName(entry),
        guardianName: entry.guardianName,
        guardianPhone: entry.guardianPhone,
        academicYearId: entry.academicYearId,
        yearName: yearNames.get(entry.academicYearId) ?? "Unknown year",
        classId: entry.classId ?? null,
        className: entry.classId ? classNames.get(entry.classId) ?? null : null,
        status: entry.status,
        submittedAt: entry.submittedAt ?? null,
        updatedAt: entry.updatedAt,
        convertedStudentId: entry.convertedStudentId ?? null,
      })),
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
        statuses: [...APPLICATION_STATUSES],
      },
      counts: {
        total: scoped.length,
        byStatus: APPLICATION_STATUSES.reduce<Record<string, number>>((map, key) => {
          map[key] = scoped.filter((entry) => entry.status === key).length;
          return map;
        }, {}),
      },
      can: {
        create: context.permissions.has("admissions.create"),
        review: context.permissions.has("admissions.review"),
        approve: context.permissions.has("admissions.approve"),
      },
    };
  },
});

export const application = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    applicationId: v.id("admissionApplications"),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "admissions.read",
    );
    const { school } = context;

    const row = await ctx.db.get(args.applicationId);
    if (!row || row.schoolId !== school._id) {
      throw appError("NOT_FOUND", "That application is not available.");
    }
    const year = await ctx.db.get(row.academicYearId);
    const classRow = row.classId ? await ctx.db.get(row.classId) : null;
    const documents = await ctx.db
      .query("applicationDocuments")
      .withIndex("by_application", (q) => q.eq("applicationId", row._id))
      .collect();
    const events = await ctx.db
      .query("admissionEvents")
      .withIndex("by_application", (q) => q.eq("applicationId", row._id))
      .collect();
    const actorCache = new Map<Id<"users">, string>();
    const actorName = async (userId?: Id<"users">) => {
      if (!userId) return "System";
      const cached = actorCache.get(userId);
      if (cached) return cached;
      const user = await ctx.db.get(userId);
      const label = user?.name ?? user?.email ?? "Staff member";
      actorCache.set(userId, label);
      return label;
    };
    const enquiryRow = row.enquiryId ? await ctx.db.get(row.enquiryId) : null;
    const studentRow = row.convertedStudentId
      ? await ctx.db.get(row.convertedStudentId)
      : null;

    const transitions = (
      APPLICATION_TRANSITIONS[row.status as ApplicationStatus] ?? []
    ).filter((next) => next !== "converted" && canTransitionWith(context.permissions, next));

    return {
      application: {
        id: row._id,
        reference: row.reference,
        studentFirstName: row.studentFirstName,
        studentMiddleName: row.studentMiddleName ?? null,
        studentLastName: row.studentLastName,
        studentName: fullName(row),
        preferredName: row.preferredName ?? null,
        dateOfBirth: row.dateOfBirth ?? null,
        gender: row.gender ?? null,
        academicYearId: row.academicYearId,
        yearName: year?.name ?? "Unknown year",
        classId: row.classId ?? null,
        className: classRow?.name ?? null,
        guardianName: row.guardianName,
        guardianPhone: row.guardianPhone,
        guardianEmail: row.guardianEmail ?? null,
        guardianRelationship: row.guardianRelationship ?? null,
        status: row.status,
        reviewerMembershipId: row.reviewerMembershipId ?? null,
        reviewerName: row.reviewerMembershipId
          ? await nameForMembership(ctx, row.reviewerMembershipId)
          : null,
        reviewNotes: row.reviewNotes ?? null,
        submittedAt: row.submittedAt ?? null,
        decisionAt: row.decisionAt ?? null,
        decisionReason: row.decisionReason ?? null,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      },
      enquiry: enquiryRow
        ? {
            id: enquiryRow._id,
            reference: enquiryRow.reference,
            status: enquiryRow.status,
          }
        : null,
      student: studentRow
        ? {
            id: studentRow._id,
            admissionNumber: studentRow.admissionNumber,
            name: `${studentRow.firstName} ${studentRow.lastName}`,
          }
        : null,
      documents: documents
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((document) => ({
          id: document._id,
          name: document.name,
          required: document.required,
          status: document.status,
          note: document.note ?? null,
          updatedAt: document.updatedAt,
        })),
      events: await Promise.all(
        events
          .sort((a, b) => a.createdAt - b.createdAt)
          .map(async (event) => ({
            id: event._id,
            type: event.type,
            fromStatus: event.fromStatus ?? null,
            toStatus: event.toStatus ?? null,
            note: event.note ?? null,
            createdAt: event.createdAt,
            actorName: await actorName(event.actorUserId),
          })),
      ),
      transitions,
      can: {
        update: context.permissions.has("admissions.update"),
        review: context.permissions.has("admissions.review"),
        approve: context.permissions.has("admissions.approve"),
        reject: context.permissions.has("admissions.reject"),
        registerStudent:
          context.permissions.has("student.create") &&
          context.permissions.has("enrollment.create") &&
          (row.status === "approved" || row.status === "converted"),
      },
    };
  },
});

export const createApplication = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    enquiryId: v.optional(v.id("admissionEnquiries")),
    studentFirstName: v.string(),
    studentMiddleName: v.optional(v.string()),
    studentLastName: v.string(),
    preferredName: v.optional(v.string()),
    dateOfBirth: v.optional(v.union(v.number(), v.null())),
    gender: v.optional(v.string()),
    academicYearId: v.id("academicYears"),
    classId: v.optional(v.union(v.id("classes"), v.null())),
    guardianName: v.string(),
    guardianPhone: v.string(),
    guardianEmail: v.optional(v.string()),
    guardianRelationship: v.optional(v.string()),
    reviewNotes: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "admissions.create",
    );
    assertTenantWritable(context.organization, context.school);

    const errors: Record<string, string> = {};
    const studentFirstName = captureField(
      errors,
      "studentFirstName",
      () => personName(args.studentFirstName, "Student first name"),
      "",
    );
    const studentLastName = captureField(
      errors,
      "studentLastName",
      () => personName(args.studentLastName, "Student last name"),
      "",
    );
    const studentMiddleName = captureField(
      errors,
      "studentMiddleName",
      () => optionalPersonName(args.studentMiddleName, "Middle name"),
      undefined,
    );
    const preferredName = captureField(
      errors,
      "preferredName",
      () => optionalPersonName(args.preferredName, "Preferred name"),
      undefined,
    );
    const guardianName = captureField(
      errors,
      "guardianName",
      () => personName(args.guardianName, "Guardian name", 120),
      "",
    );
    const guardianPhone = captureField(
      errors,
      "guardianPhone",
      () => normalizePhone(args.guardianPhone, "Guardian phone"),
      "",
    );
    const guardianEmail = captureField(
      errors,
      "guardianEmail",
      () => optionalNormalizedEmail(args.guardianEmail, "Guardian email"),
      undefined,
    );
    const guardianRelationship = captureField(
      errors,
      "guardianRelationship",
      () => optionalText(args.guardianRelationship, "Relationship", 60),
      undefined,
    );
    const dob = captureField(
      errors,
      "dateOfBirth",
      () =>
        args.dateOfBirth === null || args.dateOfBirth === undefined
          ? undefined
          : dateOfBirth(args.dateOfBirth),
      undefined,
    );
    const gender = captureField(
      errors,
      "gender",
      () => optionalText(args.gender, "Gender", 40),
      undefined,
    );
    const reviewNotes = captureField(
      errors,
      "reviewNotes",
      () => optionalText(args.reviewNotes, "Review notes", 2000),
      undefined,
    );
    if (Object.keys(errors).length > 0) appFieldErrors(errors);

    const year = await requireAcademicYear(ctx, context.school, args.academicYearId);
    if (args.classId) {
      await requireClass(ctx, context.school, args.classId, year._id);
    }

    let enquiryId: Id<"admissionEnquiries"> | undefined;
    if (args.enquiryId) {
      const enquiryRow = await requireEnquiry(ctx, context.school, args.enquiryId);
      if (enquiryRow.convertedApplicationId || enquiryRow.status === "converted") {
        throw appError(
          "CONFLICT",
          "This enquiry already has an application. Open it instead of creating a duplicate.",
        );
      }
      if (enquiryRow.status === "closed") {
        throw appError(
          "CONFLICT",
          "A closed enquiry cannot be converted. Reopen it before converting.",
        );
      }
      enquiryId = enquiryRow._id;
    }

    const created = await createApplicationInternal(ctx, context, {
      studentFirstName,
      studentLastName,
      ...(studentMiddleName ? { studentMiddleName } : {}),
      ...(preferredName ? { preferredName } : {}),
      ...(dob !== undefined ? { dateOfBirth: dob } : {}),
      ...(gender ? { gender } : {}),
      academicYearId: year._id,
      ...(args.classId ? { classId: args.classId } : {}),
      guardianName,
      guardianPhone,
      ...(guardianEmail ? { guardianEmail } : {}),
      ...(guardianRelationship ? { guardianRelationship } : {}),
      ...(reviewNotes ? { reviewNotes } : {}),
      ...(enquiryId ? { enquiryId } : {}),
    });

    if (enquiryId) {
      await ctx.db.patch(enquiryId, {
        status: "converted",
        convertedApplicationId: created.applicationId,
        updatedAt: Date.now(),
      });
      await recordAdmissionEvent(ctx, context, {
        enquiryId,
        applicationId: created.applicationId,
        type: "converted",
        toStatus: "converted",
        note: `Converted to application ${created.reference}`,
      });
    }

    return created;
  },
});

export const updateApplication = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    applicationId: v.id("admissionApplications"),
    studentFirstName: v.string(),
    studentMiddleName: v.optional(v.string()),
    studentLastName: v.string(),
    preferredName: v.optional(v.string()),
    dateOfBirth: v.optional(v.union(v.number(), v.null())),
    gender: v.optional(v.string()),
    academicYearId: v.id("academicYears"),
    classId: v.optional(v.union(v.id("classes"), v.null())),
    guardianName: v.string(),
    guardianPhone: v.string(),
    guardianEmail: v.optional(v.string()),
    guardianRelationship: v.optional(v.string()),
    reviewNotes: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "admissions.update",
    );
    assertTenantWritable(context.organization, context.school);
    const existing = await requireApplication(ctx, context.school, args.applicationId);
    if (["rejected", "withdrawn", "converted"].includes(existing.status)) {
      throw appError(
        "CONFLICT",
        "A closed or converted application can no longer be edited.",
      );
    }

    const errors: Record<string, string> = {};
    const studentFirstName = captureField(
      errors,
      "studentFirstName",
      () => personName(args.studentFirstName, "Student first name"),
      "",
    );
    const studentLastName = captureField(
      errors,
      "studentLastName",
      () => personName(args.studentLastName, "Student last name"),
      "",
    );
    const studentMiddleName = captureField(
      errors,
      "studentMiddleName",
      () => optionalPersonName(args.studentMiddleName, "Middle name"),
      undefined,
    );
    const preferredName = captureField(
      errors,
      "preferredName",
      () => optionalPersonName(args.preferredName, "Preferred name"),
      undefined,
    );
    const guardianName = captureField(
      errors,
      "guardianName",
      () => personName(args.guardianName, "Guardian name", 120),
      "",
    );
    const guardianPhone = captureField(
      errors,
      "guardianPhone",
      () => normalizePhone(args.guardianPhone, "Guardian phone"),
      "",
    );
    const guardianEmail = captureField(
      errors,
      "guardianEmail",
      () => optionalNormalizedEmail(args.guardianEmail, "Guardian email"),
      undefined,
    );
    const guardianRelationship = captureField(
      errors,
      "guardianRelationship",
      () => optionalText(args.guardianRelationship, "Relationship", 60),
      undefined,
    );
    const dob = captureField(
      errors,
      "dateOfBirth",
      () =>
        args.dateOfBirth === null || args.dateOfBirth === undefined
          ? undefined
          : dateOfBirth(args.dateOfBirth),
      undefined,
    );
    const gender = captureField(
      errors,
      "gender",
      () => optionalText(args.gender, "Gender", 40),
      undefined,
    );
    const reviewNotes = captureField(
      errors,
      "reviewNotes",
      () => optionalText(args.reviewNotes, "Review notes", 2000),
      undefined,
    );
    if (Object.keys(errors).length > 0) appFieldErrors(errors);

    const year = await requireAcademicYear(ctx, context.school, args.academicYearId);
    if (args.classId) {
      await requireClass(ctx, context.school, args.classId, year._id);
    }
    await ctx.db.patch(existing._id, {
      studentFirstName,
      studentLastName,
      studentMiddleName,
      preferredName,
      dateOfBirth: dob,
      gender,
      academicYearId: year._id,
      classId: args.classId ?? undefined,
      guardianName,
      guardianPhone,
      guardianEmail,
      guardianRelationship,
      reviewNotes,
      updatedAt: Date.now(),
    });
    await recordAdmissionEvent(ctx, context, {
      applicationId: existing._id,
      type: "updated",
      note: "Application details updated",
    });
    await auditSchool(ctx, context, {
      action: "admissions.application.updated",
      resourceType: "admissionApplication",
      resourceId: existing._id,
    });
    return { applicationId: existing._id };
  },
});

export const transitionApplication = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    applicationId: v.id("admissionApplications"),
    toStatus: v.string(),
    reason: v.optional(v.string()),
    note: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "admissions.read",
    );
    assertTenantWritable(context.organization, context.school);
    const existing = await requireApplication(ctx, context.school, args.applicationId);
    const next = oneOf(args.toStatus, APPLICATION_STATUSES, "Application status");

    if (next === "converted") {
      throw appError(
        "VALIDATION",
        "Use student registration to convert an approved application.",
      );
    }
    if (!canTransitionWith(context.permissions, next)) {
      throw appError(
        "FORBIDDEN",
        "Your roles do not permit that admissions decision.",
      );
    }
    const allowed = APPLICATION_TRANSITIONS[existing.status as ApplicationStatus] ?? [];
    if (!allowed.includes(next)) {
      throw appError(
        "CONFLICT",
        `An application cannot move from ${statusText(existing.status)} to ${statusText(next)}.`,
      );
    }

    const reason = optionalText(args.reason, "Reason", 500);
    const note = optionalText(args.note, "Note", 1000);
    if ((next === "rejected" || next === "withdrawn") && (!reason || reason.length < 3)) {
      appFieldErrors({
        reason: "Record a short reason for rejecting or withdrawing an application.",
      });
    }

    const now = Date.now();
    const membershipId = context.access.matched[0]?.membership._id;
    const decided = ["approved", "rejected", "waitlisted", "withdrawn"].includes(
      next,
    );
    await ctx.db.patch(existing._id, {
      status: next,
      updatedAt: now,
      submittedAt:
        next === "submitted" && !existing.submittedAt ? now : existing.submittedAt,
      reviewerMembershipId:
        next === "under_review" && membershipId
          ? membershipId
          : existing.reviewerMembershipId,
      decisionAt: decided ? now : existing.decisionAt,
      decisionReason: decided ? reason : existing.decisionReason,
    });

    const eventNote =
      note ??
      (reason
        ? reason
        : next === "submitted"
          ? "Application submitted for review"
          : `Status set to ${statusText(next)}`);
    await recordAdmissionEvent(ctx, context, {
      applicationId: existing._id,
      type: "status_changed",
      fromStatus: existing.status,
      toStatus: next,
      note: eventNote,
    });
    await auditSchool(ctx, context, {
      action: "admissions.application.status_changed",
      resourceType: "admissionApplication",
      resourceId: existing._id,
      metadata: {
        from: existing.status,
        to: next,
        reason: reason ?? null,
      },
    });
    return { status: next };
  },
});

export const setApplicationDocument = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    applicationId: v.id("admissionApplications"),
    documentId: v.id("applicationDocuments"),
    status: v.string(),
    note: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "admissions.review",
    );
    assertTenantWritable(context.organization, context.school);
    const applicationRow = await requireApplication(
      ctx,
      context.school,
      args.applicationId,
    );
    const document = await ctx.db.get(args.documentId);
    if (
      !document ||
      document.schoolId !== context.school._id ||
      document.applicationId !== applicationRow._id
    ) {
      throw appError("NOT_FOUND", "That checklist item is not available.");
    }
    const status = oneOf(args.status, [
      "pending",
      "received",
      "verified",
      "waived",
    ] as const, "Document status");
    const note = optionalText(args.note, "Note", 300);
    await ctx.db.patch(document._id, {
      status,
      note,
      updatedByUserId: context.access.userId,
      updatedAt: Date.now(),
    });
    await recordAdmissionEvent(ctx, context, {
      applicationId: applicationRow._id,
      type: "document_updated",
      note: `${document.name}: ${statusText(status)}`,
    });
    await auditSchool(ctx, context, {
      action: "admissions.document.updated",
      resourceType: "applicationDocument",
      resourceId: document._id,
      metadata: { applicationId: applicationRow._id, document: document.name, status },
    });
    return { status };
  },
});

/* -------------------------------------------------------------------------- */
/* Admissions settings and document requirements                               */
/* -------------------------------------------------------------------------- */

export const admissionsConfiguration = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "admissions.read",
    );
    const { school } = context;
    const settings = await admissionsSettingsFor(ctx, school);

    const years = await ctx.db
      .query("academicYears")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const activeYear = years.find((year) => year.isActive) ?? null;
    const classes = await ctx.db
      .query("classes")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const requirements = await ctx.db
      .query("documentRequirements")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const memberships = await ctx.db
      .query("memberships")
      .withIndex("by_organization_status", (q) =>
        q.eq("organizationId", school.organizationId).eq("status", "active"),
      )
      .collect();

    const staff = [];
    for (const membership of memberships) {
      if (!schoolMatchesMembership(membership, school)) continue;
      const user = await ctx.db.get(membership.userId);
      staff.push({
        id: membership._id,
        name: user?.name ?? user?.email ?? "Staff member",
      });
    }

    const previewYear = settings.includeAcademicYear
      ? String(
          activeYear
            ? new Date(activeYear.startDate).getUTCFullYear()
            : new Date().getUTCFullYear(),
        )
      : "";

    return {
      settings,
      preview: {
        admissionNumber: formatIdentifier(settings, settings.prefix, previewYear, 1),
        studentNumber: formatIdentifier(
          settings,
          settings.studentIdPrefix,
          previewYear,
          1,
        ),
      },
      years: years
        .sort((a, b) => b.startDate - a.startDate)
        .map((year) => ({
          id: year._id,
          name: year.name,
          status: year.status,
          isActive: year.isActive,
          startYear: new Date(year.startDate).getUTCFullYear(),
        })),
      activeYearId: activeYear?._id ?? null,
      classes: classes
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((entry) => ({
          id: entry._id,
          name: entry.name,
          academicYearId: entry.academicYearId,
          status: entry.status,
        })),
      requirements: requirements
        .sort((a, b) => a.displayOrder - b.displayOrder || a.name.localeCompare(b.name))
        .map((entry) => ({
          id: entry._id,
          name: entry.name,
          description: entry.description ?? null,
          required: entry.required,
          displayOrder: entry.displayOrder,
          status: entry.status,
        })),
      staff: staff.sort((a, b) => a.name.localeCompare(b.name)),
      canManage: context.permissions.has("settings.manage"),
      canCreate: context.permissions.has("admissions.create"),
    };
  },
});

function identifierPrefix(value: string, label: string): string {
  const cleaned = value.trim().toUpperCase();
  if (!/^[A-Z0-9]{1,8}$/.test(cleaned)) {
    appFieldErrors({
      prefix: `${label} must be 1–8 letters or digits (no spaces or symbols).`,
    });
  }
  return cleaned;
}

export const updateAdmissionsSettings = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    prefix: v.string(),
    studentIdPrefix: v.string(),
    includeAcademicYear: v.boolean(),
    sequenceLength: v.number(),
    separator: v.string(),
    resetPolicy: v.union(v.literal("never"), v.literal("academic_year")),
    minimumAgeYears: v.optional(v.union(v.number(), v.null())),
    requireGuardian: v.boolean(),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "settings.manage",
    );
    assertTenantWritable(context.organization, context.school);

    const errors: Record<string, string> = {};
    const prefix = captureField(
      errors,
      "prefix",
      () => identifierPrefix(args.prefix, "Admission prefix"),
      "VYD",
    );
    const studentIdPrefix = captureField(
      errors,
      "studentIdPrefix",
      () => identifierPrefix(args.studentIdPrefix, "Student ID prefix"),
      "STU",
    );
    const length = Math.trunc(args.sequenceLength);
    if (!Number.isFinite(length) || length < 1 || length > 8) {
      errors.sequenceLength = "Sequence length must be a whole number from 1 to 8.";
    }
    if (!["/", "-", "_", ".", ""].includes(args.separator)) {
      errors.separator = "Separator must be /, -, _, . or empty.";
    }
    let minimumAgeYears: number | undefined;
    if (args.minimumAgeYears !== null && args.minimumAgeYears !== undefined) {
      const age = Math.trunc(args.minimumAgeYears);
      if (!Number.isFinite(age) || age < 2 || age > 25) {
        errors.minimumAgeYears = "Minimum age must be between 2 and 25, or blank.";
      } else {
        minimumAgeYears = age;
      }
    }
    if (Object.keys(errors).length > 0) appFieldErrors(errors);

    const existing = await ctx.db
      .query("admissionsSettings")
      .withIndex("by_school", (q) => q.eq("schoolId", context.school._id))
      .unique();
    const now = Date.now();
    const values = {
      prefix,
      studentIdPrefix,
      includeAcademicYear: args.includeAcademicYear,
      sequenceLength: length,
      separator: args.separator,
      resetPolicy: args.resetPolicy,
      minimumAgeYears,
      requireGuardian: args.requireGuardian,
      updatedByUserId: context.access.userId,
      updatedAt: now,
    };

    if (existing) {
      await ctx.db.patch(existing._id, values);
    } else {
      await ctx.db.insert("admissionsSettings", {
        organizationId: context.school.organizationId,
        schoolId: context.school._id,
        ...values,
        createdAt: now,
      });
    }

    await auditSchool(ctx, context, {
      action: "admissions.settings.updated",
      resourceType: "admissionsSettings",
      resourceId: existing?._id ?? context.school._id,
      metadata: {
        prefix,
        studentIdPrefix,
        includeAcademicYear: args.includeAcademicYear,
        sequenceLength: length,
        resetPolicy: args.resetPolicy,
        minimumAgeYears: minimumAgeYears ?? null,
        requireGuardian: args.requireGuardian,
      },
    });

    return {
      settings: await admissionsSettingsFor(ctx, context.school),
      preview: {
        admissionNumber: formatIdentifier(
          {
            prefix,
            studentIdPrefix,
            includeAcademicYear: args.includeAcademicYear,
            sequenceLength: length,
            separator: args.separator,
            resetPolicy: args.resetPolicy,
            ...(minimumAgeYears !== undefined ? { minimumAgeYears } : {}),
            requireGuardian: args.requireGuardian,
            configured: true,
          },
          prefix,
          args.includeAcademicYear ? String(new Date().getUTCFullYear()) : "",
          1,
        ),
        studentNumber: formatIdentifier(
          {
            prefix,
            studentIdPrefix,
            includeAcademicYear: args.includeAcademicYear,
            sequenceLength: length,
            separator: args.separator,
            resetPolicy: args.resetPolicy,
            ...(minimumAgeYears !== undefined ? { minimumAgeYears } : {}),
            requireGuardian: args.requireGuardian,
            configured: true,
          },
          studentIdPrefix,
          args.includeAcademicYear ? String(new Date().getUTCFullYear()) : "",
          1,
        ),
      },
    };
  },
});

export const createDocumentRequirement = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    name: v.string(),
    description: v.optional(v.string()),
    required: v.boolean(),
    displayOrder: v.number(),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "settings.manage",
    );
    assertTenantWritable(context.organization, context.school);

    const errors: Record<string, string> = {};
    const name = captureField(
      errors,
      "name",
      () => text(args.name, "Document name", 2, 80),
      "",
    );
    const description = captureField(
      errors,
      "description",
      () => optionalText(args.description, "Description", 240),
      undefined,
    );
    const displayOrder = Math.trunc(args.displayOrder);
    if (!Number.isFinite(displayOrder) || displayOrder < 0 || displayOrder > 99) {
      errors.displayOrder = "Display order must be between 0 and 99.";
    }
    if (Object.keys(errors).length > 0) appFieldErrors(errors);

    const existing = await ctx.db
      .query("documentRequirements")
      .withIndex("by_school", (q) => q.eq("schoolId", context.school._id))
      .collect();
    if (existing.some((entry) => entry.name.toLowerCase() === name.toLowerCase())) {
      appFieldErrors({ name: "A document with this name already exists." });
    }

    const now = Date.now();
    const requirementId = await ctx.db.insert("documentRequirements", {
      organizationId: context.school.organizationId,
      schoolId: context.school._id,
      name,
      description,
      required: args.required,
      displayOrder,
      status: "active",
      createdAt: now,
      updatedAt: now,
    });
    await auditSchool(ctx, context, {
      action: "admissions.document_requirement.created",
      resourceType: "documentRequirement",
      resourceId: requirementId,
      metadata: { name, required: args.required },
    });
    return { requirementId };
  },
});

export const updateDocumentRequirement = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    requirementId: v.id("documentRequirements"),
    name: v.string(),
    description: v.optional(v.string()),
    required: v.boolean(),
    displayOrder: v.number(),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "settings.manage",
    );
    assertTenantWritable(context.organization, context.school);
    const existing = await ctx.db.get(args.requirementId);
    if (!existing || existing.schoolId !== context.school._id) {
      throw appError("NOT_FOUND", "That document requirement is not available.");
    }

    const errors: Record<string, string> = {};
    const name = captureField(
      errors,
      "name",
      () => text(args.name, "Document name", 2, 80),
      existing.name,
    );
    const description = captureField(
      errors,
      "description",
      () => optionalText(args.description, "Description", 240),
      undefined,
    );
    const displayOrder = Math.trunc(args.displayOrder);
    if (!Number.isFinite(displayOrder) || displayOrder < 0 || displayOrder > 99) {
      errors.displayOrder = "Display order must be between 0 and 99.";
    }
    if (Object.keys(errors).length > 0) appFieldErrors(errors);

    const siblings = await ctx.db
      .query("documentRequirements")
      .withIndex("by_school", (q) => q.eq("schoolId", context.school._id))
      .collect();
    if (
      siblings.some(
        (entry) =>
          entry._id !== existing._id &&
          entry.name.toLowerCase() === name.toLowerCase(),
      )
    ) {
      appFieldErrors({ name: "A document with this name already exists." });
    }

    await ctx.db.patch(existing._id, {
      name,
      description,
      required: args.required,
      displayOrder,
      updatedAt: Date.now(),
    });
    await auditSchool(ctx, context, {
      action: "admissions.document_requirement.updated",
      resourceType: "documentRequirement",
      resourceId: existing._id,
      metadata: { name, required: args.required },
    });
    return { requirementId: existing._id };
  },
});

export const setDocumentRequirementStatus = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    requirementId: v.id("documentRequirements"),
    status: v.union(v.literal("active"), v.literal("inactive")),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "settings.manage",
    );
    assertTenantWritable(context.organization, context.school);
    const existing = await ctx.db.get(args.requirementId);
    if (!existing || existing.schoolId !== context.school._id) {
      throw appError("NOT_FOUND", "That document requirement is not available.");
    }
    await ctx.db.patch(existing._id, {
      status: args.status,
      updatedAt: Date.now(),
    });
    await auditSchool(ctx, context, {
      action:
        args.status === "active"
          ? "admissions.document_requirement.activated"
          : "admissions.document_requirement.deactivated",
      resourceType: "documentRequirement",
      resourceId: existing._id,
      metadata: { name: existing.name },
    });
    return { status: args.status };
  },
});
