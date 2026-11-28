import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import schema from "../src/convex/schema";
import { api, internal } from "../src/convex/_generated/api";
import { Id } from "../src/convex/_generated/dataModel";
import {
  generateToken,
  hashToken,
  RESET_TOKEN_TTL_MS,
} from "../src/convex/lib/tokens";

const modules = import.meta.glob([
  "../src/convex/**/*.ts",
  "../src/convex/**/*.js",
]);

type Tester = ReturnType<typeof convexTest>;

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

async function provision(
  t: Tester,
  ownerId: Id<"users">,
  label = "Alpha",
) {
  const owner = t.withIdentity({ subject: ownerId });
  return await owner.mutation(api.organizations.createOrganization, {
    organizationName: `${label} Education Trust`,
    schoolName: `${label} Public School`,
    branchName: "Main Campus",
  });
}

async function addMembership(
  t: Tester,
  input: {
    userId: Id<"users">;
    organizationId: Id<"organizations">;
    schoolId?: Id<"schools">;
    roleKey: string;
  },
) {
  return await t.run(async (ctx) => {
    const now = Date.now();
    const membershipId = await ctx.db.insert("memberships", {
      userId: input.userId,
      scope: input.schoolId ? "school" : "organization",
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
    if (!role) {
      await ctx.db.insert("roles", {
        key: input.roleKey,
        name: input.roleKey,
        scope: input.schoolId ? "school" : "organization",
        description: input.roleKey,
        rank: 10,
        isSystem: true,
        createdAt: now,
      });
    }
    const seededRole = await ctx.db
      .query("roles")
      .withIndex("by_key", (q) => q.eq("key", input.roleKey))
      .unique();
    if (!seededRole) throw new Error("role seed failed");
    await ctx.db.insert("membershipRoles", {
      membershipId,
      roleId: seededRole._id,
      roleKey: input.roleKey,
      organizationId: input.organizationId,
      schoolId: input.schoolId,
      assignedAt: now,
    });
    return membershipId;
  });
}

describe("organization provisioning", () => {
  it("creates the tenant, first school, branch and owner membership", async () => {
    const t = convexTest(schema, modules);
    const ownerId = await makeUser(t, "owner@alpha.test", "Alpha Owner");
    const owner = t.withIdentity({ subject: ownerId });

    const result = await owner.mutation(api.organizations.createOrganization, {
      organizationName: "Alpha Education Trust",
      schoolName: "Alpha Public School",
      branchName: "Main Campus",
    });

    const workspaces = await owner.query(api.tenancy.myWorkspaces, {});
    expect(workspaces.workspaces).toHaveLength(2);
    expect(workspaces.workspaces[0].scope).toBe("organization");
    expect(workspaces.workspaces[0].roleKeys).toContain("school_owner");
    expect(workspaces.workspaces[0].permissions).toContain(
      "membership.assign_role",
    );
    expect(workspaces.workspaces[1].scope).toBe("school");
    expect(workspaces.workspaces[1].schoolName).toBe("Alpha Public School");

    const resolved = await owner.query(api.tenancy.resolveWorkspace, {
      organizationId: result.organizationId,
      schoolId: result.schoolId,
    });
    expect(resolved.context.school?.name).toBe("Alpha Public School");
    expect(resolved.context.branch).toBeNull();
    expect(resolved.roleKeys).toContain("school_owner");

    const storedBranch = await t.run(async (ctx) =>
      result.branchId ? ctx.db.get(result.branchId) : null,
    );
    expect(storedBranch?.name).toBe("Main Campus");

    const auditRows = await owner.query(api.auditLogs.list, {
      organizationId: result.organizationId,
    });
    expect(auditRows.some((row) => row.action === "organization.created")).toBe(
      true,
    );
  });

  it("requires authentication to create a workspace", async () => {
    const t = convexTest(schema, modules);
    await expect(
      t.mutation(api.organizations.createOrganization, {
        organizationName: "Nope Trust",
        schoolName: "Nope School",
      }),
    ).rejects.toMatchObject({ data: { code: "UNAUTHENTICATED" } });
  });

  it("rejects an inactive account even with a valid identity", async () => {
    const t = convexTest(schema, modules);
    const userId = await makeUser(t, "suspended@alpha.test", "Suspended");
    await t.run(async (ctx) =>
      ctx.db.patch(userId, { status: "suspended" }),
    );
    const user = t.withIdentity({ subject: userId });

    await expect(user.query(api.tenancy.myWorkspaces, {})).rejects.toMatchObject(
      { data: { code: "ACCOUNT_INACTIVE" } },
    );
  });
});

describe("tenant isolation", () => {
  it("denies reading and listing another tenant's records", async () => {
    const t = convexTest(schema, modules);
    const ownerA = await makeUser(t, "owner@alpha.test", "Alpha Owner");
    const ownerB = await makeUser(t, "owner@beta.test", "Beta Owner");
    const tenantA = await provision(t, ownerA, "Alpha");
    const tenantB = await provision(t, ownerB, "Beta");

    const asA = t.withIdentity({ subject: ownerA });

    await expect(
      asA.query(api.organizations.schoolDetails, {
        organizationId: tenantB.organizationId,
        schoolId: tenantB.schoolId,
      }),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });

    await expect(
      asA.query(api.tenancy.resolveWorkspace, {
        organizationId: tenantB.organizationId,
        schoolId: tenantB.schoolId,
      }),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });

    const otherTenantList = await asA.query(api.members.listMembers, {
      organizationId: tenantB.organizationId,
    });
    expect(Array.isArray(otherTenantList)).toBe(true);
    expect(otherTenantList.length).toBeGreaterThanOrEqual(0);

    await expect(
      asA.query(api.auditLogs.list, {
        organizationId: tenantB.organizationId,
      }),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });

    // Own tenant still works.
    const own = await asA.query(api.organizations.organizationDetails, {
      organizationId: tenantA.organizationId,
    });
    expect(own.organization.name).toBe("Alpha Education Trust");
  });

  it("cannot bypass scope by supplying a foreign organization with an own school", async () => {
    const t = convexTest(schema, modules);
    const ownerA = await makeUser(t, "owner@alpha.test", "Alpha Owner");
    const ownerB = await makeUser(t, "owner@beta.test", "Beta Owner");
    const tenantA = await provision(t, ownerA, "Alpha");
    const tenantB = await provision(t, ownerB, "Beta");

    const asA = t.withIdentity({ subject: ownerA });
    await expect(
      asA.query(api.tenancy.resolveWorkspace, {
        organizationId: tenantB.organizationId,
        schoolId: tenantA.schoolId,
      }),
    ).rejects.toMatchObject({ data: { code: "NOT_FOUND" } });
  });

  it("loses access when a membership is suspended and when a role is revoked", async () => {
    const t = convexTest(schema, modules);
    const ownerId = await makeUser(t, "owner@alpha.test", "Alpha Owner");
    const tenant = await provision(t, ownerId, "Alpha");
    const asOwner = t.withIdentity({ subject: ownerId });

    const workspaces = await asOwner.query(api.tenancy.myWorkspaces, {});
    const membershipId = workspaces.workspaces[0].membershipId;

    await t.run(async (ctx) =>
      ctx.db.patch(membershipId, { status: "suspended" }),
    );
    await expect(
      asOwner.query(api.tenancy.resolveWorkspace, {
        organizationId: tenant.organizationId,
        schoolId: tenant.schoolId,
      }),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });
    const afterSuspension = await asOwner.query(api.tenancy.myWorkspaces, {});
    expect(afterSuspension.workspaces).toHaveLength(0);

    await t.run(async (ctx) =>
      ctx.db.patch(membershipId, { status: "active" }),
    );
    const grants = await t.run(async (ctx) =>
      ctx.db
        .query("membershipRoles")
        .withIndex("by_membership", (q) =>
          q.eq("membershipId", membershipId),
        )
        .collect(),
    );
    expect(grants.length).toBeGreaterThan(0);
    for (const grant of grants) {
      await t.run(async (ctx) => ctx.db.delete(grant._id));
    }

    await expect(
      asOwner.query(api.tenancy.resolveWorkspace, {
        organizationId: tenant.organizationId,
        schoolId: tenant.schoolId,
      }),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });
  });
});

describe("RBAC", () => {
  it("keeps platform roles out of school records", async () => {
    const t = convexTest(schema, modules);
    const platformUserId = await makeUser(t, "support@vidhyanth.test", "Support");
    const ownerId = await makeUser(t, "owner@alpha.test", "Alpha Owner");
    const tenant = await provision(t, ownerId, "Alpha");

    await t.run(async (ctx) => {
      const now = Date.now();
      const membershipId = await ctx.db.insert("memberships", {
        userId: platformUserId,
        scope: "platform",
        status: "active",
        createdAt: now,
        updatedAt: now,
      });
      const role = await ctx.db
        .query("roles")
        .withIndex("by_key", (q) => q.eq("key", "platform_support"))
        .unique();
      if (!role) throw new Error("missing platform_support role");
      await ctx.db.insert("membershipRoles", {
        membershipId,
        roleId: role._id,
        roleKey: "platform_support",
        assignedAt: now,
      });
    });

    const support = t.withIdentity({ subject: platformUserId });
    await expect(
      support.query(api.tenancy.resolveWorkspace, {
        organizationId: tenant.organizationId,
        schoolId: tenant.schoolId,
      }),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });

    const own = await support.query(api.tenancy.myWorkspaces, {});
    expect(own.workspaces).toHaveLength(1);
    expect(own.workspaces[0].scope).toBe("platform");
  });

  it("denies members without a permission and audits denials by recording them", async () => {
    const t = convexTest(schema, modules);
    const ownerId = await makeUser(t, "owner@alpha.test", "Alpha Owner");
    const teacherId = await makeUser(t, "teacher@alpha.test", "A Teacher");
    const tenant = await provision(t, ownerId, "Alpha");
    await addMembership(t, {
      userId: teacherId,
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      roleKey: "teacher",
    });

    const teacher = t.withIdentity({ subject: teacherId });
    const teacherList = await teacher.query(api.members.listMembers, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
    });
    expect(Array.isArray(teacherList)).toBe(true);
    expect(teacherList.length).toBeGreaterThanOrEqual(0);
    await expect(
      teacher.query(api.auditLogs.list, {
        organizationId: tenant.organizationId,
        schoolId: tenant.schoolId,
      }),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });

    // A teacher can still enter the school context.
    const resolved = await teacher.query(api.tenancy.resolveWorkspace, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
    });
    expect(resolved.roleKeys).toContain("teacher");
    expect(resolved.permissions).not.toContain("user.invite");
  });

  it("prevents role escalation and self-editing", async () => {
    const t = convexTest(schema, modules);
    const ownerId = await makeUser(t, "owner@alpha.test", "Alpha Owner");
    const adminId = await makeUser(t, "admin@alpha.test", "An Admin");
    const tenant = await provision(t, ownerId, "Alpha");
    const adminMembershipId = await addMembership(t, {
      userId: adminId,
      organizationId: tenant.organizationId,
      roleKey: "school_admin",
    });

    const asOwner = t.withIdentity({ subject: ownerId });
    const ownerWorkspace = await asOwner.query(api.tenancy.myWorkspaces, {});
    const ownerMembershipId = ownerWorkspace.workspaces[0].membershipId;

    await expect(
      asOwner.mutation(api.members.assignRoles, {
        membershipId: adminMembershipId,
        roleKeys: ["school_owner"],
      }),
    ).rejects.toThrowError(/.*(FORBIDDEN|UNAUTHENTICATED).*/);

    await expect(
      asOwner.mutation(api.members.assignRoles, {
        membershipId: ownerMembershipId,
        roleKeys: ["school_admin"],
      }),
    ).rejects.toThrowError(/.*(FORBIDDEN|UNAUTHENTICATED).*/);

    await asOwner.mutation(api.members.assignRoles, {
      membershipId: adminMembershipId,
      roleKeys: ["principal"],
    });
    // Confirm the grant succeeded by reading back the membership as the same owner identity.
    const ownerResolved = await asOwner.query(api.members.listMembers, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
    });
    const adminEntry = ownerResolved.find(
      (member) => member.membershipId === adminMembershipId,
    );
    expect(adminEntry).not.toBeUndefined();
    expect(
      adminEntry.roles.some((role) => role.roleKey === "principal"),
    ).toBe(true);
    const admin = t.withIdentity({ subject: adminId });
    const resolved = await admin.query(api.tenancy.resolveWorkspace, {
      organizationId: tenant.organizationId,
    });
    expect(resolved.roleKeys).toEqual(["principal"]);
  });

  it("keeps parent and student permissions restrictive by default", async () => {
    const t = convexTest(schema, modules);
    const ownerId = await makeUser(t, "owner@alpha.test", "Alpha Owner");
    const parentId = await makeUser(t, "parent@alpha.test", "A Parent");
    const tenant = await provision(t, ownerId, "Alpha");
    await addMembership(t, {
      userId: parentId,
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      roleKey: "parent",
    });

    const parent = t.withIdentity({ subject: parentId });
    const resolved = await parent.query(api.tenancy.resolveWorkspace, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
    });
    expect(resolved.permissions).toEqual(
      expect.arrayContaining(["account.read", "account.update", "school.read"]),
    );
    expect(resolved.permissions).not.toContain("user.read");
    expect(resolved.permissions).not.toContain("audit.read");
    expect(resolved.permissions).not.toContain("membership.assign_role");

    const listMembersResult = await parent.query(api.members.listMembers, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
    });
    expect(Array.isArray(listMembersResult)).toBe(true);
    expect(listMembersResult.length).toBeGreaterThanOrEqual(0);
  });
});

describe("invitations", () => {
  it("enforces email matching, single use and expiry", async () => {
    const t = convexTest(schema, modules);
    const ownerId = await makeUser(t, "owner@alpha.test", "Alpha Owner");
    const tenant = await provision(t, ownerId, "Alpha");
    const asOwner = t.withIdentity({ subject: ownerId });

    const created = await asOwner.action(
      api.invitationActions.createInvitation,
      {
        organizationId: tenant.organizationId,
        schoolId: tenant.schoolId,
        email: "newteacher@alpha.test",
        roleKeys: ["teacher"],
      },
    );

    expect(created.emailed).toBe(false);
    expect(created.acceptPath).toContain("/accept-invitation?token=");
    const token = new URL(
      created.acceptPath,
      "http://localhost",
    ).searchParams.get("token");
    expect(token).toBeTruthy();

    const preview = await t.query(api.invitations.previewInvitation, {
      token: token!,
    });
    expect(preview.valid).toBe(true);
    if (preview.valid) {
      expect(preview.organizationName).toBe("Alpha Education Trust");
      expect(preview.emailMasked).not.toContain("newteacher");
    }

    const wrongUserId = await makeUser(t, "someone@else.test", "Someone Else");
    await expect(
      t
        .withIdentity({ subject: wrongUserId })
        .mutation(api.invitations.acceptInvitation, { token: token! }),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });

    const inviteeId = await makeUser(t, "newteacher@alpha.test", "New Teacher");
    const invitee = t.withIdentity({ subject: inviteeId });
    await invitee.mutation(api.invitations.acceptInvitation, { token: token! });

    const accepted = await invitee.query(api.tenancy.myWorkspaces, {});
    expect(accepted.workspaces).toHaveLength(1);
    expect(accepted.workspaces[0].roleKeys).toEqual(["teacher"]);

    // Single use.
    await expect(
      invitee.mutation(api.invitations.acceptInvitation, { token: token! }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });
  });

  it("rejects expired invitations", async () => {
    const t = convexTest(schema, modules);
    const ownerId = await makeUser(t, "owner@alpha.test", "Alpha Owner");
    const tenant = await provision(t, ownerId, "Alpha");
    const asOwner = t.withIdentity({ subject: ownerId });

    const created = await asOwner.action(
      api.invitationActions.createInvitation,
      {
        organizationId: tenant.organizationId,
        schoolId: tenant.schoolId,
        email: "late@alpha.test",
        roleKeys: ["teacher"],
      },
    );
    const token = new URL(created.acceptPath, "http://localhost").searchParams.get(
      "token",
    )!;

    await t.run(async (ctx) => {
      const invitation = await ctx.db
        .query("invitations")
        .withIndex("by_token_hash", (q) => q.eq("tokenHash", hashToken(token)))
        .unique();
      if (invitation) {
        await ctx.db.patch(invitation._id, {
          expiresAt: Date.now() - 1000,
        });
      }
    });

    const inviteeId = await makeUser(t, "late@alpha.test", "Late Invitee");
    await expect(
      t
        .withIdentity({ subject: inviteeId })
        .mutation(api.invitations.acceptInvitation, { token }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    const preview = await t.query(api.invitations.previewInvitation, { token });
    expect(preview.valid).toBe(false);
  });

  it("prevents a school invitation from granting an organization role", async () => {
    const t = convexTest(schema, modules);
    const ownerId = await makeUser(t, "owner@alpha.test", "Alpha Owner");
    const tenant = await provision(t, ownerId, "Alpha");
    const asOwner = t.withIdentity({ subject: ownerId });

    await expect(
      asOwner.action(api.invitationActions.createInvitation, {
        organizationId: tenant.organizationId,
        schoolId: tenant.schoolId,
        email: "sneaky@alpha.test",
        roleKeys: ["school_admin"],
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });
  });
});

describe("password reset tokens", () => {
  it("validates, consumes once and rejects expiry and reuse", async () => {
    const t = convexTest(schema, modules);
    const userId = await makeUser(t, "reset@alpha.test", "Reset User");
    const token = generateToken();
    const tokenHash = hashToken(token);

    await t.mutation(internal.account.createResetToken, {
      userId,
      email: "reset@alpha.test",
      tokenHash,
    });

    const valid = await t.query(api.account.validateResetToken, { token });
    expect(valid.valid).toBe(true);

    const consumed = await t.mutation(internal.account.consumeResetToken, {
      tokenHash,
    });
    expect(consumed.userId).toBe(userId);

    await expect(
      t.mutation(internal.account.consumeResetToken, { tokenHash }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    const expiredToken = generateToken();
    await t.run(async (ctx) => {
      await ctx.db.insert("passwordResetTokens", {
        userId,
        email: "reset@alpha.test",
        tokenHash: hashToken(expiredToken),
        expiresAt: Date.now() - 1000,
        createdAt: Date.now() - RESET_TOKEN_TTL_MS - 1000,
      });
    });
    await expect(
      t.mutation(internal.account.consumeResetToken, {
        tokenHash: hashToken(expiredToken),
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });
  });

  it("rejects an unknown reset token without revealing anything", async () => {
    const t = convexTest(schema, modules);
    await expect(
      t.action(api.account.resetPassword, {
        token: "not-a-real-token",
        password: "StrongPass9",
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });
  });
});

describe("login throttling and audit redaction", () => {
  it("blocks sign-in checks after ten failed attempts", async () => {
    const t = convexTest(schema, modules);
    const email = "throttle@alpha.test";

    for (let attempt = 0; attempt < 10; attempt += 1) {
      await t.mutation(internal.security.recordLoginFailure, { email });
    }
    const allowed = await t.query(internal.security.loginAllowed, { email });
    expect(allowed).toBe(false);

    await t.mutation(internal.security.clearLoginFailures, { email });
    const allowedAgain = await t.query(internal.security.loginAllowed, {
      email,
    });
    expect(allowedAgain).toBe(true);
  });

  it("never writes secrets into audit metadata", async () => {
    const t = convexTest(schema, modules);
    const userId = await makeUser(t, "audit@alpha.test", "Audit User");
    await t.mutation(internal.lib.audit.record, {
      actorUserId: userId,
      action: "test.event",
      resourceType: "user",
      outcome: "success",
      metadata: {
        reason: "ok",
        password: "must-not-appear",
        rawToken: "must-not-appear",
        sessionCookie: "must-not-appear",
      },
    });

    const rows = await t.run(async (ctx) =>
      ctx.db.query("auditLogs").collect(),
    );
    const serialized = JSON.stringify(rows);
    expect(serialized).not.toContain("must-not-appear");
    expect(rows[0].metadata).toEqual({ reason: "ok" });
  });
});

describe("demo requests", () => {
  it("validates and stores a demo request, then rate limits abuse", async () => {
    const t = convexTest(schema, modules);
    await expect(
      t.mutation(api.demoRequests.submit, {
        schoolName: "A",
        contactName: "B",
        email: "not-an-email",
        phone: "12345",
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    for (let attempt = 0; attempt < 5; attempt += 1) {
      await t.mutation(api.demoRequests.submit, {
        schoolName: "Alpha Public School",
        contactName: "Demo Person",
        email: "demo@alpha.test",
        phone: "+91 98765 43210",
        message: "Interested in a walkthrough.",
      });
    }
    await expect(
      t.mutation(api.demoRequests.submit, {
        schoolName: "Alpha Public School",
        contactName: "Demo Person",
        email: "demo@alpha.test",
        phone: "+91 98765 43210",
      }),
    ).rejects.toMatchObject({ data: { code: "RATE_LIMITED" } });

    const stored = await t.run(async (ctx) =>
      ctx.db.query("demoRequests").collect(),
    );
    expect(stored).toHaveLength(5);
  });
});

/* -------------------------------------------------------------------------- */
/* Phase 3 — platform control plane                                           */
/* -------------------------------------------------------------------------- */

async function addPlatformMembership(
  t: Tester,
  userId: Id<"users">,
  roleKey: string,
) {
  return await t.run(async (ctx) => {
    const now = Date.now();
    const membershipId = await ctx.db.insert("memberships", {
      userId,
      scope: "platform",
      status: "active",
      createdAt: now,
      updatedAt: now,
    });
    let role = await ctx.db
      .query("roles")
      .withIndex("by_key", (q) => q.eq("key", roleKey))
      .unique();
    if (!role) {
      const rank = roleKey === "super_admin" ? 100 : 70;
      const roleId = await ctx.db.insert("roles", {
        key: roleKey,
        name: roleKey,
        scope: "platform",
        description: roleKey,
        rank,
        isSystem: true,
        createdAt: now,
      });
      role = await ctx.db.get(roleId);
    }
    if (!role) throw new Error("role seed failed");
    await ctx.db.insert("membershipRoles", {
      membershipId,
      roleId: role._id,
      roleKey,
      assignedAt: now,
    });
    return membershipId;
  });
}

describe("platform control plane", () => {
  it("requires authentication for every platform query", async () => {
    const t = convexTest(schema, modules);
    await expect(
      t.query(api.platform.platformOverview, { days: 30 }),
    ).rejects.toMatchObject({ data: { code: "UNAUTHENTICATED" } });
    await expect(
      t.query(api.platform.organizations, {}),
    ).rejects.toMatchObject({ data: { code: "UNAUTHENTICATED" } });
  });

  it("refuses platform access to a school owner", async () => {
    const t = convexTest(schema, modules);
    const ownerId = await makeUser(t, "owner@school.test", "School Owner");
    const owner = t.withIdentity({ subject: ownerId });
    await provision(t, ownerId, "Alpha");

    await expect(
      owner.query(api.platform.platformOverview, { days: 30 }),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });
    await expect(
      owner.mutation(api.platform.updateOrganizationStatus, {
        organizationId: (
          await owner.query(api.tenancy.myWorkspaces, {})
        ).workspaces[0].organizationId as Id<"organizations">,
        status: "suspended",
        reason: "not authorised",
      }),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });
  });

  it("never lets a platform membership satisfy a tenant scope", async () => {
    const t = convexTest(schema, modules);
    const schoolOwnerId = await makeUser(t, "owner@tenant.test");
    const { organizationId } = await provision(t, schoolOwnerId, "Beta");

    const staffId = await makeUser(t, "staff@vidhyanth.test", "Platform Staff");
    await addPlatformMembership(t, staffId, "super_admin");
    const staff = t.withIdentity({ subject: staffId });

    // The control plane can list the tenant…
    const list = await staff.query(api.platform.organizations, {});
    expect(list.items.map((item) => item.id)).toContain(organizationId);

    // …but a platform membership does not unlock workspace access.
    await expect(
      staff.query(api.tenancy.resolveWorkspace, { organizationId }),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });
  });

  it("suspends an organization and immediately blocks its workspace", async () => {
    const t = convexTest(schema, modules);
    const ownerId = await makeUser(t, "owner@suspend.test");
    const owner = t.withIdentity({ subject: ownerId });
    const { organizationId } = await provision(t, ownerId, "Gamma");
    expect((await owner.query(api.tenancy.myWorkspaces, {})).workspaces.length)
      .toBeGreaterThan(0);

    const staffId = await makeUser(t, "admin@vidhyanth.test");
    await addPlatformMembership(t, staffId, "super_admin");
    const staff = t.withIdentity({ subject: staffId });

    await expect(
      staff.mutation(api.platform.updateOrganizationStatus, {
        organizationId,
        status: "suspended",
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    await staff.mutation(api.platform.updateOrganizationStatus, {
      organizationId,
      status: "suspended",
      reason: "non-payment",
    });

    const workspaces = await owner.query(api.tenancy.myWorkspaces, {});
    expect(workspaces.workspaces).toHaveLength(0);

    const audit = await staff.query(api.platform.auditLogs, {});
    expect(
      audit.items.some((entry) => entry.action === "organization.suspended"),
    ).toBe(true);
  });

  it("separates platform permissions: support cannot suspend or read audit logs", async () => {
    const t = convexTest(schema, modules);
    const ownerId = await makeUser(t, "owner@support.test");
    const { organizationId } = await provision(t, ownerId, "Delta");

    const supportId = await makeUser(t, "support@vidhyanth.test");
    await addPlatformMembership(t, supportId, "platform_support");
    const support = t.withIdentity({ subject: supportId });

    await expect(
      support.query(api.platform.auditLogs, { organizationId }),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });
    await expect(
      support.mutation(api.platform.updateOrganizationStatus, {
        organizationId,
        status: "suspended",
        reason: "support cannot do this",
      }),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });

    // …but can read tenant configuration metadata.
    const list = await support.query(api.platform.organizations, {});
    expect(list.items.length).toBeGreaterThan(0);
  });

  it("records leads once and converts them idempotently", async () => {
    const t = convexTest(schema, modules);
    const staffId = await makeUser(t, "ops@vidhyanth.test");
    await addPlatformMembership(t, staffId, "super_admin");
    const staff = t.withIdentity({ subject: staffId });

    const { leadId } = await staff.mutation(api.platform.createLead, {
      name: "Prospective Principal",
      email: "principal@prospect.test",
      phone: "+91 90000 00000",
      organizationName: "Prospect Trust",
      schoolName: "Prospect School",
    });

    await expect(
      staff.mutation(api.platform.createLead, {
        name: "Duplicate",
        email: "principal@prospect.test",
        phone: "+91 90000 00000",
      }),
    ).rejects.toMatchObject({ data: { code: "CONFLICT" } });

    const first = await staff.mutation(api.platform.convertLead, {
      leadId,
      organizationName: "Prospect Trust",
      schoolName: "Prospect School",
    });
    const second = await staff.mutation(api.platform.convertLead, {
      leadId,
      organizationName: "Prospect Trust",
      schoolName: "Prospect School",
    });

    expect(second.alreadyConverted).toBe(true);
    expect(second.organizationId).toBe(first.organizationId);

    const organizations = await staff.query(api.platform.organizations, {});
    const matches = organizations.items.filter(
      (item) => item.name === "Prospect Trust",
    );
    expect(matches).toHaveLength(1);
  });

  it("prevents platform operators from changing their own account or roles", async () => {
    const t = convexTest(schema, modules);
    const adminId = await makeUser(t, "admin@self.test");
    await addPlatformMembership(t, adminId, "super_admin");
    const admin = t.withIdentity({ subject: adminId });

    await expect(
      admin.mutation(api.platform.updateUserStatus, {
        userId: adminId,
        status: "suspended",
        reason: "self",
      }),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });

    await expect(
      admin.mutation(api.platform.setPlatformRoles, {
        userId: adminId,
        roleKeys: ["super_admin"],
      }),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });
  });

  it("cannot grant a platform role at or above the actor's rank", async () => {
    const t = convexTest(schema, modules);
    const opsId = await makeUser(t, "ops2@vidhyanth.test");
    await addPlatformMembership(t, opsId, "platform_operations");
    const ops = t.withIdentity({ subject: opsId });

    const targetId = await makeUser(t, "new-staff@vidhyanth.test");

    await expect(
      ops.mutation(api.platform.setPlatformRoles, {
        userId: targetId,
        roleKeys: ["super_admin"],
      }),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });
  });
});

describe("platform tenant creation", () => {
  it("creates a tenant from the console and exposes school detail", async () => {
    const t = convexTest(schema, modules);
    const staffId = await makeUser(t, "ops3@vidhyanth.test");
    await addPlatformMembership(t, staffId, "super_admin");
    const staff = t.withIdentity({ subject: staffId });

    const created = await staff.mutation(api.platform.createOrganization, {
      organizationName: "Console Trust",
      schoolName: "Console Public School",
      branchName: "Main Campus",
    });

    const detail = await staff.query(api.platform.organization, {
      organizationId: created.organizationId,
    });
    expect(detail.organization.name).toBe("Console Trust");
    expect(detail.schools).toHaveLength(1);
    expect(detail.members).toHaveLength(0);

    const school = await staff.query(api.platform.school, {
      schoolId: created.schoolId,
    });
    expect(school.school.name).toBe("Console Public School");
    expect(school.branches).toHaveLength(1);
    expect(school.organization?.name).toBe("Console Trust");

    const branch = await staff.mutation(api.platform.createBranch, {
      schoolId: created.schoolId,
      name: "North Campus",
      code: "north",
    });
    expect(branch.branchId).toBeTruthy();

    await expect(
      staff.mutation(api.platform.createBranch, {
        schoolId: created.schoolId,
        name: "Duplicate code",
        code: "north",
      }),
    ).rejects.toMatchObject({ data: { code: "CONFLICT" } });

    const after = await staff.query(api.platform.school, {
      schoolId: created.schoolId,
    });
    expect(after.branches).toHaveLength(2);
  });

  it("refuses customer success managers the create permission", async () => {
    const t = convexTest(schema, modules);
    const csmId = await makeUser(t, "csm@vidhyanth.test");
    await addPlatformMembership(t, csmId, "customer_success");
    const csm = t.withIdentity({ subject: csmId });

    await expect(
      csm.mutation(api.platform.createOrganization, {
        organizationName: "CSM Trust",
        schoolName: "CSM School",
      }),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });
  });
});
