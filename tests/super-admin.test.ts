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

async function makeUser(t: Tester, email: string, name = "Test Person") {
  return await t.run(async (ctx) =>
    ctx.db.insert("users", {
      name,
      email,
      status: "active",
      createdAt: Date.now(),
    }),
  );
}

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
      const roleId = await ctx.db.insert("roles", {
        key: roleKey,
        name: roleKey,
        scope: "platform",
        description: roleKey,
        rank: roleKey === "super_admin" ? 100 : 70,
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

async function addTenant(
  t: Tester,
  ownerId: Id<"users">,
  name: string,
) {
  return await t.run(async (ctx) => {
    const now = Date.now();
    const organizationId = await ctx.db.insert("organizations", {
      name,
      slug: name.toLowerCase().replace(/\s+/g, "-"),
      status: "active",
      createdByUserId: ownerId,
      createdAt: now,
      updatedAt: now,
    });
    const schoolId = await ctx.db.insert("schools", {
      organizationId,
      name: `${name} School`,
      slug: `${name.toLowerCase().replace(/\s+/g, "-")}-school`,
      status: "active",
      createdAt: now,
      updatedAt: now,
    });
    const membershipId = await ctx.db.insert("memberships", {
      userId: ownerId,
      scope: "organization",
      organizationId,
      status: "active",
      createdAt: now,
      updatedAt: now,
    });
    let role = await ctx.db
      .query("roles")
      .withIndex("by_key", (q) => q.eq("key", "school_owner"))
      .unique();
    if (!role) {
      const roleId = await ctx.db.insert("roles", {
        key: "school_owner",
        name: "School Owner / Management",
        scope: "organization",
        description: "Owns the organization workspace and its schools.",
        rank: 70,
        isSystem: true,
        createdAt: now,
      });
      role = await ctx.db.get(roleId);
    }
    if (!role) throw new Error("school_owner role seed failed");
    await ctx.db.insert("membershipRoles", {
      membershipId,
      roleId: role._id,
      roleKey: "school_owner",
      organizationId,
      assignedAt: now,
    });
    return { organizationId, schoolId, membershipId };
  });
}

describe("super admin control center", () => {
  it("rejects unauthenticated and tenant-scoped access to platform reads", async () => {
    const t = convexTest(schema, modules);

    await expect(
      t.query(api.platform.platformOverview, { days: 30 }),
    ).rejects.toMatchObject({ data: { code: "UNAUTHENTICATED" } });
    await expect(
      t.query(api.platform.platformMemberships, {}),
    ).rejects.toMatchObject({ data: { code: "UNAUTHENTICATED" } });

    const ownerId = await makeUser(t, "owner@alpha.test", "Alpha Owner");
    await addTenant(t, ownerId, "Alpha Trust");
    const owner = t.withIdentity({ subject: ownerId });

    await expect(
      owner.query(api.platform.platformOverview, { days: 30 }),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });
    await expect(
      owner.query(api.platform.platformMemberships, {}),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });
  });

  it("reports real SaaS revenue and excludes school fee invoices", async () => {
    const t = convexTest(schema, modules);
    const staffId = await makeUser(t, "admin@vidhyanth.test", "Platform Admin");
    await addPlatformMembership(t, staffId, "super_admin");
    const admin = t.withIdentity({ subject: staffId });

    const ownerId = await makeUser(t, "owner@revenue.test", "Revenue Owner");
    const { organizationId, schoolId } = await addTenant(
      t,
      ownerId,
      "Revenue Trust",
    );

    await t.run(async (ctx) => {
      const now = Date.now();
      const subscriptionId = await ctx.db.insert("subscriptions", {
        organizationId,
        plan: "growth",
        status: "active",
        billingInterval: "monthly",
        startDate: now - 10 * DAY,
        currentPeriodStart: now - 10 * DAY,
        currentPeriodEnd: now + 20 * DAY,
        renewalDate: now + 20 * DAY,
        planSnapshot: {
          planCode: "growth",
          planName: "Growth",
          billingInterval: "monthly",
          priceMinor: 100000,
          currency: "INR",
          trialDays: 14,
          entitlements: {
            library: true,
            transport: false,
            examinations: true,
            hrPayroll: false,
            exports: true,
            advancedReports: false,
          },
        },
        createdAt: now - 10 * DAY,
        updatedAt: now,
      });
      const invoiceId = await ctx.db.insert("subscriptionInvoices", {
        organizationId,
        subscriptionId,
        idempotencyKey: "test-period",
        number: "VYT-2026-000001",
        planCode: "growth",
        planName: "Growth",
        billingInterval: "monthly",
        currency: "INR",
        periodStart: now - 10 * DAY,
        periodEnd: now + 20 * DAY,
        lines: [{ name: "Growth", code: "growth", amountMinor: 100000 }],
        subtotalMinor: 100000,
        taxMinor: 0,
        totalMinor: 100000,
        paidMinor: 40000,
        dueDate: now + 4 * DAY,
        status: "issued",
        issuedAt: now - 10 * DAY,
        createdAt: now - 10 * DAY,
        updatedAt: now,
      });
      await ctx.db.insert("subscriptionPayments", {
        organizationId,
        invoiceId,
        amountMinor: 40000,
        currency: "INR",
        method: "manual",
        provider: "manual",
        status: "succeeded",
        createdAt: now - DAY,
        updatedAt: now - DAY,
      });
      await ctx.db.insert("subscriptionPayments", {
        organizationId,
        invoiceId,
        amountMinor: 5000,
        currency: "INR",
        method: "manual",
        provider: "manual",
        status: "refunded",
        createdAt: now - DAY,
        updatedAt: now - DAY,
      });

      // A school fee invoice must never be counted as platform revenue.
      const studentId = await ctx.db.insert("students", {
        organizationId,
        schoolId,
        admissionNumber: "A-1",
        studentNumber: "S-1",
        firstName: "Fee",
        lastName: "Student",
        status: "active",
        createdAt: now,
        updatedAt: now,
      });
      const academicYearId = await ctx.db.insert("academicYears", {
        organizationId,
        schoolId,
        name: "2026-27",
        startDate: now,
        endDate: now + 365 * DAY,
        status: "active",
        isActive: true,
        createdAt: now,
        updatedAt: now,
      });
      await ctx.db.insert("invoices", {
        organizationId,
        schoolId,
        studentId,
        academicYearId,
        billingKey: "fee-1",
        number: "FEE-1",
        lines: [{ name: "Tuition", code: "TUI", amountMinor: 9000000 }],
        grossMinor: 9000000,
        concessionMinor: 0,
        lateFeeMinor: 0,
        totalMinor: 9000000,
        paidMinor: 9000000,
        dueDate: now,
        status: "paid",
        lateFeeMonths: [],
        createdAt: now,
        updatedAt: now,
      });
    });

    const overview = await admin.query(api.platform.platformOverview, {
      days: 30,
    });

    expect(overview.billing.revenue.invoicedMinor).toBe(100000);
    expect(overview.billing.revenue.collectedMinor).toBe(40000);
    expect(overview.billing.revenue.outstandingMinor).toBe(60000);
    expect(overview.billing.revenue.refundedMinor).toBe(5000);
    expect(overview.billing.revenue.invoiceCount).toBe(1);
    expect(overview.billing.currency).toBe("INR");
    expect(overview.trends.months).toHaveLength(6);
    const totals = overview.trends.months.reduce(
      (sum, month) => sum + month.invoicedMinor,
      0,
    );
    expect(totals).toBe(100000);
  });

  it("lists memberships across tenants and filters by scope", async () => {
    const t = convexTest(schema, modules);
    const staffId = await makeUser(t, "ops@vidhyanth.test", "Platform Ops");
    await addPlatformMembership(t, staffId, "super_admin");
    const admin = t.withIdentity({ subject: staffId });

    const ownerId = await makeUser(t, "owner@directory.test", "Directory Owner");
    const { organizationId } = await addTenant(t, ownerId, "Directory Trust");

    const all = await admin.query(api.platform.platformMemberships, {});
    expect(all.total).toBe(2);
    expect(all.items.some((row) => row.scope === "platform")).toBe(true);
    expect(
      all.items.some(
        (row) =>
          row.organizationId === organizationId &&
          row.roleKeys.includes("school_owner"),
      ),
    ).toBe(true);

    const onlyPlatform = await admin.query(api.platform.platformMemberships, {
      scope: "platform",
    });
    expect(onlyPlatform.items).toHaveLength(1);
    expect(onlyPlatform.items[0].scope).toBe("platform");

    const search = await admin.query(api.platform.platformMemberships, {
      search: "directory trust",
    });
    expect(search.items).toHaveLength(1);
    expect(search.items[0].organizationId).toBe(organizationId);
  });

  it("keeps support read-only and denies platform role management", async () => {
    const t = convexTest(schema, modules);
    const supportId = await makeUser(t, "support@vidhyanth.test", "Support");
    await addPlatformMembership(t, supportId, "platform_support");
    const support = t.withIdentity({ subject: supportId });

    const ownerId = await makeUser(t, "owner@support.test", "Support Owner");
    const { organizationId } = await addTenant(t, ownerId, "Support Trust");

    // Support can read tenant configuration.
    const organizations = await support.query(api.platform.organizations, {});
    expect(organizations.items.map((row) => row.id)).toContain(organizationId);

    // …but not memberships, audit history, billing or lifecycle changes.
    await expect(
      support.query(api.platform.platformMemberships, {}),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });
    await expect(
      support.query(api.platform.auditLogs, { organizationId }),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });
    await expect(
      support.query(api.billing.billingDashboard, { days: 30 }),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });
    await expect(
      support.mutation(api.platform.updateOrganizationStatus, {
        organizationId,
        status: "suspended",
        reason: "support cannot suspend",
      }),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });
    await expect(
      support.mutation(api.platform.setPlatformRoles, {
        userId: ownerId,
        roleKeys: ["super_admin"],
      }),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });
  });

  it("requires a reason for suspension and preserves the tenant's data", async () => {
    const t = convexTest(schema, modules);
    const staffId = await makeUser(t, "owner@platform.test", "Platform Owner");
    await addPlatformMembership(t, staffId, "super_admin");
    const admin = t.withIdentity({ subject: staffId });

    const ownerId = await makeUser(t, "owner@suspend.test", "Suspend Owner");
    const tenant = await addTenant(t, ownerId, "Suspend Trust");

    await expect(
      admin.mutation(api.platform.updateOrganizationStatus, {
        organizationId: tenant.organizationId,
        status: "suspended",
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    await admin.mutation(api.platform.updateOrganizationStatus, {
      organizationId: tenant.organizationId,
      status: "suspended",
      reason: "non-payment",
    });

    const stored = await t.run(async (ctx) => ({
      organization: await ctx.db.get(tenant.organizationId),
      school: await ctx.db.get(tenant.schoolId),
      membership: await ctx.db.get(tenant.membershipId),
    }));
    expect(stored.organization?.status).toBe("suspended");
    // Suspension never deletes tenant records.
    expect(stored.school?.name).toBe("Suspend Trust School");
    expect(stored.membership?.status).toBe("active");

    const audit = await admin.query(api.platform.auditLogs, {
      organizationId: tenant.organizationId,
    });
    expect(
      audit.items.some((entry) => entry.action === "organization.suspended"),
    ).toBe(true);
  });
});
