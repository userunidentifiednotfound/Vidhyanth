import { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { PermissionKey } from "../rbac";
import { requirePermission, type AuthorizedAccess } from "./authz";
import { appError } from "./errors";

/**
 * Phase 12 — entitlement service.
 *
 * RBAC answers "is this user allowed to do this?". Entitlements answer "is
 * Vidhyanth's platform subscription letting this *organization* use this
 * capability right now?". The two compose: every gated operation keeps its
 * existing permission check and adds exactly one entitlement check from this
 * module, so subscription logic is never re-implemented per module.
 *
 * ## Documented enforcement policy
 *
 * 1. **No subscription record (migration behaviour).** Organizations created
 *    before Phase 12 have no subscription row. They run under the `legacy`
 *    policy: every feature is enabled and no usage limit is enforced. Nothing
 *    is grandfathered by a fake plan, and existing tenants are never locked
 *    out by deploying this phase. Assigning a plan opts an organization into
 *    enforcement.
 * 2. **Trialing (`trial`).** Full access until `trialEndsAt`. After that the
 *    subscription is treated as expired until someone with `billing.manage`
 *    assigns a paid plan. A missing `trialEndsAt` means no deadline applies.
 * 3. **Active.** Full access.
 * 4. **Past due.** Access continues for an explicit grace window
 *    (`graceUntil`, otherwise renewal date + `billing.grace_days`, default
 *    {@link DEFAULT_GRACE_DAYS}). When the window lapses, gated writes are
 *    refused — an expired subscription is never treated as active forever.
 * 5. **Paused / suspended / expired.** Gated writes are refused immediately.
 * 6. **Canceled.** Access continues until `endsAt` (end of the paid period)
 *    when cancellation is scheduled; immediate cancellation sets `endsAt` to
 *    now, so access stops at once.
 *
 * Refusals block *writes* (and paid read capabilities such as exports), not
 * ordinary reads: a blocked tenant must still be able to see its own data and
 * reach the billing portal to fix the problem. Platform control-plane
 * functions use `requirePlatform` and never call this service, so a tenant
 * subscription issue can never lock platform administrators out.
 */

type DbCtx = QueryCtx | MutationCtx;

export type FeatureKey =
  | "library"
  | "transport"
  | "examinations"
  | "hrPayroll"
  | "exports"
  | "advancedReports";

export type UsageKey = "students" | "staff" | "branches";

export interface Entitlements {
  /** `undefined` means unlimited. */
  maxActiveStudents?: number;
  maxActiveStaff?: number;
  maxBranches?: number;
  library: boolean;
  transport: boolean;
  examinations: boolean;
  hrPayroll: boolean;
  exports: boolean;
  advancedReports: boolean;
}

/** What a `legacy` (never-subscribed) organization gets. */
export const OPEN_ENTITLEMENTS: Entitlements = {
  library: true,
  transport: true,
  examinations: true,
  hrPayroll: true,
  exports: true,
  advancedReports: true,
};

export const DEFAULT_GRACE_DAYS = 7;
export const GRACE_DAYS_SETTING_KEY = "billing.grace_days";

const DAY_MS = 24 * 60 * 60 * 1000;

export type SubscriptionState =
  | "legacy"
  | "trialing"
  | "active"
  | "past_due"
  | "suspended"
  | "expired"
  | "canceled"
  | "paused";

export interface ResolvedSubscription {
  organizationId: Id<"organizations">;
  policy: "legacy" | "subscribed";
  subscription: Doc<"subscriptions"> | null;
  snapshot: NonNullable<Doc<"subscriptions">["planSnapshot"]> | null;
  entitlements: Entitlements;
  state: SubscriptionState;
  /** False when gated writes must be refused. */
  accessGranted: boolean;
  blockedReason: string | null;
  graceUntil: number | null;
  trialEndsAt: number | null;
  renewalDate: number | null;
  usage: UsageCounts | null;
}

export interface UsageCounts {
  students: number;
  staff: number;
  branches: number;
}

const FEATURE_LABELS: Record<FeatureKey, string> = {
  library: "the library module",
  transport: "the transport module",
  examinations: "examinations",
  hrPayroll: "HR and payroll preparation",
  exports: "data exports",
  advancedReports: "advanced reporting",
};

const FEATURE_TO_ENTITLEMENT: Record<FeatureKey, keyof Entitlements> = {
  library: "library",
  transport: "transport",
  examinations: "examinations",
  hrPayroll: "hrPayroll",
  exports: "exports",
  advancedReports: "advancedReports",
};

const USAGE_TO_ENTITLEMENT: Record<UsageKey, keyof Entitlements> = {
  students: "maxActiveStudents",
  staff: "maxActiveStaff",
  branches: "maxBranches",
};

const USAGE_LABELS: Record<UsageKey, string> = {
  students: "active students",
  staff: "staff accounts",
  branches: "school branches",
};

/** Configured grace period, in days, for past-due subscriptions. */
async function graceDays(ctx: DbCtx): Promise<number> {
  const setting = await ctx.db
    .query("platformSettings")
    .withIndex("by_key", (q) => q.eq("key", GRACE_DAYS_SETTING_KEY))
    .first();
  if (!setting) return DEFAULT_GRACE_DAYS;
  const parsed = Number.parseInt(setting.value, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : DEFAULT_GRACE_DAYS;
}

/**
 * Counts derived from authoritative records — never cached counters.
 * "Active" definitions live here so every module measures the same thing.
 */
export async function usageOf(
  ctx: DbCtx,
  organizationId: Id<"organizations">,
): Promise<UsageCounts> {
  const schools = await ctx.db
    .query("schools")
    .withIndex("by_organization", (q) => q.eq("organizationId", organizationId))
    .collect();

  let students = 0;
  let staff = 0;
  for (const school of schools) {
    const rows = await ctx.db
      .query("students")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    // Active = not archived. Archived students keep their records.
    students += rows.filter((row) => row.archivedAt === undefined).length;

    const employment = await ctx.db
      .query("staffEmployment")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    staff += employment.filter(
      (row) =>
        row.employmentStatus === "active" ||
        row.employmentStatus === "onboarding" ||
        row.employmentStatus === "on_leave",
    ).length;
  }

  const branches = await ctx.db
    .query("branches")
    .withIndex("by_organization", (q) => q.eq("organizationId", organizationId))
    .collect();

  return {
    students,
    staff,
    branches: branches.filter((row) => row.status === "active").length,
  };
}

/** Resolve the effective subscription, entitlements and access decision. */
export async function resolveSubscription(
  ctx: DbCtx,
  organizationId: Id<"organizations">,
  options: { includeUsage?: boolean } = {},
): Promise<ResolvedSubscription> {
  const subscription = await ctx.db
    .query("subscriptions")
    .withIndex("by_organization", (q) =>
      q.eq("organizationId", organizationId),
    )
    .first();

  if (!subscription) {
    return {
      organizationId,
      policy: "legacy",
      subscription: null,
      snapshot: null,
      entitlements: { ...OPEN_ENTITLEMENTS },
      state: "legacy",
      accessGranted: true,
      blockedReason: null,
      graceUntil: null,
      trialEndsAt: null,
      renewalDate: null,
      usage: options.includeUsage
        ? await usageOf(ctx, organizationId)
        : null,
    };
  }

  const snapshot = subscription.planSnapshot ?? null;
  const entitlements: Entitlements = snapshot
    ? { ...snapshot.entitlements }
    : { ...OPEN_ENTITLEMENTS };

  const now = Date.now();
  const trialEndsAt = subscription.trialEndsAt ?? null;
  const renewalDate =
    subscription.renewalDate ?? subscription.currentPeriodEnd ?? null;

  let state: SubscriptionState = "active";
  let accessGranted = true;
  let blockedReason: string | null = null;
  let graceUntil: number | null = null;

  switch (subscription.status) {
    case "trial": {
      state = "trialing";
      if (trialEndsAt !== null && now > trialEndsAt) {
        accessGranted = false;
        state = "expired";
        blockedReason =
          "The free trial has ended. Assign a paid plan to restore access.";
      }
      break;
    }
    case "active": {
      state = "active";
      if (
        subscription.cancelAtPeriodEnd &&
        subscription.endsAt !== undefined &&
        now > subscription.endsAt
      ) {
        // Cancellation was scheduled for the period end and the period ran out.
        state = "canceled";
        accessGranted = false;
        blockedReason =
          "This subscription was cancelled and the paid period is over.";
      }
      break;
    }
    case "past_due": {
      state = "past_due";
      if (graceUntil === null) {
        const base = renewalDate ?? subscription.startDate;
        const days = await graceDays(ctx);
        graceUntil = subscription.graceUntil ?? base + days * DAY_MS;
      }
      if (now > graceUntil) {
        accessGranted = false;
        blockedReason =
          "This invoice is past due and the grace period has ended. Settle the outstanding invoice to restore access.";
      }
      break;
    }
    case "paused": {
      state = "paused";
      accessGranted = false;
      blockedReason =
        "This subscription is paused. A platform administrator must reactivate it.";
      break;
    }
    case "suspended": {
      state = "suspended";
      accessGranted = false;
      blockedReason =
        "This subscription is suspended. Settle outstanding invoices or contact Vidhyanth support.";
      break;
    }
    case "expired": {
      state = "expired";
      accessGranted = false;
      blockedReason =
        "This subscription has expired. Assign a current plan to restore access.";
      break;
    }
    case "canceled": {
      state = "canceled";
      const endsAt = subscription.endsAt ?? null;
      if (endsAt !== null && now < endsAt) {
        // Cancelled for the end of the paid period: access runs until then.
        graceUntil = endsAt;
      } else {
        accessGranted = false;
        blockedReason =
          "This subscription has been cancelled and the paid period is over.";
      }
      break;
    }
  }

  return {
    organizationId,
    policy: "subscribed",
    subscription,
    snapshot,
    entitlements,
    state,
    accessGranted,
    blockedReason,
    graceUntil,
    trialEndsAt,
    renewalDate,
    usage: options.includeUsage ? await usageOf(ctx, organizationId) : null,
  };
}

/**
 * Tenant-facing authorization: an active membership in the organization that
 * grants `permission`. Platform memberships deliberately do not satisfy this —
 * platform administration and tenant billing administration stay separate.
 */
export async function organizationContext(
  ctx: DbCtx,
  organizationId: Id<"organizations">,
  permission: PermissionKey,
): Promise<{
  access: AuthorizedAccess;
  organization: Doc<"organizations">;
}> {
  const access = await requirePermission(ctx, { organizationId, permission });
  const organization = await ctx.db.get(organizationId);
  if (!organization || organization._id !== organizationId) {
    throw appError("NOT_FOUND", "That organization is not available.");
  }
  return { access, organization };
}

/** Throws when the organization's subscription blocks this capability. */
export async function requireEntitlement(
  ctx: DbCtx,
  organizationId: Id<"organizations">,
  feature: FeatureKey,
): Promise<ResolvedSubscription> {
  const resolved = await resolveSubscription(ctx, organizationId);
  if (!resolved.accessGranted) {
    throw appError(
      "SUBSCRIPTION",
      resolved.blockedReason ?? "This subscription cannot use the platform right now.",
    );
  }
  if (!resolved.entitlements[FEATURE_TO_ENTITLEMENT[feature]]) {
    throw appError(
      "SUBSCRIPTION",
      `Your plan does not include ${FEATURE_LABELS[feature]}. Change plans in Billing to enable it.`,
    );
  }
  return resolved;
}

/**
 * Throws when creating `increment` more of a limited resource would exceed the
 * plan. Counted inside the caller's transaction, so concurrent creations are
 * serialized by Convex and cannot race past a hard limit.
 */
export async function requireUsageCapacity(
  ctx: MutationCtx | QueryCtx,
  organizationId: Id<"organizations">,
  usage: UsageKey,
  increment = 1,
): Promise<{ current: number; limit: number | null }> {
  const resolved = await resolveSubscription(ctx, organizationId, {
    includeUsage: true,
  });
  if (!resolved.accessGranted) {
    throw appError(
      "SUBSCRIPTION",
      resolved.blockedReason ??
        "This subscription cannot use the platform right now.",
    );
  }
  const limit = resolved.entitlements[USAGE_TO_ENTITLEMENT[usage]];
  const current = resolved.usage ? resolved.usage[usage] : 0;
  if (typeof limit !== "number") {
    return { current, limit: null };
  }
  if (current + increment > limit) {
    throw appError(
      "SUBSCRIPTION",
      `Plan limit reached: ${current} of ${limit} ${USAGE_LABELS[usage]}. Change plans in Billing to add more.`,
    );
  }
  return { current, limit };
}
