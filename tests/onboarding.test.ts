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

async function makeUser(t: Tester, email: string, name: string) {
  return await t.run(async (ctx) =>
    ctx.db.insert("users", {
      name,
      email,
      status: "active",
      emailVerificationTime: Date.now(),
      createdAt: Date.now(),
    }),
  );
}

async function addPlatformOwner(t: Tester, userId: Id<"users">) {
  await t.run(async (ctx) => {
    const now = Date.now();
    const membershipId = await ctx.db.insert("memberships", {
      userId,
      scope: "platform",
      status: "active",
      createdAt: now,
      updatedAt: now,
    });
    const roleId = await ctx.db.insert("roles", {
      key: "super_admin",
      name: "Super Administrator",
      scope: "platform",
      description: "Full platform authority.",
      rank: 100,
      isSystem: true,
      createdAt: now,
    });
    await ctx.db.insert("membershipRoles", {
      membershipId,
      roleId,
      roleKey: "super_admin",
      assignedAt: now,
    });
  });
}

function tokenFromPath(path: string): string {
  const token = new URL(path, "https://pilot.test").searchParams.get("token");
  if (!token) throw new Error("invitation token missing");
  return token;
}

describe("pilot onboarding journey", () => {
  it("provisions a school end to end through public APIs", async () => {
    const t = convexTest(schema, modules);

    /* 1. Platform owner creates the tenant and first school. */
    const ownerId = await makeUser(t, "owner@platform.test", "Platform Owner");
    await addPlatformOwner(t, ownerId);
    const platform = t.withIdentity({ subject: ownerId });

    const { organizationId, schoolId } = await platform.mutation(
      api.platform.createOrganization,
      {
        organizationName: "Pilot Public Trust",
        schoolName: "Pilot Public School",
        branchName: "Main Campus",
      },
    );
    expect(organizationId).toBeTruthy();
    expect(schoolId).toBeTruthy();

    /* 2. The platform owner invites the tenant's first owner, who accepts. */
    const invitation = await platform.action(
      api.invitationActions.createFirstOwnerInvitation,
      {
        organizationId,
        email: "principal@pilot.test",
      },
    );
    expect(invitation.emailed).toBe(false);

    const adminId = await makeUser(t, "principal@pilot.test", "Pilot Principal");
    const admin = t.withIdentity({ subject: adminId });
    await admin.mutation(api.invitations.acceptInvitation, {
      token: tokenFromPath(invitation.acceptPath),
    });

    const workspace = await admin.query(api.tenancy.resolveWorkspace, {
      organizationId,
      schoolId,
    });
    expect(workspace.roleKeys).toContain("school_owner");

    /* 3. Academic year, class, section and subject. */
    const now = Date.now();
    const year = await admin.mutation(api.academics.createAcademicYear, {
      organizationId,
      schoolId,
      name: "2026-27",
      startDate: now,
      endDate: now + 365 * DAY,
    });
    await admin.mutation(api.academics.activateAcademicYear, {
      organizationId,
      schoolId,
      academicYearId: year.academicYearId,
    });
    const createdClass = await admin.mutation(api.academics.createClass, {
      organizationId,
      schoolId,
      academicYearId: year.academicYearId,
      branchId: null,
      name: "Grade 6",
      code: "G6",
      displayOrder: 6,
    });
    const section = await admin.mutation(api.academics.createSection, {
      organizationId,
      schoolId,
      classId: createdClass.classId,
      name: "A",
      capacity: 40,
      classTeacherMembershipId: null,
    });
    const subject = await admin.mutation(api.academics.createSubject, {
      organizationId,
      schoolId,
      name: "Mathematics",
      code: "MATH",
      description: "Pilot synthetic subject",
      curriculum: "Pilot",
      classIds: [createdClass.classId],
    });
    expect(section.sectionId).toBeTruthy();
    expect(subject.subjectId).toBeTruthy();

    /* 4. A student is admitted with a guardian and an enrollment. */
    const student = await admin.mutation(api.students.registerStudent, {
      organizationId,
      schoolId,
      firstName: "Pilot",
      lastName: "Student",
      branchId: null,
      guardians: [
        {
          fullName: "Pilot Guardian",
          relationship: "Mother",
          phone: "+91 90000 00001",
          email: "guardian@pilot.test",
          isPrimary: true,
          isEmergency: true,
          isAuthorizedPickup: true,
        },
      ],
      enrollment: {
        academicYearId: year.academicYearId,
        classId: createdClass.classId,
        sectionId: section.sectionId,
        enrollmentDate: now,
        enrollmentType: "new",
      },
    });
    expect(student.admissionNumber).toBeTruthy();
    expect(student.enrollmentId).toBeTruthy();

    /* 5. Parent link invitation and acceptance. */
    const guardians = await t.run(async (ctx) =>
      ctx.db
        .query("studentGuardians")
        .withIndex("by_student", (q) => q.eq("studentId", student.studentId))
        .collect(),
    );
    expect(guardians).toHaveLength(1);
    const linkInvite = await admin.action(api.portalActions.createLinkInvitation, {
      organizationId,
      schoolId,
      kind: "guardian",
      studentId: student.studentId,
      guardianId: guardians[0]._id,
      email: "guardian@pilot.test",
    });
    const parentId = await makeUser(
      t,
      "guardian@pilot.test",
      "Pilot Guardian",
    );
    const parent = t.withIdentity({ subject: parentId });
    const acceptPath = (linkInvite as { acceptPath?: string }).acceptPath;
    expect(acceptPath).toBeTruthy();
    await parent.mutation(api.portals.acceptLinkInvitation, {
      token: tokenFromPath(acceptPath!),
    });

    const overview = await parent.query(api.portals.parentOverview, {
      organizationId,
      schoolId,
    });
    expect(overview.children).toHaveLength(1);
    expect(overview.children[0].studentId).toBe(student.studentId);

    /* 6. SaaS plan and trial assignment. */
    const plan = await platform.mutation(api.billing.createPlan, {
      code: "pilot",
      name: "Pilot",
      billingInterval: "monthly",
      priceMinor: 500000,
      currency: "INR",
      trialDays: 14,
      entitlements: {
        maxActiveStudents: 200,
        maxActiveStaff: 25,
        maxBranches: 2,
        library: true,
        transport: false,
        examinations: true,
        hrPayroll: false,
        exports: true,
        advancedReports: false,
      },
    });
    const assigned = await platform.mutation(api.billing.assignPlan, {
      organizationId,
      planId: plan.planId,
      startTrial: true,
    });
    expect(assigned.status).toBe("trial");

    const subscription = await admin.query(api.billing.mySubscription, {
      organizationId,
    });
    // Billing normalises plan codes to uppercase.
    expect(subscription.plan?.code).toBe("PILOT");
    expect(subscription.state).toBe("trialing");
    expect(subscription.accessGranted).toBe(true);
    // No payment provider is integrated; the workflow is manual by design.
    expect(subscription.paymentProvider).toBe("manual");
  });

  it("shows the timetable setup gap after complete in-app onboarding", async () => {
    const t = convexTest(schema, modules);
    const ownerId = await makeUser(t, "owner@platform.test", "Platform Owner");
    await addPlatformOwner(t, ownerId);
    const platform = t.withIdentity({ subject: ownerId });
    const { organizationId, schoolId } = await platform.mutation(
      api.platform.createOrganization,
      {
        organizationName: "Gap Trust",
        schoolName: "Gap School",
      },
    );

    const invitation = await platform.action(
      api.invitationActions.createFirstOwnerInvitation,
      { organizationId, email: "owner@gap.test" },
    );
    const ownerUserId = await makeUser(t, "owner@gap.test", "Gap Owner");
    const tenantOwner = t.withIdentity({ subject: ownerUserId });
    await tenantOwner.mutation(api.invitations.acceptInvitation, {
      token: tokenFromPath(invitation.acceptPath),
    });

    const config = await tenantOwner.query(api.timetable.timetableConfig, {
      organizationId,
      schoolId,
    });

    // Real evidence for RELEASE10_BLOCKERS: after a normal onboarding there is
    // no period structure, room or resource, and no exported mutation exists to
    // create them. Timetabling therefore requires operator database seeding.
    expect(config.periodStructures).toHaveLength(0);
    expect(config.rooms).toHaveLength(0);
    expect(config.resources).toHaveLength(0);
  });
});
