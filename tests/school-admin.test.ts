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

const DAY = 24 * 60 * 60 * 1000;
const YEAR_START = Date.UTC(2026, 3, 1);
const YEAR_END = Date.UTC(2027, 2, 31);
const NEXT_START = Date.UTC(2027, 3, 1);
const NEXT_END = Date.UTC(2028, 2, 31);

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

function profileArgs(
  organizationId: Id<"organizations">,
  schoolId: Id<"schools">,
  overrides: Record<string, string> = {},
) {
  return {
    organizationId,
    schoolId,
    name: "Alpha Public School",
    displayName: "Alpha",
    code: "ALPHA-01",
    schoolType: "K-12",
    board: "CBSE",
    addressLine1: "12 School Road",
    addressLine2: "",
    city: "Pune",
    state: "Maharashtra",
    postalCode: "411001",
    country: "India",
    email: "office@alpha.test",
    phone: "+91 98765 43210",
    website: "https://alpha.test",
    timezone: "Asia/Kolkata",
    defaultLanguage: "English",
    adminContactName: "Alpha Owner",
    adminContactEmail: "owner@alpha.test",
    adminContactPhone: "+91 98765 43210",
    ...overrides,
  };
}

async function yearContext(t: Tester, label = "Alpha") {
  const ownerId = await makeUser(t, `owner-${label.toLowerCase()}@test.local`);
  const tenant = await provision(t, ownerId, label);
  const owner = t.withIdentity({ subject: ownerId });
  return { ownerId, owner, tenant };
}

async function createYear(
  owner: ReturnType<Tester["withIdentity"]>,
  organizationId: Id<"organizations">,
  schoolId: Id<"schools">,
  name: string,
  startDate: number,
  endDate: number,
) {
  return await owner.mutation(api.academics.createAcademicYear, {
    organizationId,
    schoolId,
    name,
    startDate,
    endDate,
  });
}

async function activateYear(
  owner: ReturnType<Tester["withIdentity"]>,
  organizationId: Id<"organizations">,
  schoolId: Id<"schools">,
  academicYearId: Id<"academicYears">,
  confirm?: boolean,
) {
  return await owner.mutation(api.academics.activateAcademicYear, {
    organizationId,
    schoolId,
    academicYearId,
    ...(confirm ? { confirm } : {}),
  });
}

describe("school profile", () => {
  it("lets an authorized owner update permitted fields and audits the change", async () => {
    const t = convexTest(schema, modules);
    const ownerId = await makeUser(t, "owner@alpha.test", "Alpha Owner");
    const tenant = await provision(t, ownerId, "Alpha");
    const owner = t.withIdentity({ subject: ownerId });

    const before = await owner.query(api.school.profile, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
    });
    expect(before.canEdit).toBe(true);
    expect(before.school.code).toBe("");

    const result = await owner.mutation(
      api.school.updateProfile,
      profileArgs(tenant.organizationId, tenant.schoolId),
    );
    expect(result.changed).toContain("city");

    const after = await owner.query(api.school.profile, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
    });
    expect(after.school.name).toBe("Alpha Public School");
    expect(after.school.code).toBe("ALPHA-01");
    expect(after.school.city).toBe("Pune");
    expect(after.profile.complete).toBe(true);
    expect(after.organization.name).toBe("Alpha Education Trust");

    const audit = await owner.query(api.school.auditLogs, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
    });
    expect(
      audit.items.some((item) => item.action === "school.profile.updated"),
    ).toBe(true);
  });

  it("rejects invalid fields, duplicate codes and unauthorized editors", async () => {
    const t = convexTest(schema, modules);
    const ownerId = await makeUser(t, "owner@alpha.test");
    const teacherId = await makeUser(t, "teacher@alpha.test", "A Teacher");
    const tenant = await provision(t, ownerId, "Alpha");
    const owner = t.withIdentity({ subject: ownerId });
    await addSchoolMembership(t, {
      userId: teacherId,
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      roleKey: "teacher",
    });

    await expect(
      owner.mutation(
        api.school.updateProfile,
        profileArgs(tenant.organizationId, tenant.schoolId, {
          email: "not-an-email",
        }),
      ),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    await expect(
      owner.mutation(
        api.school.updateProfile,
        profileArgs(tenant.organizationId, tenant.schoolId, {
          timezone: "Mars/Olympus",
        }),
      ),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    const teacher = t.withIdentity({ subject: teacherId });
    await expect(
      teacher.mutation(
        api.school.updateProfile,
        profileArgs(tenant.organizationId, tenant.schoolId, {
          name: "Hijacked School",
        }),
      ),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });

    const teacherView = await teacher.query(api.school.profile, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
    });
    expect(teacherView.canEdit).toBe(false);
  });

  it("keeps ownership and platform-controlled status untouched by profile edits", async () => {
    const t = convexTest(schema, modules);
    const ownerId = await makeUser(t, "owner@alpha.test");
    const tenant = await provision(t, ownerId, "Alpha");
    const owner = t.withIdentity({ subject: ownerId });

    await owner.mutation(
      api.school.updateProfile,
      profileArgs(tenant.organizationId, tenant.schoolId),
    );

    const stored = await t.run(async (ctx) => ctx.db.get(tenant.schoolId));
    expect(stored?.status).toBe("active");
    expect(stored?.organizationId).toBe(tenant.organizationId);
    expect(stored?.name).toBe("Alpha Public School");
  });
});

describe("tenant isolation for school configuration", () => {
  it("denies another tenant's profile, branches, settings and audit records", async () => {
    const t = convexTest(schema, modules);
    const ownerAId = await makeUser(t, "owner@alpha.test");
    const ownerBId = await makeUser(t, "owner@beta.test");
    const tenantA = await provision(t, ownerAId, "Alpha");
    const tenantB = await provision(t, ownerBId, "Beta");
    const asA = t.withIdentity({ subject: ownerAId });

    await expect(
      asA.query(api.school.profile, {
        organizationId: tenantB.organizationId,
        schoolId: tenantB.schoolId,
      }),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });

    await expect(
      asA.query(api.school.settings, {
        organizationId: tenantB.organizationId,
        schoolId: tenantB.schoolId,
      }),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });

    await expect(
      asA.query(api.school.branches, {
        organizationId: tenantB.organizationId,
        schoolId: tenantB.schoolId,
      }),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });

    await expect(
      asA.query(api.school.auditLogs, {
        organizationId: tenantB.organizationId,
        schoolId: tenantB.schoolId,
      }),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });

    // Own tenant still resolves.
    const own = await asA.query(api.school.profile, {
      organizationId: tenantA.organizationId,
      schoolId: tenantA.schoolId,
    });
    expect(own.organization.name).toBe("Alpha Education Trust");
  });

  it("does not accept a school id from another organization, even with a valid membership", async () => {
    const t = convexTest(schema, modules);
    const ownerAId = await makeUser(t, "owner@alpha.test");
    const ownerBId = await makeUser(t, "owner@beta.test");
    const tenantA = await provision(t, ownerAId, "Alpha");
    const tenantB = await provision(t, ownerBId, "Beta");
    const asA = t.withIdentity({ subject: ownerAId });

    await expect(
      asA.query(api.school.profile, {
        organizationId: tenantA.organizationId,
        schoolId: tenantB.schoolId,
      }),
    ).rejects.toMatchObject({ data: { code: "NOT_FOUND" } });

    await expect(
      asA.mutation(api.school.createBranch, {
        organizationId: tenantA.organizationId,
        schoolId: tenantB.schoolId,
        name: "Sneaky Campus",
        code: "SNEAK",
        addressLine1: "",
        city: "",
        state: "",
        postalCode: "",
        country: "",
        phone: "",
        email: "",
      }),
    ).rejects.toMatchObject({ data: { code: "NOT_FOUND" } });
  });

  it("requires authentication for every school query", async () => {
    const t = convexTest(schema, modules);
    const ownerId = await makeUser(t, "owner@alpha.test");
    const tenant = await provision(t, ownerId, "Alpha");

    await expect(
      t.query(api.school.overview, {
        organizationId: tenant.organizationId,
        schoolId: tenant.schoolId,
      }),
    ).rejects.toMatchObject({ data: { code: "UNAUTHENTICATED" } });
    await expect(
      t.query(api.school.auditLogs, {
        organizationId: tenant.organizationId,
        schoolId: tenant.schoolId,
      }),
    ).rejects.toMatchObject({ data: { code: "UNAUTHENTICATED" } });
  });
});

describe("branches", () => {
  it("creates, edits and deactivates a branch without deleting it", async () => {
    const t = convexTest(schema, modules);
    const ownerId = await makeUser(t, "owner@alpha.test");
    const tenant = await provision(t, ownerId, "Alpha");
    const owner = t.withIdentity({ subject: ownerId });

    const created = await owner.mutation(api.school.createBranch, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      name: "North Campus",
      code: "NORTH",
      addressLine1: "5 North Road",
      city: "Pune",
      state: "Maharashtra",
      postalCode: "411002",
      country: "India",
      phone: "",
      email: "north@alpha.test",
    });

    await expect(
      owner.mutation(api.school.createBranch, {
        organizationId: tenant.organizationId,
        schoolId: tenant.schoolId,
        name: "Duplicate",
        code: "north",
        addressLine1: "",
        city: "",
        state: "",
        postalCode: "",
        country: "",
        phone: "",
        email: "",
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    await owner.mutation(api.school.setBranchStatus, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      branchId: created.branchId,
      status: "suspended",
      reason: "Campus renovation",
    });

    const detail = await owner.query(api.school.branch, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      branchId: created.branchId,
    });
    expect(detail.branch.status).toBe("suspended");
    expect(detail.branch.name).toBe("North Campus");

    const audit = await owner.query(api.school.auditLogs, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      search: "branch",
    });
    expect(audit.items.some((item) => item.action === "branch.created")).toBe(
      true,
    );
    expect(audit.items.some((item) => item.action === "branch.suspended")).toBe(
      true,
    );
  });
});

describe("academic years and terms", () => {
  it("rejects invalid ranges and overlapping years", async () => {
    const t = convexTest(schema, modules);
    const { owner, tenant } = await yearContext(t);

    await expect(
      createYear(
        owner,
        tenant.organizationId,
        tenant.schoolId,
        "2026–2027",
        YEAR_END,
        YEAR_START,
      ),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    await createYear(
      owner,
      tenant.organizationId,
      tenant.schoolId,
      "2026–2027",
      YEAR_START,
      YEAR_END,
    );

    await expect(
      createYear(
        owner,
        tenant.organizationId,
        tenant.schoolId,
        "2026–2027 duplicate",
        YEAR_START,
        YEAR_END,
      ),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });
  });

  it("keeps one active year, requires confirmation to switch and preserves historical classes", async () => {
    const t = convexTest(schema, modules);
    const { owner, tenant } = await yearContext(t);

    const first = await createYear(
      owner,
      tenant.organizationId,
      tenant.schoolId,
      "2026–2027",
      YEAR_START,
      YEAR_END,
    );
    await activateYear(
      owner,
      tenant.organizationId,
      tenant.schoolId,
      first.academicYearId,
    );

    const classInFirst = await owner.mutation(api.academics.createClass, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      academicYearId: first.academicYearId,
      branchId: null,
      name: "Class 6",
      code: "C6",
      displayOrder: 6,
    });

    const second = await createYear(
      owner,
      tenant.organizationId,
      tenant.schoolId,
      "2027–2028",
      NEXT_START,
      NEXT_END,
    );

    await expect(
      activateYear(
        owner,
        tenant.organizationId,
        tenant.schoolId,
        second.academicYearId,
      ),
    ).rejects.toMatchObject({ data: { code: "CONFIRM_REQUIRED" } });

    await activateYear(
      owner,
      tenant.organizationId,
      tenant.schoolId,
      second.academicYearId,
      true,
    );

    const years = await owner.query(api.academics.academicYears, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
    });
    const firstRow = years.years.find(
      (year) => year.id === first.academicYearId,
    );
    const secondRow = years.years.find(
      (year) => year.id === second.academicYearId,
    );
    expect(firstRow?.status).toBe("closed");
    expect(firstRow?.isActive).toBe(false);
    expect(secondRow?.status).toBe("active");
    expect(secondRow?.isActive).toBe(true);

    // History is preserved, not moved or deleted.
    const historical = await owner.query(api.academics.classDetail, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      classId: classInFirst.classId,
    });
    expect(historical.class.name).toBe("Class 6");
    expect(historical.class.yearName).toBe("2026–2027");

    // New configuration in a closed year is refused.
    await expect(
      owner.mutation(api.academics.createClass, {
        organizationId: tenant.organizationId,
        schoolId: tenant.schoolId,
        academicYearId: first.academicYearId,
        branchId: null,
        name: "Class 7",
        code: "C7",
        displayOrder: 7,
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });
  });

  it("validates term boundaries and overlapping terms, and keeps one active term", async () => {
    const t = convexTest(schema, modules);
    const { owner, tenant } = await yearContext(t);
    const year = await createYear(
      owner,
      tenant.organizationId,
      tenant.schoolId,
      "2026–2027",
      YEAR_START,
      YEAR_END,
    );
    await activateYear(
      owner,
      tenant.organizationId,
      tenant.schoolId,
      year.academicYearId,
    );

    await expect(
      owner.mutation(api.academics.createTerm, {
        organizationId: tenant.organizationId,
        schoolId: tenant.schoolId,
        academicYearId: year.academicYearId,
        name: "Term 1",
        startDate: YEAR_START - DAY,
        endDate: YEAR_START + 60 * DAY,
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    const termOne = await owner.mutation(api.academics.createTerm, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      academicYearId: year.academicYearId,
      name: "Term 1",
      startDate: YEAR_START,
      endDate: YEAR_START + 90 * DAY,
    });

    await expect(
      owner.mutation(api.academics.createTerm, {
        organizationId: tenant.organizationId,
        schoolId: tenant.schoolId,
        academicYearId: year.academicYearId,
        name: "Overlapping",
        startDate: YEAR_START + 30 * DAY,
        endDate: YEAR_START + 120 * DAY,
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    const termTwo = await owner.mutation(api.academics.createTerm, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      academicYearId: year.academicYearId,
      name: "Term 2",
      startDate: YEAR_START + 120 * DAY,
      endDate: YEAR_START + 200 * DAY,
    });

    await owner.mutation(api.academics.setTermStatus, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      termId: termOne.termId,
      status: "active",
    });
    await owner.mutation(api.academics.setTermStatus, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      termId: termTwo.termId,
      status: "active",
    });

    const years = await owner.query(api.academics.academicYears, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
    });
    const terms = years.years.find((row) => row.id === year.academicYearId)?.terms;
    expect(terms?.filter((term) => term.status === "active")).toHaveLength(1);
    expect(
      terms?.find((term) => term.id === termOne.termId)?.status,
    ).toBe("completed");
  });
});

describe("classes, sections and subjects", () => {
  it("enforces uniqueness within the right scope and soft-deactivates classes", async () => {
    const t = convexTest(schema, modules);
    const { owner, tenant } = await yearContext(t);
    const year = await createYear(
      owner,
      tenant.organizationId,
      tenant.schoolId,
      "2026–2027",
      YEAR_START,
      YEAR_END,
    );
    await activateYear(
      owner,
      tenant.organizationId,
      tenant.schoolId,
      year.academicYearId,
    );

    const first = await owner.mutation(api.academics.createClass, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      academicYearId: year.academicYearId,
      branchId: null,
      name: "Class 6",
      code: "C6",
      displayOrder: 6,
    });

    await expect(
      owner.mutation(api.academics.createClass, {
        organizationId: tenant.organizationId,
        schoolId: tenant.schoolId,
        academicYearId: year.academicYearId,
        branchId: null,
        name: "Class 6 duplicate",
        code: "C6",
        displayOrder: 7,
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    const section = await owner.mutation(api.academics.createSection, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      classId: first.classId,
      name: "A",
      capacity: 30,
      classTeacherMembershipId: null,
    });

    await expect(
      owner.mutation(api.academics.createSection, {
        organizationId: tenant.organizationId,
        schoolId: tenant.schoolId,
        classId: first.classId,
        name: "a",
        capacity: 30,
        classTeacherMembershipId: null,
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    await expect(
      owner.mutation(api.academics.updateSection, {
        organizationId: tenant.organizationId,
        schoolId: tenant.schoolId,
        sectionId: section.sectionId,
        name: "A",
        capacity: 0,
        classTeacherMembershipId: null,
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    await owner.mutation(api.academics.setClassStatus, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      classId: first.classId,
      status: "inactive",
    });

    const detail = await owner.query(api.academics.classDetail, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      classId: first.classId,
    });
    expect(detail.class.status).toBe("inactive");
    expect(detail.sections).toHaveLength(1);
  });

  it("refuses subject mappings to another school's classes", async () => {
    const t = convexTest(schema, modules);
    const ownerAId = await makeUser(t, "owner@alpha.test");
    const ownerBId = await makeUser(t, "owner@beta.test");
    const tenantA = await provision(t, ownerAId, "Alpha");
    const tenantB = await provision(t, ownerBId, "Beta");
    const asA = t.withIdentity({ subject: ownerAId });
    const asB = t.withIdentity({ subject: ownerBId });

    const yearA = await createYear(
      asA,
      tenantA.organizationId,
      tenantA.schoolId,
      "2026–2027",
      YEAR_START,
      YEAR_END,
    );
    const yearB = await createYear(
      asB,
      tenantB.organizationId,
      tenantB.schoolId,
      "2026–2027",
      YEAR_START,
      YEAR_END,
    );
    const classB = await asB.mutation(api.academics.createClass, {
      organizationId: tenantB.organizationId,
      schoolId: tenantB.schoolId,
      academicYearId: yearB.academicYearId,
      branchId: null,
      name: "Class 6",
      code: "C6",
      displayOrder: 6,
    });

    await expect(
      asA.mutation(api.academics.createSubject, {
        organizationId: tenantA.organizationId,
        schoolId: tenantA.schoolId,
        name: "Mathematics",
        code: "MATH",
        description: "",
        curriculum: "",
        classIds: [classB.classId],
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    const subject = await asA.mutation(api.academics.createSubject, {
      organizationId: tenantA.organizationId,
      schoolId: tenantA.schoolId,
      name: "Mathematics",
      code: "MATH",
      description: "Core subject",
      curriculum: "CBSE",
      classIds: [],
    });
    expect(subject.subjectId).toBeTruthy();

    await expect(
      asA.mutation(api.academics.createSubject, {
        organizationId: tenantA.organizationId,
        schoolId: tenantA.schoolId,
        name: "Duplicate",
        code: "math",
        description: "",
        curriculum: "",
        classIds: [],
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    await asA.mutation(api.academics.setSubjectStatus, {
      organizationId: tenantA.organizationId,
      schoolId: tenantA.schoolId,
      subjectId: subject.subjectId,
      status: "inactive",
    });
    const list = await asA.query(api.academics.subjects, {
      organizationId: tenantA.organizationId,
      schoolId: tenantA.schoolId,
    });
    expect(list.items).toHaveLength(1);
    expect(list.items[0].status).toBe("inactive");
    expect(yearA.academicYearId).toBeTruthy();
  });
});

describe("staff, roles and settings", () => {
  it("requires invite permission and blocks platform role grants from a school", async () => {
    const t = convexTest(schema, modules);
    const ownerId = await makeUser(t, "owner@alpha.test");
    const teacherId = await makeUser(t, "teacher@alpha.test", "A Teacher");
    const tenant = await provision(t, ownerId, "Alpha");
    await addSchoolMembership(t, {
      userId: teacherId,
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      roleKey: "teacher",
    });

    const teacher = t.withIdentity({ subject: teacherId });
    await expect(
      teacher.action(api.invitationActions.createInvitation, {
        organizationId: tenant.organizationId,
        schoolId: tenant.schoolId,
        email: "new@alpha.test",
        roleKeys: ["teacher"],
      }),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });

    const owner = t.withIdentity({ subject: ownerId });
    await expect(
      owner.action(api.invitationActions.createInvitation, {
        organizationId: tenant.organizationId,
        schoolId: tenant.schoolId,
        email: "sneaky@alpha.test",
        roleKeys: ["super_admin"],
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    const memberships = await t.run(async (ctx) =>
      ctx.db
        .query("memberships")
        .withIndex("by_school", (q) => q.eq("schoolId", tenant.schoolId))
        .collect(),
    );
    const teacherMembership = memberships.find(
      (membership) => membership.userId === teacherId,
    );
    expect(teacherMembership).toBeTruthy();

    await expect(
      owner.mutation(api.members.assignRoles, {
        membershipId: teacherMembership!._id,
        roleKeys: ["super_admin"],
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });
  });

  it("suspends a membership, removes access and records the change", async () => {
    const t = convexTest(schema, modules);
    const ownerId = await makeUser(t, "owner@alpha.test");
    const adminId = await makeUser(t, "admin@alpha.test", "An Admin");
    const tenant = await provision(t, ownerId, "Alpha");
    const membershipId = await addSchoolMembership(t, {
      userId: adminId,
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      roleKey: "school_admin",
    });

    const owner = t.withIdentity({ subject: ownerId });
    const before = await owner.query(api.school.staff, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
    });
    expect(before.canInvite).toBe(true);
    expect(before.canAssignRoles).toBe(true);
    expect(
      before.members.some((member) => member.membershipId === membershipId),
    ).toBe(true);

    await owner.mutation(api.members.assignRoles, {
      membershipId,
      roleKeys: ["principal"],
    });
    await owner.mutation(api.members.setMembershipStatus, {
      membershipId,
      status: "suspended",
    });

    const admin = t.withIdentity({ subject: adminId });
    await expect(
      admin.query(api.school.settings, {
        organizationId: tenant.organizationId,
        schoolId: tenant.schoolId,
      }),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });

    const audit = await owner.query(api.school.auditLogs, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      search: "membership",
    });
    expect(
      audit.items.some(
        (item) => item.action === "membership.roles.updated",
      ),
    ).toBe(true);
    expect(
      audit.items.some((item) => item.action === "membership.suspended"),
    ).toBe(true);
  });

  it("validates and audits school settings, and denies unauthorized writers", async () => {
    const t = convexTest(schema, modules);
    const ownerId = await makeUser(t, "owner@alpha.test");
    const teacherId = await makeUser(t, "teacher@alpha.test");
    const tenant = await provision(t, ownerId, "Alpha");
    await addSchoolMembership(t, {
      userId: teacherId,
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      roleKey: "teacher",
    });

    const owner = t.withIdentity({ subject: ownerId });
    const payload = {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      defaultLocale: "en-IN",
      timezone: "Asia/Kolkata",
      termStructure: "semesters",
      gradeNaming: "Grade",
      sectionNaming: "Section",
      subjectNotes: "Science subjects share a lab.",
      communicationLanguage: "English",
      notifyInvitations: true,
      notifyCalendar: true,
    };

    await expect(
      owner.mutation(api.school.updateSettings, {
        ...payload,
        timezone: "Not/AZone",
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    const teacher = t.withIdentity({ subject: teacherId });
    await expect(
      teacher.mutation(api.school.updateSettings, payload),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });

    await owner.mutation(api.school.updateSettings, payload);
    const settings = await owner.query(api.school.settings, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
    });
    expect(settings.configured).toBe(true);
    expect(settings.settings.termStructure).toBe("semesters");
    expect(settings.settings.notifyCalendar).toBe(true);
    expect(settings.canManage).toBe(true);
    expect(settings.summary.activeMembers).toBeGreaterThanOrEqual(2);

    const audit = await owner.query(api.school.auditLogs, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      search: "settings",
    });
    expect(
      audit.items.some((item) => item.action === "school.settings.updated"),
    ).toBe(true);
  });

  it("keeps another school's activity out of the audit view", async () => {
    const t = convexTest(schema, modules);
    const ownerAId = await makeUser(t, "owner@alpha.test");
    const ownerBId = await makeUser(t, "owner@beta.test");
    const tenantA = await provision(t, ownerAId, "Alpha");
    const tenantB = await provision(t, ownerBId, "Beta");
    const asA = t.withIdentity({ subject: ownerAId });
    const asB = t.withIdentity({ subject: ownerBId });

    await asA.mutation(
      api.school.updateProfile,
      profileArgs(tenantA.organizationId, tenantA.schoolId),
    );
    await asB.mutation(
      api.school.updateProfile,
      profileArgs(tenantB.organizationId, tenantB.schoolId, {
        name: "Beta Public School",
        code: "BETA-01",
      }),
    );

    const auditA = await asA.query(api.school.auditLogs, {
      organizationId: tenantA.organizationId,
      schoolId: tenantA.schoolId,
    });
    expect(auditA.items.length).toBeGreaterThan(0);
    expect(
      auditA.items.some((item) =>
        String(item.metadata?.changedFields ?? "").includes("BETA"),
      ),
    ).toBe(false);
    expect(
      auditA.items.some(
        (item) => item.resourceId === tenantB.organizationId,
      ),
    ).toBe(false);
    expect(
      auditA.items.some(
        (item) =>
          item.resourceId === tenantA.organizationId &&
          item.action === "organization.created",
      ),
    ).toBe(true);
  });
});
