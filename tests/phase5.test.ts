import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import schema from "../src/convex/schema";
import { api } from "../src/convex/_generated/api";
import { Id } from "../src/convex/_generated/dataModel";
import { csvCell, parseStudentCsv, toCsv } from "../src/lib/csv";

const modules = import.meta.glob([
  "../src/convex/**/*.ts",
  "../src/convex/**/*.js",
]);

type Tester = ReturnType<typeof convexTest>;
type Identity = ReturnType<Tester["withIdentity"]>;

const YEAR_START = Date.UTC(2026, 3, 1);
const YEAR_END = Date.UTC(2027, 2, 31);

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

interface Tenant {
  organizationId: Id<"organizations">;
  schoolId: Id<"schools">;
  branchId: Id<"branches">;
}

interface Setup {
  t: Tester;
  ownerId: Id<"users">;
  owner: Identity;
  tenant: Tenant;
  yearId: Id<"academicYears">;
  classId: Id<"classes">;
  sectionId: Id<"sections">;
  otherSectionId: Id<"sections">;
}

/**
 * Every tenant in an isolation test must live in the *same* tester database:
 * `convexTest()` allocates document ids per instance, so two separate instances
 * produce colliding ids and a "cross-tenant" call would silently hit the wrong
 * school. Sharing one tester makes the isolation assertions real.
 */
async function addTenant(t: Tester, label: string) {
  const ownerId = await makeUser(
    t,
    `owner-${label.toLowerCase()}@test.local`,
    `${label} Owner`,
  );
  const tenant = await provision(t, ownerId, label);
  return { ownerId, owner: t.withIdentity({ subject: ownerId }), tenant };
}

async function setupSchool(t: Tester, label: string): Promise<Setup> {
  const ownerId = await makeUser(
    t,
    `owner-${label.toLowerCase()}@test.local`,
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
    capacity: 2,
    classTeacherMembershipId: null,
  });
  const otherSection = await owner.mutation(api.academics.createSection, {
    organizationId: tenant.organizationId,
    schoolId: tenant.schoolId,
    classId: cls.classId,
    name: "B",
    capacity: null,
    classTeacherMembershipId: null,
  });

  return {
    t,
    ownerId,
    owner,
    tenant,
    yearId: year.academicYearId,
    classId: cls.classId,
    sectionId: section.sectionId,
    otherSectionId: otherSection.sectionId,
  };
}

async function setup(label = "Alpha"): Promise<Setup> {
  return await setupSchool(convexTest(schema, modules), label);
}

function enquiryArgs(
  tenant: Tenant,
  yearId: Id<"academicYears">,
  classId: Id<"classes"> | undefined,
  overrides: Record<string, unknown> = {},
) {
  return {
    organizationId: tenant.organizationId,
    schoolId: tenant.schoolId,
    studentFirstName: "Aarav",
    studentLastName: "Sharma",
    academicYearId: yearId,
    classId: classId ?? null,
    guardianName: "Meera Sharma",
    phone: "+91 98765 43210",
    email: "meera@example.com",
    preferredContact: "phone",
    source: "website",
    notes: "Interested in Grade 5",
    assignedMembershipId: null,
    nextContactAt: null,
    ...overrides,
  };
}

function applicationArgs(
  tenant: Tenant,
  yearId: Id<"academicYears">,
  classId: Id<"classes"> | undefined,
  overrides: Record<string, unknown> = {},
) {
  return {
    organizationId: tenant.organizationId,
    schoolId: tenant.schoolId,
    studentFirstName: "Isha",
    studentMiddleName: "K",
    studentLastName: "Patel",
    preferredName: "Isha",
    dateOfBirth: Date.UTC(2016, 5, 14),
    gender: "Female",
    academicYearId: yearId,
    classId: classId ?? null,
    guardianName: "Ravi Patel",
    guardianPhone: "+91 90000 11111",
    guardianEmail: "ravi@example.com",
    guardianRelationship: "Father",
    reviewNotes: "Strong academic record",
    ...overrides,
  };
}

function guardian(overrides: Record<string, unknown> = {}) {
  return {
    fullName: "Meera Sharma",
    relationship: "Mother",
    phone: "+91 98765 43210",
    email: "meera@example.com",
    isPrimary: true,
    isEmergency: true,
    isAuthorizedPickup: true,
    ...overrides,
  };
}

function studentArgs(
  tenant: Tenant,
  input: {
    first: string;
    last: string;
    requestId: string;
    dob?: number;
    guardians?: ReturnType<typeof guardian>[];
  },
) {
  return {
    organizationId: tenant.organizationId,
    schoolId: tenant.schoolId,
    firstName: input.first,
    lastName: input.last,
    ...(input.dob !== undefined ? { dateOfBirth: input.dob } : {}),
    guardians: input.guardians ?? [guardian()],
    clientRequestId: input.requestId,
  };
}

async function register(
  owner: Identity,
  tenant: Tenant,
  first: string,
  last: string,
  requestId = `req-${first}-${last}-${Math.random()}`,
) {
  return await owner.mutation(
    api.students.registerStudent,
    studentArgs(tenant, { first, last, requestId }),
  );
}

function importRow(first: string, last: string, overrides: Record<string, string> = {}) {
  return {
    firstName: first,
    middleName: "",
    lastName: last,
    preferredName: "",
    dateOfBirth: "2016-06-14",
    gender: "",
    primaryLanguage: "",
    guardianName: "Meera Sharma",
    guardianRelationship: "Mother",
    guardianPhone: "+91 98765 43210",
    guardianEmail: "",
    addressLine1: "",
    city: "",
    state: "",
    postalCode: "",
    admissionNumber: "",
    ...overrides,
  };
}

/* -------------------------------------------------------------------------- */
/* Admissions                                                                  */
/* -------------------------------------------------------------------------- */

describe("admissions enquiries", () => {
  it("creates an enquiry with a unique reference, audits it and supports updates", async () => {
    const { t, owner, tenant, yearId, classId } = await setup();

    const first = await owner.mutation(
      api.admissions.createEnquiry,
      enquiryArgs(tenant, yearId, classId),
    );
    const second = await owner.mutation(
      api.admissions.createEnquiry,
      enquiryArgs(tenant, yearId, classId, {
        studentFirstName: "Vivaan",
        studentLastName: "Rao",
        phone: "+91 90000 22222",
      }),
    );
    expect(first.reference).toMatch(/^ENQ-\d{6}$/);
    expect(first.reference).not.toBe(second.reference);

    const detail = await owner.query(api.admissions.enquiry, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      enquiryId: first.enquiryId,
    });
    expect(detail.enquiry.status).toBe("new");
    expect(detail.enquiry.yearName).toBe("2026–2027");
    expect(detail.enquiry.className).toBe("Grade 5");

    await owner.mutation(api.admissions.updateEnquiry, {
      ...enquiryArgs(tenant, yearId, classId),
      enquiryId: first.enquiryId,
      studentFirstName: "Aarav",
      notes: "Prefers a morning call",
    });
    const updated = await owner.query(api.admissions.enquiry, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      enquiryId: first.enquiryId,
    });
    expect(updated.enquiry.notes).toBe("Prefers a morning call");

    await owner.mutation(api.admissions.setEnquiryStatus, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      enquiryId: first.enquiryId,
      status: "contacted",
      note: "Called the family",
    });
    await expect(
      owner.mutation(api.admissions.setEnquiryStatus, {
        organizationId: tenant.organizationId,
        schoolId: tenant.schoolId,
        enquiryId: first.enquiryId,
        status: "converted",
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    const audit = await owner.query(api.school.auditLogs, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
    });
    expect(
      audit.items.some((row) => row.action === "admissions.enquiry.created"),
    ).toBe(true);
    expect(
      audit.items.some((row) => row.action === "admissions.enquiry.status_changed"),
    ).toBe(true);

    const dashboard = await owner.query(api.admissions.dashboard, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      academicYearId: yearId,
    });
    expect(dashboard.metrics.newEnquiries).toBe(1);
    expect(dashboard.metrics.enquiriesInFollowUp).toBe(0);
    expect(t).toBeTruthy();
  });

  it("converts an enquiry once, seeds the document checklist and prevents duplicates", async () => {
    const { owner, tenant, yearId, classId } = await setup();
    await owner.mutation(api.admissions.createDocumentRequirement, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      name: "Birth certificate",
      description: "Municipal copy",
      required: true,
      displayOrder: 0,
    });

    const enquiry = await owner.mutation(
      api.admissions.createEnquiry,
      enquiryArgs(tenant, yearId, classId),
    );
    const converted = await owner.mutation(api.admissions.convertEnquiry, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      enquiryId: enquiry.enquiryId,
    });
    expect(converted.reference).toMatch(/^APP-\d{6}$/);

    const detail = await owner.query(api.admissions.enquiry, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      enquiryId: enquiry.enquiryId,
    });
    expect(detail.enquiry.status).toBe("converted");
    expect(detail.enquiry.convertedApplicationId).toBe(converted.applicationId);
    expect(detail.can.convert).toBe(false);

    const application = await owner.query(api.admissions.application, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      applicationId: converted.applicationId,
    });
    expect(application.application.status).toBe("draft");
    expect(application.application.studentName).toBe("Aarav Sharma");
    expect(application.documents.map((row) => row.name)).toContain(
      "Birth certificate",
    );

    await expect(
      owner.mutation(api.admissions.convertEnquiry, {
        organizationId: tenant.organizationId,
        schoolId: tenant.schoolId,
        enquiryId: enquiry.enquiryId,
      }),
    ).rejects.toMatchObject({ data: { code: "CONFLICT" } });
  });
});

describe("admissions applications", () => {
  it("enforces the server-side workflow and approval permissions", async () => {
    const { t, owner, tenant, yearId, classId } = await setup();
    const officerId = await makeUser(t, "officer@alpha.test", "Admissions Officer");
    await addSchoolMembership(t, {
      userId: officerId,
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      roleKey: "admissions_officer",
    });
    const officer = t.withIdentity({ subject: officerId });

    const created = await owner.mutation(
      api.admissions.createApplication,
      applicationArgs(tenant, yearId, classId),
    );
    expect(created.reference).toMatch(/^APP-\d{6}$/);

    await expect(
      owner.mutation(api.admissions.transitionApplication, {
        organizationId: tenant.organizationId,
        schoolId: tenant.schoolId,
        applicationId: created.applicationId,
        toStatus: "approved",
      }),
    ).rejects.toMatchObject({ data: { code: "CONFLICT" } });

    await owner.mutation(api.admissions.transitionApplication, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      applicationId: created.applicationId,
      toStatus: "submitted",
    });
    await officer.mutation(api.admissions.transitionApplication, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      applicationId: created.applicationId,
      toStatus: "under_review",
    });

    await expect(
      officer.mutation(api.admissions.transitionApplication, {
        organizationId: tenant.organizationId,
        schoolId: tenant.schoolId,
        applicationId: created.applicationId,
        toStatus: "approved",
      }),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });

    await owner.mutation(api.admissions.transitionApplication, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      applicationId: created.applicationId,
      toStatus: "documents_required",
      note: "Awaiting the transfer certificate",
    });
    await owner.mutation(api.admissions.transitionApplication, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      applicationId: created.applicationId,
      toStatus: "under_review",
    });
    await expect(
      owner.mutation(api.admissions.transitionApplication, {
        organizationId: tenant.organizationId,
        schoolId: tenant.schoolId,
        applicationId: created.applicationId,
        toStatus: "rejected",
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });
    await owner.mutation(api.admissions.transitionApplication, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      applicationId: created.applicationId,
      toStatus: "approved",
      reason: "Meets the admission criteria",
    });

    const detail = await owner.query(api.admissions.application, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      applicationId: created.applicationId,
    });
    expect(detail.application.status).toBe("approved");
    expect(detail.application.decisionReason).toBe("Meets the admission criteria");
    expect(detail.events.some((row) => row.type === "status_changed")).toBe(true);
    expect(detail.events.length).toBeGreaterThanOrEqual(5);
  });

  it("keeps applications isolated per school and hidden from unauthorized staff", async () => {
    const alpha = await setup("Alpha");
    const beta = await addTenant(alpha.t, "Beta");

    const created = await alpha.owner.mutation(
      api.admissions.createApplication,
      applicationArgs(alpha.tenant, alpha.yearId, alpha.classId),
    );

    await expect(
      beta.owner.query(api.admissions.application, {
        organizationId: alpha.tenant.organizationId,
        schoolId: alpha.tenant.schoolId,
        applicationId: created.applicationId,
      }),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });

    const teacherId = await makeUser(alpha.t, "teacher@alpha.test", "Teacher");
    await addSchoolMembership(alpha.t, {
      userId: teacherId,
      organizationId: alpha.tenant.organizationId,
      schoolId: alpha.tenant.schoolId,
      roleKey: "teacher",
    });
    await expect(
      alpha.t.withIdentity({ subject: teacherId }).query(
        api.admissions.applications,
        {
          organizationId: alpha.tenant.organizationId,
          schoolId: alpha.tenant.schoolId,
        },
      ),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });

    const crossTenant = await beta.owner.mutation(
      api.admissions.createApplication,
      applicationArgs(alpha.tenant, alpha.yearId, alpha.classId),
    ).catch((error) => error);
    expect(crossTenant).toMatchObject({ data: { code: "FORBIDDEN" } });
  });
});

/* -------------------------------------------------------------------------- */
/* Student registration and identifiers                                        */
/* -------------------------------------------------------------------------- */

describe("student registration", () => {
  it("registers a student, allocates identifiers, links guardians and audits", async () => {
    const { t, owner, tenant } = await setup();
    const result = await register(owner, tenant, "Aarav", "Sharma", "req-one");
    expect(result.duplicate).toBe(false);
    expect(result.admissionNumber).toMatch(/^[A-Z0-9]{1,6}\/2026\/0001$/);
    expect(result.studentNumber).toMatch(/^STU\/2026\/0001$/);

    const profile = await owner.query(api.students.student, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      studentId: result.studentId,
    });
    expect(profile.student.fullName).toBe("Aarav Sharma");
    expect(profile.guardians).toHaveLength(1);
    expect(profile.guardians[0].isPrimary).toBe(true);
    expect(profile.student.admissionNumber).toBe(result.admissionNumber);

    const audit = await owner.query(api.school.auditLogs, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
    });
    expect(audit.items.some((row) => row.action === "student.registered")).toBe(
      true,
    );
    expect(
      audit.items.some(
        (row) => row.action === "student.admission_number.assigned",
      ),
    ).toBe(true);
    expect(t).toBeTruthy();
  });

  it("is idempotent for a repeated client request id", async () => {
    const { owner, tenant } = await setup();
    const first = await register(owner, tenant, "Aarav", "Sharma", "same-request");
    const second = await register(owner, tenant, "Aarav", "Sharma", "same-request");
    expect(second.studentId).toBe(first.studentId);
    expect(second.duplicate).toBe(true);
    expect(second.admissionNumber).toBe(first.admissionNumber);

    const list = await owner.query(api.students.students, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
    });
    expect(list.total).toBe(1);
  });

  it("allocates unique admission numbers under simultaneous registration", async () => {
    const { owner, tenant } = await setup();
    const results = await Promise.all(
      Array.from({ length: 8 }, (_, index) =>
        register(owner, tenant, `Student${String.fromCharCode(65 + index)}`, "Concurrent", `concurrent-${index}`),
      ),
    );
    const admissionNumbers = new Set(results.map((row) => row.admissionNumber));
    const studentNumbers = new Set(results.map((row) => row.studentNumber));
    expect(admissionNumbers.size).toBe(8);
    expect(studentNumbers.size).toBe(8);
  });

  it("validates fields, age policy and guardian requirements", async () => {
    const { owner, tenant } = await setup();

    await expect(
      owner.mutation(api.students.registerStudent, {
        ...studentArgs(tenant, {
          first: "Aarav",
          last: "Sharma",
          requestId: "bad-dob",
        }),
        dateOfBirth: Date.now() + 86_400_000,
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    await expect(
      owner.mutation(api.students.registerStudent, {
        ...studentArgs(tenant, {
          first: "Aarav",
          last: "Sharma",
          requestId: "no-guardian",
        }),
        guardians: [],
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    await owner.mutation(api.admissions.updateAdmissionsSettings, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      prefix: "ALPHA",
      studentIdPrefix: "STU",
      includeAcademicYear: true,
      sequenceLength: 4,
      separator: "/",
      resetPolicy: "academic_year",
      minimumAgeYears: 10,
      requireGuardian: true,
    });
    await expect(
      owner.mutation(api.students.registerStudent, {
        ...studentArgs(tenant, {
          first: "Tiny",
          last: "Child",
          requestId: "too-young",
        }),
        dateOfBirth: Date.UTC(2024, 0, 1),
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });
  });

  it("denies unauthorized creation and cross-school writes", async () => {
    const alpha = await setup("Alpha");
    const beta = await addTenant(alpha.t, "Beta");
    const auditorId = await makeUser(alpha.t, "auditor@alpha.test", "Auditor");
    await addSchoolMembership(alpha.t, {
      userId: auditorId,
      organizationId: alpha.tenant.organizationId,
      schoolId: alpha.tenant.schoolId,
      roleKey: "auditor",
    });
    await expect(
      alpha.t
        .withIdentity({ subject: auditorId })
        .mutation(api.students.registerStudent, {
          ...studentArgs(alpha.tenant, {
            first: "Nope",
            last: "Nope",
            requestId: "auditor",
          }),
        }),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });

    await expect(
      beta.owner.mutation(
        api.students.registerStudent,
        studentArgs(alpha.tenant, {
          first: "Cross",
          last: "Tenant",
          requestId: "cross",
        }),
      ),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });
  });

  it("updates, archives and restores a student without changing identifiers", async () => {
    const { owner, tenant } = await setup();
    const created = await register(owner, tenant, "Aarav", "Sharma");

    await owner.mutation(api.students.updateStudent, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      studentId: created.studentId,
      firstName: "Aarav",
      lastName: "Sharma",
      city: "Pune",
      guardians: [guardian({ fullName: "Meera Sharma", phone: "+91 90000 00001" })],
    });
    let profile = await owner.query(api.students.student, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      studentId: created.studentId,
    });
    expect(profile.student.city).toBe("Pune");
    expect(profile.guardians[0].phone).toBe("+919000000001");
    expect(profile.student.admissionNumber).toBe(created.admissionNumber);

    await expect(
      owner.mutation(api.students.setStudentStatus, {
        organizationId: tenant.organizationId,
        schoolId: tenant.schoolId,
        studentId: created.studentId,
        status: "archived",
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    await owner.mutation(api.students.setStudentStatus, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      studentId: created.studentId,
      status: "archived",
      reason: "Family relocated",
    });
    await expect(
      owner.mutation(api.students.updateStudent, {
        organizationId: tenant.organizationId,
        schoolId: tenant.schoolId,
        studentId: created.studentId,
        firstName: "Changed",
        lastName: "Name",
      }),
    ).rejects.toMatchObject({ data: { code: "CONFLICT" } });

    await owner.mutation(api.students.setStudentStatus, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      studentId: created.studentId,
      status: "active",
    });
    profile = await owner.query(api.students.student, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      studentId: created.studentId,
    });
    expect(profile.student.status).toBe("active");
  });

  it("converts an approved application into a student only once", async () => {
    const { owner, tenant, yearId, classId, sectionId } = await setup();
    const app = await owner.mutation(
      api.admissions.createApplication,
      applicationArgs(tenant, yearId, classId),
    );
    for (const status of ["submitted", "under_review"]) {
      await owner.mutation(api.admissions.transitionApplication, {
        organizationId: tenant.organizationId,
        schoolId: tenant.schoolId,
        applicationId: app.applicationId,
        toStatus: status,
      });
    }
    await owner.mutation(api.admissions.transitionApplication, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      applicationId: app.applicationId,
      toStatus: "approved",
    });

    const created = await owner.mutation(api.students.registerStudent, {
      ...studentArgs(tenant, {
        first: "Isha",
        last: "Patel",
        requestId: "from-application",
      }),
      applicationId: app.applicationId,
      enrollment: {
        academicYearId: yearId,
        classId,
        sectionId,
      },
    });
    const detail = await owner.query(api.admissions.application, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      applicationId: app.applicationId,
    });
    expect(detail.application.status).toBe("converted");
    expect(detail.student?.id).toBe(created.studentId);
    expect(detail.events.some((row) => row.type === "converted")).toBe(true);

    await expect(
      owner.mutation(api.students.registerStudent, {
        ...studentArgs(tenant, {
          first: "Isha",
          last: "Patel",
          requestId: "from-application-2",
        }),
        applicationId: app.applicationId,
      }),
    ).rejects.toMatchObject({ data: { code: "CONFLICT" } });
  });
});

/* -------------------------------------------------------------------------- */
/* Enrollment                                                                  */
/* -------------------------------------------------------------------------- */

describe("academic enrollment", () => {
  it("enrolls a student and rejects a conflicting active placement", async () => {
    const { owner, tenant, yearId, classId, sectionId } = await setup();
    const student = await register(owner, tenant, "Aarav", "Sharma");
    const enrollment = await owner.mutation(api.enrollments.createEnrollment, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      studentId: student.studentId,
      academicYearId: yearId,
      classId,
      sectionId,
      enrollmentType: "new",
    });
    expect(enrollment.enrollmentId).toBeTruthy();

    await expect(
      owner.mutation(api.enrollments.createEnrollment, {
        organizationId: tenant.organizationId,
        schoolId: tenant.schoolId,
        studentId: student.studentId,
        academicYearId: yearId,
        classId,
        sectionId,
        enrollmentType: "new",
      }),
    ).rejects.toMatchObject({ data: { code: "CONFLICT" } });
  });

  it("rejects invalid school, year, class and section combinations", async () => {
    const alpha = await setup();
    const { owner, tenant, yearId, classId, sectionId } = alpha;
    const beta = await setupSchool(alpha.t, "Beta");
    const student = await register(owner, tenant, "Aarav", "Sharma");

    await expect(
      owner.mutation(api.enrollments.createEnrollment, {
        organizationId: tenant.organizationId,
        schoolId: tenant.schoolId,
        studentId: student.studentId,
        academicYearId: beta.yearId,
        classId,
        sectionId,
        enrollmentType: "new",
      }),
    ).rejects.toMatchObject({ data: { code: "NOT_FOUND" } });

    const otherClass = await owner.mutation(api.academics.createClass, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      academicYearId: yearId,
      branchId: null,
      name: "Grade 6",
      code: "G6",
      displayOrder: 6,
    });
    await expect(
      owner.mutation(api.enrollments.createEnrollment, {
        organizationId: tenant.organizationId,
        schoolId: tenant.schoolId,
        studentId: student.studentId,
        academicYearId: yearId,
        classId: otherClass.classId,
        sectionId,
        enrollmentType: "new",
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });
  });

  it("enforces capacity, including under simultaneous enrollment attempts", async () => {
    const { owner, tenant, yearId, classId, sectionId, otherSectionId } = await setup();
    const students = [];
    for (let index = 0; index < 5; index += 1) {
      students.push(
        await register(
          owner,
          tenant,
          `Student${String.fromCharCode(65 + index)}`,
          "Capacity",
          `capacity-${index}`,
        ),
      );
    }

    const attempts = await Promise.allSettled(
      students.map((student) =>
        owner.mutation(api.enrollments.createEnrollment, {
          organizationId: tenant.organizationId,
          schoolId: tenant.schoolId,
          studentId: student.studentId,
          academicYearId: yearId,
          classId,
          sectionId,
          enrollmentType: "new",
        }),
      ),
    );
    expect(attempts.filter((row) => row.status === "fulfilled")).toHaveLength(2);
    expect(attempts.filter((row) => row.status === "rejected")).toHaveLength(3);

    const list = await owner.query(api.enrollments.enrollments, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      academicYearId: yearId,
      sectionId,
    });
    expect(list.items.filter((row) => row.status === "active")).toHaveLength(2);

    const third = students[2];
    const openSection = await owner.mutation(api.enrollments.createEnrollment, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      studentId: third.studentId,
      academicYearId: yearId,
      classId,
      sectionId: otherSectionId,
      enrollmentType: "new",
    });
    expect(openSection.enrollmentId).toBeTruthy();
  });

  it("preserves history and blocks rewriting a completed enrollment", async () => {
    const { owner, tenant, yearId, classId, sectionId, otherSectionId } = await setup();
    const student = await register(owner, tenant, "Aarav", "Sharma");
    const enrollment = await owner.mutation(api.enrollments.createEnrollment, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      studentId: student.studentId,
      academicYearId: yearId,
      classId,
      sectionId,
      enrollmentType: "new",
    });

    await owner.mutation(api.enrollments.updateEnrollment, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      enrollmentId: enrollment.enrollmentId,
      classId,
      sectionId: otherSectionId,
      enrollmentDate: YEAR_START,
      enrollmentType: "transfer",
      note: "Corrected section allocation",
    });
    const afterMove = await owner.query(api.students.student, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      studentId: student.studentId,
    });
    expect(afterMove.enrollments[0].sectionName).toBe("B");

    await owner.mutation(api.enrollments.setEnrollmentStatus, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      enrollmentId: enrollment.enrollmentId,
      status: "completed",
      note: "Year completed",
    });
    await expect(
      owner.mutation(api.enrollments.updateEnrollment, {
        organizationId: tenant.organizationId,
        schoolId: tenant.schoolId,
        enrollmentId: enrollment.enrollmentId,
        classId,
        sectionId,
        enrollmentDate: YEAR_START,
        enrollmentType: "new",
      }),
    ).rejects.toMatchObject({ data: { code: "CONFLICT" } });

    const history = await owner.query(api.students.student, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      studentId: student.studentId,
    });
    expect(history.enrollments).toHaveLength(1);
    expect(history.enrollments[0].status).toBe("completed");
  });
});

/* -------------------------------------------------------------------------- */
/* Import and export                                                           */
/* -------------------------------------------------------------------------- */

describe("student import", () => {
  it("validates rows, reports errors and refuses to commit an invalid job", async () => {
    const { owner, tenant } = await setup();
    const validation = await owner.mutation(api.students.validateImport, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      mode: "create_students",
      rows: [
        importRow("Aarav", "Sharma"),
        importRow("Aarav", "Sharma"),
        importRow("Isha", "Patel", { dateOfBirth: "14/06/2016" }),
        importRow("Vivaan", "Rao"),
      ],
    });
    expect(validation.summary.total).toBe(4);
    expect(validation.summary.errors).toBe(2);
    const duplicateRow = validation.rows.find((row) => row.rowNumber === 2);
    expect(duplicateRow?.status).toBe("error");
    expect(duplicateRow?.message).toMatch(/duplicate/i);

    await expect(
      owner.mutation(api.students.commitImport, {
        organizationId: tenant.organizationId,
        schoolId: tenant.schoolId,
        jobId: validation.jobId,
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    const list = await owner.query(api.students.students, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
    });
    expect(list.total).toBe(0);
  });

  it("imports valid students exactly once and can enroll them", async () => {
    const { owner, tenant, yearId, classId, sectionId } = await setup();
    const validation = await owner.mutation(api.students.validateImport, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      mode: "create_and_enroll",
      academicYearId: yearId,
      classId,
      sectionId,
      rows: [importRow("Aarav", "Sharma"), importRow("Isha", "Patel")],
    });
    expect(validation.summary.errors).toBe(0);
    expect(validation.summary.ready).toBe(2);

    const result = await owner.mutation(api.students.commitImport, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      jobId: validation.jobId,
    });
    expect(result.summary.success).toBe(2);
    expect(result.alreadyCompleted).toBe(false);
    expect(result.rows.every((row) => row.status === "created")).toBe(true);
    expect(
      result.rows.every((row) =>
        /^[A-Z0-9]{1,6}\/2026\/\d{4}$/.test(row.admissionNumber ?? ""),
      ),
    ).toBe(true);
    expect(
      new Set(result.rows.map((row) => row.admissionNumber)).size,
    ).toBe(result.rows.length);

    const again = await owner.mutation(api.students.commitImport, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      jobId: validation.jobId,
    });
    expect(again.alreadyCompleted).toBe(true);

    const list = await owner.query(api.students.students, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
    });
    expect(list.total).toBe(2);
    expect(list.counts.unenrolled).toBe(0);

    const audit = await owner.query(api.school.auditLogs, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
    });
    expect(
      audit.items.some((row) => row.action === "student.import.completed"),
    ).toBe(true);
  });

  it("rejects oversized batches and imports with conflicting admission numbers", async () => {
    const { owner, tenant, yearId, classId, sectionId } = await setup();
    const rows = Array.from({ length: 101 }, (_, index) =>
      importRow(`Bulk${String.fromCharCode(65 + (index % 26))}`, `Row${index}`),
    );
    await expect(
      owner.mutation(api.students.validateImport, {
        organizationId: tenant.organizationId,
        schoolId: tenant.schoolId,
        mode: "create_students",
        rows,
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    const existing = await register(owner, tenant, "Taken", "Number");
    const conflict = await owner.mutation(api.students.validateImport, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      mode: "create_and_enroll",
      academicYearId: yearId,
      classId,
      sectionId,
      rows: [
        importRow("Aarav", "Sharma", {
          admissionNumber: existing.admissionNumber,
        }),
      ],
    });
    expect(conflict.summary.errors).toBe(1);
  });
});

describe("student export", () => {
  it("scopes exports, requires permission and omits guardians by default", async () => {
    const { t, owner, tenant } = await setup();
    const created = await register(owner, tenant, "Aarav", "Sharma");

    const basic = await owner.query(api.students.studentExport, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
    });
    expect(basic.rows).toHaveLength(1);
    expect(basic.rows[0].admissionNumber).toBe(created.admissionNumber);
    expect(basic.rows[0].primaryGuardian).toBe("");
    expect(basic.rows[0].guardianPhone).toBe("");

    const withGuardians = await owner.query(api.students.studentExport, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      includeGuardians: true,
    });
    expect(withGuardians.rows[0].primaryGuardian).toBe("Meera Sharma");
    expect(withGuardians.rows[0].guardianPhone).toBe("+919876543210");

    const teacherId = await makeUser(t, "teacher-export@alpha.test", "Teacher");
    await addSchoolMembership(t, {
      userId: teacherId,
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      roleKey: "teacher",
    });
    await expect(
      t.withIdentity({ subject: teacherId }).query(api.students.studentExport, {
        organizationId: tenant.organizationId,
        schoolId: tenant.schoolId,
      }),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });

    const beta = await addTenant(t, "Beta");
    await expect(
      beta.owner.query(api.students.studentExport, {
        organizationId: tenant.organizationId,
        schoolId: tenant.schoolId,
      }),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });

    await owner.mutation(api.students.recordExport, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      rowCount: basic.rows.length,
      includeGuardians: false,
      filters: "{}",
    });
    const audit = await owner.query(api.school.auditLogs, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
    });
    expect(audit.items.some((row) => row.action === "student.exported")).toBe(
      true,
    );
  });
});

describe("CSV safety", () => {
  it("neutralizes spreadsheet formulas in exported cells", () => {
    expect(csvCell("=HYPERLINK(\"http://evil\")")).toBe(
      "\"'=HYPERLINK(\"\"http://evil\"\")\"",
    );
    // The leading apostrophe neutralizes the formula and the comma still forces
    // the field to be quoted, so the cell stays a single CSV field.
    expect(csvCell("+SUM(1,2)")).toBe("\"'+SUM(1,2)\"");
    expect(csvCell("-2")).toBe("'-2");
    expect(csvCell("@cmd")).toBe("'@cmd");
    expect(csvCell("safe")).toBe("safe");
    const csv = toCsv(["name"], [{ name: "=1+1" }]);
    expect(csv).toContain("'=1+1");
  });

  it("parses quoted CSV and rejects malformed headers", () => {
    const parsed = parseStudentCsv(
      'first_name,last_name,date_of_birth,guardian_name,guardian_relationship,guardian_phone,middle_name,preferred_name,gender,primary_language,guardian_email,address_line1,city,state,postal_code,admission_number\n"Aarav, Jr",Sharma,2016-06-14,Meera Sharma,Mother,+91 98765 43210,,,,,,Pune,,,,',
    );
    expect(parsed.errors).toEqual([]);
    expect(parsed.rows[0].firstName).toBe("Aarav, Jr");
    expect(parsed.rows[0].lastName).toBe("Sharma");

    const malformed = parseStudentCsv("first_name,last_name\nAarav,Sharma");
    expect(malformed.errors[0]).toMatch(/Missing required columns/);
  });
});
