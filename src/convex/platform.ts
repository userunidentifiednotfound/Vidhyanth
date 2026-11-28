import { v } from "convex/values";
import { Id } from "./_generated/dataModel";
import { mutation, query } from "./_generated/server";
import { appError } from "./lib/errors";
import { writeAudit } from "./lib/audit";
import { loadAccess, type Access } from "./lib/authz";
import { ensureRbacSeeded } from "./lib/rbacSeed";
import { savePlatformSetting } from "./lib/settings";
import { slugify } from "./lib/tokens";
import {
  PermissionKey,
  ROLE_DEFINITIONS,
  ROLE_KEYS,
  isRoleKey,
  roleLabel,
} from "./rbac";

/**
 * Phase 3 — platform control plane.
 *
 * Authorization model: platform authority lives on a *platform-scoped*
 * membership. `requirePlatform` below resolves the caller, their active
 * memberships, and only considers memberships whose scope is "platform" — a
 * school or organization membership can never satisfy a platform permission,
 * and a platform membership never grants school-record access.
 *
 * Every mutation validates its input, verifies the permission again on the
 * server, and writes an audit entry.
 */

const MAX_PAGE = 100;

function paginate<T>(rows: T[], page: number, limit: number) {
  const safeLimit = Math.min(Math.max(limit, 1), MAX_PAGE);
  const safePage = Math.max(page, 1);
  const start = (safePage - 1) * safeLimit;
  return {
    items: rows.slice(start, start + safeLimit),
    total: rows.length,
    page: safePage,
    limit: safeLimit,
    totalPages: Math.max(1, Math.ceil(rows.length / safeLimit)),
  };
}

function highestPlatformRank(access: Access): number {
  let rank = 0;
  for (const entry of access.memberships) {
    if (entry.membership.scope !== "platform") continue;
    for (const key of entry.roleKeys) {
      if (isRoleKey(key)) rank = Math.max(rank, ROLE_DEFINITIONS[key].rank);
    }
  }
  return rank;
}

/**
 * Requires an authenticated, active account with a platform membership that
 * grants `permission`. Exported so platform-level billing (Phase 12) reuses
 * the exact same control-plane check instead of re-implementing it.
 */
export async function requirePlatform(
  ctx: Parameters<typeof loadAccess>[0],
  permission: PermissionKey,
) {
  const access = await loadAccess(ctx);
  const platformMemberships = access.memberships.filter(
    (entry) => entry.membership.scope === "platform",
  );

  if (platformMemberships.length === 0) {
    throw appError("FORBIDDEN", "Platform access is required for this action.");
  }

  const granted = new Set<PermissionKey>();
  for (const entry of platformMemberships) {
    for (const key of entry.permissions) granted.add(key);
  }

  if (!granted.has(permission)) {
    throw appError(
      "FORBIDDEN",
      "You do not have permission to perform this action.",
    );
  }

  return {
    access,
    permissions: Array.from(granted),
    roleKeys: Array.from(
      new Set(platformMemberships.flatMap((entry) => entry.roleKeys)),
    ),
    platformMemberships,
    rank: highestPlatformRank(access),
  };
}

/* -------------------------------------------------------------------------- */
/* Access / session                                                           */
/* -------------------------------------------------------------------------- */

/** What the current person may do in the platform console. Drives the shell. */
export const myPlatformAccess = query({
  args: {},
  handler: async (ctx) => {
    const access = await loadAccess(ctx);
    const platformMemberships = access.memberships.filter(
      (entry) => entry.membership.scope === "platform",
    );
    const permissions = Array.from(
      new Set(platformMemberships.flatMap((entry) => entry.permissions)),
    ) as PermissionKey[];
    const roleKeys = Array.from(
      new Set(platformMemberships.flatMap((entry) => entry.roleKeys)),
    );

    return {
      user: {
        id: access.userId,
        name: access.user.name ?? "",
        email: access.user.email ?? "",
      },
      hasPlatformAccess: permissions.length > 0,
      permissions,
      roleKeys,
      roleLabels: roleKeys.map(roleLabel),
      isSuperAdmin: roleKeys.includes("super_admin"),
    };
  },
});

/* -------------------------------------------------------------------------- */
/* Overview                                                                   */
/* -------------------------------------------------------------------------- */

export const platformOverview = query({
  args: { days: v.optional(v.number()) },
  handler: async (ctx, args) => {
    await requirePlatform(ctx, "organization.read");

    const days = Math.min(Math.max(args.days ?? 30, 1), 365);
    const rangeStart = Date.now() - days * 24 * 60 * 60 * 1000;

    const organizations = await ctx.db.query("organizations").collect();
    const schools = await ctx.db.query("schools").collect();
    const branches = await ctx.db.query("branches").collect();
    const users = await ctx.db.query("users").collect();
    const memberships = await ctx.db.query("memberships").collect();
    const invitations = await ctx.db.query("invitations").collect();
    const leads = await ctx.db.query("leads").collect();
    const demos = await ctx.db.query("demoRequests").collect();
    const subscriptions = await ctx.db.query("subscriptions").collect();
    const subscriptionInvoices = await ctx.db
      .query("subscriptionInvoices")
      .collect();
    const subscriptionPayments = await ctx.db
      .query("subscriptionPayments")
      .collect();
    const plans = await ctx.db.query("plans").collect();
    const tickets = await ctx.db.query("tickets").collect();

    const activeMembershipsByOrg = new Map<string, number>();
    for (const membership of memberships) {
      if (membership.status !== "active" || !membership.organizationId) continue;
      const key = membership.organizationId as string;
      activeMembershipsByOrg.set(key, (activeMembershipsByOrg.get(key) ?? 0) + 1);
    }

    const awaitingOnboarding = organizations.filter(
      (org) =>
        org.status === "active" &&
        (activeMembershipsByOrg.get(org._id as string) ?? 0) === 0,
    ).length;

    const now = Date.now();
    const pendingInvitations = invitations.filter(
      (invitation) =>
        invitation.status === "pending" && invitation.expiresAt > now,
    ).length;

    const recentEvents = await ctx.db
      .query("auditLogs")
      .withIndex("by_created")
      .order("desc")
      .take(12);

    const recentOrganizations = [...organizations]
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, 6);

    const recentActivity = [];
    for (const event of recentEvents) {
      const actor = event.actorUserId
        ? await ctx.db.get(event.actorUserId)
        : null;
      recentActivity.push({
        id: event._id,
        action: event.action,
        outcome: event.outcome,
        resourceType: event.resourceType,
        createdAt: event.createdAt,
        actorName: actor?.name ?? actor?.email ?? null,
      });
    }

    const organizationRows = [];
    for (const org of recentOrganizations) {
      const orgSchools = schools.filter(
        (school) => school.organizationId === org._id,
      );
      const orgBranches = branches.filter(
        (branch) => branch.organizationId === org._id,
      );
      organizationRows.push({
        id: org._id,
        name: org.name,
        slug: org.slug,
        status: org.status,
        createdAt: org.createdAt,
        schoolCount: orgSchools.length,
        branchCount: orgBranches.length,
      });
    }

    const attention = [];
    const failedEvents = recentEvents.filter(
      (event) => event.outcome !== "success",
    );
    if (failedEvents.length > 0) {
      attention.push({
        id: "failed-events",
        label: `${failedEvents.length} denied or failed action${
          failedEvents.length === 1 ? "" : "s"
        } in recent activity`,
        href: "/app/platform/audit-logs?outcome=failure",
      });
    }
    const openTickets = tickets.filter(
      (ticket) => ticket.status === "open" || ticket.status === "in_progress",
    ).length;
    if (openTickets > 0) {
      attention.push({
        id: "open-tickets",
        label: `${openTickets} unresolved support ticket${
          openTickets === 1 ? "" : "s"
        }`,
        href: "/app/platform/support",
      });
    }
    if (awaitingOnboarding > 0) {
      attention.push({
        id: "awaiting-onboarding",
        label: `${awaitingOnboarding} organization${
          awaitingOnboarding === 1 ? "" : "s"
        } without an active member`,
        href: "/app/platform/organizations",
      });
    }
    const suspendedOrgs = organizations.filter(
      (org) => org.status === "suspended",
    ).length;
    if (suspendedOrgs > 0) {
      attention.push({
        id: "suspended-orgs",
        label: `${suspendedOrgs} suspended organization${
          suspendedOrgs === 1 ? "" : "s"
        }`,
        href: "/app/platform/organizations?status=suspended",
      });
    }

    /* Real SaaS revenue: invoiced is not collected. Void invoices are
     * excluded; refunds are reported separately from collections. */
    const liveInvoices = subscriptionInvoices.filter(
      (invoice) => invoice.status !== "void",
    );
    const succeededPayments = subscriptionPayments.filter(
      (payment) => payment.status === "succeeded",
    );
    const refundedPayments = subscriptionPayments.filter(
      (payment) => payment.status === "refunded",
    );
    const invoicedMinor = liveInvoices.reduce(
      (total, invoice) => total + invoice.totalMinor,
      0,
    );
    const collectedMinor = succeededPayments.reduce(
      (total, payment) => total + payment.amountMinor,
      0,
    );
    const refundedMinor = refundedPayments.reduce(
      (total, payment) => total + payment.amountMinor,
      0,
    );
    const currency =
      liveInvoices[0]?.currency ??
      subscriptions.find((sub) => sub.planSnapshot)?.planSnapshot?.currency ??
      null;

    const planCounts = new Map<string, number>();
    for (const sub of subscriptions) {
      planCounts.set(sub.plan, (planCounts.get(sub.plan) ?? 0) + 1);
    }
    const planDistribution = Array.from(planCounts.entries())
      .map(([code, subscribers]) => ({
        code,
        name: plans.find((plan) => plan.code === code)?.name ?? code,
        subscribers,
      }))
      .sort((a, b) => b.subscribers - a.subscribers);

    /* Six whole UTC months of persisted events, oldest first. */
    const monthKey = (date: Date) =>
      `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
    const monthly: Array<{
      month: string;
      organizations: number;
      schools: number;
      subscriptionsStarted: number;
      invoicedMinor: number;
      collectedMinor: number;
    }> = [];
    const bucketFor = (month: string) => {
      let bucket = monthly.find((entry) => entry.month === month);
      if (!bucket) {
        bucket = {
          month,
          organizations: 0,
          schools: 0,
          subscriptionsStarted: 0,
          invoicedMinor: 0,
          collectedMinor: 0,
        };
        monthly.push(bucket);
      }
      return bucket;
    };
    const nowDate = new Date();
    for (let index = 5; index >= 0; index -= 1) {
      const date = new Date(
        Date.UTC(nowDate.getUTCFullYear(), nowDate.getUTCMonth() - index, 1),
      );
      bucketFor(monthKey(date));
    }
    for (const org of organizations) {
      const bucket = monthly.find(
        (entry) => entry.month === monthKey(new Date(org.createdAt)),
      );
      if (bucket) bucket.organizations += 1;
    }
    for (const school of schools) {
      const bucket = monthly.find(
        (entry) => entry.month === monthKey(new Date(school.createdAt)),
      );
      if (bucket) bucket.schools += 1;
    }
    for (const sub of subscriptions) {
      const bucket = monthly.find(
        (entry) => entry.month === monthKey(new Date(sub.startDate)),
      );
      if (bucket) bucket.subscriptionsStarted += 1;
    }
    for (const invoice of liveInvoices) {
      const bucket = monthly.find(
        (entry) => entry.month === monthKey(new Date(invoice.createdAt)),
      );
      if (bucket) bucket.invoicedMinor += invoice.totalMinor;
    }
    for (const payment of succeededPayments) {
      const bucket = monthly.find(
        (entry) => entry.month === monthKey(new Date(payment.createdAt)),
      );
      if (bucket) bucket.collectedMinor += payment.amountMinor;
    }
    monthly.sort((a, b) => a.month.localeCompare(b.month));

    return {
      range: { days, rangeStart },
      organizations: {
        total: organizations.length,
        active: organizations.filter((org) => org.status === "active").length,
        suspended: suspendedOrgs,
        archived: organizations.filter((org) => org.status === "archived").length,
        awaitingOnboarding,
      },
      schools: {
        total: schools.length,
        active: schools.filter((school) => school.status === "active").length,
        branches: branches.length,
      },
      people: {
        total: users.length,
        active: users.filter((user) => (user.status ?? "active") === "active")
          .length,
        suspended: users.filter((user) => user.status === "suspended").length,
        pendingInvitations,
      },
      pipeline: {
        newDemoRequests: demos.filter((demo) => demo.status === "new").length,
        newLeads: leads.filter((lead) => lead.status === "new").length,
        qualifiedLeads: leads.filter((lead) => lead.status === "qualified")
          .length,
        convertedLeads: leads.filter((lead) => lead.status === "converted")
          .length,
      },
      billing: {
        tracked: subscriptions.length,
        active: subscriptions.filter((sub) => sub.status === "active").length,
        trial: subscriptions.filter((sub) => sub.status === "trial").length,
        pastDue: subscriptions.filter((sub) => sub.status === "past_due").length,
        suspended: subscriptions.filter((sub) => sub.status === "suspended")
          .length,
        canceled: subscriptions.filter((sub) => sub.status === "canceled")
          .length,
        expired: subscriptions.filter((sub) => sub.status === "expired").length,
        paused: subscriptions.filter((sub) => sub.status === "paused").length,
        currency,
        revenue: {
          invoicedMinor,
          collectedMinor,
          outstandingMinor: Math.max(0, invoicedMinor - collectedMinor),
          refundedMinor,
          invoiceCount: liveInvoices.length,
          paymentCount: succeededPayments.length,
        },
        planDistribution,
      },
      trends: { months: monthly },
      support: {
        open: openTickets,
      },
      recentActivity,
      recentOrganizations: organizationRows,
      attention,
    };
  },
});

/* -------------------------------------------------------------------------- */
/* Organizations                                                              */
/* -------------------------------------------------------------------------- */

export const organizations = query({
  args: {
    search: v.optional(v.string()),
    status: v.optional(v.string()),
    page: v.optional(v.number()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await requirePlatform(ctx, "organization.read");

    const search = (args.search ?? "").trim().toLowerCase();
    const status = (args.status ?? "").trim().toLowerCase();

    const all = await ctx.db.query("organizations").collect();
    const schools = await ctx.db.query("schools").collect();
    const memberships = await ctx.db.query("memberships").collect();

    const rows = [];
    for (const org of all) {
      if (status && org.status !== status) continue;
      if (
        search &&
        !org.name.toLowerCase().includes(search) &&
        !org.slug.toLowerCase().includes(search)
      ) {
        continue;
      }
      const orgSchools = schools.filter(
        (school) => school.organizationId === org._id,
      );
      const activeMembers = memberships.filter(
        (membership) =>
          membership.organizationId === org._id &&
          membership.status === "active",
      ).length;

      rows.push({
        id: org._id,
        name: org.name,
        slug: org.slug,
        status: org.status,
        createdAt: org.createdAt,
        updatedAt: org.updatedAt,
        schoolCount: orgSchools.length,
        activeSchoolCount: orgSchools.filter(
          (school) => school.status === "active",
        ).length,
        memberCount: activeMembers,
        onboarding: activeMembers === 0 ? "awaiting" : "active",
      });
    }

    rows.sort((a, b) => a.name.localeCompare(b.name));
    return paginate(rows, args.page ?? 1, args.limit ?? 20);
  },
});

export const organization = query({
  args: { organizationId: v.id("organizations") },
  handler: async (ctx, args) => {
    await requirePlatform(ctx, "organization.read");

    const org = await ctx.db.get(args.organizationId);
    if (!org) throw appError("NOT_FOUND", "That organization is not available.");

    const schools = await ctx.db
      .query("schools")
      .withIndex("by_organization", (q) =>
        q.eq("organizationId", args.organizationId),
      )
      .collect();

    const branches = await ctx.db
      .query("branches")
      .withIndex("by_organization", (q) =>
        q.eq("organizationId", args.organizationId),
      )
      .collect();

    const memberships = await ctx.db
      .query("memberships")
      .withIndex("by_organization_status", (q) =>
        q.eq("organizationId", args.organizationId),
      )
      .collect();

    // Only people who hold a membership here; role names come from the
    // membership's own grants, never from the request.
    const members = [];
    for (const membership of memberships) {
      const user = await ctx.db.get(membership.userId);
      if (!user) continue;
      const grants = await ctx.db
        .query("membershipRoles")
        .withIndex("by_membership", (q) => q.eq("membershipId", membership._id))
        .collect();
      members.push({
        membershipId: membership._id,
        userId: user._id,
        name: user.name ?? "Unnamed member",
        email: user.email ?? "",
        status: membership.status,
        scope: membership.scope,
        jobTitle: membership.jobTitle ?? null,
        roleKeys: grants.map((grant) => grant.roleKey),
        roleLabels: grants.map((grant) => roleLabel(grant.roleKey)),
      });
    }

    const subscription = await ctx.db
      .query("subscriptions")
      .withIndex("by_organization", (q) =>
        q.eq("organizationId", args.organizationId),
      )
      .first();

    const audit = await ctx.db
      .query("auditLogs")
      .withIndex("by_organization_created", (q) =>
        q.eq("organizationId", args.organizationId),
      )
      .order("desc")
      .take(15);

    const invitations = await ctx.db
      .query("invitations")
      .withIndex("by_organization", (q) =>
        q.eq("organizationId", args.organizationId),
      )
      .collect();

    const now = Date.now();

    return {
      organization: {
        id: org._id,
        name: org.name,
        slug: org.slug,
        status: org.status,
        createdAt: org.createdAt,
        updatedAt: org.updatedAt,
      },
      schools: schools
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((school) => ({
          id: school._id,
          name: school.name,
          slug: school.slug,
          status: school.status,
          createdAt: school.createdAt,
          branches: branches
            .filter((branch) => branch.schoolId === school._id)
            .map((branch) => ({
              id: branch._id,
              name: branch.name,
              code: branch.code,
              status: branch.status,
            })),
        })),
      members: members.sort((a, b) => a.name.localeCompare(b.name)),
      subscription: subscription
        ? {
            plan: subscription.plan,
            status: subscription.status,
            billingInterval: subscription.billingInterval,
            startDate: subscription.startDate,
            renewalDate: subscription.renewalDate ?? null,
            billingRef: subscription.billingRef ?? null,
          }
        : null,
      pendingInvitations: invitations
        .filter(
          (invitation) =>
            invitation.status === "pending" && invitation.expiresAt > now,
        )
        .map((invitation) => ({
          id: invitation._id,
          email: invitation.email,
          scope: invitation.scope,
          expiresAt: invitation.expiresAt,
        })),
      audit: audit.map((event) => ({
        id: event._id,
        action: event.action,
        outcome: event.outcome,
        resourceType: event.resourceType,
        createdAt: event.createdAt,
      })),
    };
  },
});

export const updateOrganizationStatus = mutation({
  args: {
    organizationId: v.id("organizations"),
    status: v.union(
      v.literal("active"),
      v.literal("suspended"),
      v.literal("archived"),
    ),
    reason: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { access } = await requirePlatform(ctx, "organization.update");

    const org = await ctx.db.get(args.organizationId);
    if (!org) throw appError("NOT_FOUND", "That organization is not available.");
    if (org.status === args.status) {
      return { ok: true, unchanged: true } as const;
    }

    const reason = args.reason?.trim().slice(0, 500) || undefined;
    if (args.status !== "active" && !reason) {
      throw appError("VALIDATION", "Add a reason for this status change.");
    }

    await ctx.db.patch(org._id, {
      status: args.status,
      updatedAt: Date.now(),
    });

    await writeAudit(ctx, {
      actorUserId: access.userId,
      organizationId: org._id,
      action: `organization.${args.status}`,
      resourceType: "organization",
      resourceId: org._id,
      outcome: "success",
      metadata: {
        previousStatus: org.status,
        reason: reason ?? "",
      },
    });

    return { ok: true, unchanged: false } as const;
  },
});

/**
 * Creates a customer organization with its first school from the platform
 * console. No privileged account is created: the school owner must be invited
 * through the organization-scoped invitation flow.
 */
export const createOrganization = mutation({
  args: {
    organizationName: v.string(),
    schoolName: v.string(),
    branchName: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { access } = await requirePlatform(ctx, "organization.create");

    const organizationName = args.organizationName.trim().replace(/\s+/g, " ");
    if (organizationName.length < 2 || organizationName.length > 120) {
      throw appError("VALIDATION", "Enter an organization name.");
    }
    const schoolName = args.schoolName.trim().replace(/\s+/g, " ");
    if (schoolName.length < 2 || schoolName.length > 120) {
      throw appError("VALIDATION", "Enter a school name.");
    }

    const base = slugify(organizationName);
    let slug = base;
    for (let attempt = 2; attempt < 25; attempt += 1) {
      const existing = await ctx.db
        .query("organizations")
        .withIndex("by_slug", (q) => q.eq("slug", slug))
        .unique();
      if (!existing) break;
      slug = `${base}-${attempt}`;
    }
    const taken = await ctx.db
      .query("organizations")
      .withIndex("by_slug", (q) => q.eq("slug", slug))
      .unique();
    if (taken) {
      throw appError("CONFLICT", "That organization name is already in use.");
    }

    const now = Date.now();
    const organizationId = await ctx.db.insert("organizations", {
      name: organizationName,
      slug,
      status: "active",
      createdByUserId: access.userId,
      createdAt: now,
      updatedAt: now,
    });

    const schoolId = await ctx.db.insert("schools", {
      organizationId,
      name: schoolName,
      slug: slugify(schoolName),
      status: "active",
      createdAt: now,
      updatedAt: now,
    });

    const branchName = args.branchName?.trim();
    if (branchName) {
      await ctx.db.insert("branches", {
        organizationId,
        schoolId,
        name: branchName.slice(0, 120),
        code: slugify(branchName, "main").slice(0, 24),
        status: "active",
        createdAt: now,
        updatedAt: now,
      });
    }

    await writeAudit(ctx, {
      actorUserId: access.userId,
      organizationId,
      schoolId,
      action: "organization.created",
      resourceType: "organization",
      resourceId: organizationId,
      outcome: "success",
      metadata: { via: "platform_console" },
    });

    return { organizationId, schoolId };
  },
});

export const updateOrganization = mutation({
  args: {
    organizationId: v.id("organizations"),
    name: v.string(),
  },
  handler: async (ctx, args) => {
    const { access } = await requirePlatform(ctx, "organization.update");

    const org = await ctx.db.get(args.organizationId);
    if (!org) throw appError("NOT_FOUND", "That organization is not available.");

    const name = args.name.trim().replace(/\s+/g, " ");
    if (name.length < 2 || name.length > 120) {
      throw appError("VALIDATION", "Enter a name between 2 and 120 characters.");
    }

    await ctx.db.patch(org._id, { name, updatedAt: Date.now() });

    await writeAudit(ctx, {
      actorUserId: access.userId,
      organizationId: org._id,
      action: "organization.updated",
      resourceType: "organization",
      resourceId: org._id,
      outcome: "success",
    });

    return { ok: true };
  },
});

/* -------------------------------------------------------------------------- */
/* Schools and branches                                                       */
/* -------------------------------------------------------------------------- */

export const schools = query({
  args: {
    search: v.optional(v.string()),
    status: v.optional(v.string()),
    organizationId: v.optional(v.id("organizations")),
    page: v.optional(v.number()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await requirePlatform(ctx, "school.read");

    const search = (args.search ?? "").trim().toLowerCase();
    const status = (args.status ?? "").trim().toLowerCase();

    const all = args.organizationId
      ? await ctx.db
          .query("schools")
          .withIndex("by_organization", (q) =>
            q.eq("organizationId", args.organizationId!),
          )
          .collect()
      : await ctx.db.query("schools").collect();

    const organizations = await ctx.db.query("organizations").collect();
    const branches = await ctx.db.query("branches").collect();

    const rows = [];
    for (const school of all) {
      if (status && school.status !== status) continue;
      if (
        search &&
        !school.name.toLowerCase().includes(search) &&
        !school.slug.toLowerCase().includes(search)
      ) {
        continue;
      }
      const parent = organizations.find(
        (org) => org._id === school.organizationId,
      );
      rows.push({
        id: school._id,
        name: school.name,
        slug: school.slug,
        status: school.status,
        createdAt: school.createdAt,
        organizationId: school.organizationId,
        organizationName: parent?.name ?? "Unknown organization",
        branchCount: branches.filter(
          (branch) => branch.schoolId === school._id,
        ).length,
      });
    }

    rows.sort((a, b) => a.name.localeCompare(b.name));
    return paginate(rows, args.page ?? 1, args.limit ?? 20);
  },
});

export const school = query({
  args: { schoolId: v.id("schools") },
  handler: async (ctx, args) => {
    await requirePlatform(ctx, "school.read");

    const school = await ctx.db.get(args.schoolId);
    if (!school) throw appError("NOT_FOUND", "That school is not available.");

    const organization = await ctx.db.get(school.organizationId);
    const branches = await ctx.db
      .query("branches")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const memberships = await ctx.db
      .query("memberships")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();

    const members = [];
    for (const membership of memberships) {
      const user = await ctx.db.get(membership.userId);
      if (!user) continue;
      members.push({
        membershipId: membership._id,
        name: user.name ?? "Unnamed member",
        email: user.email ?? "",
        status: membership.status,
      });
    }

    return {
      school: {
        id: school._id,
        name: school.name,
        slug: school.slug,
        status: school.status,
        createdAt: school.createdAt,
        updatedAt: school.updatedAt,
      },
      organization: organization
        ? {
            id: organization._id,
            name: organization.name,
            slug: organization.slug,
            status: organization.status,
          }
        : null,
      branches: branches.map((branch) => ({
        id: branch._id,
        name: branch.name,
        code: branch.code,
        status: branch.status,
      })),
      members,
    };
  },
});

export const updateSchoolStatus = mutation({
  args: {
    schoolId: v.id("schools"),
    status: v.union(
      v.literal("active"),
      v.literal("suspended"),
      v.literal("archived"),
    ),
    reason: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { access } = await requirePlatform(ctx, "school.update");

    const school = await ctx.db.get(args.schoolId);
    if (!school) throw appError("NOT_FOUND", "That school is not available.");
    if (school.status === args.status) return { ok: true, unchanged: true };

    const organization = await ctx.db.get(school.organizationId);
    if (!organization) {
      throw appError("NOT_FOUND", "The parent organization is unavailable.");
    }
    if (organization.status !== "active" && args.status === "active") {
      throw appError(
        "CONFLICT",
        "Reactivate the parent organization before activating this school.",
      );
    }

    const reason = args.reason?.trim().slice(0, 500) || undefined;
    if (args.status !== "active" && !reason) {
      throw appError("VALIDATION", "Add a reason for this status change.");
    }

    await ctx.db.patch(school._id, { status: args.status, updatedAt: Date.now() });

    await writeAudit(ctx, {
      actorUserId: access.userId,
      organizationId: school.organizationId,
      schoolId: school._id,
      action: `school.${args.status}`,
      resourceType: "school",
      resourceId: school._id,
      outcome: "success",
      metadata: { previousStatus: school.status, reason: reason ?? "" },
    });

    return { ok: true, unchanged: false };
  },
});

export const updateSchool = mutation({
  args: { schoolId: v.id("schools"), name: v.string() },
  handler: async (ctx, args) => {
    const { access } = await requirePlatform(ctx, "school.update");

    const school = await ctx.db.get(args.schoolId);
    if (!school) throw appError("NOT_FOUND", "That school is not available.");

    const name = args.name.trim().replace(/\s+/g, " ");
    if (name.length < 2 || name.length > 120) {
      throw appError("VALIDATION", "Enter a name between 2 and 120 characters.");
    }

    await ctx.db.patch(school._id, { name, updatedAt: Date.now() });

    await writeAudit(ctx, {
      actorUserId: access.userId,
      organizationId: school.organizationId,
      schoolId: school._id,
      action: "school.updated",
      resourceType: "school",
      resourceId: school._id,
      outcome: "success",
    });

    return { ok: true };
  },
});

export const createSchool = mutation({
  args: {
    organizationId: v.id("organizations"),
    name: v.string(),
    branchName: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { access } = await requirePlatform(ctx, "school.create");

    const organization = await ctx.db.get(args.organizationId);
    if (!organization) {
      throw appError("NOT_FOUND", "That organization is not available.");
    }
    if (organization.status !== "active") {
      throw appError(
        "CONFLICT",
        "A school can only be added to an active organization.",
      );
    }

    const name = args.name.trim().replace(/\s+/g, " ");
    if (name.length < 2 || name.length > 120) {
      throw appError("VALIDATION", "Enter a school name (2–120 characters).");
    }

    const base = slugify(name);
    let slug = base;
    for (let attempt = 2; attempt < 25; attempt += 1) {
      const existing = await ctx.db
        .query("schools")
        .withIndex("by_organization_slug", (q) =>
          q.eq("organizationId", args.organizationId).eq("slug", slug),
        )
        .unique();
      if (!existing) break;
      slug = `${base}-${attempt}`;
    }

    const now = Date.now();
    const schoolId = await ctx.db.insert("schools", {
      organizationId: organization._id,
      name,
      slug,
      status: "active",
      createdAt: now,
      updatedAt: now,
    });

    const branchName = args.branchName?.trim();
    let branchId: Id<"branches"> | undefined;
    if (branchName) {
      branchId = await ctx.db.insert("branches", {
        organizationId: organization._id,
        schoolId,
        name: branchName.slice(0, 120),
        code: slugify(branchName, "main").slice(0, 24),
        status: "active",
        createdAt: now,
        updatedAt: now,
      });
    }

    await writeAudit(ctx, {
      actorUserId: access.userId,
      organizationId: organization._id,
      schoolId,
      branchId,
      action: "school.created",
      resourceType: "school",
      resourceId: schoolId,
      outcome: "success",
      metadata: { via: "platform_console" },
    });

    return { schoolId, branchId: branchId ?? null };
  },
});

export const createBranch = mutation({
  args: {
    schoolId: v.id("schools"),
    name: v.string(),
    code: v.string(),
  },
  handler: async (ctx, args) => {
    const { access } = await requirePlatform(ctx, "branch.create");

    const school = await ctx.db.get(args.schoolId);
    if (!school) throw appError("NOT_FOUND", "That school is not available.");

    const name = args.name.trim().replace(/\s+/g, " ");
    if (name.length < 2 || name.length > 120) {
      throw appError("VALIDATION", "Enter a branch name (2–120 characters).");
    }
    const code = slugify(args.code || name, "main").slice(0, 24);

    const existing = await ctx.db
      .query("branches")
      .withIndex("by_school_code", (q) =>
        q.eq("schoolId", school._id).eq("code", code),
      )
      .unique();
    if (existing) {
      throw appError("CONFLICT", "That branch code is already in use.");
    }

    const now = Date.now();
    const branchId = await ctx.db.insert("branches", {
      organizationId: school.organizationId,
      schoolId: school._id,
      name,
      code,
      status: "active",
      createdAt: now,
      updatedAt: now,
    });

    await writeAudit(ctx, {
      actorUserId: access.userId,
      organizationId: school.organizationId,
      schoolId: school._id,
      branchId,
      action: "branch.created",
      resourceType: "branch",
      resourceId: branchId,
      outcome: "success",
    });

    return { branchId };
  },
});

/* -------------------------------------------------------------------------- */
/* Platform users and staff                                                   */
/* -------------------------------------------------------------------------- */

export const platformUsers = query({
  args: {
    search: v.optional(v.string()),
    status: v.optional(v.string()),
    page: v.optional(v.number()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await requirePlatform(ctx, "user.read");

    const search = (args.search ?? "").trim().toLowerCase();
    const status = (args.status ?? "").trim().toLowerCase();

    const all = await ctx.db.query("users").collect();
    const memberships = await ctx.db.query("memberships").collect();
    const grants = await ctx.db.query("membershipRoles").collect();

    const rows = [];
    for (const user of all) {
      if (!user.name && !user.email) continue;
      const userStatus = user.status ?? "active";
      if (status && userStatus !== status) continue;
      if (
        search &&
        !(user.name ?? "").toLowerCase().includes(search) &&
        !(user.email ?? "").toLowerCase().includes(search)
      ) {
        continue;
      }

      const userMemberships = memberships.filter(
        (membership) => membership.userId === user._id,
      );
      const active = userMemberships.filter(
        (membership) => membership.status === "active",
      );
      const roleKeys = new Set<string>();
      for (const membership of active) {
        for (const grant of grants) {
          if (grant.membershipId === membership._id) roleKeys.add(grant.roleKey);
        }
      }
      const platformRoles = Array.from(roleKeys).filter(
        (key) => isRoleKey(key) && ROLE_DEFINITIONS[key].scope === "platform",
      );

      rows.push({
        id: user._id,
        name: user.name ?? "Unnamed account",
        email: user.email ?? "",
        status: userStatus,
        lastLoginAt: user.lastLoginAt ?? null,
        createdAt: user._creationTime,
        membershipCount: active.length,
        scopeCount: new Set(
          active.map((membership) => membership.scope),
        ).size,
        hasPlatformAccess: platformRoles.length > 0,
        platformRoles,
        platformRoleLabels: platformRoles.map(roleLabel),
      });
    }

    rows.sort((a, b) => a.name.localeCompare(b.name));
    return paginate(rows, args.page ?? 1, args.limit ?? 20);
  },
});

export const platformMemberships = query({
  args: {
    search: v.optional(v.string()),
    scope: v.optional(v.string()),
    status: v.optional(v.string()),
    organizationId: v.optional(v.id("organizations")),
    page: v.optional(v.number()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await requirePlatform(ctx, "membership.read");

    const search = (args.search ?? "").trim().toLowerCase();
    const scope = (args.scope ?? "").trim().toLowerCase();
    const status = (args.status ?? "").trim().toLowerCase();

    const memberships = args.organizationId
      ? await ctx.db
          .query("memberships")
          .withIndex("by_organization_status", (q) =>
            q.eq("organizationId", args.organizationId!),
          )
          .collect()
      : await ctx.db.query("memberships").collect();

    const [organizations, schools, grants] = await Promise.all([
      ctx.db.query("organizations").collect(),
      ctx.db.query("schools").collect(),
      ctx.db.query("membershipRoles").collect(),
    ]);
    const orgNames = new Map(organizations.map((org) => [org._id, org.name]));
    const schoolNames = new Map(
      schools.map((school) => [school._id, school.name]),
    );

    const rows = [];
    for (const membership of memberships) {
      if (scope && membership.scope !== scope) continue;
      if (status && membership.status !== status) continue;

      const user = await ctx.db.get(membership.userId);
      if (!user) continue;

      const roleKeys = grants
        .filter((grant) => grant.membershipId === membership._id)
        .map((grant) => grant.roleKey);
      const organizationName = membership.organizationId
        ? (orgNames.get(membership.organizationId) ?? "Unknown organization")
        : null;
      const schoolName = membership.schoolId
        ? (schoolNames.get(membership.schoolId) ?? "Unknown school")
        : null;

      if (search) {
        const haystack = [
          user.name ?? "",
          user.email ?? "",
          organizationName ?? "",
          schoolName ?? "",
          membership.jobTitle ?? "",
        ]
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(search)) continue;
      }

      rows.push({
        membershipId: membership._id,
        userId: user._id,
        name: user.name ?? "Unnamed account",
        email: user.email ?? "",
        accountStatus: user.status ?? "active",
        scope: membership.scope,
        status: membership.status,
        jobTitle: membership.jobTitle ?? null,
        organizationId: membership.organizationId ?? null,
        organizationName,
        schoolId: membership.schoolId ?? null,
        schoolName,
        roleKeys,
        roleLabels: roleKeys.map(roleLabel),
        hasPlatformAuthority: roleKeys.some(
          (key) => isRoleKey(key) && ROLE_DEFINITIONS[key].scope === "platform",
        ),
        createdAt: membership.createdAt,
      });
    }

    rows.sort((a, b) => a.name.localeCompare(b.name));
    return paginate(rows, args.page ?? 1, args.limit ?? 20);
  },
});

export const updateUserStatus = mutation({
  args: {
    userId: v.id("users"),
    status: v.union(
      v.literal("active"),
      v.literal("suspended"),
      v.literal("deactivated"),
    ),
    reason: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { access, rank } = await requirePlatform(ctx, "user.update");

    if (args.userId === access.userId) {
      throw appError("FORBIDDEN", "You cannot change your own account status.");
    }

    const user = await ctx.db.get(args.userId);
    if (!user) throw appError("NOT_FOUND", "That account is not available.");

    // Never let an operator suspend an account whose platform authority is at
    // or above their own — this blocks lateral privilege denial.
    const memberships = await ctx.db
      .query("memberships")
      .withIndex("by_user_status", (q) =>
        q.eq("userId", args.userId).eq("status", "active"),
      )
      .collect();
    for (const membership of memberships) {
      if (membership.scope !== "platform") continue;
      const grants = await ctx.db
        .query("membershipRoles")
        .withIndex("by_membership", (q) => q.eq("membershipId", membership._id))
        .collect();
      for (const grant of grants) {
        if (
          isRoleKey(grant.roleKey) &&
          ROLE_DEFINITIONS[grant.roleKey].scope === "platform" &&
          ROLE_DEFINITIONS[grant.roleKey].rank >= rank
        ) {
          throw appError(
            "FORBIDDEN",
            "You cannot change an account at or above your own platform authority.",
          );
        }
      }
    }

    const current = user.status ?? "active";
    if (current === args.status) return { ok: true, unchanged: true };

    const reason = args.reason?.trim().slice(0, 500) || undefined;
    if (args.status !== "active" && !reason) {
      throw appError("VALIDATION", "Add a reason for this status change.");
    }

    await ctx.db.patch(user._id, {
      status: args.status,
      updatedAt: Date.now(),
      ...(args.status === "active" ? { deactivatedAt: undefined } : {
        deactivatedAt: Date.now(),
      }),
    });

    await writeAudit(ctx, {
      actorUserId: access.userId,
      action: `account.${args.status}`,
      resourceType: "user",
      resourceId: user._id,
      outcome: "success",
      metadata: { previousStatus: current, reason: reason ?? "" },
    });

    return { ok: true, unchanged: false };
  },
});

/** Platform staff directory: people holding a platform-scoped membership. */
export const platformStaff = query({
  args: {},
  handler: async (ctx) => {
    await requirePlatform(ctx, "membership.read");

    const memberships = await ctx.db.query("memberships").collect();

    const rows = [];
    for (const membership of memberships) {
      if (membership.scope !== "platform") continue;
      if (membership.status !== "active") continue;
      const user = await ctx.db.get(membership.userId);
      if (!user) continue;
      const grants = await ctx.db
        .query("membershipRoles")
        .withIndex("by_membership", (q) => q.eq("membershipId", membership._id))
        .collect();
      const roleKeys = grants.map((grant) => grant.roleKey);
      rows.push({
        membershipId: membership._id,
        userId: user._id,
        name: user.name ?? "Unnamed staff member",
        email: user.email ?? "",
        status: user.status ?? "active",
        roleKeys,
        roleLabels: roleKeys.map(roleLabel),
        since: membership.createdAt,
      });
    }

    rows.sort((a, b) => a.name.localeCompare(b.name));

    return {
      staff: rows,
      roles: ROLE_KEYS.filter(
        (key) => ROLE_DEFINITIONS[key].scope === "platform",
      ).map((key) => ({
        key,
        name: ROLE_DEFINITIONS[key].name,
        description: ROLE_DEFINITIONS[key].description,
        rank: ROLE_DEFINITIONS[key].rank,
        permissions: [...ROLE_DEFINITIONS[key].permissions],
      })),
    };
  },
});

export const setPlatformRoles = mutation({
  args: {
    userId: v.id("users"),
    roleKeys: v.array(v.string()),
  },
  handler: async (ctx, args) => {
    const { access, roleKeys: actorRoles } = await requirePlatform(
      ctx,
      "membership.assign_role",
    );

    if (args.userId === access.userId) {
      throw appError("FORBIDDEN", "You cannot change your own platform roles.");
    }

    const user = await ctx.db.get(args.userId);
    if (!user) throw appError("NOT_FOUND", "That account is not available.");

    const unique = Array.from(new Set(args.roleKeys));
    if (unique.length === 0) {
      throw appError("VALIDATION", "Choose at least one platform role.");
    }
    for (const key of unique) {
      if (!isRoleKey(key) || ROLE_DEFINITIONS[key].scope !== "platform") {
        throw appError("VALIDATION", "Choose a valid platform role.");
      }
    }

    // Rank rule: an actor may only grant roles strictly below their own.
    const { canGrantRole } = await import("./rbac");
    for (const key of unique) {
      if (!canGrantRole(actorRoles, key)) {
        throw appError(
          "FORBIDDEN",
          "You cannot grant a role at or above your own authority.",
        );
      }
    }

    const seeded = await ensureRbacSeeded(ctx);

    // One platform membership per person.
    const existing = await ctx.db
      .query("memberships")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .collect();
    const current = existing.find((entry) => entry.scope === "platform");
    const now = Date.now();

    let membershipId: Id<"memberships">;
    if (current) {
      membershipId = current._id;
      if (current.status !== "active") {
        await ctx.db.patch(current._id, { status: "active", updatedAt: now });
      }
    } else {
      membershipId = await ctx.db.insert("memberships", {
        userId: args.userId,
        scope: "platform",
        status: "active",
        jobTitle: "Platform staff",
        createdByUserId: access.userId,
        createdAt: now,
        updatedAt: now,
      });
    }

    const previous = await ctx.db
      .query("membershipRoles")
      .withIndex("by_membership", (q) => q.eq("membershipId", membershipId))
      .collect();
    for (const grant of previous) {
      await ctx.db.delete(grant._id);
    }

    for (const key of unique) {
      const role = seeded.roles.get(key);
      if (!role) throw appError("VALIDATION", "That role does not exist.");
      await ctx.db.insert("membershipRoles", {
        membershipId,
        roleId: role._id,
        roleKey: key,
        assignedByUserId: access.userId,
        assignedAt: now,
      });
    }

    await writeAudit(ctx, {
      actorUserId: access.userId,
      action: "platform.roles.updated",
      resourceType: "membership",
      resourceId: membershipId,
      outcome: "success",
      metadata: { roles: unique.join(",") },
    });

    return { ok: true };
  },
});

/* -------------------------------------------------------------------------- */
/* Leads                                                                      */
/* -------------------------------------------------------------------------- */

export const leads = query({
  args: {
    search: v.optional(v.string()),
    status: v.optional(v.string()),
    page: v.optional(v.number()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await requirePlatform(ctx, "organization.read");

    const search = (args.search ?? "").trim().toLowerCase();
    const status = (args.status ?? "").trim().toLowerCase();

    const all = await ctx.db.query("leads").collect();

    const rows = [];
    for (const lead of all) {
      if (status && lead.status !== status) continue;
      if (
        search &&
        !lead.name.toLowerCase().includes(search) &&
        !lead.email.toLowerCase().includes(search) &&
        !(lead.organizationName ?? "").toLowerCase().includes(search) &&
        !(lead.schoolName ?? "").toLowerCase().includes(search)
      ) {
        continue;
      }
      rows.push({
        id: lead._id,
        name: lead.name,
        email: lead.email,
        phone: lead.phone,
        organizationName: lead.organizationName ?? null,
        schoolName: lead.schoolName ?? null,
        status: lead.status,
        source: lead.source ?? "manual",
        assignedToUserId: lead.assignedToUserId ?? null,
        nextFollowUpAt: lead.nextFollowUpAt ?? null,
        createdAt: lead.createdAt,
        updatedAt: lead.updatedAt,
        convertedOrganizationId: lead.convertedOrganizationId ?? null,
      });
    }

    rows.sort((a, b) => b.createdAt - a.createdAt);
    return paginate(rows, args.page ?? 1, args.limit ?? 20);
  },
});

export const lead = query({
  args: { leadId: v.id("leads") },
  handler: async (ctx, args) => {
    await requirePlatform(ctx, "organization.read");

    const doc = await ctx.db.get(args.leadId);
    if (!doc) throw appError("NOT_FOUND", "That lead is not available.");

    const assignee = doc.assignedToUserId
      ? await ctx.db.get(doc.assignedToUserId)
      : null;

    return {
      id: doc._id,
      name: doc.name,
      email: doc.email,
      phone: doc.phone,
      organizationName: doc.organizationName ?? null,
      schoolName: doc.schoolName ?? null,
      interestedModules: doc.interestedModules ?? [],
      status: doc.status,
      source: doc.source ?? "manual",
      notes: doc.notes ?? "",
      nextFollowUpAt: doc.nextFollowUpAt ?? null,
      assignedToUserId: doc.assignedToUserId ?? null,
      assignedToName: assignee?.name ?? null,
      convertedOrganizationId: doc.convertedOrganizationId ?? null,
      fromDemoRequest: Boolean(doc.demoRequestId),
      createdAt: doc.createdAt,
      updatedAt: doc.updatedAt,
    };
  },
});

const LEAD_STATUS = v.union(
  v.literal("new"),
  v.literal("contacted"),
  v.literal("qualified"),
  v.literal("demo_scheduled"),
  v.literal("proposal"),
  v.literal("converted"),
  v.literal("closed"),
);

/** Allowed lead transitions. "converted" is only reachable via convertLead. */
const LEAD_TRANSITIONS: Record<string, string[]> = {
  new: ["contacted", "qualified", "closed"],
  contacted: ["qualified", "demo_scheduled", "closed"],
  qualified: ["demo_scheduled", "proposal", "closed"],
  demo_scheduled: ["proposal", "qualified", "closed"],
  proposal: ["qualified", "closed"],
  converted: [],
  closed: ["new"],
};

export const createLead = mutation({
  args: {
    name: v.string(),
    email: v.string(),
    phone: v.string(),
    organizationName: v.optional(v.string()),
    schoolName: v.optional(v.string()),
    notes: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { access } = await requirePlatform(ctx, "organization.read");

    const name = args.name.trim().replace(/\s+/g, " ").slice(0, 120);
    if (name.length < 2) {
      throw appError("VALIDATION", "Enter the contact's name.");
    }
    const email = args.email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
      throw appError("VALIDATION", "Enter a valid email address.");
    }
    const phone = args.phone.trim().slice(0, 20);
    if (phone.length < 7) {
      throw appError("VALIDATION", "Enter a valid phone number.");
    }

    const existing = await ctx.db
      .query("leads")
      .withIndex("by_email", (q) => q.eq("email", email))
      .first();
    if (existing && existing.status !== "closed") {
      throw appError(
        "CONFLICT",
        "A lead with this email is already in the pipeline.",
      );
    }

    const now = Date.now();
    const leadId = await ctx.db.insert("leads", {
      name,
      email,
      phone,
      organizationName: args.organizationName?.trim().slice(0, 120) || undefined,
      schoolName: args.schoolName?.trim().slice(0, 120) || undefined,
      notes: args.notes?.trim().slice(0, 5000) || undefined,
      status: "new",
      source: "manual",
      createdAt: now,
      updatedAt: now,
    });

    await writeAudit(ctx, {
      actorUserId: access.userId,
      action: "lead.created",
      resourceType: "lead",
      resourceId: leadId,
      outcome: "success",
    });

    return { leadId };
  },
});

export const updateLead = mutation({
  args: {
    leadId: v.id("leads"),
    status: v.optional(LEAD_STATUS),
    notes: v.optional(v.string()),
    nextFollowUpAt: v.optional(v.number()),
    assignedToUserId: v.optional(v.id("users")),
  },
  handler: async (ctx, args) => {
    const { access } = await requirePlatform(ctx, "organization.read");

    const doc = await ctx.db.get(args.leadId);
    if (!doc) throw appError("NOT_FOUND", "That lead is not available.");

    const patch: Record<string, unknown> = { updatedAt: Date.now() };

    if (args.status && args.status !== doc.status) {
      if (args.status === "converted") {
        throw appError(
          "VALIDATION",
          "Use the conversion action to turn a lead into an organization.",
        );
      }
      const allowed = LEAD_TRANSITIONS[doc.status] ?? [];
      if (!allowed.includes(args.status)) {
        throw appError(
          "CONFLICT",
          `A lead cannot move from “${doc.status}” to “${args.status}”.`,
        );
      }
      patch.status = args.status;
    }

    if (args.notes !== undefined) {
      patch.notes = args.notes.trim().slice(0, 5000);
    }
    if (args.nextFollowUpAt !== undefined) {
      patch.nextFollowUpAt = args.nextFollowUpAt;
    }
    if (args.assignedToUserId !== undefined) {
      const assignee = await ctx.db.get(args.assignedToUserId);
      if (!assignee) throw appError("NOT_FOUND", "That staff member is unavailable.");
      patch.assignedToUserId = args.assignedToUserId;
    }

    await ctx.db.patch(doc._id, patch);

    await writeAudit(ctx, {
      actorUserId: access.userId,
      action: "lead.updated",
      resourceType: "lead",
      resourceId: doc._id,
      outcome: "success",
      metadata: {
        status: (patch.status as string) ?? doc.status,
      },
    });

    return { ok: true };
  },
});

/**
 * Converts a lead into an organization + first school. Idempotent: a lead that
 * is already converted returns the existing organization instead of creating a
 * second one, and an organization with the same slug is reused.
 */
export const convertLead = mutation({
  args: {
    leadId: v.id("leads"),
    organizationName: v.string(),
    schoolName: v.string(),
    branchName: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { access } = await requirePlatform(ctx, "organization.create");

    const doc = await ctx.db.get(args.leadId);
    if (!doc) throw appError("NOT_FOUND", "That lead is not available.");

    if (doc.convertedOrganizationId) {
      return {
        organizationId: doc.convertedOrganizationId,
        schoolId: null,
        alreadyConverted: true,
      };
    }

    const organizationName = args.organizationName.trim().replace(/\s+/g, " ");
    if (organizationName.length < 2 || organizationName.length > 120) {
      throw appError("VALIDATION", "Enter an organization name.");
    }
    const schoolName = args.schoolName.trim().replace(/\s+/g, " ");
    if (schoolName.length < 2 || schoolName.length > 120) {
      throw appError("VALIDATION", "Enter a school name.");
    }

    const now = Date.now();
    const slug = slugify(organizationName);
    const reusable = await ctx.db
      .query("organizations")
      .withIndex("by_slug", (q) => q.eq("slug", slug))
      .unique();

    let organizationId: Id<"organizations">;
    let schoolId: Id<"schools"> | null = null;

    if (reusable) {
      organizationId = reusable._id;
      const existingSchool = await ctx.db
        .query("schools")
        .withIndex("by_organization_slug", (q) =>
          q.eq("organizationId", reusable._id).eq("slug", slugify(schoolName)),
        )
        .unique();
      schoolId = existingSchool?._id ?? null;
    } else {
      organizationId = await ctx.db.insert("organizations", {
        name: organizationName,
        slug,
        status: "active",
        createdByUserId: access.userId,
        createdAt: now,
        updatedAt: now,
      });

      schoolId = await ctx.db.insert("schools", {
        organizationId,
        name: schoolName,
        slug: slugify(schoolName),
        status: "active",
        createdAt: now,
        updatedAt: now,
      });

      if (args.branchName?.trim()) {
        await ctx.db.insert("branches", {
          organizationId,
          schoolId,
          name: args.branchName.trim().slice(0, 120),
          code: slugify(args.branchName, "main").slice(0, 24),
          status: "active",
          createdAt: now,
          updatedAt: now,
        });
      }
    }

    await ctx.db.patch(doc._id, {
      status: "converted",
      convertedOrganizationId: organizationId,
      updatedAt: now,
    });

    await writeAudit(ctx, {
      actorUserId: access.userId,
      organizationId,
      schoolId: schoolId ?? undefined,
      action: "lead.converted",
      resourceType: "lead",
      resourceId: doc._id,
      outcome: "success",
      metadata: { reusedExistingOrganization: reusable ? true : false },
    });

    return {
      organizationId,
      schoolId,
      alreadyConverted: false,
    };
  },
});

/* -------------------------------------------------------------------------- */
/* Subscriptions                                                              */
/* -------------------------------------------------------------------------- */

export const subscriptions = query({
  args: {},
  handler: async (ctx) => {
    await requirePlatform(ctx, "billing.read");

    const all = await ctx.db.query("subscriptions").collect();
    const organizations = await ctx.db.query("organizations").collect();

    return all
      .map((sub) => {
        const org = organizations.find((entry) => entry._id === sub.organizationId);
        return {
          id: sub._id,
          organizationId: sub.organizationId,
          organizationName: org?.name ?? "Unknown organization",
          plan: sub.plan,
          status: sub.status,
          billingInterval: sub.billingInterval,
          startDate: sub.startDate,
          renewalDate: sub.renewalDate ?? null,
          billingRef: sub.billingRef ?? null,
        };
      })
      .sort((a, b) => a.organizationName.localeCompare(b.organizationName));
  },
});

/* -------------------------------------------------------------------------- */
/* Support                                                                    */
/* -------------------------------------------------------------------------- */

export const tickets = query({
  args: {
    status: v.optional(v.string()),
    priority: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await requirePlatform(ctx, "organization.read");

    const all = await ctx.db.query("tickets").collect();
    const organizations = await ctx.db.query("organizations").collect();

    const rows = [];
    for (const ticket of all) {
      if (args.status && ticket.status !== args.status) continue;
      if (args.priority && ticket.priority !== args.priority) continue;
      const org = organizations.find((entry) => entry._id === ticket.organizationId);
      const assignee = ticket.assignedToUserId
        ? await ctx.db.get(ticket.assignedToUserId)
        : null;
      rows.push({
        id: ticket._id,
        reference: ticket.reference,
        subject: ticket.subject,
        category: ticket.category,
        priority: ticket.priority,
        status: ticket.status,
        organizationId: ticket.organizationId,
        organizationName: org?.name ?? "Unknown organization",
        assignedToName: assignee?.name ?? null,
        createdAt: ticket.createdAt,
        updatedAt: ticket.updatedAt,
      });
    }

    rows.sort((a, b) => b.createdAt - a.createdAt);
    return rows;
  },
});

export const updateTicket = mutation({
  args: {
    ticketId: v.id("tickets"),
    status: v.optional(
      v.union(
        v.literal("open"),
        v.literal("in_progress"),
        v.literal("resolved"),
        v.literal("closed"),
      ),
    ),
    priority: v.optional(
      v.union(
        v.literal("low"),
        v.literal("medium"),
        v.literal("high"),
        v.literal("critical"),
      ),
    ),
  },
  handler: async (ctx, args) => {
    const { access } = await requirePlatform(ctx, "organization.update");

    const ticket = await ctx.db.get(args.ticketId);
    if (!ticket) throw appError("NOT_FOUND", "That ticket is not available.");

    const patch: Record<string, unknown> = { updatedAt: Date.now() };
    if (args.status) patch.status = args.status;
    if (args.priority) patch.priority = args.priority;

    await ctx.db.patch(ticket._id, patch);

    await writeAudit(ctx, {
      actorUserId: access.userId,
      organizationId: ticket.organizationId,
      schoolId: ticket.schoolId,
      action: "ticket.updated",
      resourceType: "ticket",
      resourceId: ticket._id,
      outcome: "success",
      metadata: { status: args.status ?? ticket.status },
    });

    return { ok: true };
  },
});

/* -------------------------------------------------------------------------- */
/* Audit log viewer                                                           */
/* -------------------------------------------------------------------------- */

export const auditLogs = query({
  args: {
    search: v.optional(v.string()),
    action: v.optional(v.string()),
    outcome: v.optional(v.string()),
    organizationId: v.optional(v.id("organizations")),
    page: v.optional(v.number()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await requirePlatform(ctx, "audit.read");

    const search = (args.search ?? "").trim().toLowerCase();
    const action = (args.action ?? "").trim();
    const outcome = (args.outcome ?? "").trim();

    const raw = await ctx.db
      .query("auditLogs")
      .withIndex("by_created")
      .order("desc")
      .take(500);

    const organizations = await ctx.db.query("organizations").collect();

    const rows = [];
    for (const entry of raw) {
      if (outcome && entry.outcome !== outcome) continue;
      if (action && !entry.action.startsWith(action)) continue;
      if (args.organizationId && entry.organizationId !== args.organizationId) {
        continue;
      }

      const actor = entry.actorUserId ? await ctx.db.get(entry.actorUserId) : null;
      const org = entry.organizationId
        ? organizations.find((candidate) => candidate._id === entry.organizationId)
        : null;

      if (
        search &&
        !entry.action.toLowerCase().includes(search) &&
        !entry.resourceType.toLowerCase().includes(search) &&
        !(actor?.email ?? "").toLowerCase().includes(search) &&
        !(actor?.name ?? "").toLowerCase().includes(search)
      ) {
        continue;
      }

      rows.push({
        id: entry._id,
        action: entry.action,
        outcome: entry.outcome,
        resourceType: entry.resourceType,
        resourceId: entry.resourceId ?? null,
        createdAt: entry.createdAt,
        actorName: actor?.name ?? null,
        actorEmail: actor?.email ?? null,
        organizationName: org?.name ?? null,
        correlationId: entry.correlationId,
        metadata: entry.metadata ?? null,
      });
    }

    return paginate(rows, args.page ?? 1, args.limit ?? 25);
  },
});

/* -------------------------------------------------------------------------- */
/* Platform health                                                            */
/* -------------------------------------------------------------------------- */

/**
 * Grounded operational status. Each check performs real work against the
 * deployment; nothing here is simulated. Missing integrations are reported as
 * "not_configured" rather than fabricating uptime.
 */
export const platformHealth = query({
  args: {},
  handler: async (ctx) => {
    await requirePlatform(ctx, "organization.read");

    const checks = [];
    const startedAt = Date.now();

    try {
      const organizationCount = (await ctx.db.query("organizations").collect())
        .length;
      const latency = Date.now() - startedAt;
      checks.push({
        id: "database",
        label: "Database connectivity",
        status: "operational",
        detail: `${organizationCount} organization record${
          organizationCount === 1 ? "" : "s"
        } readable`,
        latencyMs: latency,
      });
    } catch {
      checks.push({
        id: "database",
        label: "Database connectivity",
        status: "down",
        detail: "A read against the database failed.",
        latencyMs: null,
      });
    }

    try {
      const recentAudit = await ctx.db
        .query("auditLogs")
        .withIndex("by_created")
        .order("desc")
        .take(1);
      checks.push({
        id: "audit-write",
        label: "Audit pipeline",
        status: "operational",
        detail:
          recentAudit.length > 0
            ? `Last recorded event ${new Date(
                recentAudit[0].createdAt,
              ).toLocaleString()}`
            : "No audit events recorded yet",
        latencyMs: null,
      });
    } catch {
      checks.push({
        id: "audit-write",
        label: "Audit pipeline",
        status: "degraded",
        detail: "Recent audit events could not be read.",
        latencyMs: null,
      });
    }

    const emailConfigured = Boolean(process.env.VLY_INTEGRATION_KEY);
    checks.push({
      id: "email",
      label: "Transactional email",
      status: emailConfigured ? "operational" : "not_configured",
      detail: emailConfigured
        ? "Email gateway credentials are present on this deployment."
        : "No email gateway is configured, so invitations and resets cannot be emailed.",
      latencyMs: null,
    });

    const authKeysConfigured = Boolean(process.env.JWT_PRIVATE_KEY);
    checks.push({
      id: "auth",
      label: "Authentication signing keys",
      status: authKeysConfigured ? "operational" : "degraded",
      detail: authKeysConfigured
        ? "Deployment signing keys are configured."
        : "Signing keys are not visible to this function.",
      latencyMs: null,
    });

    const tickets = await ctx.db.query("tickets").collect();
    const stuckTickets = tickets.filter(
      (ticket) =>
        ticket.status === "open" &&
        Date.now() - ticket.createdAt > 3 * 24 * 60 * 60 * 1000,
    );
    checks.push({
      id: "support-queue",
      label: "Support queue",
      status: stuckTickets.length > 0 ? "degraded" : "operational",
      detail:
        stuckTickets.length > 0
          ? `${stuckTickets.length} ticket${
              stuckTickets.length === 1 ? "" : "s"
            } open for more than 3 days`
          : "No tickets older than three days in the open queue",
      latencyMs: null,
    });

    const failedInvitations = await ctx.db.query("invitations").collect();
    const expired = failedInvitations.filter(
      (invitation) =>
        invitation.status === "pending" && invitation.expiresAt <= Date.now(),
    ).length;
    checks.push({
      id: "invitations",
      label: "Invitation delivery",
      status: expired > 0 ? "degraded" : "operational",
      detail:
        expired > 0
          ? `${expired} invitation${expired === 1 ? "" : "s"} expired without acceptance`
          : "No expired invitations",
      latencyMs: null,
    });

    return {
      checkedAt: Date.now(),
      checks,
      overall: checks.some((check) => check.status === "down")
        ? "down"
        : checks.some((check) => check.status === "degraded")
          ? "degraded"
          : "operational",
    };
  },
});

/* -------------------------------------------------------------------------- */
/* Platform settings                                                          */
/* -------------------------------------------------------------------------- */

const SETTING_DEFINITIONS = [
  {
    key: "platform.display_name",
    label: "Platform display name",
    description: "Shown in platform communications.",
    maxLength: 80,
  },
  {
    key: "platform.support_email",
    label: "Support contact email",
    description: "Where customers are told to write for help.",
    maxLength: 120,
  },
  {
    key: "platform.support_phone",
    label: "Support phone number",
    description: "Optional support line shown to customers.",
    maxLength: 40,
  },
  {
    key: "platform.default_locale",
    label: "Default locale",
    description: "Locale used for new tenants, e.g. en-IN.",
    maxLength: 20,
  },
  {
    key: "platform.default_timezone",
    label: "Default timezone",
    description: "Default IANA timezone, e.g. Asia/Kolkata.",
    maxLength: 60,
  },
  {
    key: "platform.operational_note",
    label: "Operational note",
    description: "Internal note visible to platform staff only.",
    maxLength: 500,
  },
] as const;

export const platformSettings = query({
  args: {},
  handler: async (ctx) => {
    await requirePlatform(ctx, "organization.read");

    const rows = await ctx.db.query("platformSettings").collect();
    return {
      settings: SETTING_DEFINITIONS.map((definition) => {
        const row = rows.find((entry) => entry.key === definition.key);
        return {
          key: definition.key,
          label: definition.label,
          description: definition.description,
          maxLength: definition.maxLength,
          value: row?.value ?? "",
          updatedAt: row?.updatedAt ?? null,
        };
      }),
    };
  },
});

export const updatePlatformSetting = mutation({
  args: { key: v.string(), value: v.string() },
  handler: async (ctx, args) => {
    const { access } = await requirePlatform(ctx, "organization.update");

    const definition = SETTING_DEFINITIONS.find(
      (entry) => entry.key === args.key,
    );
    if (!definition) {
      throw appError("VALIDATION", "That setting is not editable here.");
    }

    const value = args.value.trim();
    if (value.length > definition.maxLength) {
      throw appError(
        "VALIDATION",
        `Use ${definition.maxLength} characters or fewer.`,
      );
    }
    if (
      definition.key === "platform.support_email" &&
      value &&
      !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value)
    ) {
      throw appError("VALIDATION", "Enter a valid support email address.");
    }

    await savePlatformSetting(ctx, {
      key: definition.key,
      value,
      type: "string",
      updatedByUserId: access.userId,
    });

    await writeAudit(ctx, {
      actorUserId: access.userId,
      action: "platform.setting.updated",
      resourceType: "platformSetting",
      resourceId: definition.key,
      outcome: "success",
    });

    return { ok: true };
  },
});

/* -------------------------------------------------------------------------- */
/* Misc                                                                       */
/* -------------------------------------------------------------------------- */

export const pendingActions = query({
  args: {},
  handler: async (ctx) => {
    const { access } = await requirePlatform(ctx, "organization.read");

    const invitations = await ctx.db.query("invitations").collect();
    const now = Date.now();
    const pendingInvitations = invitations.filter(
      (invitation) =>
        invitation.status === "pending" && invitation.expiresAt > now,
    ).length;

    const leads = await ctx.db.query("leads").collect();
    const newLeads = leads.filter((candidate) => candidate.status === "new")
      .length;

    const tickets = await ctx.db.query("tickets").collect();
    const openTickets = tickets.filter(
      (ticket) => ticket.status === "open" || ticket.status === "in_progress",
    ).length;

    // Schools raise ID card print requests that platform staff produce and ship.
    const printRequests = await ctx.db
      .query("idCardPrintRequests")
      .withIndex("by_status", (q) => q.eq("status", "pending"))
      .collect();

    return {
      userId: access.userId,
      pendingInvitations,
      newLeads,
      openTickets,
      pendingPrintRequests: printRequests.length,
      total: pendingInvitations + newLeads + openTickets + printRequests.length,
    };
  },
});

export const organizationsForPicker = query({
  args: {},
  handler: async (ctx) => {
    await requirePlatform(ctx, "organization.read");
    const organizations = await ctx.db.query("organizations").collect();
    return organizations
      .filter((org) => org.status === "active")
      .map((org) => ({ id: org._id, name: org.name }))
      .sort((a, b) => a.name.localeCompare(b.name));
  },
});
