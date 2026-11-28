import { authTables } from "@convex-dev/auth/server";
import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

/**
 * Vidhyanth — database schema.
 *
 * Convex owns schema migrations: `bun convex dev --once` validates this file and
 * applies the resulting schema to the deployment. There is no separate SQL
 * migration runner. Existing data is preserved; new tables/indexes are added.
 */

export const accountStatusValidator = v.union(
  v.literal("active"),
  v.literal("invited"),
  v.literal("suspended"),
  v.literal("deactivated"),
);

export const tenantStatusValidator = v.union(
  v.literal("active"),
  v.literal("suspended"),
  v.literal("archived"),
);

export const membershipStatusValidator = v.union(
  v.literal("invited"),
  v.literal("active"),
  v.literal("suspended"),
  v.literal("revoked"),
);

export const scopeValidator = v.union(
  v.literal("platform"),
  v.literal("organization"),
  v.literal("school"),
  v.literal("branch"),
);

export const auditOutcomeValidator = v.union(
  v.literal("success"),
  v.literal("failure"),
  v.literal("denied"),
);

export const quizQuestionTypeValidator = v.union(
  v.literal("single"),
  v.literal("multiple"),
  v.literal("true_false"),
  v.literal("short_answer"),
  v.literal("fill_blank"),
);

export const quizOptionValidator = v.object({
  id: v.string(),
  text: v.string(),
});

export const quizStatusValidator = v.union(
  v.literal("draft"),
  v.literal("published"),
  v.literal("closed"),
  v.literal("cancelled"),
);

export const quizCategoryValidator = v.union(
  v.literal("weekly_test"),
  v.literal("practice"),
  v.literal("chapter_test"),
  v.literal("class_test"),
);

export const leadStatusValidator = v.union(
  v.literal("new"),
  v.literal("contacted"),
  v.literal("qualified"),
  v.literal("demo_scheduled"),
  v.literal("proposal"),
  v.literal("converted"),
  v.literal("closed"),
);

export const ticketStatusValidator = v.union(
  v.literal("open"),
  v.literal("in_progress"),
  v.literal("resolved"),
  v.literal("closed"),
);

export const ticketPriorityValidator = v.union(
  v.literal("low"),
  v.literal("medium"),
  v.literal("high"),
  v.literal("critical"),
);

/**
 * Phase 12 — centralized plan entitlements. Commercial limits are declared
 * once, on a plan, and enforced through the entitlement service; no module
 * hard-codes a limit. An omitted numeric limit means "unlimited".
 */
export const entitlementsValidator = v.object({
  maxActiveStudents: v.optional(v.number()),
  maxActiveStaff: v.optional(v.number()),
  maxBranches: v.optional(v.number()),
  library: v.boolean(),
  transport: v.boolean(),
  examinations: v.boolean(),
  hrPayroll: v.boolean(),
  exports: v.boolean(),
  advancedReports: v.boolean(),
});

/** Commercial terms frozen onto a subscription and every invoice it spawns. */
export const planSnapshotValidator = v.object({
  planCode: v.string(),
  planName: v.string(),
  billingInterval: v.union(v.literal("monthly"), v.literal("yearly")),
  priceMinor: v.number(),
  currency: v.string(),
  trialDays: v.number(),
  entitlements: entitlementsValidator,
});

export const recordStatusValidator = v.union(
  v.literal("active"),
  v.literal("inactive"),
);

export const documentStatusValidator = v.union(
  v.literal("pending"),
  v.literal("received"),
  v.literal("verified"),
  v.literal("waived"),
);

export const studentStatusValidator = v.union(
  v.literal("active"),
  v.literal("inactive"),
  v.literal("graduated"),
  v.literal("transferred"),
  v.literal("archived"),
);

export const enrollmentStatusValidator = v.union(
  v.literal("active"),
  v.literal("completed"),
  v.literal("withdrawn"),
  v.literal("transferred"),
);

export const academicYearStatusValidator = v.union(
  v.literal("planning"),
  v.literal("active"),
  v.literal("completed"),
  v.literal("closed"),
);

export const termStatusValidator = v.union(
  v.literal("planning"),
  v.literal("active"),
  v.literal("completed"),
);

export const timetableStatusValidator = v.union(
  v.literal("draft"),
  v.literal("published"),
  v.literal("archived"),
);

export const examStatusValidator = v.union(
  v.literal("draft"),
  v.literal("published"),
  v.literal("completed"),
  v.literal("cancelled"),
);

export const marksStatusValidator = v.union(
  v.literal("draft"),
  v.literal("submitted"),
  v.literal("approved"),
  v.literal("published"),
);

export const resultStatusValidator = v.union(
  v.literal("pass"),
  v.literal("fail"),
  v.literal("incomplete"),
);

export const portalKindValidator = v.union(
  v.literal("guardian"),
  v.literal("student"),
);

export const portalLinkStatusValidator = v.union(
  v.literal("active"),
  v.literal("revoked"),
);

export const portalInviteStatusValidator = v.union(
  v.literal("pending"),
  v.literal("accepted"),
  v.literal("revoked"),
);

/* Phase 7 — attendance */

export const attendanceStatusValidator = v.union(
  v.literal("present"),
  v.literal("absent"),
  v.literal("late"),
  v.literal("leave"),
);

export const attendanceSessionStatusValidator = v.union(
  v.literal("open"),
  v.literal("finalized"),
);

/* Phase 7 — library */

export const libraryMaterialTypeValidator = v.union(
  v.literal("book"),
  v.literal("periodical"),
  v.literal("reference"),
  v.literal("digital"),
  v.literal("other"),
);

export const libraryBookStatusValidator = v.union(
  v.literal("active"),
  v.literal("archived"),
);

export const libraryConditionValidator = v.union(
  v.literal("new"),
  v.literal("good"),
  v.literal("fair"),
  v.literal("poor"),
  v.literal("damaged"),
);

export const libraryCopyStatusValidator = v.union(
  v.literal("available"),
  v.literal("on_loan"),
  v.literal("lost"),
  v.literal("withdrawn"),
);

export const libraryLoanStatusValidator = v.union(
  v.literal("active"),
  v.literal("returned"),
  v.literal("lost"),
);

export const libraryFineTypeValidator = v.union(
  v.literal("overdue"),
  v.literal("lost"),
  v.literal("damaged"),
);

export const libraryFineStatusValidator = v.union(
  v.literal("open"),
  v.literal("waived"),
  v.literal("settled"),
);

export const libraryInventoryEventTypeValidator = v.union(
  v.literal("acquired"),
  v.literal("condition_changed"),
  v.literal("status_changed"),
  v.literal("issued"),
  v.literal("returned"),
  v.literal("lost"),
  v.literal("adjusted"),
);

/* Phase 7 — transport */

export const transportRouteStatusValidator = v.union(
  v.literal("active"),
  v.literal("archived"),
);

export const transportVehicleStatusValidator = v.union(
  v.literal("active"),
  v.literal("maintenance"),
  v.literal("retired"),
);

export const transportDirectionValidator = v.union(
  v.literal("pickup"),
  v.literal("dropoff"),
  v.literal("both"),
);

export const transportAssignmentStatusValidator = v.union(
  v.literal("active"),
  v.literal("ended"),
);

export const transportTripStatusValidator = v.union(
  v.literal("open"),
  v.literal("finalized"),
);

export const resourceTypeValidator = v.array(v.string());

export const activityTypeValidator = v.union(
  v.literal("subject"),
  v.literal("laboratory"),
  v.literal("games"),
  v.literal("physical_education"),
  v.literal("library"),
  v.literal("other"),
);

const schema = defineSchema(
  {
    ...authTables,

    users: defineTable({
      name: v.optional(v.string()),
      email: v.optional(v.string()),
      emailVerificationTime: v.optional(v.number()),
      status: v.optional(accountStatusValidator),
      lastLoginAt: v.optional(v.number()),
      deactivatedAt: v.optional(v.number()),
      updatedAt: v.optional(v.number()),
    }).index("by_email", ["email"]),

    organizations: defineTable({
      name: v.string(),
      slug: v.string(),
      status: tenantStatusValidator,
      createdByUserId: v.optional(v.id("users")),
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_slug", ["slug"])
      .index("by_status", ["status"]),

    schools: defineTable({
      organizationId: v.id("organizations"),
      name: v.string(),
      slug: v.string(),
      status: tenantStatusValidator,
      displayName: v.optional(v.string()),
      code: v.optional(v.string()),
      schoolType: v.optional(v.string()),
      board: v.optional(v.string()),
      addressLine1: v.optional(v.string()),
      addressLine2: v.optional(v.string()),
      city: v.optional(v.string()),
      state: v.optional(v.string()),
      postalCode: v.optional(v.string()),
      country: v.optional(v.string()),
      email: v.optional(v.string()),
      phone: v.optional(v.string()),
      website: v.optional(v.string()),
      timezone: v.optional(v.string()),
      defaultLanguage: v.optional(v.string()),
      adminContactName: v.optional(v.string()),
      adminContactEmail: v.optional(v.string()),
      adminContactPhone: v.optional(v.string()),
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_organization", ["organizationId"])
      .index("by_organization_slug", ["organizationId", "slug"]),

    branches: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      name: v.string(),
      code: v.string(),
      status: tenantStatusValidator,
      addressLine1: v.optional(v.string()),
      city: v.optional(v.string()),
      state: v.optional(v.string()),
      postalCode: v.optional(v.string()),
      country: v.optional(v.string()),
      phone: v.optional(v.string()),
      email: v.optional(v.string()),
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_school", ["schoolId"])
      .index("by_organization", ["organizationId"])
      .index("by_school_code", ["schoolId", "code"]),

    memberships: defineTable({
      userId: v.id("users"),
      scope: scopeValidator,
      organizationId: v.optional(v.id("organizations")),
      schoolId: v.optional(v.id("schools")),
      branchId: v.optional(v.id("branches")),
      status: membershipStatusValidator,
      jobTitle: v.optional(v.string()),
      createdByUserId: v.optional(v.id("users")),
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_user_status", ["userId", "status"])
      .index("by_user", ["userId"])
      .index("by_organization_status", ["organizationId", "status"])
      .index("by_school", ["schoolId"])
      .index("by_branch", ["branchId"]),

    roles: defineTable({
      key: v.string(),
      name: v.string(),
      scope: scopeValidator,
      description: v.string(),
      rank: v.number(),
      isSystem: v.boolean(),
      createdAt: v.number(),
    }).index("by_key", ["key"]),

    permissions: defineTable({
      key: v.string(),
      resource: v.string(),
      action: v.string(),
      description: v.string(),
      createdAt: v.number(),
    }).index("by_key", ["key"]),

    rolePermissions: defineTable({
      roleId: v.id("roles"),
      roleKey: v.string(),
      permissionId: v.id("permissions"),
      permissionKey: v.string(),
    })
      .index("by_role", ["roleId"])
      .index("by_permission", ["permissionId"])
      .index("by_role_permission", ["roleId", "permissionId"]),

    membershipRoles: defineTable({
      membershipId: v.id("memberships"),
      roleId: v.id("roles"),
      roleKey: v.string(),
      organizationId: v.optional(v.id("organizations")),
      schoolId: v.optional(v.id("schools")),
      branchId: v.optional(v.id("branches")),
      assignedByUserId: v.optional(v.id("users")),
      assignedAt: v.number(),
    })
      .index("by_membership", ["membershipId"])
      .index("by_role", ["roleId"])
      .index("by_organization", ["organizationId"]),

    auditLogs: defineTable({
      actorUserId: v.optional(v.id("users")),
      actorEmail: v.optional(v.string()),
      organizationId: v.optional(v.id("organizations")),
      schoolId: v.optional(v.id("schools")),
      branchId: v.optional(v.id("branches")),
      action: v.string(),
      resourceType: v.string(),
      resourceId: v.optional(v.string()),
      outcome: auditOutcomeValidator,
      correlationId: v.string(),
      metadata: v.optional(
        v.record(
          v.string(),
          v.union(v.string(), v.number(), v.boolean(), v.null()),
        ),
      ),
      createdAt: v.number(),
    })
      .index("by_created", ["createdAt"])
      .index("by_organization_created", ["organizationId", "createdAt"])
      .index("by_actor_created", ["actorUserId", "createdAt"])
      .index("by_action_created", ["action", "createdAt"]),

    invitations: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.optional(v.id("schools")),
      branchId: v.optional(v.id("branches")),
      scope: v.union(v.literal("organization"), v.literal("school")),
      email: v.string(),
      roleKeys: v.array(v.string()),
      tokenHash: v.string(),
      status: v.union(
        v.literal("pending"),
        v.literal("accepted"),
        v.literal("revoked"),
      ),
      invitedByUserId: v.id("users"),
      acceptedByUserId: v.optional(v.id("users")),
      acceptedAt: v.optional(v.number()),
      expiresAt: v.number(),
      createdAt: v.number(),
    })
      .index("by_token_hash", ["tokenHash"])
      .index("by_organization", ["organizationId"])
      .index("by_email", ["email"]),

    passwordResetTokens: defineTable({
      userId: v.id("users"),
      email: v.string(),
      tokenHash: v.string(),
      expiresAt: v.number(),
      usedAt: v.optional(v.number()),
      createdAt: v.number(),
    })
      .index("by_token_hash", ["tokenHash"])
      .index("by_user", ["userId"]),

    rateLimits: defineTable({
      key: v.string(),
      count: v.number(),
      windowStart: v.number(),
      updatedAt: v.number(),
    }).index("by_key", ["key"]),

    demoRequests: defineTable({
      schoolName: v.string(),
      contactName: v.string(),
      email: v.string(),
      phone: v.string(),
      message: v.optional(v.string()),
      status: v.union(v.literal("new"), v.literal("archived")),
      createdAt: v.number(),
    })
      .index("by_email", ["email"])
      .index("by_status_created", ["status", "createdAt"]),

    leads: defineTable({
      name: v.string(),
      email: v.string(),
      phone: v.string(),
      organizationName: v.optional(v.string()),
      schoolName: v.optional(v.string()),
      interestedModules: v.optional(v.array(v.string())),
      status: leadStatusValidator,
      source: v.optional(v.string()),
      assignedToUserId: v.optional(v.id("users")),
      nextFollowUpAt: v.optional(v.number()),
      notes: v.optional(v.string()),
      demoRequestId: v.optional(v.id("demoRequests")),
      convertedOrganizationId: v.optional(v.id("organizations")),
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_status_created", ["status", "createdAt"])
      .index("by_assigned", ["assignedToUserId"])
      .index("by_email", ["email"])
      .index("by_organization_name", ["organizationName"]),

    subscriptions: defineTable({
      organizationId: v.id("organizations"),
      /** Human-readable plan code/name kept for legacy platform views. */
      plan: v.string(),
      planId: v.optional(v.id("plans")),
      status: v.union(
        v.literal("trial"),
        v.literal("active"),
        v.literal("paused"),
        v.literal("past_due"),
        v.literal("canceled"),
        v.literal("suspended"),
        v.literal("expired"),
      ),
      billingInterval: v.union(v.literal("monthly"), v.literal("yearly")),
      startDate: v.number(),
      trialEndsAt: v.optional(v.number()),
      currentPeriodStart: v.optional(v.number()),
      currentPeriodEnd: v.optional(v.number()),
      renewalDate: v.optional(v.number()),
      cancelAtPeriodEnd: v.optional(v.boolean()),
      canceledAt: v.optional(v.number()),
      endsAt: v.optional(v.number()),
      /** Explicit end of any dunning grace window. */
      graceUntil: v.optional(v.number()),
      /** Commercial terms frozen when the subscription started or changed. */
      planSnapshot: v.optional(planSnapshotValidator),
      billingRef: v.optional(v.string()),
      lastBillingSyncAt: v.optional(v.number()),
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_organization", ["organizationId"])
      .index("by_status", ["status"])
      .index("by_renewal", ["renewalDate"]),

    /** Phase 12 — platform subscription plans (Vidhyanth SaaS, not school fees). */
    plans: defineTable({
      code: v.string(),
      name: v.string(),
      description: v.optional(v.string()),
      status: v.union(v.literal("active"), v.literal("archived")),
      billingInterval: v.union(v.literal("monthly"), v.literal("yearly")),
      priceMinor: v.number(),
      currency: v.string(),
      trialDays: v.number(),
      /** Bumped on every commercial edit; subscribers keep their snapshot. */
      version: v.number(),
      entitlements: entitlementsValidator,
      effectiveFrom: v.optional(v.number()),
      createdByUserId: v.optional(v.id("users")),
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_code", ["code"])
      .index("by_status", ["status"]),

    /** Append-only history of subscription lifecycle changes. */
    subscriptionEvents: defineTable({
      organizationId: v.id("organizations"),
      subscriptionId: v.optional(v.id("subscriptions")),
      type: v.string(),
      fromStatus: v.optional(v.string()),
      toStatus: v.optional(v.string()),
      planCode: v.optional(v.string()),
      reason: v.optional(v.string()),
      actorUserId: v.optional(v.id("users")),
      actorScope: v.optional(v.string()),
      effectiveAt: v.number(),
      createdAt: v.number(),
    })
      .index("by_organization", ["organizationId"])
      .index("by_subscription", ["subscriptionId"])
      .index("by_effective", ["effectiveAt"]),

    /** SaaS subscription invoices — never mixed with school fee invoices. */
    subscriptionInvoices: defineTable({
      organizationId: v.id("organizations"),
      subscriptionId: v.id("subscriptions"),
      /** One per subscription + billing period; repeats are refused. */
      idempotencyKey: v.string(),
      number: v.string(),
      planCode: v.string(),
      planName: v.string(),
      billingInterval: v.union(v.literal("monthly"), v.literal("yearly")),
      currency: v.string(),
      periodStart: v.number(),
      periodEnd: v.number(),
      lines: v.array(
        v.object({
          name: v.string(),
          code: v.string(),
          amountMinor: v.number(),
        }),
      ),
      subtotalMinor: v.number(),
      /** Basis points; present only when a tax rate is explicitly configured. */
      taxRateBp: v.optional(v.number()),
      taxMinor: v.number(),
      totalMinor: v.number(),
      paidMinor: v.number(),
      currencyMinorUnit: v.optional(v.number()),
      dueDate: v.number(),
      status: v.union(
        v.literal("draft"),
        v.literal("issued"),
        v.literal("partially_paid"),
        v.literal("paid"),
        v.literal("overdue"),
        v.literal("refunded"),
        v.literal("void"),
      ),
      /** Phase 16 — set when the invoice came from an accepted quotation. */
      quotationVersionId: v.optional(v.id("quotationVersions")),
      issuedAt: v.optional(v.number()),
      voidedAt: v.optional(v.number()),
      voidReason: v.optional(v.string()),
      createdByUserId: v.optional(v.id("users")),
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_organization", ["organizationId"])
      .index("by_subscription", ["subscriptionId"])
      .index("by_idempotency", ["idempotencyKey"])
      .index("by_number", ["number"])
      .index("by_status", ["status"]),

    /** Payments against SaaS invoices. Provider fields stay optional until a
     * provider with verified server-side confirmation is configured. */
    subscriptionPayments: defineTable({
      organizationId: v.id("organizations"),
      invoiceId: v.id("subscriptionInvoices"),
      amountMinor: v.number(),
      currency: v.string(),
      method: v.union(v.literal("manual"), v.literal("provider")),
      provider: v.string(),
      providerOrderId: v.optional(v.string()),
      status: v.union(
        v.literal("pending"),
        v.literal("succeeded"),
        v.literal("failed"),
        v.literal("refunded"),
      ),
      providerReference: v.optional(v.string()),
      externalEventId: v.optional(v.string()),
      note: v.optional(v.string()),
      recordedByUserId: v.optional(v.id("users")),
      receivedAt: v.optional(v.number()),
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_invoice", ["invoiceId"])
      .index("by_organization", ["organizationId"])
      .index("by_status", ["status"]),

    /** Inbound provider events, kept for idempotency and reconciliation. */
    paymentEvents: defineTable({
      provider: v.string(),
      externalEventId: v.string(),
      type: v.string(),
      status: v.union(
        v.literal("processed"),
        v.literal("duplicate"),
        v.literal("ignored"),
        v.literal("failed"),
      ),
      signatureValidated: v.boolean(),
      paymentId: v.optional(v.id("subscriptionPayments")),
      invoiceId: v.optional(v.id("subscriptionInvoices")),
      organizationId: v.optional(v.id("organizations")),
      error: v.optional(v.string()),
      receivedAt: v.number(),
      processedAt: v.optional(v.number()),
      createdAt: v.number(),
    })
      .index("by_provider_event", ["provider", "externalEventId"])
      .index("by_organization", ["organizationId"]),

    tickets: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.optional(v.id("schools")),
      reference: v.string(),
      subject: v.string(),
      category: v.string(),
      priority: ticketPriorityValidator,
      status: ticketStatusValidator,
      description: v.optional(v.string()),
      contactEmail: v.optional(v.string()),
      assignedToUserId: v.optional(v.id("users")),
      openedByUserId: v.optional(v.id("users")),
      lastActivityAt: v.optional(v.number()),
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_organization", ["organizationId"])
      .index("by_assigned", ["assignedToUserId"])
      .index("by_status_updated", ["status", "updatedAt"])
      .index("by_reference", ["reference"]),

    platformSettings: defineTable({
      key: v.string(),
      value: v.string(),
      type: v.string(),
      updatedByUserId: v.optional(v.id("users")),
      updatedAt: v.number(),
    })
      .index("by_key", ["key"]),

    /* ---------------------------------------------------------------------- */
    /* Phase 4 — school administration and academic configuration             */
    /* ---------------------------------------------------------------------- */

    academicYears: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      name: v.string(),
      startDate: v.number(),
      endDate: v.number(),
      status: academicYearStatusValidator,
      isActive: v.boolean(),
      createdByUserId: v.optional(v.id("users")),
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_school", ["schoolId"])
      .index("by_school_start", ["schoolId", "startDate"])
      .index("by_school_name", ["schoolId", "name"]),

    terms: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      academicYearId: v.id("academicYears"),
      name: v.string(),
      startDate: v.number(),
      endDate: v.number(),
      status: termStatusValidator,
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_year", ["academicYearId"])
      .index("by_school", ["schoolId"])
      .index("by_year_name", ["academicYearId", "name"]),

    classes: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      academicYearId: v.id("academicYears"),
      branchId: v.optional(v.id("branches")),
      name: v.string(),
      code: v.string(),
      displayOrder: v.number(),
      status: recordStatusValidator,
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_school", ["schoolId"])
      .index("by_school_year", ["schoolId", "academicYearId"])
      .index("by_branch", ["branchId"])
      .index("by_school_name", ["schoolId", "name"]),

    sections: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      academicYearId: v.id("academicYears"),
      classId: v.id("classes"),
      name: v.string(),
      capacity: v.optional(v.number()),
      classTeacherMembershipId: v.optional(v.id("memberships")),
      status: recordStatusValidator,
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_class", ["classId"])
      .index("by_school", ["schoolId"])
      .index("by_class_name", ["classId", "name"]),

    subjects: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      name: v.string(),
      code: v.string(),
      description: v.optional(v.string()),
      curriculum: v.optional(v.string()),
      status: recordStatusValidator,
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_school", ["schoolId"])
      .index("by_school_code", ["schoolId", "code"])
      .index("by_school_name", ["schoolId", "name"]),

    subjectClasses: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      subjectId: v.id("subjects"),
      classId: v.id("classes"),
      createdAt: v.number(),
    })
      .index("by_subject", ["subjectId"])
      .index("by_class", ["classId"])
      .index("by_school", ["schoolId"]),

    schoolEvents: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      branchId: v.optional(v.id("branches")),
      title: v.string(),
      description: v.optional(v.string()),
      category: v.string(),
      startDate: v.number(),
      endDate: v.number(),
      status: v.union(v.literal("scheduled"), v.literal("cancelled")),
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_school", ["schoolId"])
      .index("by_school_start", ["schoolId", "startDate"])
      .index("by_branch", ["branchId"]),

    /* ---------------------------------------------------------------------- */
    /* Phase 5 — admissions, students, guardians, enrollment and imports      */
    /* ---------------------------------------------------------------------- */

    admissionEnquiries: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      reference: v.string(),
      studentFirstName: v.string(),
      studentLastName: v.string(),
      academicYearId: v.id("academicYears"),
      classId: v.optional(v.id("classes")),
      guardianName: v.string(),
      phone: v.string(),
      email: v.optional(v.string()),
      preferredContact: v.string(),
      source: v.string(),
      notes: v.optional(v.string()),
      assignedMembershipId: v.optional(v.id("memberships")),
      status: v.string(),
      nextContactAt: v.optional(v.number()),
      convertedApplicationId: v.optional(v.id("admissionApplications")),
      convertedStudentId: v.optional(v.id("students")),
      createdByUserId: v.optional(v.id("users")),
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_school", ["schoolId"])
      .index("by_school_status", ["schoolId", "status"])
      .index("by_school_reference", ["schoolId", "reference"])
      .index("by_school_year", ["schoolId", "academicYearId"]),

    admissionApplications: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      reference: v.string(),
      enquiryId: v.optional(v.id("admissionEnquiries")),
      studentFirstName: v.string(),
      studentMiddleName: v.optional(v.string()),
      studentLastName: v.string(),
      preferredName: v.optional(v.string()),
      dateOfBirth: v.optional(v.number()),
      gender: v.optional(v.string()),
      academicYearId: v.id("academicYears"),
      classId: v.optional(v.id("classes")),
      guardianName: v.string(),
      guardianPhone: v.string(),
      guardianEmail: v.optional(v.string()),
      guardianRelationship: v.optional(v.string()),
      submittedAt: v.optional(v.number()),
      status: v.string(),
      reviewerMembershipId: v.optional(v.id("memberships")),
      reviewNotes: v.optional(v.string()),
      decisionAt: v.optional(v.number()),
      decisionReason: v.optional(v.string()),
      convertedStudentId: v.optional(v.id("students")),
      createdByUserId: v.optional(v.id("users")),
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_school", ["schoolId"])
      .index("by_school_status", ["schoolId", "status"])
      .index("by_school_reference", ["schoolId", "reference"])
      .index("by_school_year", ["schoolId", "academicYearId"])
      .index("by_enquiry", ["enquiryId"]),

    admissionEvents: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      enquiryId: v.optional(v.id("admissionEnquiries")),
      applicationId: v.optional(v.id("admissionApplications")),
      type: v.string(),
      fromStatus: v.optional(v.string()),
      toStatus: v.optional(v.string()),
      note: v.optional(v.string()),
      actorUserId: v.optional(v.id("users")),
      createdAt: v.number(),
    })
      .index("by_school_created", ["schoolId", "createdAt"])
      .index("by_enquiry", ["enquiryId"])
      .index("by_application", ["applicationId"]),

    documentRequirements: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      name: v.string(),
      description: v.optional(v.string()),
      required: v.boolean(),
      displayOrder: v.number(),
      status: recordStatusValidator,
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_school", ["schoolId"])
      .index("by_school_name", ["schoolId", "name"]),

    applicationDocuments: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      applicationId: v.id("admissionApplications"),
      requirementId: v.id("documentRequirements"),
      name: v.string(),
      required: v.boolean(),
      status: v.union(
        v.literal("pending"),
        v.literal("received"),
        v.literal("verified"),
        v.literal("waived"),
      ),
      note: v.optional(v.string()),
      updatedByUserId: v.optional(v.id("users")),
      updatedAt: v.number(),
    })
      .index("by_application", ["applicationId"])
      .index("by_school", ["schoolId"])
      .index("by_application_requirement", ["applicationId", "requirementId"]),

    admissionsSettings: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      prefix: v.string(),
      studentIdPrefix: v.string(),
      includeAcademicYear: v.boolean(),
      sequenceLength: v.number(),
      separator: v.string(),
      resetPolicy: v.union(
        v.literal("never"),
        v.literal("academic_year"),
      ),
      minimumAgeYears: v.optional(v.number()),
      requireGuardian: v.boolean(),
      updatedByUserId: v.optional(v.id("users")),
      createdAt: v.number(),
      updatedAt: v.number(),
    }).index("by_school", ["schoolId"]),

    students: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      branchId: v.optional(v.id("branches")),
      admissionNumber: v.string(),
      studentNumber: v.string(),
      firstName: v.string(),
      middleName: v.optional(v.string()),
      lastName: v.string(),
      preferredName: v.optional(v.string()),
      photoStorageId: v.optional(v.id("_storage")),
      dateOfBirth: v.optional(v.number()),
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
      status: studentStatusValidator,
      applicationId: v.optional(v.id("admissionApplications")),
      clientRequestId: v.optional(v.string()),
      archivedAt: v.optional(v.number()),
      archivedReason: v.optional(v.string()),
      createdByUserId: v.optional(v.id("users")),
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_school", ["schoolId"])
      .index("by_school_admission_number", ["schoolId", "admissionNumber"])
      .index("by_school_student_number", ["schoolId", "studentNumber"])
      .index("by_school_status", ["schoolId", "status"])
      .index("by_school_request", ["schoolId", "clientRequestId"])
      .index("by_application", ["applicationId"]),

    studentGuardians: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      studentId: v.id("students"),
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
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_student", ["studentId"])
      .index("by_school", ["schoolId"]),

    enrollments: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      studentId: v.id("students"),
      academicYearId: v.id("academicYears"),
      classId: v.id("classes"),
      sectionId: v.id("sections"),
      enrollmentDate: v.number(),
      status: enrollmentStatusValidator,
      enrollmentType: v.string(),
      previousEnrollmentId: v.optional(v.id("enrollments")),
      note: v.optional(v.string()),
      createdByUserId: v.optional(v.id("users")),
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_school", ["schoolId"])
      .index("by_student", ["studentId"])
      .index("by_section", ["sectionId"])
      .index("by_school_year", ["schoolId", "academicYearId"])
      .index("by_student_year", ["studentId", "academicYearId"]),

    /** Print jobs a school raises for ID cards; the platform prints and ships. */
    idCardPrintRequests: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      template: v.string(),
      orientation: v.string(),
      studentIds: v.array(v.id("students")),
      studentCount: v.number(),
      notes: v.optional(v.string()),
      status: v.string(),
      statusNote: v.optional(v.string()),
      requestedByUserId: v.id("users"),
      updatedByUserId: v.optional(v.id("users")),
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_school", ["schoolId"])
      .index("by_status", ["status"]),

    idSequences: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      key: v.string(),
      value: v.number(),
      updatedAt: v.number(),
    }).index("by_school_key", ["schoolId", "key"]),

    importJobs: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      createdByUserId: v.optional(v.id("users")),
      mode: v.string(),
      status: v.string(),
      academicYearId: v.optional(v.id("academicYears")),
      classId: v.optional(v.id("classes")),
      sectionId: v.optional(v.id("sections")),
      totalRows: v.number(),
      successCount: v.number(),
      errorCount: v.number(),
      createdAt: v.number(),
      completedAt: v.optional(v.number()),
    })
      .index("by_school", ["schoolId"])
      .index("by_school_created", ["schoolId", "createdAt"]),

    importRows: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      jobId: v.id("importJobs"),
      rowNumber: v.number(),
      studentName: v.string(),
      status: v.union(
        v.literal("ready"),
        v.literal("error"),
        v.literal("created"),
        v.literal("skipped"),
      ),
      message: v.optional(v.string()),
      studentId: v.optional(v.id("students")),
      admissionNumber: v.optional(v.string()),
      data: v.string(),
    })
      .index("by_job", ["jobId"])
      .index("by_school", ["schoolId"]),

    schoolSettings: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      defaultLocale: v.string(),
      timezone: v.string(),
      termStructure: v.union(
        v.literal("terms"),
        v.literal("semesters"),
        v.literal("trimesters"),
      ),
      gradeNaming: v.string(),
      sectionNaming: v.string(),
      subjectNotes: v.optional(v.string()),
      communicationLanguage: v.string(),
      notifyInvitations: v.boolean(),
      notifyCalendar: v.boolean(),
      updatedByUserId: v.optional(v.id("users")),
      createdAt: v.number(),
      updatedAt: v.number(),
    }).index("by_school", ["schoolId"]),

    /* ---------------------------------------------------------------------- */
    /* Phase 6 — academic planning and timetable management                   */
    /* ---------------------------------------------------------------------- */

    periodStructures: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      name: v.string(),
      academicYearId: v.optional(v.id("academicYears")),
      startsOnMonday: v.boolean(),
      workingDays: v.array(v.number()),
      schoolStartMinutes: v.number(),
      schoolEndMinutes: v.number(),
      periods: v.array(
        v.object({
          number: v.number(),
          label: v.string(),
          startMinutes: v.number(),
          endMinutes: v.number(),
        }),
      ),
      breaks: v.array(
        v.object({
          label: v.string(),
          startMinutes: v.number(),
          endMinutes: v.number(),
        }),
      ),
      status: recordStatusValidator,
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_school", ["schoolId"])
      .index("by_school_year", ["schoolId", "academicYearId"]),

    rooms: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      branchId: v.optional(v.id("branches")),
      name: v.string(),
      code: v.optional(v.string()),
      resourceType: resourceTypeValidator,
      capacity: v.optional(v.number()),
      notes: v.optional(v.string()),
      status: recordStatusValidator,
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_school", ["schoolId"])
      .index("by_school_code", ["schoolId", "code"])
      .index("by_resource_type", ["resourceType"]),

    resources: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      branchId: v.optional(v.id("branches")),
      name: v.string(),
      code: v.optional(v.string()),
      resourceType: resourceTypeValidator,
      capacity: v.optional(v.number()),
      notes: v.optional(v.string()),
      status: recordStatusValidator,
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_school", ["schoolId"])
      .index("by_school_code", ["schoolId", "code"]),

    subjectAllocations: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      academicYearId: v.id("academicYears"),
      termId: v.id("terms"),
      classId: v.id("classes"),
      sectionId: v.optional(v.id("sections")),
      subjectId: v.id("subjects"),
      requiredWeeklyMinutes: v.number(),
      minimumWeeklySessions: v.optional(v.number()),
      maximumWeeklySessions: v.optional(v.number()),
      preferredSessionMinutes: v.optional(v.number()),
      requiresConsecutivePeriods: v.optional(v.boolean()),
      requiredResourceType: v.optional(v.array(v.string())),
      status: recordStatusValidator,
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_school", ["schoolId"])
      .index("by_year_term_class", ["academicYearId", "termId", "classId"])
      .index("by_year_term_subject", ["academicYearId", "termId", "subjectId"])
      .index("by_school_subject", ["schoolId", "subjectId"]),

    weeklyRequirements: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      academicYearId: v.id("academicYears"),
      termId: v.id("terms"),
      classId: v.id("classes"),
      sectionId: v.optional(v.id("sections")),
      subjectId: v.optional(v.id("subjects")),
      activityType: v.optional(activityTypeValidator),
      activityName: v.optional(v.string()),
      requiredWeeklyMinutes: v.number(),
      minimumWeeklySessions: v.optional(v.number()),
      maximumWeeklySessions: v.optional(v.number()),
      preferredSessionMinutes: v.optional(v.number()),
      requiresConsecutivePeriods: v.optional(v.boolean()),
      requiredResourceType: v.optional(v.array(v.string())),
      status: recordStatusValidator,
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_school", ["schoolId"])
      .index("by_year_term_class", ["academicYearId", "termId", "classId"])
      .index("by_year_term_subject", ["academicYearId", "termId", "subjectId"]),

    facultyAssignments: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      academicYearId: v.id("academicYears"),
      termId: v.id("terms"),
      classId: v.id("classes"),
      sectionId: v.optional(v.id("sections")),
      subjectId: v.id("subjects"),
      facultyMembershipId: v.id("memberships"),
      periodsPerWeek: v.number(),
      status: recordStatusValidator,
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_school", ["schoolId"])
      .index("by_school_faculty", ["schoolId", "facultyMembershipId"])
      .index("by_year_term_class", ["academicYearId", "termId", "classId"])
      .index("by_year_term_subject", ["academicYearId", "termId", "subjectId"]),

    facultyAvailability: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      facultyMembershipId: v.id("memberships"),
      periodStructureId: v.id("periodStructures"),
      yearWeekday: v.number(),
      isFullDayUnavailable: v.boolean(),
      unavailablePeriodNumbers: v.array(v.number()),
      note: v.optional(v.string()),
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_school_faculty", ["schoolId", "facultyMembershipId"])
      .index("by_faculty_period", ["facultyMembershipId", "periodStructureId"])
      .index("by_year_weekday", ["periodStructureId", "yearWeekday"]),

    timetableVersions: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      academicYearId: v.id("academicYears"),
      termId: v.id("terms"),
      classId: v.id("classes"),
      sectionId: v.optional(v.id("sections")),
      periodStructureId: v.id("periodStructures"),
      status: timetableStatusValidator,
      name: v.optional(v.string()),
      publishedByUserId: v.optional(v.id("users")),
      publishedAt: v.optional(v.number()),
      previousVersionId: v.optional(v.id("timetableVersions")),
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_school", ["schoolId"])
      .index("by_school_status", ["schoolId", "status"])
      .index("by_scope", ["academicYearId", "termId", "classId", "sectionId"])
      .index("by_school_class", ["schoolId", "classId"]),

    timetableAssignments: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      timetableVersionId: v.id("timetableVersions"),
      classId: v.id("classes"),
      sectionId: v.id("sections"),
      facultyMembershipId: v.id("memberships"),
      subjectId: v.id("subjects"),
      resourceId: v.optional(v.id("resources")),
      yearWeekday: v.number(),
      periodNumber: v.number(),
      sessionMinutes: v.number(),
      notes: v.optional(v.string()),
      updatedAt: v.number(),
    })
      .index("by_timetable", ["timetableVersionId"])
      .index("by_section_period", ["sectionId", "yearWeekday", "periodNumber"])
      .index("by_faculty_day_period", ["facultyMembershipId", "yearWeekday", "periodNumber"])
      .index("by_resource_day_period", ["resourceId", "yearWeekday", "periodNumber"]),

    /* ---------------------------------------------------------------------- */
    /* Phase 8 — school finance: fees, invoices, payments, concessions        */
    /*                                                                        */
    /* All money is stored in integer minor currency units (e.g. paise).      */
    /* These tables are school fee collection and are unrelated to Vidhyanth  */
    /* SaaS subscription billing.                                             */
    /* ---------------------------------------------------------------------- */

    feeComponents: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      name: v.string(),
      code: v.string(),
      description: v.optional(v.string()),
      category: v.string(),
      frequency: v.union(
        v.literal("one_time"),
        v.literal("annual"),
        v.literal("termly"),
        v.literal("monthly"),
      ),
      defaultAmountMinor: v.optional(v.number()),
      status: recordStatusValidator,
      createdByUserId: v.optional(v.id("users")),
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_school", ["schoolId"])
      .index("by_school_code", ["schoolId", "code"]),

    feeStructures: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      academicYearId: v.id("academicYears"),
      termId: v.optional(v.id("terms")),
      classId: v.optional(v.id("classes")),
      name: v.string(),
      components: v.array(
        v.object({
          feeComponentId: v.id("feeComponents"),
          name: v.string(),
          code: v.string(),
          amountMinor: v.number(),
        }),
      ),
      dueDate: v.optional(v.number()),
      status: recordStatusValidator,
      createdByUserId: v.optional(v.id("users")),
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_school", ["schoolId"])
      .index("by_school_year", ["schoolId", "academicYearId"])
      .index("by_year_class", ["academicYearId", "classId"]),

    feeAssignments: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      studentId: v.id("students"),
      academicYearId: v.id("academicYears"),
      feeStructureId: v.id("feeStructures"),
      status: recordStatusValidator,
      createdByUserId: v.optional(v.id("users")),
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_school", ["schoolId"])
      .index("by_student_year", ["studentId", "academicYearId"])
      .index("by_structure", ["feeStructureId"])
      .index("by_school_student_structure", [
        "schoolId",
        "studentId",
        "feeStructureId",
      ]),

    invoices: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      studentId: v.id("students"),
      academicYearId: v.id("academicYears"),
      termId: v.optional(v.id("terms")),
      classId: v.optional(v.id("classes")),
      feeStructureId: v.optional(v.id("feeStructures")),
      /** Uniquely identifies the billing scope so regeneration is refused. */
      billingKey: v.string(),
      number: v.string(),
      lines: v.array(
        v.object({
          feeComponentId: v.optional(v.id("feeComponents")),
          name: v.string(),
          code: v.string(),
          amountMinor: v.number(),
        }),
      ),
      grossMinor: v.number(),
      concessionMinor: v.number(),
      /** Approved concessions applied when the invoice was generated. */
      appliedConcessions: v.optional(
        v.array(
          v.object({
            concessionId: v.id("concessions"),
            name: v.string(),
            mode: v.string(),
            valueMinor: v.number(),
            amountMinor: v.number(),
          }),
        ),
      ),
      lateFeeMinor: v.number(),
      totalMinor: v.number(),
      paidMinor: v.number(),
      dueDate: v.number(),
      status: v.union(
        v.literal("draft"),
        v.literal("issued"),
        v.literal("partially_paid"),
        v.literal("paid"),
        v.literal("cancelled"),
      ),
      issuedAt: v.optional(v.number()),
      cancelledAt: v.optional(v.number()),
      cancelReason: v.optional(v.string()),
      /** Month keys (YYYY-MM) that already carry an applied late fee. */
      lateFeeMonths: v.array(v.string()),
      createdByUserId: v.optional(v.id("users")),
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_school", ["schoolId"])
      .index("by_school_number", ["schoolId", "number"])
      .index("by_school_status", ["schoolId", "status"])
      .index("by_student", ["studentId"])
      .index("by_school_due", ["schoolId", "dueDate"])
      .index("by_school_billing_key", ["schoolId", "billingKey"]),

    payments: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      invoiceId: v.id("invoices"),
      studentId: v.id("students"),
      amountMinor: v.number(),
      method: v.union(
        v.literal("cash"),
        v.literal("bank_transfer"),
        v.literal("cheque"),
        v.literal("card"),
        v.literal("upi"),
        v.literal("other"),
      ),
      reference: v.optional(v.string()),
      paymentDate: v.number(),
      status: v.union(v.literal("recorded"), v.literal("reversed")),
      reversedAt: v.optional(v.number()),
      reverseReason: v.optional(v.string()),
      recordedByUserId: v.optional(v.id("users")),
      /** Phase 16 — where the money evidence came from. */
      source: v.optional(
        v.union(v.literal("manual"), v.literal("online")),
      ),
      provider: v.optional(v.string()),
      providerOrderId: v.optional(v.string()),
      providerPaymentId: v.optional(v.string()),
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_invoice", ["invoiceId"])
      .index("by_school", ["schoolId"])
      .index("by_school_date", ["schoolId", "paymentDate"])
      .index("by_provider_payment", ["providerPaymentId"]),

    receipts: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      paymentId: v.id("payments"),
      invoiceId: v.id("invoices"),
      studentId: v.id("students"),
      number: v.string(),
      amountMinor: v.number(),
      issuedAt: v.number(),
      issuedByUserId: v.optional(v.id("users")),
    })
      .index("by_school", ["schoolId"])
      .index("by_school_number", ["schoolId", "number"])
      .index("by_payment", ["paymentId"]),

    concessions: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      studentId: v.id("students"),
      academicYearId: v.id("academicYears"),
      name: v.string(),
      type: v.string(),
      mode: v.union(v.literal("fixed"), v.literal("percent")),
      valueMinor: v.number(),
      status: v.union(
        v.literal("pending"),
        v.literal("approved"),
        v.literal("rejected"),
      ),
      reason: v.optional(v.string()),
      decidedByUserId: v.optional(v.id("users")),
      decidedAt: v.optional(v.number()),
      requestedByUserId: v.optional(v.id("users")),
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_school", ["schoolId"])
      .index("by_school_status", ["schoolId", "status"])
      .index("by_student", ["studentId"])
      .index("by_student_year", ["studentId", "academicYearId"]),

    refundRequests: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      paymentId: v.id("payments"),
      invoiceId: v.id("invoices"),
      studentId: v.id("students"),
      amountMinor: v.number(),
      reason: v.string(),
      status: v.union(
        v.literal("pending"),
        v.literal("approved"),
        v.literal("rejected"),
      ),
      requestedByUserId: v.optional(v.id("users")),
      decidedByUserId: v.optional(v.id("users")),
      decidedAt: v.optional(v.number()),
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_school", ["schoolId"])
      .index("by_school_status", ["schoolId", "status"])
      .index("by_payment", ["paymentId"]),

    financeSettings: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      currency: v.string(),
      invoicePrefix: v.string(),
      receiptPrefix: v.string(),
      lateFeeEnabled: v.boolean(),
      lateFeeGraceDays: v.number(),
      lateFeeFlatMinor: v.number(),
      updatedByUserId: v.optional(v.id("users")),
      createdAt: v.number(),
      updatedAt: v.number(),
    }).index("by_school", ["schoolId"]),

    /* ---------------------------------------------------------------------- */
    /* Phase 16 — payment gateways, online orders, webhooks, quotations,      */
    /* school branding. Every table carries an explicit scope so a school     */
    /* merchant record can never be read as platform revenue.                 */
    /* ---------------------------------------------------------------------- */

    /** One gateway configuration per scope (“platform” or school:<id>). */
    paymentGatewayConfigs: defineTable({
      scope: v.union(v.literal("platform"), v.literal("school")),
      /** "platform" or `school:<schoolId>` — the unique configuration key. */
      scopeKey: v.string(),
      organizationId: v.optional(v.id("organizations")),
      schoolId: v.optional(v.id("schools")),
      provider: v.literal("razorpay"),
      /** Public identifier, safe to show to administrators. */
      keyId: v.string(),
      /** Sealed AES-256-GCM envelope (JSON). Never returned to the browser. */
      keySecretCipher: v.string(),
      webhookSecretCipher: v.string(),
      encryptionVersion: v.number(),
      /** One-way fingerprint of the master key that sealed this row. */
      keyFingerprint: v.string(),
      status: v.union(v.literal("inactive"), v.literal("active")),
      lastVerifiedAt: v.optional(v.number()),
      lastVerificationOk: v.optional(v.boolean()),
      lastVerificationMessage: v.optional(v.string()),
      updatedByUserId: v.optional(v.id("users")),
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_scope_key", ["scopeKey"])
      .index("by_school", ["schoolId"]),

    /** Provider orders created by our backend, one per checkout attempt. */
    paymentOrders: defineTable({
      scope: v.union(v.literal("platform"), v.literal("school")),
      scopeKey: v.string(),
      organizationId: v.id("organizations"),
      schoolId: v.optional(v.id("schools")),
      invoiceId: v.optional(v.id("invoices")),
      subscriptionInvoiceId: v.optional(v.id("subscriptionInvoices")),
      studentId: v.optional(v.id("students")),
      provider: v.literal("razorpay"),
      providerOrderId: v.string(),
      /** Our own unique order reference (sent to the provider as receipt). */
      receipt: v.string(),
      amountMinor: v.number(),
      currency: v.string(),
      status: v.union(
        v.literal("created"),
        v.literal("paid"),
        v.literal("failed"),
        v.literal("expired"),
      ),
      idempotencyKey: v.string(),
      createdByUserId: v.id("users"),
      paymentId: v.optional(v.id("payments")),
      subscriptionPaymentId: v.optional(v.id("subscriptionPayments")),
      providerPaymentId: v.optional(v.string()),
      failureReason: v.optional(v.string()),
      paidAt: v.optional(v.number()),
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_scope_key", ["scopeKey"])
      .index("by_provider_order", ["providerOrderId"])
      .index("by_idempotency", ["idempotencyKey"])
      .index("by_invoice", ["invoiceId"])
      .index("by_subscription_invoice", ["subscriptionInvoiceId"])
      .index("by_school", ["schoolId"]),

    /** Verified inbound webhook events, keyed per scope for replay defence. */
    gatewayWebhookEvents: defineTable({
      scope: v.union(v.literal("platform"), v.literal("school")),
      scopeKey: v.string(),
      provider: v.literal("razorpay"),
      eventId: v.string(),
      type: v.string(),
      status: v.union(
        v.literal("processed"),
        v.literal("ignored"),
        v.literal("failed"),
      ),
      signatureValidated: v.boolean(),
      /** SHA-256 of the raw body — lets us prove what we verified. */
      payloadHash: v.string(),
      orderId: v.optional(v.string()),
      amountMinor: v.optional(v.number()),
      error: v.optional(v.string()),
      receivedAt: v.number(),
      processedAt: v.optional(v.number()),
    })
      .index("by_scope_event", ["scopeKey", "eventId"])
      .index("by_scope_received", ["scopeKey", "receivedAt"])
      .index("by_order", ["orderId"]),

    /** School-initiated request for negotiated (custom) pricing. */
    quotationRequests: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.optional(v.id("schools")),
      requestedByUserId: v.id("users"),
      contactName: v.string(),
      contactEmail: v.string(),
      contactPhone: v.string(),
      serviceInterest: v.string(),
      studentCount: v.number(),
      staffCount: v.number(),
      branchCount: v.number(),
      billingPeriod: v.string(),
      modules: v.array(v.string()),
      specialRequirements: v.string(),
      expectedBudgetMinor: v.optional(v.number()),
      supportingInfo: v.optional(v.string()),
      status: v.union(
        v.literal("submitted"),
        v.literal("under_review"),
        v.literal("information_required"),
        v.literal("approved"),
        v.literal("rejected"),
        v.literal("converted"),
        v.literal("expired"),
      ),
      internalNotes: v.optional(v.string()),
      decidedByUserId: v.optional(v.id("users")),
      decidedAt: v.optional(v.number()),
      decisionReason: v.optional(v.string()),
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_organization", ["organizationId"])
      .index("by_status", ["status"])
      .index("by_created", ["createdAt"]),

    /** Immutable commercial version of a quotation. DRAFTS are editable. */
    quotationVersions: defineTable({
      quotationRequestId: v.id("quotationRequests"),
      organizationId: v.id("organizations"),
      version: v.number(),
      status: v.union(
        v.literal("draft"),
        v.literal("sent"),
        v.literal("accepted"),
        v.literal("rejected"),
        v.literal("expired"),
        v.literal("converted"),
      ),
      currency: v.string(),
      interval: v.union(
        v.literal("monthly"),
        v.literal("yearly"),
        v.literal("one_time"),
      ),
      subscriptionAmountMinor: v.number(),
      oneTimeAmountMinor: v.number(),
      recurringAmountMinor: v.number(),
      discountMinor: v.number(),
      taxRateBp: v.optional(v.number()),
      taxMinor: v.number(),
      totalMinor: v.number(),
      startDate: v.optional(v.number()),
      endDate: v.optional(v.number()),
      validUntil: v.number(),
      paymentTerms: v.string(),
      includedModules: v.array(v.string()),
      usageLimits: v.optional(v.string()),
      additionalServices: v.optional(v.string()),
      notes: v.optional(v.string()),
      invoiceId: v.optional(v.id("subscriptionInvoices")),
      createdByUserId: v.id("users"),
      sentAt: v.optional(v.number()),
      acceptedAt: v.optional(v.number()),
      rejectedAt: v.optional(v.number()),
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_request", ["quotationRequestId"])
      .index("by_organization", ["organizationId"])
      .index("by_status", ["status"]),

    /** White-label identity for a school's login and portal experience. */
    schoolBranding: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      displayName: v.optional(v.string()),
      shortName: v.optional(v.string()),
      logoStorageId: v.optional(v.id("_storage")),
      logoContentType: v.optional(v.string()),
      logoUpdatedAt: v.optional(v.number()),
      faviconStorageId: v.optional(v.id("_storage")),
      faviconContentType: v.optional(v.string()),
      primaryColor: v.string(),
      secondaryColor: v.string(),
      welcomeMessage: v.optional(v.string()),
      tagline: v.optional(v.string()),
      contactEmail: v.optional(v.string()),
      contactPhone: v.optional(v.string()),
      addressLine: v.optional(v.string()),
      updatedByUserId: v.optional(v.id("users")),
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_school", ["schoolId"])
      .index("by_organization", ["organizationId"]),

    /* ---------------------------------------------------------------------- */
    /* Phase 9 — examinations, marks, results and report cards                */
    /* ---------------------------------------------------------------------- */

    examTypes: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      name: v.string(),
      code: v.string(),
      description: v.optional(v.string()),
      status: recordStatusValidator,
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_school", ["schoolId"])
      .index("by_school_code", ["schoolId", "code"]),

    exams: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      academicYearId: v.id("academicYears"),
      termId: v.optional(v.id("terms")),
      examTypeId: v.id("examTypes"),
      name: v.string(),
      code: v.string(),
      startDate: v.number(),
      endDate: v.number(),
      classIds: v.array(v.id("classes")),
      defaultMaxMarks: v.number(),
      defaultPassingMarks: v.number(),
      weightPercent: v.optional(v.number()),
      instructions: v.optional(v.string()),
      status: examStatusValidator,
      /** Last successful result computation, for honest dashboard reporting. */
      resultComputedAt: v.optional(v.number()),
      createdByUserId: v.optional(v.id("users")),
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_school", ["schoolId"])
      .index("by_school_year", ["schoolId", "academicYearId"])
      .index("by_school_status", ["schoolId", "status"])
      .index("by_school_code", ["schoolId", "code"]),

    examSubjects: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      examId: v.id("exams"),
      classId: v.id("classes"),
      sectionId: v.optional(v.id("sections")),
      subjectId: v.id("subjects"),
      examDate: v.number(),
      startMinutes: v.optional(v.number()),
      durationMinutes: v.number(),
      maxMarks: v.number(),
      passingMarks: v.number(),
      venue: v.optional(v.string()),
      instructions: v.optional(v.string()),
      marksStatus: marksStatusValidator,
      submittedByUserId: v.optional(v.id("users")),
      submittedAt: v.optional(v.number()),
      reviewedByUserId: v.optional(v.id("users")),
      reviewedAt: v.optional(v.number()),
      reviewNote: v.optional(v.string()),
      publishedByUserId: v.optional(v.id("users")),
      publishedAt: v.optional(v.number()),
      status: recordStatusValidator,
      createdByUserId: v.optional(v.id("users")),
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_school", ["schoolId"])
      .index("by_exam", ["examId"])
      .index("by_exam_date", ["examId", "examDate"])
      .index("by_exam_class_subject", ["examId", "classId", "subjectId"])
      .index("by_exam_status", ["examId", "marksStatus"]),

    examComponents: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      examSubjectId: v.id("examSubjects"),
      name: v.string(),
      kind: v.string(),
      maxMarks: v.number(),
      passingMarks: v.number(),
      weightPercent: v.optional(v.number()),
      mandatory: v.boolean(),
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_school", ["schoolId"])
      .index("by_exam_subject", ["examSubjectId"]),

    examMarks: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      examId: v.id("exams"),
      examSubjectId: v.id("examSubjects"),
      componentId: v.id("examComponents"),
      studentId: v.id("students"),
      enrollmentId: v.id("enrollments"),
      /** Null records an explicit absence rather than a missing entry. */
      marks: v.union(v.number(), v.null()),
      updatedByUserId: v.optional(v.id("users")),
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_exam_subject", ["examSubjectId"])
      .index("by_exam_student", ["examId", "studentId"])
      .index("by_student", ["studentId"]),

    gradeScales: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      name: v.string(),
      isDefault: v.boolean(),
      /** Bands cover 0–100% with no gaps or overlaps; percentages are basis points. */
      bands: v.array(
        v.object({
          grade: v.string(),
          minPercent: v.number(),
          maxPercent: v.number(),
          points: v.optional(v.number()),
        }),
      ),
      status: recordStatusValidator,
      createdAt: v.number(),
      updatedAt: v.number(),
    }).index("by_school", ["schoolId"]),

    examResults: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      examId: v.id("exams"),
      studentId: v.id("students"),
      enrollmentId: v.id("enrollments"),
      classId: v.id("classes"),
      sectionId: v.optional(v.id("sections")),
      totalMax: v.number(),
      totalMarks: v.number(),
      /** Overall percentage in basis points (10000 = 100%). */
      percentage: v.number(),
      grade: v.string(),
      points: v.optional(v.number()),
      resultStatus: resultStatusValidator,
      subjectResults: v.array(
        v.object({
          subjectId: v.id("subjects"),
          subjectName: v.string(),
          maxMarks: v.number(),
          marks: v.number(),
          percentage: v.number(),
          grade: v.string(),
          passed: v.boolean(),
        }),
      ),
      rank: v.optional(v.number()),
      computedAt: v.number(),
      computedByUserId: v.optional(v.id("users")),
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_school", ["schoolId"])
      .index("by_exam", ["examId"])
      .index("by_exam_class", ["examId", "classId"])
      .index("by_exam_student", ["examId", "studentId"])
      .index("by_student", ["studentId"]),

    reportCards: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      examId: v.id("exams"),
      studentId: v.id("students"),
      classId: v.id("classes"),
      sectionId: v.optional(v.id("sections")),
      number: v.string(),
      /** Immutable snapshot so later edits never rewrite an issued report card. */
      snapshot: v.object({
        schoolName: v.string(),
        examName: v.string(),
        examCode: v.string(),
        academicYearName: v.string(),
        studentName: v.string(),
        admissionNumber: v.string(),
        className: v.string(),
        sectionName: v.optional(v.string()),
        totalMax: v.number(),
        totalMarks: v.number(),
        percentage: v.number(),
        grade: v.string(),
        points: v.optional(v.number()),
        resultStatus: resultStatusValidator,
        rank: v.optional(v.number()),
        subjectResults: v.array(
          v.object({
            subjectName: v.string(),
            maxMarks: v.number(),
            marks: v.number(),
            percentage: v.number(),
            grade: v.string(),
            passed: v.boolean(),
          }),
        ),
        remarks: v.optional(v.string()),
      }),
      remarks: v.optional(v.string()),
      generatedByUserId: v.optional(v.id("users")),
      generatedAt: v.number(),
      publishedAt: v.optional(v.number()),
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_school", ["schoolId"])
      .index("by_exam", ["examId"])
      .index("by_exam_student", ["examId", "studentId"])
      .index("by_school_number", ["schoolId", "number"])
      .index("by_student", ["studentId"]),

    examSettings: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      /** Overall pass mark in basis points (3300 = 33%). */
      passPercent: v.number(),
      defaultGradeScaleId: v.optional(v.id("gradeScales")),
      reportCardPrefix: v.string(),
      includeRank: v.boolean(),
      updatedByUserId: v.optional(v.id("users")),
      createdAt: v.number(),
      updatedAt: v.number(),
    }).index("by_school", ["schoolId"]),

    /* ---------------------------------------------------------------------- */
    /* Phase 10 — portal account links for guardians and students             */
    /*                                                                        */
    /* A link connects an authenticated user account to one student record    */
    /* (optionally through a specific guardian record) inside one school.     */
    /* Parent and student workspaces only ever read through an active link.   */
    /* ---------------------------------------------------------------------- */

    portalLinks: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      userId: v.id("users"),
      kind: portalKindValidator,
      studentId: v.id("students"),
      /** For guardian links: which guardian record of that student. */
      guardianId: v.optional(v.id("studentGuardians")),
      status: portalLinkStatusValidator,
      invitedByUserId: v.optional(v.id("users")),
      linkedAt: v.number(),
      revokedAt: v.optional(v.number()),
      revokedReason: v.optional(v.string()),
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_user", ["userId"])
      .index("by_school", ["schoolId"])
      .index("by_student", ["studentId"])
      .index("by_user_student", ["userId", "studentId"]),

    portalLinkInvitations: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      kind: portalKindValidator,
      email: v.string(),
      studentId: v.id("students"),
      guardianId: v.optional(v.id("studentGuardians")),
      /** School role granted on acceptance: "parent" or "student". */
      roleKey: v.string(),
      tokenHash: v.string(),
      status: portalInviteStatusValidator,
      invitedByUserId: v.id("users"),
      acceptedByUserId: v.optional(v.id("users")),
      acceptedAt: v.optional(v.number()),
      expiresAt: v.number(),
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_token_hash", ["tokenHash"])
      .index("by_school", ["schoolId"])
      .index("by_school_status", ["schoolId", "status"])
      .index("by_email", ["email"]),

    /* ---------------------------------------------------------------------- */
    /* Phase 7 — attendance                                                    */
    /* ---------------------------------------------------------------------- */

    attendanceSettings: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      allowLate: v.boolean(),
      allowLeave: v.boolean(),
      requireCorrectionReason: v.boolean(),
      updatedByUserId: v.optional(v.id("users")),
      createdAt: v.number(),
      updatedAt: v.number(),
    }).index("by_school", ["schoolId"]),

    /** One row per section per school day; gates edits after finalization. */
    attendanceSessions: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      academicYearId: v.id("academicYears"),
      classId: v.id("classes"),
      sectionId: v.id("sections"),
      /** Local calendar date, YYYY-MM-DD. */
      date: v.string(),
      status: attendanceSessionStatusValidator,
      submittedAt: v.optional(v.number()),
      submittedByUserId: v.optional(v.id("users")),
      finalizedAt: v.optional(v.number()),
      finalizedByUserId: v.optional(v.id("users")),
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_school", ["schoolId"])
      .index("by_school_date", ["schoolId", "date"])
      .index("by_section_date", ["sectionId", "date"]),

    attendanceRecords: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      academicYearId: v.id("academicYears"),
      classId: v.id("classes"),
      sectionId: v.id("sections"),
      studentId: v.id("students"),
      enrollmentId: v.id("enrollments"),
      /** Local calendar date, YYYY-MM-DD. */
      date: v.string(),
      status: attendanceStatusValidator,
      /** Present only for period-wise attendance; school-day rows omit it. */
      periodNumber: v.optional(v.number()),
      notes: v.optional(v.string()),
      correctionReason: v.optional(v.string()),
      recordedByUserId: v.optional(v.id("users")),
      recordedAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_school", ["schoolId"])
      .index("by_section_date", ["schoolId", "sectionId", "date"])
      .index("by_school_date", ["schoolId", "date"])
      .index("by_student", ["studentId"]),

    /* ---------------------------------------------------------------------- */
    /* Phase 7 — library catalogue, copies, circulation and fines              */
    /* ---------------------------------------------------------------------- */

    librarySettings: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      loanDays: v.number(),
      maxLoans: v.number(),
      maxRenewals: v.number(),
      finePerDayMinor: v.number(),
      updatedByUserId: v.optional(v.id("users")),
      createdAt: v.number(),
      updatedAt: v.number(),
    }).index("by_school", ["schoolId"]),

    /** Bibliographic catalogue record — one per title, not per copy. */
    libraryBooks: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      title: v.string(),
      materialType: libraryMaterialTypeValidator,
      isbn: v.optional(v.string()),
      authors: v.optional(v.string()),
      publisher: v.optional(v.string()),
      subjectCategory: v.optional(v.string()),
      language: v.optional(v.string()),
      edition: v.optional(v.string()),
      description: v.optional(v.string()),
      status: libraryBookStatusValidator,
      createdByUserId: v.optional(v.id("users")),
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_school", ["schoolId"])
      .index("by_school_status", ["schoolId", "status"]),

    /** Physical copy of a catalogue title with a unique accession number. */
    libraryCopies: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      bookId: v.id("libraryBooks"),
      accessionNumber: v.string(),
      barcode: v.optional(v.string()),
      condition: libraryConditionValidator,
      status: libraryCopyStatusValidator,
      acquiredAt: v.optional(v.number()),
      source: v.optional(v.string()),
      notes: v.optional(v.string()),
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_school", ["schoolId"])
      .index("by_book", ["bookId"])
      .index("by_accession", ["schoolId", "accessionNumber"]),

    libraryLoans: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      bookId: v.id("libraryBooks"),
      copyId: v.id("libraryCopies"),
      borrowerKind: v.union(v.literal("student"), v.literal("staff")),
      borrowerStudentId: v.optional(v.id("students")),
      borrowerMembershipId: v.optional(v.id("memberships")),
      /** Display snapshot of who borrowed, resolved at issue time. */
      borrowerName: v.string(),
      issuedAt: v.number(),
      dueAt: v.number(),
      returnedAt: v.optional(v.number()),
      renewedCount: v.number(),
      status: libraryLoanStatusValidator,
      issuedByUserId: v.id("users"),
      returnedByUserId: v.optional(v.id("users")),
      returnCondition: v.optional(libraryConditionValidator),
      notes: v.optional(v.string()),
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_school", ["schoolId"])
      .index("by_copy", ["copyId"])
      .index("by_school_status", ["schoolId", "status"])
      .index("by_student", ["borrowerStudentId"]),

    /** Standalone auditable library fine ledger — never posted to finance. */
    libraryFines: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      loanId: v.id("libraryLoans"),
      borrowerKind: v.union(v.literal("student"), v.literal("staff")),
      borrowerStudentId: v.optional(v.id("students")),
      borrowerMembershipId: v.optional(v.id("memberships")),
      borrowerName: v.string(),
      type: libraryFineTypeValidator,
      amountMinor: v.number(),
      reason: v.optional(v.string()),
      status: libraryFineStatusValidator,
      createdByUserId: v.id("users"),
      resolvedAt: v.optional(v.number()),
      resolvedByUserId: v.optional(v.id("users")),
      resolutionNote: v.optional(v.string()),
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_school", ["schoolId"])
      .index("by_loan", ["loanId"])
      .index("by_school_status", ["schoolId", "status"])
      .index("by_student", ["borrowerStudentId"]),

    /** Append-only inventory/circulation history for a physical copy. */
    libraryInventoryEvents: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      bookId: v.id("libraryBooks"),
      copyId: v.id("libraryCopies"),
      type: libraryInventoryEventTypeValidator,
      detail: v.optional(v.string()),
      actorUserId: v.id("users"),
      createdAt: v.number(),
    })
      .index("by_school", ["schoolId"])
      .index("by_copy", ["copyId"]),

    /* ---------------------------------------------------------------------- */
    /* Phase 7 — transport routes, stops, vehicles, assignments and trips      */
    /* ---------------------------------------------------------------------- */

    transportRoutes: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      name: v.string(),
      code: v.optional(v.string()),
      description: v.optional(v.string()),
      /** Optional configured student capacity for this route. */
      capacity: v.optional(v.number()),
      status: transportRouteStatusValidator,
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_school", ["schoolId"])
      .index("by_school_status", ["schoolId", "status"]),

    transportStops: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      routeId: v.id("transportRoutes"),
      name: v.string(),
      /** 1-based order along the route. */
      sequence: v.number(),
      /** Minutes from local midnight; optional configured schedule. */
      pickupTimeMinutes: v.optional(v.number()),
      dropTimeMinutes: v.optional(v.number()),
      address: v.optional(v.string()),
      /** Optional map coordinates, used by the driver live map. */
      latitude: v.optional(v.number()),
      longitude: v.optional(v.number()),
      createdAt: v.number(),
      updatedAt: v.number(),
    }).index("by_route", ["routeId"]),

    transportVehicles: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      registrationNumber: v.string(),
      label: v.optional(v.string()),
      vehicleType: v.union(
        v.literal("bus"),
        v.literal("van"),
        v.literal("car"),
        v.literal("other"),
      ),
      capacity: v.number(),
      status: transportVehicleStatusValidator,
      insuranceExpiry: v.optional(v.number()),
      fitnessExpiry: v.optional(v.number()),
      permitExpiry: v.optional(v.number()),
      lastServicedAt: v.optional(v.number()),
      nextServiceDueAt: v.optional(v.number()),
      notes: v.optional(v.string()),
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_school", ["schoolId"])
      .index("by_registration", ["schoolId", "registrationNumber"]),

    /** Vehicle plus driver/attendant (staff memberships) serving one route. */
    transportRouteVehicles: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      routeId: v.id("transportRoutes"),
      vehicleId: v.id("transportVehicles"),
      driverMembershipId: v.optional(v.id("memberships")),
      attendantMembershipId: v.optional(v.id("memberships")),
      status: transportAssignmentStatusValidator,
      validFrom: v.optional(v.number()),
      validTo: v.optional(v.number()),
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_route", ["routeId"])
      .index("by_vehicle", ["vehicleId"])
      .index("by_school", ["schoolId"]),

    transportStudentAssignments: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      studentId: v.id("students"),
      routeId: v.id("transportRoutes"),
      stopId: v.id("transportStops"),
      direction: transportDirectionValidator,
      effectiveFrom: v.number(),
      effectiveTo: v.optional(v.number()),
      status: transportAssignmentStatusValidator,
      endedAt: v.optional(v.number()),
      createdByUserId: v.optional(v.id("users")),
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_school", ["schoolId"])
      .index("by_student", ["studentId"])
      .index("by_route", ["routeId"]),

    /** Trip session for pickup/drop-off attendance on one route and date. */
    transportTrips: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      routeId: v.id("transportRoutes"),
      /** Local calendar date, YYYY-MM-DD. */
      date: v.string(),
      direction: v.union(v.literal("pickup"), v.literal("dropoff")),
      status: transportTripStatusValidator,
      recordedByUserId: v.optional(v.id("users")),
      finalizedAt: v.optional(v.number()),
      finalizedByUserId: v.optional(v.id("users")),
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_school", ["schoolId"])
      .index("by_route_date", ["schoolId", "routeId", "date"]),

    transportTripAttendance: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      tripId: v.id("transportTrips"),
      assignmentId: v.id("transportStudentAssignments"),
      studentId: v.id("students"),
      status: attendanceStatusValidator,
      notes: v.optional(v.string()),
      recordedByUserId: v.optional(v.id("users")),
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_trip", ["tripId"])
      .index("by_student", ["studentId"]),

    transportMaintenance: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      vehicleId: v.id("transportVehicles"),
      description: v.string(),
      servicedAt: v.number(),
      costMinor: v.optional(v.number()),
      vendor: v.optional(v.string()),
      nextDueAt: v.optional(v.number()),
      createdByUserId: v.optional(v.id("users")),
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_vehicle", ["vehicleId"])
      .index("by_school", ["schoolId"]),

    /* ---------------------------------------------------------------------- */
    /* Phase 17 — live transport tracking, boarding events and eSSL devices    */
    /* ---------------------------------------------------------------------- */

    /** One reported GPS position for a vehicle, newest last. */
    transportVehicleLocations: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      vehicleId: v.id("transportVehicles"),
      latitude: v.number(),
      longitude: v.number(),
      accuracyMeters: v.optional(v.number()),
      /** driver = phone app, device = vehicle GPS or eSSL terminal. */
      source: v.union(v.literal("driver"), v.literal("device")),
      recordedByUserId: v.optional(v.id("users")),
      recordedAt: v.number(),
      createdAt: v.number(),
    })
      .index("by_school", ["schoolId"])
      .index("by_vehicle", ["vehicleId", "recordedAt"]),

    /**
     * Board / drop-off events for one student on one trip. Append-only: the
     * latest event per student is what the driver screen shows, and the full
     * history says where and when the student got on or off.
     */
    transportBoardings: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      tripId: v.id("transportTrips"),
      routeId: v.id("transportRoutes"),
      assignmentId: v.id("transportStudentAssignments"),
      studentId: v.id("students"),
      stopId: v.optional(v.id("transportStops")),
      status: v.union(v.literal("boarded"), v.literal("dropped")),
      latitude: v.optional(v.number()),
      longitude: v.optional(v.number()),
      source: v.union(
        v.literal("essl"),
        v.literal("driver"),
        v.literal("attendant"),
      ),
      deviceId: v.optional(v.id("transportEsslDevices")),
      /** Device punch reference, so a retried push is never counted twice. */
      externalRef: v.optional(v.string()),
      recordedByUserId: v.optional(v.id("users")),
      recordedAt: v.number(),
      createdAt: v.number(),
    })
      .index("by_school", ["schoolId"])
      .index("by_trip", ["tripId"])
      .index("by_student", ["studentId"]),

    /**
     * eSSL biometric terminal mounted in a vehicle. Only a hash of the ingest
     * token is stored, so a database copy cannot be used to push punches.
     */
    transportEsslDevices: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      serial: v.string(),
      label: v.string(),
      vehicleId: v.optional(v.id("transportVehicles")),
      routeId: v.optional(v.id("transportRoutes")),
      status: v.union(v.literal("active"), v.literal("disabled")),
      tokenHash: v.string(),
      tokenHint: v.string(),
      lastSeenAt: v.optional(v.number()),
      lastPunchAt: v.optional(v.number()),
      createdByUserId: v.id("users"),
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_school", ["schoolId"])
      .index("by_serial", ["schoolId", "serial"])
      .index("by_token_hash", ["tokenHash"]),

    /* ---------------------------------------------------------------------- */
    /* Phase 11 — HR and specialist school operations                         */
    /* ---------------------------------------------------------------------- */

    staffEmployment: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      membershipId: v.id("memberships"),
      employeeNumber: v.string(),
      employmentType: v.union(
        v.literal("permanent"),
        v.literal("contract"),
        v.literal("temporary"),
        v.literal("part_time"),
        v.literal("visiting"),
      ),
      employmentStatus: v.union(
        v.literal("onboarding"),
        v.literal("active"),
        v.literal("on_leave"),
        v.literal("separated"),
        v.literal("archived"),
      ),
      department: v.optional(v.string()),
      designation: v.optional(v.string()),
      joiningDate: v.optional(v.number()),
      separationDate: v.optional(v.number()),
      separationReason: v.optional(v.string()),
      reportingManagerMembershipId: v.optional(v.id("memberships")),
      branchId: v.optional(v.id("branches")),
      workLocation: v.optional(v.string()),
      emergencyContactName: v.optional(v.string()),
      emergencyContactPhone: v.optional(v.string()),
      emergencyContactRelation: v.optional(v.string()),
      note: v.optional(v.string()),
      createdByUserId: v.optional(v.id("users")),
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_school", ["schoolId"])
      .index("by_school_membership", ["schoolId", "membershipId"])
      .index("by_school_employee_number", ["schoolId", "employeeNumber"])
      .index("by_school_status", ["schoolId", "employmentStatus"]),

    staffEmploymentHistory: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      employmentId: v.id("staffEmployment"),
      type: v.union(
        v.literal("status_change"),
        v.literal("designation_change"),
        v.literal("department_change"),
        v.literal("manager_change"),
        v.literal("location_change"),
        v.literal("salary_change"),
      ),
      fromValue: v.optional(v.string()),
      toValue: v.optional(v.string()),
      effectiveAt: v.number(),
      recordedByUserId: v.optional(v.id("users")),
      note: v.optional(v.string()),
      createdAt: v.number(),
    })
      .index("by_employment", ["employmentId"])
      .index("by_school", ["schoolId"]),

    leaveTypes: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      name: v.string(),
      code: v.string(),
      description: v.optional(v.string()),
      annualAllowanceDays: v.number(),
      allowPartialDays: v.boolean(),
      requiresApproval: v.boolean(),
      requiresReason: v.boolean(),
      status: recordStatusValidator,
      createdByUserId: v.optional(v.id("users")),
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_school", ["schoolId"])
      .index("by_school_code", ["schoolId", "code"]),

    leaveRequests: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      employeeMembershipId: v.id("memberships"),
      leaveTypeId: v.id("leaveTypes"),
      startDate: v.number(),
      endDate: v.number(),
      partialDay: v.optional(v.boolean()),
      reason: v.optional(v.string()),
      status: v.union(
        v.literal("pending"),
        v.literal("approved"),
        v.literal("rejected"),
        v.literal("cancelled"),
      ),
      approverMembershipId: v.optional(v.id("memberships")),
      approvedAt: v.optional(v.number()),
      approvedByUserId: v.optional(v.id("users")),
      rejectionReason: v.optional(v.string()),
      cancelledAt: v.optional(v.number()),
      cancelledByUserId: v.optional(v.id("users")),
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_school", ["schoolId"])
      .index("by_employee", ["schoolId", "employeeMembershipId"])
      .index("by_school_status", ["schoolId", "status"])
      .index("by_school_dates", ["schoolId", "startDate", "endDate"]),

    staffAttendance: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      employeeMembershipId: v.id("memberships"),
      date: v.string(),
      status: v.union(
        v.literal("present"),
        v.literal("absent"),
        v.literal("late"),
        v.literal("leave"),
      ),
      recordedByUserId: v.optional(v.id("users")),
      correctionReason: v.optional(v.string()),
      recordedAt: v.optional(v.number()),
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_school", ["schoolId"])
      .index("by_employee_date", ["schoolId", "employeeMembershipId", "date"])
      .index("by_school_date", ["schoolId", "date"]),

    salaryComponents: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      name: v.string(),
      code: v.string(),
      description: v.optional(v.string()),
      category: v.union(
        v.literal("earnings"),
        v.literal("deduction"),
      ),
      isPercentage: v.boolean(),
      valueMinor: v.number(),
      status: recordStatusValidator,
      createdByUserId: v.optional(v.id("users")),
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_school", ["schoolId"])
      .index("by_school_code", ["schoolId", "code"]),

    salaryStructures: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      effectiveFrom: v.number(),
      membershipId: v.id("memberships"),
      basicSalaryMinor: v.number(),
      components: v.array(
        v.object({
          salaryComponentId: v.id("salaryComponents"),
          name: v.string(),
          code: v.string(),
          category: v.string(),
          isPercentage: v.boolean(),
          valueMinor: v.number(),
        }),
      ),
      status: recordStatusValidator,
      createdByUserId: v.optional(v.id("users")),
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_school", ["schoolId"])
      .index("by_membership", ["schoolId", "membershipId"])
      .index("by_school_effective", ["schoolId", "effectiveFrom"]),

    payrollPeriods: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      name: v.string(),
      periodKey: v.string(),
      startDate: v.number(),
      endDate: v.number(),
      status: v.union(
        v.literal("open"),
        v.literal("prepared"),
        v.literal("approved"),
        v.literal("closed"),
      ),
      approvedByUserId: v.optional(v.id("users")),
      approvedAt: v.optional(v.number()),
      createdByUserId: v.optional(v.id("users")),
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_school", ["schoolId"])
      .index("by_school_period_key", ["schoolId", "periodKey"])
      .index("by_school_status", ["schoolId", "status"]),

    payrollRuns: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      periodId: v.id("payrollPeriods"),
      employeeMembershipId: v.id("memberships"),
      salaryStructureId: v.id("salaryStructures"),
      /** Immutable snapshot of salary inputs at approval time. */
      snapshot: v.array(
        v.object({
          salaryComponentId: v.id("salaryComponents"),
          name: v.string(),
          code: v.string(),
          category: v.string(),
          isPercentage: v.boolean(),
          valueMinor: v.number(),
        }),
      ),
      basicSalaryMinor: v.number(),
      grossEarningsMinor: v.number(),
      totalDeductionsMinor: v.number(),
      netPayMinor: v.number(),
      status: v.union(
        v.literal("draft"),
        v.literal("prepared"),
        v.literal("approved"),
        v.literal("adjusted"),
      ),
      preparedByUserId: v.optional(v.id("users")),
      preparedAt: v.optional(v.number()),
      approvedByUserId: v.optional(v.id("users")),
      approvedAt: v.optional(v.number()),
      adjustmentNote: v.optional(v.string()),
      createdByUserId: v.optional(v.id("users")),
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_school", ["schoolId"])
      .index("by_period", ["schoolId", "periodId"])
      .index("by_employee", ["schoolId", "employeeMembershipId"])
      .index("by_school_employee_period", [
        "schoolId",
        "employeeMembershipId",
        "periodId",
      ]),

    staffDocuments: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      employeeMembershipId: v.id("memberships"),
      documentTypeId: v.id("staffDocumentTypes"),
      name: v.string(),
      issueDate: v.optional(v.number()),
      expiryDate: v.optional(v.number()),
      status: v.union(
        v.literal("pending"),
        v.literal("received"),
        v.literal("verified"),
        v.literal("expired"),
        v.literal("waived"),
      ),
      verifiedByUserId: v.optional(v.id("users")),
      verifiedAt: v.optional(v.number()),
      note: v.optional(v.string()),
      storageAvailable: v.boolean(),
      storageUrl: v.optional(v.string()),
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_school", ["schoolId"])
      .index("by_employee", ["schoolId", "employeeMembershipId"])
      .index("by_school_status", ["schoolId", "status"]),

    staffDocumentTypes: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      name: v.string(),
      code: v.string(),
      description: v.optional(v.string()),
      requiresExpiry: v.boolean(),
      expiryNoticeDays: v.optional(v.number()),
      status: recordStatusValidator,
      createdByUserId: v.optional(v.id("users")),
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_school", ["schoolId"])
      .index("by_school_code", ["schoolId", "code"]),

    substituteAssignments: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      absentFacultyMembershipId: v.id("memberships"),
      substituteFacultyMembershipId: v.id("memberships"),
      classId: v.id("classes"),
      sectionId: v.id("sections"),
      subjectId: v.id("subjects"),
      timetableVersionId: v.optional(v.id("timetableVersions")),
      yearWeekday: v.optional(v.number()),
      periodNumber: v.optional(v.number()),
      effectiveDate: v.number(),
      reason: v.optional(v.string()),
      status: v.union(
        v.literal("active"),
        v.literal("cancelled"),
        v.literal("completed"),
      ),
      cancelledAt: v.optional(v.number()),
      cancelledByUserId: v.optional(v.id("users")),
      createdByUserId: v.optional(v.id("users")),
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_school", ["schoolId"])
      .index("by_school_faculty", ["schoolId", "absentFacultyMembershipId"])
      .index("by_substitute", ["schoolId", "substituteFacultyMembershipId"])
      .index("by_school_date", ["schoolId", "effectiveDate"]),

    assets: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      assetTag: v.string(),
      name: v.string(),
      description: v.optional(v.string()),
      category: v.string(),
      acquisitionDate: v.optional(v.number()),
      acquisitionCostMinor: v.optional(v.number()),
      condition: v.union(
        v.literal("new"),
        v.literal("good"),
        v.literal("fair"),
        v.literal("poor"),
        v.literal("damaged"),
        v.literal("retired"),
      ),
      status: v.union(
        v.literal("available"),
        v.literal("assigned"),
        v.literal("maintenance"),
        v.literal("retired"),
      ),
      department: v.optional(v.string()),
      assignedToMembershipId: v.optional(v.id("memberships")),
      warrantyExpiryDate: v.optional(v.number()),
      nextMaintenanceDate: v.optional(v.number()),
      location: v.optional(v.string()),
      note: v.optional(v.string()),
      createdByUserId: v.optional(v.id("users")),
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_school", ["schoolId"])
      .index("by_school_asset_tag", ["schoolId", "assetTag"])
      .index("by_school_status", ["schoolId", "status"])
      .index("by_category", ["schoolId", "category"]),

    assetAssignmentHistory: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      assetId: v.id("assets"),
      fromMembershipId: v.optional(v.id("memberships")),
      toMembershipId: v.optional(v.id("memberships")),
      effectiveFrom: v.number(),
      effectiveTo: v.optional(v.number()),
      reason: v.optional(v.string()),
      recordedByUserId: v.optional(v.id("users")),
      createdAt: v.number(),
    })
      .index("by_asset", ["assetId"])
      .index("by_school", ["schoolId"]),

    assetMaintenanceHistory: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      assetId: v.id("assets"),
      description: v.string(),
      servicedAt: v.number(),
      costMinor: v.optional(v.number()),
      vendor: v.optional(v.string()),
      recordedByUserId: v.optional(v.id("users")),
      createdAt: v.number(),
    })
      .index("by_asset", ["assetId"])
      .index("by_school", ["schoolId"]),

    /* ---------------------------------------------------------------------- */
    /* Quizzes — weekly tests and class tests                                  */
    /* ---------------------------------------------------------------------- */

    /** Reusable teacher question bank, scoped to one school. */
    quizBankQuestions: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      subjectId: v.id("subjects"),
      classId: v.optional(v.id("classes")),
      topic: v.optional(v.string()),
      type: quizQuestionTypeValidator,
      text: v.string(),
      options: v.array(quizOptionValidator),
      correctOptionIds: v.array(v.string()),
      acceptedAnswers: v.array(v.string()),
      marks: v.number(),
      status: v.union(v.literal("active"), v.literal("archived")),
      createdByUserId: v.optional(v.id("users")),
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_school", ["schoolId"])
      .index("by_school_subject", ["schoolId", "subjectId"])
      .index("by_school_status", ["schoolId", "status"]),

    quizzes: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      academicYearId: v.id("academicYears"),
      termId: v.optional(v.id("terms")),
      classId: v.id("classes"),
      sectionId: v.id("sections"),
      subjectId: v.id("subjects"),
      facultyMembershipId: v.id("memberships"),
      createdById: v.id("users"),
      title: v.string(),
      description: v.optional(v.string()),
      instructions: v.optional(v.string()),
      category: quizCategoryValidator,
      status: quizStatusValidator,
      /** IANA timezone snapshot used to interpret the scheduled times. */
      timezone: v.string(),
      startsAt: v.number(),
      endsAt: v.number(),
      durationMinutes: v.number(),
      maxAttempts: v.number(),
      graceMinutes: v.number(),
      shuffleQuestions: v.boolean(),
      shuffleOptions: v.boolean(),
      reviewAllowed: v.boolean(),
      releaseMode: v.union(v.literal("immediate"), v.literal("after_review")),
      totalMarks: v.number(),
      questionCount: v.number(),
      publishedAt: v.optional(v.number()),
      closedAt: v.optional(v.number()),
      cancelledAt: v.optional(v.number()),
      cancelReason: v.optional(v.string()),
      resultsPublishedAt: v.optional(v.number()),
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_school", ["schoolId"])
      .index("by_school_status", ["schoolId", "status"])
      .index("by_scope", ["schoolId", "classId", "sectionId", "academicYearId"])
      .index("by_membership", ["facultyMembershipId"]),

    /**
     * Immutable per-quiz question snapshot. Rows are written when questions are
     * set on a draft and frozen once the quiz is published: question-bank edits
     * or teacher edits can never change a published quiz or past grading.
     */
    quizQuestions: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      quizId: v.id("quizzes"),
      order: v.number(),
      type: quizQuestionTypeValidator,
      text: v.string(),
      options: v.array(quizOptionValidator),
      correctOptionIds: v.array(v.string()),
      acceptedAnswers: v.array(v.string()),
      marks: v.number(),
      explanation: v.optional(v.string()),
      sourceBankQuestionId: v.optional(v.id("quizBankQuestions")),
      createdAt: v.number(),
    })
      .index("by_quiz", ["quizId"]),

    quizAttempts: defineTable({
      organizationId: v.id("organizations"),
      schoolId: v.id("schools"),
      quizId: v.id("quizzes"),
      studentId: v.id("students"),
      enrollmentId: v.id("enrollments"),
      attemptNumber: v.number(),
      status: v.union(
        v.literal("in_progress"),
        v.literal("submitted"),
        v.literal("expired"),
      ),
      startedAt: v.number(),
      /** Server-authoritative per-attempt deadline (duration and quiz end). */
      expiresAt: v.number(),
      submittedAt: v.optional(v.number()),
      /** questionId -> answer. Answer keys are never stored here. */
      answers: v.record(
        v.string(),
        v.union(v.string(), v.array(v.string())),
      ),
      answerSavedAt: v.record(v.string(), v.number()),
      /** Server-computed objective score; null until submitted. */
      autoScore: v.optional(v.number()),
      /** Manual grading rows; `awarded: null` means still pending. */
      manualGrades: v.array(
        v.object({
          questionId: v.string(),
          awarded: v.union(v.number(), v.null()),
          feedback: v.optional(v.string()),
        }),
      ),
      gradingStatus: v.union(v.literal("pending"), v.literal("complete")),
      totalAwarded: v.optional(v.number()),
      feedback: v.optional(v.string()),
      gradedByUserId: v.optional(v.id("users")),
      gradedAt: v.optional(v.number()),
      releasedAt: v.optional(v.number()),
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_quiz", ["quizId"])
      .index("by_quiz_student", ["quizId", "studentId"])
      .index("by_quiz_status", ["quizId", "status"])
      .index("by_student", ["studentId"])
      .index("by_school", ["schoolId"]),

  },
  {
    schemaValidation: false,
  },
);

export default schema;
