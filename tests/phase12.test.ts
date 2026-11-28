import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import schema from "../src/convex/schema";
import { api } from "../src/convex/_generated/api";
import { Id } from "../src/convex/_generated/dataModel";
import { savePlatformSetting } from "../src/convex/lib/settings";

const modules = import.meta.glob([
  "../src/convex/**/*.ts",
  "../src/convex/**/*.js",
]);

type Tester = ReturnType<typeof convexTest>;

const DAY_MS = 24 * 60 * 60 * 1000;

interface Tenant {
  organizationId: Id<"organizations">;
  schoolId: Id<"schools">;
  branchId: Id<"branches">;
}

async function makeUser(t: Tester, email: string, name = "Billing Person") {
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

/** Provisions a real organization + school + main branch with an owner. */
async function provision(t: Tester, ownerId: Id<"users">, label = "Acme") {
  const owner = t.withIdentity({ subject: ownerId });
  const result = await owner.mutation(api.organizations.createOrganization, {
    organizationName: `${label} Education Trust`,
    schoolName: `${label} School`,
    branchName: "Main Campus",
  });
  return { owner, ...result } as { owner: ReturnType<Tester["withIdentity"]> } & Tenant;
}

/** Mirrors tests/security.test.ts — platform membership by role key. */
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

/** A signed-in platform super admin identity. */
async function makePlatformAdmin(t: Tester, email = "billing@vidhyanth.test") {
  const userId = await makeUser(t, email, "Platform Admin");
  await addPlatformMembership(t, userId, "super_admin");
  return t.withIdentity({ subject: userId });
}

const FULL_ENTITLEMENTS = {
  maxActiveStudents: undefined,
  maxActiveStaff: undefined,
  maxBranches: undefined,
  library: true,
  transport: true,
  examinations: true,
  hrPayroll: true,
  exports: true,
  advancedReports: true,
};

async function createPlan(
  admin: ReturnType<Tester["withIdentity"]>,
  overrides: Partial<{
    code: string;
    name: string;
    billingInterval: "monthly" | "yearly";
    priceMinor: number;
    currency: string;
    trialDays: number;
    entitlements: Record<string, unknown>;
  }> = {},
) {
  return await admin.mutation(api.billing.createPlan, {
    code: overrides.code ?? "standard",
    name: overrides.name ?? "Standard",
    billingInterval: overrides.billingInterval ?? "monthly",
    priceMinor: overrides.priceMinor ?? 99_900,
    currency: overrides.currency ?? "INR",
    trialDays: overrides.trialDays ?? 0,
    entitlements: {
      ...FULL_ENTITLEMENTS,
      ...(overrides.entitlements ?? {}),
    } as never,
  });
}

/* -------------------------------------------------------------------------- */
/* Plan configuration                                                          */
/* -------------------------------------------------------------------------- */

describe("subscription plans", () => {
  it("creates, validates, versions and archives plans", async () => {
    const t = convexTest(schema, modules);
    const admin = await makePlatformAdmin(t);

    const created = await createPlan(admin);
    const plans = await admin.query(api.billing.plans, {});
    expect(plans).toHaveLength(1);
    expect(plans[0]).toMatchObject({
      code: "STANDARD",
      status: "active",
      priceMinor: 99_900,
      currency: "INR",
      version: 1,
      subscriberCount: 0,
    });

    // Duplicate code refused.
    await expect(createPlan(admin)).rejects.toMatchObject({
      data: { code: "CONFLICT" },
    });

    // Price must be a whole non-negative minor-unit amount.
    await expect(
      createPlan(admin, { code: "bad_price", priceMinor: -5 }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });
    await expect(
      createPlan(admin, { code: "frac_price", priceMinor: 99.5 }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    // Currency must be a three-letter ISO code.
    await expect(
      createPlan(admin, { code: "bad_ccy", currency: "rupees" }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    // Trial bounded to 0–90 days.
    await expect(
      createPlan(admin, { code: "long_trial", trialDays: 200 }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    // Commercial edits bump the version so subscriber snapshots stay honest.
    const edited = await admin.mutation(api.billing.updatePlan, {
      planId: created.planId,
      priceMinor: 149_900,
    });
    expect(edited.version).toBe(2);

    // Archive once — and refuse to archive twice.
    await admin.mutation(api.billing.archivePlan, { planId: created.planId });
    const afterArchive = await admin.query(api.billing.plans, {});
    expect(afterArchive[0].status).toBe("archived");
    await expect(
      admin.mutation(api.billing.archivePlan, { planId: created.planId }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    // Archived plans cannot be edited or assigned.
    await expect(
      admin.mutation(api.billing.updatePlan, {
        planId: created.planId,
        name: "Renamed",
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });
  });

  it("requires platform permission for every plan operation", async () => {
    const t = convexTest(schema, modules);

    // Anonymous callers are rejected before anything else.
    await expect(t.query(api.billing.plans, {})).rejects.toMatchObject({
      data: { code: "UNAUTHENTICATED" },
    });
    await expect(
      t.mutation(api.billing.createPlan, {
        code: "anon",
        name: "Anon",
        billingInterval: "monthly",
        priceMinor: 100,
        currency: "INR",
        trialDays: 0,
        entitlements: {
          library: true,
          transport: true,
          examinations: true,
          hrPayroll: true,
          exports: true,
          advancedReports: true,
        },
      }),
    ).rejects.toMatchObject({ data: { code: "UNAUTHENTICATED" } });

    // A tenant owner has no platform membership at all.
    const tenantUser = await makeUser(t, "owner@acme.test");
    const tenant = await provision(t, tenantUser, "Acme");
    await expect(tenant.owner.query(api.billing.plans, {})).rejects.toMatchObject(
      { data: { code: "FORBIDDEN" } },
    );
    // Real plan id so the platform check — not the validator — decides.
    const admin = await makePlatformAdmin(t, "admin2@vidhyanth.test");
    const plan = await createPlan(admin, { code: "forbidden_check" });
    await expect(
      tenant.owner.mutation(api.billing.assignPlan, {
        organizationId: tenant.organizationId,
        planId: plan.planId,
      }),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });

    // A platform role without billing permissions is refused too.
    const csUserId = await makeUser(t, "cs@vidhyanth.test");
    await addPlatformMembership(t, csUserId, "customer_success");
    const cs = t.withIdentity({ subject: csUserId });
    await expect(cs.query(api.billing.plans, {})).rejects.toMatchObject({
      data: { code: "FORBIDDEN" },
    });
    await expect(
      cs.mutation(api.billing.createPlan, {
        code: "sneaky",
        name: "Sneaky",
        billingInterval: "monthly",
        priceMinor: 100,
        currency: "INR",
        trialDays: 0,
        entitlements: {
          library: true,
          transport: true,
          examinations: true,
          hrPayroll: true,
          exports: true,
          advancedReports: true,
        },
      }),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });

    // Super admin passes (sanity check of the fixture itself).
    await expect(createPlan(admin, { code: "works" })).resolves.toHaveProperty(
      "planId",
    );
  });
});

/* -------------------------------------------------------------------------- */
/* Subscription lifecycle, trials, entitlements and usage                      */
/* -------------------------------------------------------------------------- */

describe("organization subscriptions", () => {
  it("assigns plans, snapshots terms and enforces lifecycle transitions", async () => {
    const t = convexTest(schema, modules);
    const admin = await makePlatformAdmin(t);
    const ownerUser = await makeUser(t, "owner1@acme.test");
    const tenant = await provision(t, ownerUser, "Acme");
    const plan = await createPlan(admin, { code: "growth" });

    const assigned = await admin.mutation(api.billing.assignPlan, {
      organizationId: tenant.organizationId,
      planId: plan.planId,
    });
    expect(assigned.status).toBe("active");

    // Commercial terms are snapshotted onto the subscription.
    const rows = await t.run((ctx) => ctx.db.query("subscriptions").collect());
    expect(rows).toHaveLength(1);
    expect(rows[0].planSnapshot).toMatchObject({
      planCode: "GROWTH",
      priceMinor: 99_900,
      currency: "INR",
      billingInterval: "monthly",
    });
    expect(rows[0].currentPeriodEnd).toBeGreaterThan(Date.now());

    const list = await admin.query(api.billing.subscriptionsAdminList, {});
    expect(list.items).toHaveLength(1);
    expect(list.items[0]).toMatchObject({
      status: "active",
      plan: "GROWTH",
      organizationName: "Acme Education Trust",
    });

    // Valid transition with an audited reason.
    await admin.mutation(api.billing.overrideSubscriptionStatus, {
      organizationId: tenant.organizationId,
      status: "past_due",
      reason: "Invoice unpaid after two reminders.",
    });
    const afterOverride = await t.run((ctx) =>
      ctx.db.query("subscriptions").collect(),
    );
    expect(afterOverride[0].status).toBe("past_due");
    const history = await admin.query(api.billing.subscriptionHistory, {});
    expect(
      history.some(
        (event) =>
          event.type === "status_override" && event.toStatus === "past_due",
      ),
    ).toBe(true);

    // Transition table is enforced server-side.
    await expect(
      admin.mutation(api.billing.overrideSubscriptionStatus, {
        organizationId: tenant.organizationId,
        status: "trial",
        reason: "Trying to rewind into a trial.",
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    // Immediate cancellation → canceled; the table still rules what follows.
    await admin.mutation(api.billing.cancelSubscription, {
      organizationId: tenant.organizationId,
      atPeriodEnd: false,
      reason: "Customer closed the school.",
    });
    const canceled = await t.run((ctx) =>
      ctx.db.query("subscriptions").collect(),
    );
    expect(canceled[0].status).toBe("canceled");
    expect(canceled[0].endsAt).toBeLessThanOrEqual(Date.now());
    await expect(
      admin.mutation(api.billing.overrideSubscriptionStatus, {
        organizationId: tenant.organizationId,
        status: "paused",
        reason: "Invalid backward transition.",
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });
    await admin.mutation(api.billing.overrideSubscriptionStatus, {
      organizationId: tenant.organizationId,
      status: "active",
      reason: "Customer came back and paid.",
    });
    const restored = await t.run((ctx) =>
      ctx.db.query("subscriptions").collect(),
    );
    expect(restored[0].status).toBe("active");
  });

  it("starts trials, expires them on demand and blocks writes while expired", async () => {
    const t = convexTest(schema, modules);
    const admin = await makePlatformAdmin(t);
    const ownerUser = await makeUser(t, "trial@acme.test");
    const tenant = await provision(t, ownerUser, "Trial");
    const plan = await createPlan(admin, {
      code: "trialplan",
      trialDays: 14,
    });

    await admin.mutation(api.billing.assignPlan, {
      organizationId: tenant.organizationId,
      planId: plan.planId,
      startTrial: true,
    });
    const trial = await tenant.owner.query(api.billing.mySubscription, {
      organizationId: tenant.organizationId,
    });
    expect(trial).toMatchObject({
      policy: "subscribed",
      state: "trialing",
      status: "trial",
      accessGranted: true,
    });
    expect(trial.trialEndsAt).toBeGreaterThan(Date.now());

    // Expire the trial by moving its deadline into the past.
    await t.run(async (ctx) => {
      const row = await ctx.db.query("subscriptions").collect();
      await ctx.db.patch(row[0]._id, { trialEndsAt: Date.now() - DAY_MS });
    });
    const expiredView = await tenant.owner.query(api.billing.mySubscription, {
      organizationId: tenant.organizationId,
    });
    expect(expiredView).toMatchObject({ state: "expired", accessGranted: false });
    expect(expiredView.blockedReason).toContain("trial");

    // Gated writes are refused with a clear, actionable error…
    await expect(
      tenant.owner.mutation(api.students.registerStudent, {
        organizationId: tenant.organizationId,
        schoolId: tenant.schoolId,
        firstName: "Trial",
        lastName: "Blocked",
      }),
    ).rejects.toMatchObject({ data: { code: "SUBSCRIPTION" } });

    // …while reads — including the billing portal — keep working.
    const invoices = await tenant.owner.query(api.billing.myInvoices, {
      organizationId: tenant.organizationId,
    });
    expect(invoices.items).toBeDefined();

    // On-demand processing records the expiry; nothing happened automatically.
    const summary = await admin.mutation(api.billing.processRenewals, {});
    expect(summary.trialsExpired).toBe(1);
    const after = await t.run((ctx) => ctx.db.query("subscriptions").collect());
    expect(after[0].status).toBe("expired");
    const events = await t.run((ctx) =>
      ctx.db.query("subscriptionEvents").collect(),
    );
    expect(events.some((event) => event.type === "trial_expired")).toBe(true);
  });

  it("gates module writes behind plan feature entitlements", async () => {
    const t = convexTest(schema, modules);
    const admin = await makePlatformAdmin(t);
    const ownerUser = await makeUser(t, "gates@acme.test");
    const tenant = await provision(t, ownerUser, "Gates");
    const plan = await createPlan(admin, {
      code: "nobooks",
      entitlements: { library: false, transport: false },
    });
    await admin.mutation(api.billing.assignPlan, {
      organizationId: tenant.organizationId,
      planId: plan.planId,
    });

    const view = await tenant.owner.query(api.billing.mySubscription, {
      organizationId: tenant.organizationId,
    });
    expect(view.entitlements).toMatchObject({
      library: false,
      transport: false,
      examinations: true,
    });

    await expect(
      tenant.owner.mutation(api.library.createLibraryBook, {
        organizationId: tenant.organizationId,
        schoolId: tenant.schoolId,
        title: "Blocked Book",
        materialType: "book",
      }),
    ).rejects.toMatchObject({ data: { code: "SUBSCRIPTION" } });
    await expect(
      tenant.owner.mutation(api.transport.createTransportRoute, {
        organizationId: tenant.organizationId,
        schoolId: tenant.schoolId,
        name: "Blocked Route",
      }),
    ).rejects.toMatchObject({ data: { code: "SUBSCRIPTION" } });

    // Platform administration is never affected by a tenant subscription.
    const second = await createPlan(admin, { code: "controlplane" });
    expect(second.planId).toBeDefined();
  });

  it("enforces usage limits under concurrent creation", async () => {
    const t = convexTest(schema, modules);
    const admin = await makePlatformAdmin(t);
    const ownerUser = await makeUser(t, "usage@acme.test");
    const tenant = await provision(t, ownerUser, "Usage");
    const plan = await createPlan(admin, {
      code: "twobranches",
      entitlements: { maxBranches: 2, maxActiveStudents: 1 },
    });
    await admin.mutation(api.billing.assignPlan, {
      organizationId: tenant.organizationId,
      planId: plan.planId,
    });

    // The provisioned main campus already counts as one active branch, so the
    // plan (limit 2) allows exactly one more — no matter how many race for it.
    const attempts = await Promise.allSettled(
      [1, 2, 3, 4].map((index) =>
        tenant.owner.mutation(api.school.createBranch, {
          organizationId: tenant.organizationId,
          schoolId: tenant.schoolId,
          name: `Annex ${index}`,
          code: `b${index}`,
          addressLine1: `${index} Market Road`,
          city: "Pune",
          state: "Maharashtra",
          postalCode: "411001",
          country: "India",
          phone: "+91 98765 43210",
          email: `annex${index}@usage.test`,
        }),
      ),
    );
    const succeeded = attempts.filter(
      (result) => result.status === "fulfilled",
    );
    expect(succeeded).toHaveLength(1);
    for (const result of attempts) {
      if (result.status === "rejected") {
        expect(result.reason).toMatchObject({
          data: { code: "SUBSCRIPTION" },
        });
      }
    }

    const branches = await t.run(async (ctx) =>
      ctx.db
        .query("branches")
        .withIndex("by_organization", (q) =>
          q.eq("organizationId", tenant.organizationId),
        )
        .collect(),
    );
    expect(branches.filter((row) => row.status === "active")).toHaveLength(2);

    // The student limit is counted from live records: one seat is free, the
    // second registration is refused before any record is written.
    await tenant.owner.mutation(api.students.registerStudent, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      firstName: "First",
      lastName: "Student",
      guardians: [
        {
          fullName: "Sample Parent",
          relationship: "Mother",
          phone: "+91 98765 43210",
          isPrimary: true,
          isEmergency: true,
          isAuthorizedPickup: false,
        },
      ],
    });
    await expect(
      tenant.owner.mutation(api.students.registerStudent, {
        organizationId: tenant.organizationId,
        schoolId: tenant.schoolId,
        firstName: "Over",
        lastName: "Limit",
      }),
    ).rejects.toMatchObject({ data: { code: "SUBSCRIPTION" } });
    const students = await t.run((ctx) =>
      ctx.db
        .query("students")
        .withIndex("by_school", (q) => q.eq("schoolId", tenant.schoolId))
        .collect(),
    );
    expect(students).toHaveLength(1);
  });

  it("keeps never-subscribed (legacy) organizations fully functional", async () => {
    const t = convexTest(schema, modules);
    const ownerUser = await makeUser(t, "legacy@acme.test");
    const tenant = await provision(t, ownerUser, "Legacy");

    // No subscription record is invented for existing tenants.
    const subs = await t.run((ctx) => ctx.db.query("subscriptions").collect());
    expect(subs).toHaveLength(0);

    const view = await tenant.owner.query(api.billing.mySubscription, {
      organizationId: tenant.organizationId,
    });
    expect(view).toMatchObject({
      policy: "legacy",
      state: "legacy",
      plan: null,
      accessGranted: true,
      status: null,
    });
    expect(view.entitlements).toMatchObject({
      library: true,
      transport: true,
      examinations: true,
      hrPayroll: true,
      exports: true,
      advancedReports: true,
    });

    // Feature-gated and usage-gated operations both work without a plan.
    await tenant.owner.mutation(api.library.createLibraryBook, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      title: "Legacy Reads",
      materialType: "book",
    });
    await tenant.owner.mutation(api.school.createBranch, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      name: "Second Campus",
      code: "sc",
      addressLine1: "9 Legacy Lane",
      city: "Pune",
      state: "Maharashtra",
      postalCode: "411001",
      country: "India",
      phone: "+91 98765 43210",
      email: "second@legacy.test",
    });
    const branches = await t.run(async (ctx) =>
      ctx.db
        .query("branches")
        .withIndex("by_organization", (q) =>
          q.eq("organizationId", tenant.organizationId),
        )
        .collect(),
    );
    expect(branches).toHaveLength(2);
  });
});

/* -------------------------------------------------------------------------- */
/* Invoices, payments and provider events                                      */
/* -------------------------------------------------------------------------- */

describe("billing records", () => {
  it("issues each billing period once and computes totals in minor units", async () => {
    const t = convexTest(schema, modules);
    const admin = await makePlatformAdmin(t);
    const ownerUser = await makeUser(t, "inv@acme.test");
    const tenant = await provision(t, ownerUser, "Invoicing");
    const plan = await createPlan(admin, { code: "paid" });

    const assigned = await admin.mutation(api.billing.assignPlan, {
      organizationId: tenant.organizationId,
      planId: plan.planId,
    });
    expect(assigned.invoiceId).toBeTruthy();

    let invoices = await admin.query(api.billing.invoicesList, {});
    expect(invoices.items).toHaveLength(1);
    expect(invoices.items[0]).toMatchObject({
      currency: "INR",
      subtotalMinor: 99_900,
      taxMinor: 0,
      totalMinor: 99_900,
      paidMinor: 0,
      outstandingMinor: 99_900,
      status: "issued",
      planCode: "PAID",
    });
    const firstNumber = invoices.items[0].number;

    // Re-issuing the exact same period is idempotent — no duplicate row.
    const sub = await t.run(async (ctx) =>
      (await ctx.db.query("subscriptions").collect())[0],
    );
    const replay = await admin.mutation(api.billing.issueInvoice, {
      organizationId: tenant.organizationId,
      periodStart: sub.currentPeriodStart!,
      periodEnd: sub.currentPeriodEnd!,
    });
    expect(replay.created).toBe(false);
    expect(replay.invoiceId).toBe(assigned.invoiceId);
    invoices = await admin.query(api.billing.invoicesList, {});
    expect(invoices.items).toHaveLength(1);

    // A tax rate applies only when explicitly configured (basis points).
    await t.run(async (ctx) =>
      savePlatformSetting(ctx, {
        key: "billing.tax_rate_bp",
        value: "1800",
        type: "number",
      }),
    );
    const taxed = await admin.mutation(api.billing.issueInvoice, {
      organizationId: tenant.organizationId,
      periodStart: sub.currentPeriodEnd!,
      periodEnd: sub.currentPeriodEnd! + 30 * DAY_MS,
    });
    expect(taxed.created).toBe(true);
    invoices = await admin.query(api.billing.invoicesList, {});
    const taxedRow = invoices.items.find((row) => row.id === taxed.invoiceId)!;
    expect(taxedRow.taxRateBp).toBe(1800);
    expect(taxedRow.taxMinor).toBe(17_982); // round(99900 × 1800 / 10000)
    expect(taxedRow.totalMinor).toBe(117_882);
    expect(taxedRow.number).not.toBe(firstNumber);

    // Free plans are never invoiced.
    const freePlan = await createPlan(admin, {
      code: "free",
      priceMinor: 0,
      entitlements: { maxActiveStudents: 50 },
    });
    const freeOwner = await makeUser(t, "free@acme.test");
    const freeTenant = await provision(t, freeOwner, "Freebie");
    await admin.mutation(api.billing.assignPlan, {
      organizationId: freeTenant.organizationId,
      planId: freePlan.planId,
    });
    await expect(
      admin.mutation(api.billing.issueInvoice, {
        organizationId: freeTenant.organizationId,
        periodStart: Date.now(),
        periodEnd: Date.now() + 30 * DAY_MS,
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });
  });

  it("keeps issued invoice terms immutable when the plan changes", async () => {
    const t = convexTest(schema, modules);
    const admin = await makePlatformAdmin(t);
    const ownerUser = await makeUser(t, "snap@acme.test");
    const tenant = await provision(t, ownerUser, "Snapshot");
    const plan = await createPlan(admin, { code: "snap" });

    const assigned = await admin.mutation(api.billing.assignPlan, {
      organizationId: tenant.organizationId,
      planId: plan.planId,
    });

    // A commercial edit versions the plan…
    await admin.mutation(api.billing.updatePlan, {
      planId: plan.planId,
      priceMinor: 199_900,
    });
    const plans = await admin.query(api.billing.plans, {});
    expect(plans.find((row) => row.id === plan.planId)?.priceMinor).toBe(199_900);

    // …but neither the issued invoice nor the subscriber snapshot moves.
    const invoices = await admin.query(api.billing.invoicesList, {});
    const invoice = invoices.items.find((row) => row.id === assigned.invoiceId)!;
    expect(invoice.totalMinor).toBe(99_900);
    const mine = await tenant.owner.query(api.billing.mySubscription, {
      organizationId: tenant.organizationId,
    });
    expect(mine.plan).toMatchObject({ priceMinor: 99_900 });
    const sub = await t.run((ctx) => ctx.db.query("subscriptions").collect());
    expect(sub[0].planSnapshot?.priceMinor).toBe(99_900);

    // A correction therefore needs void + reissue, never an in-place edit.
    const wrongPeriod = await admin.mutation(api.billing.issueInvoice, {
      organizationId: tenant.organizationId,
      periodStart: Date.now() + 60 * DAY_MS,
      periodEnd: Date.now() + 90 * DAY_MS,
    });
    await admin.mutation(api.billing.voidInvoice, {
      invoiceId: wrongPeriod.invoiceId,
      reason: "Wrong billing period — reissued.",
    });
    const afterVoid = await admin.query(api.billing.invoicesList, {});
    const voidedRow = afterVoid.items.find(
      (row) => row.id === wrongPeriod.invoiceId,
    );
    expect(voidedRow?.status).toBe("void");
    expect(voidedRow?.totalMinor).toBe(99_900); // terms stay readable, immutable
  });

  it("records manual payments idempotently and settles the subscription", async () => {
    const t = convexTest(schema, modules);
    const admin = await makePlatformAdmin(t);
    const ownerUser = await makeUser(t, "pay@acme.test");
    const tenant = await provision(t, ownerUser, "Paying");
    const plan = await createPlan(admin, { code: "paying" });
    const assigned = await admin.mutation(api.billing.assignPlan, {
      organizationId: tenant.organizationId,
      planId: plan.planId,
    });
    const invoiceId = assigned.invoiceId!;

    // Amounts must be positive whole minor units.
    await expect(
      admin.mutation(api.billing.recordPayment, {
        invoiceId,
        amountMinor: 0,
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });
    await expect(
      admin.mutation(api.billing.recordPayment, {
        invoiceId,
        amountMinor: -100,
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    // Fall past due first, so settling must also restore the subscription.
    await admin.mutation(api.billing.overrideSubscriptionStatus, {
      organizationId: tenant.organizationId,
      status: "past_due",
      reason: "Renewal invoice outstanding.",
    });

    const settled = await admin.mutation(api.billing.recordPayment, {
      invoiceId,
      amountMinor: 99_900,
      reference: "NEFT-2261",
      externalEventId: "op-settle-1",
      note: "Bank transfer received",
    });
    expect(settled).toMatchObject({
      duplicate: false,
      invoiceStatus: "paid",
      subscriptionRestored: true,
    });

    // Replay of the same reference never double-posts.
    const replay = await admin.mutation(api.billing.recordPayment, {
      invoiceId,
      amountMinor: 99_900,
      externalEventId: "op-settle-1",
    });
    expect(replay.duplicate).toBe(true);
    const rows = await t.run((ctx) =>
      ctx.db.query("subscriptionPayments").collect(),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      amountMinor: 99_900,
      currency: "INR",
      method: "manual",
      provider: "manual",
      status: "succeeded",
    });
    const invoice = await t.run((ctx) => ctx.db.get(invoiceId));
    expect(invoice).toMatchObject({ paidMinor: 99_900, status: "paid" });

    // An invoice with recorded money can never be voided away.
    await expect(
      admin.mutation(api.billing.voidInvoice, {
        invoiceId,
        reason: "Trying to erase a settled invoice.",
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    const sub = await t.run((ctx) => ctx.db.query("subscriptions").collect());
    expect(sub[0].status).toBe("active");

    // Partial payments keep the invoice open.
    const second = await admin.mutation(api.billing.issueInvoice, {
      organizationId: tenant.organizationId,
      periodStart: sub[0].currentPeriodEnd!,
      periodEnd: sub[0].currentPeriodEnd! + 30 * DAY_MS,
    });
    const partial = await admin.mutation(api.billing.recordPayment, {
      invoiceId: second.invoiceId,
      amountMinor: 40_000,
    });
    expect(partial.invoiceStatus).toBe("issued");
    const secondRow = await t.run((ctx) => ctx.db.get(second.invoiceId));
    expect(secondRow).toMatchObject({ paidMinor: 40_000, status: "issued" });
  });

  it("handles provider events idempotently and rejects unverified signatures", async () => {
    const t = convexTest(schema, modules);
    const admin = await makePlatformAdmin(t);
    const ownerUser = await makeUser(t, "evt@acme.test");
    const tenant = await provision(t, ownerUser, "Events");
    const plan = await createPlan(admin, { code: "events" });
    const assigned = await admin.mutation(api.billing.assignPlan, {
      organizationId: tenant.organizationId,
      planId: plan.planId,
    });

    const first = await admin.mutation(api.billing.recordPaymentEvent, {
      provider: "manual",
      externalEventId: "evt-0001",
      type: "payment.succeeded",
      signatureValidated: true,
      invoiceId: assigned.invoiceId!,
    });
    expect(first).toMatchObject({ duplicate: false, status: "processed" });

    // Re-delivery (and late/out-of-order redelivery) is acknowledged, not
    // reprocessed — the original outcome is returned as-is.
    const replay = await admin.mutation(api.billing.recordPaymentEvent, {
      provider: "manual",
      externalEventId: "evt-0001",
      type: "payment.succeeded",
      signatureValidated: true,
      invoiceId: assigned.invoiceId!,
    });
    expect(replay).toMatchObject({
      duplicate: true,
      status: "processed",
      eventId: first.eventId,
    });
    const events = await t.run((ctx) =>
      ctx.db.query("paymentEvents").collect(),
    );
    expect(events).toHaveLength(1);

    // An event whose signature could not be verified is stored as failed and
    // is never treated as a successful payment.
    const bad = await admin.mutation(api.billing.recordPaymentEvent, {
      provider: "manual",
      externalEventId: "evt-0002",
      type: "payment.succeeded",
      signatureValidated: false,
      invoiceId: assigned.invoiceId!,
      error: "HMAC mismatch",
    });
    expect(bad).toMatchObject({ duplicate: false, status: "failed" });
    const stored = await t.run((ctx) =>
      ctx.db.query("paymentEvents").collect(),
    );
    const failedRow = stored.find((row) => row.externalEventId === "evt-0002")!;
    expect(failedRow.status).toBe("failed");
    expect(failedRow.signatureValidated).toBe(false);
    expect(failedRow.error).toContain("HMAC mismatch");

    // The failed event stays failed on replay — it cannot "become" processed.
    const refailed = await admin.mutation(api.billing.recordPaymentEvent, {
      provider: "manual",
      externalEventId: "evt-0002",
      type: "payment.succeeded",
      signatureValidated: true,
    });
    expect(refailed).toMatchObject({ duplicate: true, status: "failed" });

    // Both deliveries are in the audit trail.
    const audits = await t.run((ctx) =>
      ctx.db
        .query("auditLogs")
        .withIndex("by_action_created", (q) =>
          q.eq("action", "billing.payment_event.received"),
        )
        .collect(),
    );
    expect(audits).toHaveLength(2);
    expect(audits.map((row) => row.outcome).sort()).toEqual([
      "failure",
      "success",
    ]);
  });

  it("separates invoiced, collected, outstanding and refunded revenue", async () => {
    const t = convexTest(schema, modules);
    const admin = await makePlatformAdmin(t);
    const ownerUser = await makeUser(t, "rev@acme.test");
    const tenant = await provision(t, ownerUser, "Revenue");
    const plan = await createPlan(admin, { code: "revenue" });
    const assigned = await admin.mutation(api.billing.assignPlan, {
      organizationId: tenant.organizationId,
      planId: plan.planId,
    });
    const invoiceId = assigned.invoiceId!;

    // Mixed payment outcomes, recorded straight to the ledger for the test.
    await t.run(async (ctx) => {
      const base = {
        organizationId: tenant.organizationId,
        invoiceId,
        currency: "INR",
        method: "manual" as const,
        provider: "manual",
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      await ctx.db.insert("subscriptionPayments", {
        ...base,
        amountMinor: 50_000,
        status: "succeeded",
        receivedAt: Date.now(),
      });
      await ctx.db.insert("subscriptionPayments", {
        ...base,
        amountMinor: 20_000,
        status: "refunded",
        receivedAt: Date.now(),
      });
      await ctx.db.insert("subscriptionPayments", {
        ...base,
        amountMinor: 10_000,
        status: "pending",
        receivedAt: Date.now(),
      });
      await ctx.db.insert("subscriptionPayments", {
        ...base,
        amountMinor: 5_000,
        status: "failed",
        receivedAt: Date.now(),
      });
    });

    const dash = await admin.query(api.billing.billingDashboard, { days: 30 });
    expect(dash.reportingPeriod.days).toBe(30);
    expect(dash.organizationsWithSubscription).toBe(1);
    expect(dash.statusCounts.active).toBe(1);
    expect(dash.revenue).toMatchObject({
      invoicedMinor: 99_900,
      collectedMinor: 50_000, // only succeeded money counts as collected
      refundedMinor: 20_000, // refunds are reported separately, never netted
      outstandingMinor: 49_900,
      invoiceCount: 1,
      paymentCount: 1,
    });
    // Nothing fabricated: the unpaid invoice still shows as outstanding work.
    expect(dash.outstandingInvoices).toHaveLength(1);
    expect(dash.outstandingInvoices[0].outstandingMinor).toBe(99_900);
    expect(dash.planDistribution[0]).toMatchObject({
      plan: "REVENUE",
      subscriptions: 1,
    });
  });
});

/* -------------------------------------------------------------------------- */
/* Cancellation, renewals and dunning                                          */
/* -------------------------------------------------------------------------- */

describe("renewals and dunning", () => {
  it("schedules cancellation at period end and completes it on demand", async () => {
    const t = convexTest(schema, modules);
    const admin = await makePlatformAdmin(t);
    const ownerUser = await makeUser(t, "cancel@acme.test");
    const tenant = await provision(t, ownerUser, "Cancel");
    const plan = await createPlan(admin, { code: "cancels" });
    const assigned = await admin.mutation(api.billing.assignPlan, {
      organizationId: tenant.organizationId,
      planId: plan.planId,
    });
    const periodEnd = (await t.run((ctx) =>
      ctx.db.query("subscriptions").collect(),
    ))[0].currentPeriodEnd!;

    // The tenant may schedule its own cancellation (billing.manage is an
    // organization permission) — but only at the end of the paid period.
    await tenant.owner.mutation(api.billing.cancelMySubscription, {
      organizationId: tenant.organizationId,
      atPeriodEnd: true,
      reason: "Budget cut next term.",
    });
    const scheduled = await t.run((ctx) =>
      ctx.db.query("subscriptions").collect(),
    );
    expect(scheduled[0]).toMatchObject({
      status: "active",
      cancelAtPeriodEnd: true,
      endsAt: periodEnd,
    });
    expect(scheduled[0].canceledAt).toBeDefined();
    const events = await tenant.owner.query(api.billing.mySubscriptionEvents, {
      organizationId: tenant.organizationId,
    });
    expect(events.some((event) => event.type === "cancel_scheduled")).toBe(true);

    // Once the paid period is over, on-demand processing completes it.
    await t.run(async (ctx) => {
      const row = (await ctx.db.query("subscriptions").collect())[0];
      await ctx.db.patch(row._id, { endsAt: Date.now() - DAY_MS });
    });
    await admin.mutation(api.billing.processRenewals, {});
    const finished = await t.run((ctx) =>
      ctx.db.query("subscriptions").collect(),
    );
    expect(finished[0].status).toBe("canceled");

    // Immediate cancellation (platform path) ends access at once.
    const owner2 = await makeUser(t, "cancel2@acme.test");
    const tenant2 = await provision(t, owner2, "CancelNow");
    await admin.mutation(api.billing.assignPlan, {
      organizationId: tenant2.organizationId,
      planId: plan.planId,
    });
    await admin.mutation(api.billing.cancelSubscription, {
      organizationId: tenant2.organizationId,
      atPeriodEnd: false,
      reason: "Fraud investigation.",
    });
    const immediate = await t.run((ctx) =>
      ctx.db
        .query("subscriptions")
        .withIndex("by_organization", (q) =>
          q.eq("organizationId", tenant2.organizationId),
        )
        .first(),
    );
    expect(immediate).toMatchObject({ status: "canceled" });
    expect(immediate!.endsAt).toBeLessThanOrEqual(Date.now());
    // The unpaid invoice issued at assignment still exists — history preserved.
    const invoices = await admin.query(api.billing.invoicesList, {});
    expect(
      invoices.items.filter(
        (row) => row.organizationId === tenant2.organizationId,
      ),
    ).toHaveLength(1);
    expect(assigned.invoiceId).toBeTruthy();
  });

  it("applies grace windows and renews only paid periods", async () => {
    const t = convexTest(schema, modules);
    const admin = await makePlatformAdmin(t);
    const ownerA = await makeUser(t, "grace@acme.test");
    const orgA = await provision(t, ownerA, "Graceful");
    const ownerB = await makeUser(t, "renew@acme.test");
    const orgB = await provision(t, ownerB, "Renewing");
    const plan = await createPlan(admin, { code: "dunning" });

    await admin.mutation(api.billing.assignPlan, {
      organizationId: orgA.organizationId,
      planId: plan.planId,
    });
    const assignedB = await admin.mutation(api.billing.assignPlan, {
      organizationId: orgB.organizationId,
      planId: plan.planId,
    });

    // A) Past due beyond its grace window → suspended, with an event.
    await admin.mutation(api.billing.overrideSubscriptionStatus, {
      organizationId: orgA.organizationId,
      status: "past_due",
      reason: "Two reminders unanswered.",
    });
    await t.run(async (ctx) => {
      const row = (await ctx.db.query("subscriptions").collect()).find(
        (entry) => entry.organizationId === orgA.organizationId,
      )!;
      await ctx.db.patch(row._id, { graceUntil: Date.now() - DAY_MS });
    });
    const graceRun = await admin.mutation(api.billing.processRenewals, {});
    expect(graceRun.suspendedForGrace).toBe(1);
    const afterGrace = await t.run((ctx) =>
      ctx.db
        .query("subscriptions")
        .withIndex("by_organization", (q) =>
          q.eq("organizationId", orgA.organizationId),
        )
        .first(),
    );
    expect(afterGrace!.status).toBe("suspended");

    // B) A renewal due with an unpaid invoice → past due, not silent renewal.
    await t.run(async (ctx) => {
      const row = (await ctx.db.query("subscriptions").collect()).find(
        (entry) => entry.organizationId === orgB.organizationId,
      )!;
      const pastStart = Date.now() - 60 * DAY_MS;
      const pastEnd = Date.now() - DAY_MS;
      await ctx.db.patch(row._id, {
        currentPeriodStart: pastStart,
        currentPeriodEnd: pastEnd,
      });
      // Keep the issued invoice aligned with the subscription period, so the
      // renewal logic finds it and can see that it is unpaid.
      const issued = await ctx.db
        .query("subscriptionInvoices")
        .withIndex("by_subscription", (q) =>
          q.eq("subscriptionId", row._id),
        )
        .collect();
      for (const invoice of issued) {
        await ctx.db.patch(invoice._id, {
          periodStart: pastStart,
          periodEnd: pastEnd,
        });
      }
    });
    const dueRun = await admin.mutation(api.billing.processRenewals, {});
    expect(dueRun.suspendedForGrace).toBe(1);
    expect(dueRun.periodsRenewed).toBe(0);
    const pastDueB = await t.run((ctx) =>
      ctx.db
        .query("subscriptions")
        .withIndex("by_organization", (q) =>
          q.eq("organizationId", orgB.organizationId),
        )
        .first(),
    );
    expect(pastDueB!.status).toBe("past_due");
    expect(pastDueB!.graceUntil).toBeGreaterThan(Date.now());
    const pastDueEvents = await t.run((ctx) =>
      ctx.db.query("subscriptionEvents").collect(),
    );
    expect(
      pastDueEvents.some((event) => event.type === "renewal_past_due"),
    ).toBe(true);

    // C) Settling the invoice restores the subscription…
    await admin.mutation(api.billing.recordPayment, {
      invoiceId: assignedB.invoiceId!,
      amountMinor: 99_900,
      externalEventId: "renewal-settle-1",
    });
    const restored = await t.run((ctx) =>
      ctx.db
        .query("subscriptions")
        .withIndex("by_organization", (q) =>
          q.eq("organizationId", orgB.organizationId),
        )
        .first(),
    );
    expect(restored!.status).toBe("active");

    // …and the next run rolls the period forward and invoices the new one.
    const renewRun = await admin.mutation(api.billing.processRenewals, {});
    expect(renewRun.periodsRenewed).toBe(1);
    expect(renewRun.invoicesIssued).toBe(1);
    const renewed = await t.run((ctx) =>
      ctx.db
        .query("subscriptions")
        .withIndex("by_organization", (q) =>
          q.eq("organizationId", orgB.organizationId),
        )
        .first(),
    );
    expect(renewed!.currentPeriodEnd).toBeGreaterThan(Date.now());
    const events = await t.run((ctx) =>
      ctx.db.query("subscriptionEvents").collect(),
    );
    expect(events.some((event) => event.type === "renewal_processed")).toBe(
      true,
    );
    const orgBInvoices = await admin.query(api.billing.invoicesList, {
      organizationId: orgB.organizationId,
    });
    expect(orgBInvoices.items).toHaveLength(2);
  });
});

/* -------------------------------------------------------------------------- */
/* Tenant isolation, tenant portal and audit                                   */
/* -------------------------------------------------------------------------- */

describe("billing security", () => {
  it("isolates tenant billing data and separates it from the control plane", async () => {
    const t = convexTest(schema, modules);
    const admin = await makePlatformAdmin(t);
    const ownerA = await makeUser(t, "iso-a@acme.test");
    const orgA = await provision(t, ownerA, "IsoA");
    const ownerB = await makeUser(t, "iso-b@acme.test");
    const orgB = await provision(t, ownerB, "IsoB");
    const plan = await createPlan(admin, { code: "isolation" });
    await admin.mutation(api.billing.assignPlan, {
      organizationId: orgB.organizationId,
      planId: plan.planId,
    });

    // Cross-tenant reads are refused — membership, not possession of an id.
    for (const call of [
      () =>
        orgA.owner.query(api.billing.mySubscription, {
          organizationId: orgB.organizationId,
        }),
      () =>
        orgA.owner.query(api.billing.myInvoices, {
          organizationId: orgB.organizationId,
        }),
      () =>
        orgA.owner.query(api.billing.myPayments, {
          organizationId: orgB.organizationId,
        }),
      () =>
        orgA.owner.query(api.billing.mySubscriptionEvents, {
          organizationId: orgB.organizationId,
        }),
      () =>
        orgA.owner.query(api.billing.myAvailablePlans, {
          organizationId: orgB.organizationId,
        }),
    ]) {
      await expect(call()).rejects.toMatchObject({
        data: { code: "FORBIDDEN" },
      });
    }

    // Cross-tenant writes are refused too.
    await expect(
      orgA.owner.mutation(api.billing.cancelMySubscription, {
        organizationId: orgB.organizationId,
        atPeriodEnd: false,
      }),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });
    await expect(
      orgA.owner.mutation(api.billing.requestPlanChange, {
        organizationId: orgB.organizationId,
        targetPlanId: plan.planId,
      }),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });

    // Tenants can never reach platform billing administration.
    for (const call of [
      () => orgA.owner.query(api.billing.subscriptionsAdminList, {}),
      () => orgA.owner.query(api.billing.invoicesList, {}),
      () => orgA.owner.query(api.billing.billingDashboard, { days: 30 }),
      () => orgA.owner.query(api.billing.exportInvoices, {}),
      () =>
        orgA.owner.mutation(api.billing.overrideSubscriptionStatus, {
          organizationId: orgA.organizationId,
          status: "active",
          reason: "Tenant tries to un-suspend itself.",
        }),
      () => orgA.owner.mutation(api.billing.processRenewals, {}),
    ]) {
      await expect(call()).rejects.toMatchObject({
        data: { code: "FORBIDDEN" },
      });
    }

    // Anonymous callers never reach billing data.
    await expect(
      t.query(api.billing.mySubscription, {
        organizationId: orgA.organizationId,
      }),
    ).rejects.toMatchObject({ data: { code: "UNAUTHENTICATED" } });

    // The tenant's own portal works: plan list, request, invoices, events.
    const available = await orgA.owner.query(api.billing.myAvailablePlans, {
      organizationId: orgA.organizationId,
    });
    expect(available.map((row) => row.code)).toEqual(["ISOLATION"]);
    expect(available[0].isCurrent).toBe(false);
    const requested = await orgA.owner.mutation(api.billing.requestPlanChange, {
      organizationId: orgA.organizationId,
      targetPlanId: plan.planId,
      reason: "We need the paid tier.",
    });
    expect(requested.targetPlan).toBe("ISOLATION");
    const portalEvents = await orgA.owner.query(api.billing.mySubscriptionEvents, {
      organizationId: orgA.organizationId,
    });
    expect(
      portalEvents.some((event) => event.type === "plan_change_requested"),
    ).toBe(true);
    // Org A has no subscription, so its billing portal shows the legacy view.
    const portal = await orgA.owner.query(api.billing.mySubscription, {
      organizationId: orgA.organizationId,
    });
    expect(portal.policy).toBe("legacy");
  });

  it("audits plan, subscription, invoice and payment actions", async () => {
    const t = convexTest(schema, modules);
    const admin = await makePlatformAdmin(t);
    const ownerUser = await makeUser(t, "audit@acme.test");
    const tenant = await provision(t, ownerUser, "Audited");

    const plan = await createPlan(admin, { code: "audited" });
    await admin.mutation(api.billing.updatePlan, {
      planId: plan.planId,
      priceMinor: 129_900,
    });
    const assigned = await admin.mutation(api.billing.assignPlan, {
      organizationId: tenant.organizationId,
      planId: plan.planId,
    });
    await admin.mutation(api.billing.recordPayment, {
      invoiceId: assigned.invoiceId!,
      amountMinor: 129_900,
      reference: "AUDIT-REF-1",
    });
    await admin.mutation(api.billing.overrideSubscriptionStatus, {
      organizationId: tenant.organizationId,
      status: "past_due",
      reason: "Audit trail check.",
    });
    await admin.mutation(api.billing.cancelSubscription, {
      organizationId: tenant.organizationId,
      atPeriodEnd: true,
      reason: "End of engagement.",
    });
    await admin.mutation(api.billing.archivePlan, { planId: plan.planId });

    const actions = await t.run(async (ctx) =>
      (
        await ctx.db
          .query("auditLogs")
          .withIndex("by_action_created", (q) =>
            q.gte("action", "billing."),
          )
          .collect()
      ).map((row) => row.action),
    );
    for (const expected of [
      "billing.plan.created",
      "billing.plan.updated",
      "billing.subscription.created",
      "billing.invoice.issued",
      "billing.payment.recorded",
      "billing.subscription.override",
      "billing.subscription.canceled",
      "billing.plan.archived",
    ]) {
      expect(actions).toContain(expected);
    }

    // Every billing audit row carries the acting platform user.
    const rows = await t.run((ctx) =>
      ctx.db
        .query("auditLogs")
        .withIndex("by_action_created", (q) => q.gte("action", "billing."))
        .collect(),
    );
    expect(rows.length).toBeGreaterThanOrEqual(8);
    expect(
      rows.every(
        (row) => row.actorUserId !== undefined && row.outcome === "success",
      ),
    ).toBe(true);
    // The money metadata is captured for reconciliation.
    const paymentRow = rows.find(
      (row) => row.action === "billing.payment.recorded",
    )!;
    expect(paymentRow.metadata).toMatchObject({
      amountMinor: 129_900,
      currency: "INR",
      invoiceStatus: "paid",
    });
  });
});
