import { v } from "convex/values";
import {
  Doc,
  Id,
} from "./_generated/dataModel";
import {
  mutation,
  query,
  type MutationCtx,
} from "./_generated/server";
import {
  auditSchool,
  paginate,
  schoolContext,
  text,
  optionalText,
  day,
  dateRange,
  overlaps,
  oneOf,
  code,
} from "./lib/school";
import { appError } from "./lib/errors";
import { requireEntitlement, requireUsageCapacity } from "./lib/subscription";
import { allocateSequence } from "./lib/students";

/* -------------------------------------------------------------------------- */
/* Validators                                                                  */
/* -------------------------------------------------------------------------- */

export const employmentTypeValidator = v.union(
  v.literal("permanent"),
  v.literal("contract"),
  v.literal("temporary"),
  v.literal("part_time"),
  v.literal("visiting"),
);

export const employmentStatusValidator = v.union(
  v.literal("onboarding"),
  v.literal("active"),
  v.literal("on_leave"),
  v.literal("separated"),
  v.literal("archived"),
);

export const leaveTypeValidator = v.union(
  v.literal("annual"),
  v.literal("sick"),
  v.literal("casual"),
  v.literal("maternity"),
  v.literal("paternity"),
  v.literal("compassionate"),
  v.literal("official"),
  v.literal("unpaid"),
);

export const leaveRequestStatusValidator = v.union(
  v.literal("pending"),
  v.literal("approved"),
  v.literal("rejected"),
  v.literal("cancelled"),
);

export const staffAttendanceStatusValidator = v.union(
  v.literal("present"),
  v.literal("absent"),
  v.literal("late"),
  v.literal("leave"),
);

export const payrollStatusValidator = v.union(
  v.literal("draft"),
  v.literal("prepared"),
  v.literal("approved"),
  v.literal("disbursed"),
);

export const documentStatusValidator = v.union(
  v.literal("pending"),
  v.literal("uploaded"),
  v.literal("verified"),
  v.literal("expired"),
  v.literal("waived"),
);

export const assetStatusValidator = v.union(
  v.literal("active"),
  v.literal("assigned"),
  v.literal("maintenance"),
  v.literal("retired"),
);

export const assetCategoryValidator = v.union(
  v.literal("furniture"),
  v.literal("electronics"),
  v.literal("vehicles"),
  v.literal("sports"),
  v.literal("laboratory"),
  v.literal("library"),
  v.literal("computers"),
  v.literal("instruments"),
  v.literal("other"),
);

/* -------------------------------------------------------------------------- */
/* Shared helpers                                                              */
/* -------------------------------------------------------------------------- */

/** Staff attendance is stored per calendar day using an ISO date key. */
function dayKey(value: number): string {
  return new Date(day(value, "Date")).toISOString().slice(0, 10);
}

async function requireEmployment(
  ctx: Parameters<typeof schoolContext>[0],
  school: Doc<"schools">,
  employmentId: Id<"staffEmployment">,
  requireActive = false,
): Promise<Doc<"staffEmployment">> {
  const employment = await ctx.db.get(employmentId);
  if (
    !employment ||
    employment.schoolId !== school._id ||
    employment.organizationId !== school.organizationId
  ) {
    throw appError("NOT_FOUND", "That employment record is not available.");
  }
  if (requireActive && employment.employmentStatus !== "active") {
    throw appError(
      "VALIDATION",
      "That employment record is not active.",
    );
  }
  return employment;
}

async function requireMembershipForEmployment(
  ctx: Parameters<typeof schoolContext>[0],
  school: Doc<"schools">,
  membershipId: Id<"memberships">,
): Promise<Doc<"memberships">> {
  const membership = await ctx.db.get(membershipId);
  if (
    !membership ||
    membership.organizationId !== school.organizationId
  ) {
    throw appError(
      "NOT_FOUND",
      "That staff membership is not available.",
    );
  }
  if (membership.schoolId && membership.schoolId !== school._id) {
    throw appError(
      "FORBIDDEN",
      "That staff member does not belong to this school.",
    );
  }
  return membership;
}

async function requireStaffDocumentType(
  ctx: Parameters<typeof schoolContext>[0],
  school: Doc<"schools">,
  typeId: Id<"staffDocumentTypes">,
): Promise<Doc<"staffDocumentTypes">> {
  const type = await ctx.db.get(typeId);
  if (
    !type ||
    type.schoolId !== school._id ||
    type.organizationId !== school.organizationId
  ) {
    throw appError(
      "NOT_FOUND",
      "That document type is not available.",
    );
  }
  return type;
}

async function requireAsset(
  ctx: Parameters<typeof schoolContext>[0],
  school: Doc<"schools">,
  assetId: Id<"assets">,
): Promise<Doc<"assets">> {
  const asset = await ctx.db.get(assetId);
  if (
    !asset ||
    asset.schoolId !== school._id ||
    asset.organizationId !== school.organizationId
  ) {
    throw appError("NOT_FOUND", "That asset is not available.");
  }
  return asset;
}

async function requireLeaveRequest(
  ctx: Parameters<typeof schoolContext>[0],
  school: Doc<"schools">,
  requestId: Id<"leaveRequests">,
): Promise<Doc<"leaveRequests">> {
  const request = await ctx.db.get(requestId);
  if (
    !request ||
    request.schoolId !== school._id ||
    request.organizationId !== school.organizationId
  ) {
    throw appError(
      "NOT_FOUND",
      "That leave request is not available.",
    );
  }
  return request;
}

async function requirePayrollRun(
  ctx: Parameters<typeof schoolContext>[0],
  school: Doc<"schools">,
  runId: Id<"payrollRuns">,
): Promise<Doc<"payrollRuns">> {
  const run = await ctx.db.get(runId);
  if (
    !run ||
    run.schoolId !== school._id ||
    run.organizationId !== school.organizationId
  ) {
    throw appError("NOT_FOUND", "That payroll run is not available.");
  }
  return run;
}

async function requirePayrollPeriod(
  ctx: Parameters<typeof schoolContext>[0],
  school: Doc<"schools">,
  periodId: Id<"payrollPeriods">,
): Promise<Doc<"payrollPeriods">> {
  const period = await ctx.db.get(periodId);
  if (
    !period ||
    period.schoolId !== school._id ||
    period.organizationId !== school.organizationId
  ) {
    throw appError("NOT_FOUND", "That payroll period is not available.");
  }
  return period;
}

async function nextEmployeeNumber(
  ctx: MutationCtx,
  school: Doc<"schools">,
): Promise<string> {
  const value = await allocateSequence(ctx, school, "employee_number");
  return `EMP-${String(value).padStart(5, "0")}`;
}

/* -------------------------------------------------------------------------- */
/* HR dashboard                                                                */
/* -------------------------------------------------------------------------- */

export const hrDashboard = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "hr.read",
    );
    const { school } = context;

    const [activeStaff, pendingLeave, upcomingDocs, payrollPeriods] =
      await Promise.all([
        ctx.db
          .query("staffEmployment")
          .withIndex("by_school_status", (q) =>
            q.eq("schoolId", school._id).eq("employmentStatus", "active"),
          )
          .collect(),
        ctx.db
          .query("leaveRequests")
          .withIndex("by_school_status", (q) =>
            q.eq("schoolId", school._id).eq("status", "pending"),
          )
          .collect(),
        ctx.db
          .query("staffDocuments")
          .withIndex("by_school", (q) => q.eq("schoolId", school._id))
          .collect(),
        ctx.db
          .query("payrollPeriods")
          .withIndex("by_school", (q) => q.eq("schoolId", school._id))
          .collect(),
      ]);

    const now = Date.now();
    const thirtyDays = 30 * 24 * 60 * 60 * 1000;
    const expiringDocs = upcomingDocs.filter(
      (doc) =>
        doc.expiryDate &&
        doc.expiryDate > now &&
        doc.expiryDate <= now + thirtyDays,
    );

    const departments = new Map<string, number>();
    for (const e of activeStaff) {
      const dept = e.department ?? "General";
      departments.set(dept, (departments.get(dept) ?? 0) + 1);
    }

    return {
      activeStaffCount: activeStaff.length,
      staffByDepartment: Array.from(departments.entries()).map(
        ([name, count]) => ({ department: name, count }),
      ),
      pendingLeaveRequests: pendingLeave.length,
      expiringDocuments: expiringDocs.length,
      payrollPeriods: payrollPeriods.map((p) => ({
        id: p._id,
        name: p.name,
        startDate: p.startDate,
        endDate: p.endDate,
        status: p.status,
      })),
    };
  },
});

/* -------------------------------------------------------------------------- */
/* Staff employment                                                            */
/* -------------------------------------------------------------------------- */

export const staffEmployment = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    search: v.optional(v.string()),
    status: v.optional(v.string()),
    page: v.optional(v.number()),
    pageSize: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "hr.read",
    );
    const { school } = context;

    const page = Math.max(1, Math.trunc(args.page ?? 1) || 1);
    const pageSize = Math.min(
      50,
      Math.max(1, Math.trunc(args.pageSize ?? 20) || 20),
    );

    let items = await ctx.db
      .query("staffEmployment")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();

    if (args.status && args.status !== "all") {
      items = items.filter((e) => e.employmentStatus === args.status);
    }

    if (args.search) {
      const term = args.search.trim().toLowerCase();
      const emailByMembership = new Map<string, string>();
      for (const e of items) {
        if (!e.membershipId) continue;
        const member = await ctx.db.get(e.membershipId);
        if (!member?.userId) continue;
        const linkedUser = await ctx.db.get(member.userId);
        if (linkedUser?.email) {
          emailByMembership.set(e.membershipId, linkedUser.email.toLowerCase());
        }
      }
      items = items.filter((e) => {
        const email = e.membershipId
          ? emailByMembership.get(e.membershipId)
          : undefined;
        return (
          e.employeeNumber.toLowerCase().includes(term) ||
          e.designation?.toLowerCase().includes(term) ||
          e.department?.toLowerCase().includes(term) ||
          (email?.includes(term) ?? false)
        );
      });
    }

    // Sort by most recent first
    items.sort((a, b) => (b.joiningDate ?? 0) - (a.joiningDate ?? 0));

    const total = items.length;
    const result = paginate(items, page, pageSize);

    // Enrich with membership + user info
    const enriched = await Promise.all(
      result.items.map(async (e) => {
        const membership = e.membershipId
          ? await ctx.db.get(e.membershipId)
          : null;
        const user = membership?.userId
          ? await ctx.db.get(membership.userId)
          : null;
        return {
          ...e,
          membershipEmail: user?.email ?? null,
          membershipName: user?.name ?? null,
          jobTitle: membership?.jobTitle ?? null,
        };
      }),
    );

    return {
      items: enriched,
      total,
      page: result.page,
      pageSize: result.pageSize,
      totalPages: result.totalPages,
    };
  },
});

export const staffEmploymentDetail = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    employmentId: v.id("staffEmployment"),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "hr.read",
    );
    const employment = await requireEmployment(
      ctx,
      context.school,
      args.employmentId,
    );

    const membership = employment.membershipId
      ? await ctx.db.get(employment.membershipId)
      : null;
    const user = membership?.userId
      ? await ctx.db.get(membership.userId)
      : null;

    // History
    const history = await ctx.db
      .query("staffEmploymentHistory")
      .withIndex("by_employment", (q) =>
        q.eq("employmentId", args.employmentId),
      )
      .collect();

    // Leave balances are derived from persisted leave requests.
    const employeeLeave = await ctx.db
      .query("leaveRequests")
      .withIndex("by_employee", (q) =>
        q
          .eq("schoolId", context.school._id)
          .eq("employeeMembershipId", employment.membershipId),
      )
      .collect();
    const leaveDays = (rows: typeof employeeLeave) =>
      rows.reduce(
        (total, row) =>
          total +
          Math.max(
            1,
            Math.round((row.endDate - row.startDate) / 86400000) + 1,
          ),
        0,
      );
    const balance = {
      approvedDays: leaveDays(
        employeeLeave.filter((row) => row.status === "approved"),
      ),
      pendingDays: leaveDays(
        employeeLeave.filter((row) => row.status === "pending"),
      ),
    };

    return {
      ...employment,
      membershipEmail: user?.email ?? null,
      membershipName: user?.name ?? null,
      jobTitle: membership?.jobTitle ?? null,
      membershipRoles: membership
        ? (
            await ctx.db
              .query("membershipRoles")
              .withIndex("by_membership", (q) =>
                q.eq("membershipId", membership._id),
              )
              .collect()
          ).map((r) => ({ roleKey: r.roleKey, roleName: r.roleKey }))
        : [],
      leaveBalance: balance,
      history: await Promise.all(
        history.map(async (h) => ({
          ...h,
          actorName: h.recordedByUserId
            ? (await ctx.db.get(h.recordedByUserId))?.name ?? null
            : null,
        })),
      ),
    };
  },
});

export const updateStaffEmployment = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    employmentId: v.id("staffEmployment"),
    patch: v.object({
      employeeNumber: v.optional(v.string()),
      employmentType: v.optional(employmentTypeValidator),
      employmentStatus: v.optional(employmentStatusValidator),
      department: v.optional(v.string()),
      designation: v.optional(v.string()),
      reportingManagerMembershipId: v.optional(v.id("memberships")),
      branchId: v.optional(v.id("branches")),
      workLocation: v.optional(v.string()),
      note: v.optional(v.string()),
      separationDate: v.optional(v.number()),
      separationReason: v.optional(v.string()),
    }),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "hr.staff.manage",
    );
    const { school } = context;

    const employment = await requireEmployment(
      ctx,
      school,
      args.employmentId,
    );

    const patch: {
      employeeNumber?: string;
      employmentType?: Doc<"staffEmployment">["employmentType"];
      employmentStatus?: Doc<"staffEmployment">["employmentStatus"];
      department?: string;
      designation?: string;
      reportingManagerMembershipId?: Id<"memberships">;
      branchId?: Id<"branches">;
      workLocation?: string;
      note?: string;
      separationDate?: number;
      separationReason?: string;
      updatedAt: number;
    } = { ...args.patch, updatedAt: Date.now() };

    // Status transitions with history
    if (patch.employmentStatus) {
      if (
        employment.employmentStatus !== patch.employmentStatus &&
        patch.employmentStatus === "separated"
      ) {
        if (!employment.separationReason && !patch.separationReason) {
          throw appError(
            "VALIDATION",
            "A separation reason is required when separating an employee.",
          );
        }
        patch.separationDate = patch.separationDate ?? Date.now();
      }
    }

    await ctx.db.patch(args.employmentId, patch);

    // Record history
    await ctx.db.insert("staffEmploymentHistory", {
      organizationId: school.organizationId,
      schoolId: school._id,
      employmentId: args.employmentId,
      type: "status_change",
      fromValue: employment.employmentStatus,
      toValue: patch.employmentStatus ?? employment.employmentStatus,
      effectiveAt: Date.now(),
      note: patch.separationReason,
      recordedByUserId: context.access.userId,
      createdAt: Date.now(),
    });

    await auditSchool(ctx, context, {
      action: "hr.employment.updated",
      resourceType: "staffEmployment",
      resourceId: args.employmentId,
      metadata: {
        employmentId: args.employmentId,
        fields: Object.keys(patch),
      },
    });
  },
});

export const createStaffEmployment = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    membershipId: v.id("memberships"),
    data: v.object({
      employmentType: employmentTypeValidator,
      department: v.optional(v.string()),
      designation: v.optional(v.string()),
      reportingManagerMembershipId: v.optional(v.id("memberships")),
      branchId: v.optional(v.id("branches")),
      workLocation: v.optional(v.string()),
      startDate: v.number(),
      note: v.optional(v.string()),
    }),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "hr.staff.manage",
    );
    // Subscription entitlements: HR capability and the staff usage limit.
    await requireEntitlement(ctx, args.organizationId, "hrPayroll");
    await requireUsageCapacity(ctx, args.organizationId, "staff");
    const { school } = context;

    await requireMembershipForEmployment(
      ctx,
      school,
      args.membershipId,
    );

    // Ensure no existing active employment for this membership
    const existing = await ctx.db
      .query("staffEmployment")
      .withIndex("by_school", (q) =>
        q.eq("schoolId", school._id),
      )
      .collect();
    const conflict = existing.find(
      (e) =>
        e.membershipId === args.membershipId &&
        e.employmentStatus === "active",
    );
    if (conflict) {
      throw appError(
        "CONFLICT",
        "This staff member already has an active employment record.",
      );
    }

    const employeeNumber = await nextEmployeeNumber(ctx, school);

    const now = Date.now();
    const employmentId = await ctx.db.insert("staffEmployment", {
      organizationId: school.organizationId,
      schoolId: school._id,
      membershipId: args.membershipId,
      employeeNumber,
      employmentType: args.data.employmentType,
      employmentStatus: "active",
      department: args.data.department,
      designation: args.data.designation,
      reportingManagerMembershipId: args.data.reportingManagerMembershipId,
      branchId: args.data.branchId,
      workLocation: args.data.workLocation,
      joiningDate: args.data.startDate,
      note: args.data.note,
      createdAt: now,
      updatedAt: now,
    });

    await auditSchool(ctx, context, {
      action: "hr.employment.created",
      resourceType: "staffEmployment",
      resourceId: employmentId,
      metadata: {
        employeeNumber,
        membershipId: args.membershipId,
        employmentType: args.data.employmentType,
      },
    });

    // Initial history entry
    await ctx.db.insert("staffEmploymentHistory", {
      organizationId: school.organizationId,
      schoolId: school._id,
      employmentId,
      type: "status_change",
      toValue: "active",
      effectiveAt: now,
      note: "Employment created",
      recordedByUserId: context.access.userId,
      createdAt: now,
    });

    return { employmentId, employeeNumber };
  },
});

/* -------------------------------------------------------------------------- */
/* Leave types                                                                 */
/* -------------------------------------------------------------------------- */

export const staffLeaveTypes = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "hr.leave.view",
    );
    const items = await ctx.db
      .query("leaveTypes")
      .withIndex("by_school", (q) => q.eq("schoolId", context.school._id))
      .collect();
    return items.map((t) => ({
      id: t._id,
      name: t.name,
      code: t.code,
      description: t.description ?? null,
      annualAllowanceDays: t.annualAllowanceDays,
      allowPartialDays: t.allowPartialDays,
      requiresApproval: t.requiresApproval,
      requiresReason: t.requiresReason,
      status: t.status,
    }));
  },
});

export const createStaffLeaveType = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    name: v.string(),
    code: v.string(),
    description: v.optional(v.string()),
    annualAllowanceDays: v.number(),
    allowPartialDays: v.boolean(),
    requiresApproval: v.boolean(),
    requiresReason: v.boolean(),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "hr.leave.approve",
    );

    if (
      args.annualAllowanceDays < 0 ||
      !Number.isInteger(args.annualAllowanceDays)
    ) {
      throw appError(
        "VALIDATION",
        "Annual allowance must be a non-negative whole number.",
      );
    }

    const nameValue = text(args.name, "Leave type name").toLowerCase();
    const existingTypes = await ctx.db
      .query("leaveTypes")
      .withIndex("by_school", (q) => q.eq("schoolId", context.school._id))
      .collect();
    const exists = existingTypes.find(
      (t) => t.name.toLowerCase() === nameValue,
    );

    if (exists) {
      throw appError(
        "CONFLICT",
        "A leave type with that name already exists.",
      );
    }

    await ctx.db.insert("leaveTypes", {
      organizationId: context.school.organizationId,
      schoolId: context.school._id,
      name: text(args.name, "Leave type name"),
      code: code(args.code, "Leave type code"),
      description: args.description,
      annualAllowanceDays: args.annualAllowanceDays,
      allowPartialDays: args.allowPartialDays,
      requiresApproval: args.requiresApproval,
      requiresReason: args.requiresReason,
      status: "active",
      createdByUserId: context.access.userId,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });

    await auditSchool(ctx, context, {
      action: "hr.leave_type.created",
      resourceType: "staffLeaveType",
      metadata: { name: args.name, code: args.code },
    });
  },
});

/* -------------------------------------------------------------------------- */
/* Leave requests                                                              */
/* -------------------------------------------------------------------------- */

export const staffLeaveRequests = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    status: v.optional(v.string()),
    page: v.optional(v.number()),
    pageSize: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      args.status === "pending" ? "hr.leave.approve" : "hr.leave.view",
    );

    const page = Math.max(1, Math.trunc(args.page ?? 1) || 1);
    const pageSize = Math.min(
      50,
      Math.max(1, Math.trunc(args.pageSize ?? 20) || 20),
    );

    let items = await ctx.db
      .query("leaveRequests")
      .withIndex("by_school", (q) => q.eq("schoolId", context.school._id))
      .collect();

    if (args.status && args.status !== "all") {
      items = items.filter((r) => r.status === args.status);
    }

    items.sort((a, b) => b.startDate - a.startDate);

    const total = items.length;
    const result = paginate(items, page, pageSize);

    const enriched = await Promise.all(
      result.items.map(async (r) => {
        const membership = await ctx.db.get(r.employeeMembershipId);
        const emp = await ctx.db
          .query("staffEmployment")
          .withIndex("by_school_membership", (q) =>
            q
              .eq("schoolId", context.school._id)
              .eq("membershipId", r.employeeMembershipId),
          )
          .first();
        const user = membership?.userId
          ? await ctx.db.get(membership.userId)
          : null;
        return {
          ...r,
          employeeNumber: emp?.employeeNumber ?? null,
          memberEmail: user?.email ?? null,
          memberName: user?.name ?? null,
          leaveTypeName: r.leaveTypeId
            ? (await ctx.db.get(r.leaveTypeId))?.name ?? null
            : null,
          approverName: r.approvedByUserId
            ? (await ctx.db.get(r.approvedByUserId))?.name ?? null
            : null,
          rejectionReason: r.rejectionReason ?? null,
        };
      }),
    );

    return {
      items: enriched,
      total,
      page: result.page,
      pageSize: result.pageSize,
      totalPages: result.totalPages,
    };
  },
});

export const createStaffLeaveRequest = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    employmentId: v.id("staffEmployment"),
    leaveTypeId: v.id("leaveTypes"),
    startDate: v.number(),
    endDate: v.number(),
    reason: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "hr.leave.view",
    );

    const employment = await requireEmployment(
      ctx,
      context.school,
      args.employmentId,
      true,
    );

    const lt = await ctx.db.get(args.leaveTypeId);
    if (
      !lt ||
      lt.schoolId !== context.school._id ||
      lt.organizationId !== context.school.organizationId
    ) {
      throw appError(
        "NOT_FOUND",
        "That leave type is not available.",
      );
    }

    const { startDate, endDate } = dateRange(
      args.startDate,
      args.endDate,
      "Leave",
    );

    // Validate not in the past
    const now = Date.now();
    if (startDate < day(now, "today")) {
      throw appError(
        "VALIDATION",
        "Leave cannot start before today.",
      );
    }

    // Check for overlapping approved/pending requests
    const employmentMembershipId = employment.membershipId;
    const existing = await ctx.db
      .query("leaveRequests")
      .withIndex("by_employee", (q) =>
        q
          .eq("schoolId", context.school._id)
          .eq("employeeMembershipId", employmentMembershipId),
      )
      .collect();

    for (const req of existing) {
      if (req.status === "cancelled") continue;
      const reqStart = day(req.startDate, "request start");
      const reqEnd = day(req.endDate, "request end");
      if (
        overlaps(
          startDate,
          endDate,
          reqStart,
          reqEnd,
        )
      ) {
        throw appError(
          "CONFLICT",
          `That leave overlaps with an existing ${req.status} request for ${reqStart} to ${reqEnd}.`,
        );
      }
    }

    const status = lt.requiresApproval ? "pending" : "approved";

    const requestId = await ctx.db.insert("leaveRequests", {
      organizationId: context.school.organizationId,
      schoolId: context.school._id,
      employeeMembershipId: employmentMembershipId,
      leaveTypeId: args.leaveTypeId,
      startDate,
      endDate,
      reason: args.reason,
      status,
      createdAt: now,
      updatedAt: now,
    });

    await auditSchool(ctx, context, {
      action: "hr.leave_requested",
      resourceType: "staffLeaveRequest",
      resourceId: requestId,
      metadata: {
        employmentId: args.employmentId,
        leaveTypeId: args.leaveTypeId,
        startDate,
        endDate,
        status,
      },
    });

    return { requestId, status };
  },
});

export const approveLeaveRequest = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    requestId: v.id("leaveRequests"),
    approve: v.boolean(),
    note: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "hr.leave.approve",
    );

    const request = await requireLeaveRequest(
      ctx,
      context.school,
      args.requestId,
    );

    if (request.status !== "pending") {
      throw appError(
        "VALIDATION",
        "Only pending requests can be approved or rejected.",
      );
    }

    const newStatus = args.approve ? "approved" : "rejected";

    await ctx.db.patch(args.requestId, {
      status: newStatus,
      approvedByUserId: context.access.userId,
      approvedAt: Date.now(),
      rejectionReason: args.approve ? undefined : args.note,
      updatedAt: Date.now(),
    });

    await auditSchool(ctx, context, {
      action: args.approve
        ? "hr.leave_approved"
        : "hr.leave_rejected",
      resourceType: "staffLeaveRequest",
      resourceId: args.requestId,
      metadata: {
        requestId: args.requestId,
        employeeMembershipId: request.employeeMembershipId,
        note: args.note ?? undefined,
      },
    });
  },
});

export const cancelLeaveRequest = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    requestId: v.id("leaveRequests"),
    reason: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "hr.leave.view",
    );

    const request = await requireLeaveRequest(
      ctx,
      context.school,
      args.requestId,
    );

    if (request.status !== "pending" && request.status !== "approved") {
      throw appError(
        "VALIDATION",
        "Only pending or approved requests can be cancelled.",
      );
    }

    await ctx.db.patch(args.requestId, {
      status: "cancelled",
      cancelledAt: Date.now(),
      cancelledByUserId: context.access.userId,
      updatedAt: Date.now(),
    });

    await auditSchool(ctx, context, {
      action: "hr.leave_cancelled",
      resourceType: "staffLeaveRequest",
      resourceId: args.requestId,
      metadata: {
        requestId: args.requestId,
        employeeMembershipId: request.employeeMembershipId,
        reason: args.reason ?? undefined,
      },
    });
  },
});

export const staffLeaveBalances = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    employmentId: v.id("staffEmployment"),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "hr.leave.view",
    );

    const employment = await requireEmployment(
      ctx,
      context.school,
      args.employmentId,
    );

    const requests = await ctx.db
      .query("leaveRequests")
      .withIndex("by_employee", (q) =>
        q
          .eq("schoolId", context.school._id)
          .eq("employeeMembershipId", employment.membershipId),
      )
      .collect();

    const types = await ctx.db
      .query("leaveTypes")
      .withIndex("by_school", (q) => q.eq("schoolId", context.school._id))
      .collect();

    const requestedDays = (startOn: number, endOn: number) =>
      Math.max(1, Math.round((endOn - startOn) / 86400000) + 1);

    const balances = types.map((type) => {
      const matching = requests.filter(
        (row) => row.leaveTypeId === type._id,
      );
      const approvedDays = matching
        .filter((row) => row.status === "approved")
        .reduce(
          (total, row) => total + requestedDays(row.startDate, row.endDate),
          0,
        );
      const pendingDays = matching
        .filter((row) => row.status === "pending")
        .reduce(
          (total, row) => total + requestedDays(row.startDate, row.endDate),
          0,
        );
      return {
        leaveTypeId: type._id,
        leaveTypeName: type.name,
        annualAllowanceDays: type.annualAllowanceDays,
        approvedDays,
        pendingDays,
        remainingDays: type.annualAllowanceDays - approvedDays - pendingDays,
      };
    });

    return {
      employmentId: args.employmentId,
      balances,
    };
  },
});

/* -------------------------------------------------------------------------- */
/* Staff attendance                                                            */
/* -------------------------------------------------------------------------- */

export const staffAttendance = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    date: v.number(),
    page: v.optional(v.number()),
    pageSize: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "hr.staff_attendance.manage",
    );

    const targetDate = dayKey(args.date);

    const items = await ctx.db
      .query("staffAttendance")
      .withIndex("by_school_date", (q) =>
        q.eq("schoolId", context.school._id).eq("date", targetDate),
      )
      .collect();

    const enriched = await Promise.all(
      items.map(async (a) => {
        const membership = await ctx.db.get(a.employeeMembershipId);
        const user = membership?.userId
          ? await ctx.db.get(membership.userId)
          : null;
        const emp = await ctx.db
          .query("staffEmployment")
          .withIndex("by_school_membership", (q) =>
            q
              .eq("schoolId", context.school._id)
              .eq("membershipId", a.employeeMembershipId),
          )
          .first();
        return {
          ...a,
          name: user?.name ?? null,
          email: user?.email ?? null,
          employeeNumber: emp?.employeeNumber ?? null,
        };
      }),
    );

    return {
      date: targetDate,
      records: enriched,
      recordedCount: enriched.length,
    };
  },
});

export const saveStaffAttendance = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    date: v.number(),
    records: v.array(
      v.object({
        employeeMembershipId: v.id("memberships"),
        status: staffAttendanceStatusValidator,
        note: v.optional(v.string()),
      }),
    ),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "hr.staff_attendance.manage",
    );

    const targetDate = dayKey(args.date);
    const now = Date.now();

    // Compare whole calendar days: any timestamp for today is a valid day to
    // record, not a future date.
    if (targetDate > dayKey(now)) {
      throw appError(
        "VALIDATION",
        "Cannot record attendance for a future date.",
      );
    }

    // Validate statuses
    const validStatuses = ["present", "absent", "late", "leave"];
    for (const record of args.records) {
      if (!validStatuses.includes(record.status)) {
        throw appError(
          "VALIDATION",
          `Invalid status: ${record.status}.`,
        );
      }
    }

    // Verify each membership belongs to the school
    for (const record of args.records) {
      const membership = await ctx.db.get(record.employeeMembershipId);
      if (
        !membership ||
        membership.organizationId !== context.school.organizationId
      ) {
        throw appError(
          "NOT_FOUND",
          "One of the staff members is not available.",
        );
      }
      if (
        membership.schoolId &&
        membership.schoolId !== context.school._id
      ) {
        throw appError(
          "FORBIDDEN",
          "One of the staff members does not belong to this school.",
        );
      }
    }

    // Upsert each record
    for (const record of args.records) {
      const existing = await ctx.db
        .query("staffAttendance")
        .withIndex("by_employee_date", (q) =>
          q
            .eq("schoolId", context.school._id)
            .eq("employeeMembershipId", record.employeeMembershipId)
            .eq("date", targetDate),
        )
        .first();

      if (existing) {
        await ctx.db.patch(existing._id, {
          status: record.status,
          correctionReason: record.note,
          recordedByUserId: context.access.userId,
          recordedAt: now,
          updatedAt: now,
        });
      } else {
        await ctx.db.insert("staffAttendance", {
          organizationId: context.school.organizationId,
          schoolId: context.school._id,
          employeeMembershipId: record.employeeMembershipId,
          date: targetDate,
          status: record.status,
          correctionReason: record.note,
          recordedByUserId: context.access.userId,
          recordedAt: now,
          createdAt: now,
          updatedAt: now,
        });
      }
    }

    await auditSchool(ctx, context, {
      action: "hr.staff_attendance_submitted",
      resourceType: "staffAttendance",
      metadata: {
        date: targetDate,
        recordCount: args.records.length,
      },
    });
  },
});

export const staffAttendanceReport = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    startDate: v.number(),
    endDate: v.number(),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "hr.staff_attendance.manage",
    );

    const { startDate, endDate } = dateRange(
      args.startDate,
      args.endDate,
      "Report range",
    );

    const records = await ctx.db
      .query("staffAttendance")
      .withIndex("by_school", (q) =>
        q.eq("schoolId", context.school._id),
      )
      .collect();

    // Staff attendance is stored as an ISO day key, so compare keys directly.
    const startKey = dayKey(startDate);
    const endKey = dayKey(endDate);
    const filtered = records.filter(
      (r) => r.date >= startKey && r.date <= endKey,
    );

    // Group by membership
    const byMember = new Map<Id<"memberships">, { total: number; present: number; late: number; absent: number; leave: number; days: string[] }>();

    for (const r of filtered) {
      const entry = byMember.get(r.employeeMembershipId) ?? {
        total: 0,
        present: 0,
        late: 0,
        absent: 0,
        leave: 0,
        days: [],
      };
      entry.total++;
      entry.days.push(r.date);
      if (r.status === "present") entry.present++;
      else if (r.status === "late") entry.late++;
      else if (r.status === "absent") entry.absent++;
      else if (r.status === "leave") entry.leave++;
      byMember.set(r.employeeMembershipId, entry);
    }

    // Distinct school days in range
    const schoolDays = new Set<string>();
    for (const r of filtered) {
      schoolDays.add(r.date);
    }

    return {
      startDate,
      endDate,
      schoolDays: Array.from(schoolDays).sort(),
      records: Array.from(byMember.entries()).map(([membershipId, data]) => ({
        membershipId,
        recordedDays: data.days.length,
        totalDays: schoolDays.size,
        present: data.present,
        late: data.late,
        absent: data.absent,
        leave: data.leave,
        attendanceBp: schoolDays.size > 0
          ? Math.round(((data.present + data.late) / schoolDays.size) * 10000)
          : 0,
      })),
    };
  },
});

/* -------------------------------------------------------------------------- */
/* Payroll                                                                     */
/* -------------------------------------------------------------------------- */

export const payrollPeriods = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "hr.payroll.prepare",
    );

    const items = await ctx.db
      .query("payrollPeriods")
      .withIndex("by_school", (q) => q.eq("schoolId", context.school._id))
      .collect();

    return items.map((p) => ({
      id: p._id,
      name: p.name,
      periodKey: p.periodKey,
      startDate: p.startDate,
      endDate: p.endDate,
      status: p.status,
      createdAt: p.createdAt,
    }));
  },
});

export const createPayrollPeriod = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    name: v.string(),
    startOn: v.number(),
    endOn: v.number(),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "hr.payroll.prepare",
    );

    const { startDate, endDate } = dateRange(
      args.startOn,
      args.endOn,
      "Payroll period",
    );

    const periodKey = `${dayKey(startDate)}_${dayKey(endDate)}`;

    const exists = await ctx.db
      .query("payrollPeriods")
      .withIndex("by_school_period_key", (q) =>
        q.eq("schoolId", context.school._id).eq("periodKey", periodKey),
      )
      .first();

    if (exists) {
      throw appError(
        "CONFLICT",
        "A payroll period for those dates already exists.",
      );
    }

    await ctx.db.insert("payrollPeriods", {
      organizationId: context.school.organizationId,
      schoolId: context.school._id,
      name: text(args.name, "Period name"),
      periodKey,
      startDate,
      endDate,
      status: "open",
      createdByUserId: context.access.userId,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });

    await auditSchool(ctx, context, {
      action: "hr.payroll_period_created",
      resourceType: "payrollPeriod",
      metadata: { name: args.name, startDate, endDate },
    });
  },
});

export const payrollRuns = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    status: v.optional(v.string()),
    page: v.optional(v.number()),
    pageSize: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "hr.payroll.prepare",
    );

    const page = Math.max(1, Math.trunc(args.page ?? 1) || 1);
    const pageSize = Math.min(
      50,
      Math.max(1, Math.trunc(args.pageSize ?? 20) || 20),
    );

    const rows = await ctx.db
      .query("payrollRuns")
      .withIndex("by_school", (q) => q.eq("schoolId", context.school._id))
      .collect();

    const periods = await ctx.db
      .query("payrollPeriods")
      .withIndex("by_school", (q) => q.eq("schoolId", context.school._id))
      .collect();
    const periodById = new Map(periods.map((p) => [p._id as string, p]));

    // A run row is one payable employee; staff work with one run per period.
    type PayrollRunSummary = {
      id: string;
      periodId: string;
      periodName: string | null;
      periodStartDate: number | null;
      periodEndDate: number | null;
      status: "draft" | "prepared" | "approved" | "adjusted";
      employeeCount: number;
      draftCount: number;
      approvedCount: number;
      totalGrossMinor: number;
      totalDeductionsMinor: number;
      totalNetMinor: number;
      createdAt: number;
    };

    const grouped = new Map<string, PayrollRunSummary>();
    for (const row of rows) {
      const key = row.periodId as string;
      const period = periodById.get(key);
      const summary: PayrollRunSummary = grouped.get(key) ?? {
        id: row._id as string,
        periodId: key,
        periodName: period?.name ?? null,
        periodStartDate: period?.startDate ?? null,
        periodEndDate: period?.endDate ?? null,
        status: "draft",
        employeeCount: 0,
        draftCount: 0,
        approvedCount: 0,
        totalGrossMinor: 0,
        totalDeductionsMinor: 0,
        totalNetMinor: 0,
        createdAt: row.createdAt,
      };
      summary.employeeCount += 1;
      if (row.status === "draft") summary.draftCount += 1;
      if (row.status === "approved" || row.status === "adjusted") {
        summary.approvedCount += 1;
      }
      summary.totalGrossMinor += row.grossEarningsMinor;
      summary.totalDeductionsMinor += row.totalDeductionsMinor;
      summary.totalNetMinor += row.netPayMinor;
      summary.createdAt = Math.min(summary.createdAt, row.createdAt);
      grouped.set(key, summary);
    }

    let items = Array.from(grouped.values());
    for (const summary of items) {
      summary.status =
        summary.employeeCount > 0 &&
        summary.approvedCount === summary.employeeCount
          ? "approved"
          : summary.draftCount > 0
            ? "draft"
            : "prepared";
    }

    if (args.status && args.status !== "all") {
      items = items.filter((r) => r.status === args.status);
    }

    items.sort((a, b) => b.createdAt - a.createdAt);

    const total = items.length;
    const result = paginate(items, page, pageSize);

    return {
      items: result.items,
      total,
      page: result.page,
      pageSize: result.pageSize,
      totalPages: result.totalPages,
    };
  },
});

export const createPayrollRun = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    periodId: v.id("payrollPeriods"),
    note: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "hr.payroll.prepare",
    );

    const period = await requirePayrollPeriod(
      ctx,
      context.school,
      args.periodId,
    );

    // Eligible staff: active employment with an effective salary structure.
    const activeStaff = await ctx.db
      .query("staffEmployment")
      .withIndex("by_school_status", (q) =>
        q
          .eq("schoolId", context.school._id)
          .eq("employmentStatus", "active"),
      )
      .collect();

    const structures = await ctx.db
      .query("salaryStructures")
      .withIndex("by_school", (q) => q.eq("schoolId", context.school._id))
      .collect();

    const now = Date.now();
    const runIds: Array<Id<"payrollRuns">> = [];

    for (const emp of activeStaff) {
      // One payable row per employee and period: repeats never duplicate it.
      const existing = await ctx.db
        .query("payrollRuns")
        .withIndex("by_school_employee_period", (q) =>
          q
            .eq("schoolId", context.school._id)
            .eq("employeeMembershipId", emp.membershipId)
            .eq("periodId", args.periodId),
        )
        .first();
      if (existing) continue;

      const applicable = structures
        .filter(
          (s) =>
            s.membershipId === emp.membershipId &&
            s.effectiveFrom <= period.startDate,
        )
        .sort((a, b) => b.effectiveFrom - a.effectiveFrom)[0];
      if (!applicable) continue;

      const runId = await ctx.db.insert("payrollRuns", {
        organizationId: context.school.organizationId,
        schoolId: context.school._id,
        periodId: args.periodId,
        employeeMembershipId: emp.membershipId,
        salaryStructureId: applicable._id,
        snapshot: applicable.components,
        basicSalaryMinor: applicable.basicSalaryMinor,
        grossEarningsMinor: 0,
        totalDeductionsMinor: 0,
        netPayMinor: 0,
        status: "draft",
        createdByUserId: context.access.userId,
        createdAt: now,
        updatedAt: now,
      });
      runIds.push(runId);
    }

    await auditSchool(ctx, context, {
      action: "hr.payroll_run_created",
      resourceType: "payrollRun",
      ...(runIds[0] ? { resourceId: runIds[0] } : {}),
      metadata: {
        periodId: args.periodId,
        employeeCount: runIds.length,
        note: args.note ?? undefined,
      },
    });

    return { runId: runIds[0] ?? null, runIds, employeeCount: runIds.length };
  },
});

export const preparePayrollRun = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    runId: v.id("payrollRuns"),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "hr.payroll.prepare",
    );

    const run = await requirePayrollRun(
      ctx,
      context.school,
      args.runId,
    );

    if (run.status !== "draft") {
      throw appError(
        "VALIDATION",
        "Only draft payroll runs can be prepared.",
      );
    }

    const rows = await ctx.db
      .query("payrollRuns")
      .withIndex("by_period", (q) =>
        q
          .eq("schoolId", context.school._id)
          .eq("periodId", run.periodId),
      )
      .collect();

    const now = Date.now();
    let preparedCount = 0;
    let totalGrossMinor = 0;
    let totalDeductionsMinor = 0;

    for (const row of rows) {
      if (row.status === "approved") continue;

      const structure = await ctx.db.get(row.salaryStructureId);
      const components = structure?.components ?? row.snapshot;
      const basicSalaryMinor =
        structure?.basicSalaryMinor ?? row.basicSalaryMinor;
      const amountFor = (valueMinor: number, isPercentage: boolean) =>
        isPercentage
          ? Math.round((basicSalaryMinor * valueMinor) / 10000)
          : valueMinor;

      // basicSalaryMinor already sums the fixed earnings, so only percentage
      // earnings are added on top of it.
      const grossEarningsMinor =
        basicSalaryMinor +
        components
          .filter((c) => c.category === "earnings" && c.isPercentage)
          .reduce(
            (total, c) => total + amountFor(c.valueMinor, c.isPercentage),
            0,
          );
      const rowDeductionsMinor = components
        .filter((c) => c.category === "deduction")
        .reduce(
          (total, c) => total + amountFor(c.valueMinor, c.isPercentage),
          0,
        );

      await ctx.db.patch(row._id, {
        snapshot: components,
        basicSalaryMinor,
        grossEarningsMinor,
        totalDeductionsMinor: rowDeductionsMinor,
        netPayMinor: grossEarningsMinor - rowDeductionsMinor,
        status: "prepared",
        preparedByUserId: context.access.userId,
        preparedAt: now,
        updatedAt: now,
      });

      preparedCount += 1;
      totalGrossMinor += grossEarningsMinor;
      totalDeductionsMinor += rowDeductionsMinor;
    }

    await auditSchool(ctx, context, {
      action: "hr.payroll_run_prepared",
      resourceType: "payrollRun",
      resourceId: args.runId,
      metadata: {
        periodId: run.periodId,
        preparedCount,
        totalGrossMinor,
        totalDeductionsMinor,
        totalNetMinor: totalGrossMinor - totalDeductionsMinor,
      },
    });
  },
});

export const approvePayrollRun = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    runId: v.id("payrollRuns"),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "hr.payroll.approve",
    );

    const run = await requirePayrollRun(
      ctx,
      context.school,
      args.runId,
    );

    const rows = await ctx.db
      .query("payrollRuns")
      .withIndex("by_period", (q) =>
        q
          .eq("schoolId", context.school._id)
          .eq("periodId", run.periodId),
      )
      .collect();

    const stillDraft = rows.filter((row) => row.status === "draft");
    if (stillDraft.length > 0) {
      throw appError(
        "VALIDATION",
        `${stillDraft.length} employee row(s) must be prepared before this period can be approved.`,
      );
    }

    const now = Date.now();
    let approvedCount = 0;
    let totalNetMinor = 0;

    for (const row of rows) {
      if (row.status !== "prepared") continue;

      // The stored snapshot is what the approved amount was computed from.
      await ctx.db.patch(row._id, {
        status: "approved",
        snapshot: row.snapshot,
        approvedByUserId: context.access.userId,
        approvedAt: now,
        updatedAt: now,
      });
      approvedCount += 1;
      totalNetMinor += row.netPayMinor;
    }

    if (approvedCount === 0) {
      throw appError(
        "VALIDATION",
        "Only prepared payroll runs can be approved.",
      );
    }

    await ctx.db.patch(run.periodId, {
      status: "approved",
      approvedByUserId: context.access.userId,
      approvedAt: now,
      updatedAt: now,
    });

    await auditSchool(ctx, context, {
      action: "hr.payroll_run_approved",
      resourceType: "payrollRun",
      resourceId: args.runId,
      metadata: {
        periodId: run.periodId,
        approvedCount,
        totalNetMinor,
      },
    });
  },
});

export const payrollRunDetail = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    runId: v.id("payrollRuns"),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "hr.payroll.prepare",
    );

    const run = await requirePayrollRun(
      ctx,
      context.school,
      args.runId,
    );

    const period = await ctx.db.get(run.periodId);

    const rows = await ctx.db
      .query("payrollRuns")
      .withIndex("by_period", (q) =>
        q
          .eq("schoolId", context.school._id)
          .eq("periodId", run.periodId),
      )
      .collect();

    // Enrich with employment info
    const entries = await Promise.all(
      rows.map(async (row) => {
        const membership = await ctx.db.get(row.employeeMembershipId);
        const user = membership?.userId
          ? await ctx.db.get(membership.userId)
          : null;
        const employment = await ctx.db
          .query("staffEmployment")
          .withIndex("by_school_membership", (q) =>
            q
              .eq("schoolId", context.school._id)
              .eq("membershipId", row.employeeMembershipId),
          )
          .first();
        return {
          ...row,
          employeeName: user?.name ?? null,
          employeeEmail: user?.email ?? null,
          employeeNumber: employment?.employeeNumber ?? null,
          designation: employment?.designation ?? null,
        };
      }),
    );

    return {
      ...run,
      periodName: period?.name ?? null,
      periodStartDate: period?.startDate ?? null,
      periodEndDate: period?.endDate ?? null,
      entries,
    };
  },
});

/* -------------------------------------------------------------------------- */
/* Salary structures                                                           */
/* -------------------------------------------------------------------------- */

export const salaryStructures = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    employeeId: v.optional(v.id("staffEmployment")),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "hr.payroll.prepare",
    );

    let items = await ctx.db
      .query("salaryStructures")
      .withIndex("by_school", (q) => q.eq("schoolId", context.school._id))
      .collect();

    if (args.employeeId) {
      const employment = await requireEmployment(
        ctx,
        context.school,
        args.employeeId,
      );
      items = items.filter((s) => s.membershipId === employment.membershipId);
    }

    items.sort((a, b) => b.effectiveFrom - a.effectiveFrom);

    const enriched = await Promise.all(
      items.map(async (s) => {
        const employee = await ctx.db
          .query("staffEmployment")
          .withIndex("by_school_membership", (q) =>
            q
              .eq("schoolId", context.school._id)
              .eq("membershipId", s.membershipId),
          )
          .first();
        const comps = s.components.map((c) => ({
          salaryComponentId: c.salaryComponentId,
          amountMinor: c.valueMinor,
          isDeduction: c.category === "deduction",
          componentName: c.name,
          componentCode: c.code,
          componentCategory: c.category,
          isPercentage: c.isPercentage,
        }));
        return {
          ...s,
          employeeNumber: employee?.employeeNumber ?? null,
          components: comps,
        };
      }),
    );

    return enriched;
  },
});

export const createSalaryStructure = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    employeeId: v.id("staffEmployment"),
    effectiveFrom: v.number(),
    components: v.array(
      v.object({
        salaryComponentId: v.id("salaryComponents"),
        amountMinor: v.number(),
        isDeduction: v.boolean(),
      }),
    ),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "hr.payroll.prepare",
    );

    const employee = await requireEmployment(
      ctx,
      context.school,
      args.employeeId,
    );

    const { startDate: effectiveFrom } = dateRange(
      args.effectiveFrom,
      args.effectiveFrom,
      "Effective date",
      true,
    );

    // Validate components
    for (const comp of args.components) {
      if (comp.amountMinor < 0 || !Number.isInteger(comp.amountMinor)) {
        throw appError(
          "VALIDATION",
          "Component amounts must be non-negative whole minor units.",
        );
      }
      const def = await ctx.db.get(comp.salaryComponentId);
      if (
        !def ||
        def.schoolId !== context.school._id ||
        def.organizationId !== context.school.organizationId
      ) {
        throw appError(
          "NOT_FOUND",
          "One of the salary components is not available.",
        );
      }
    }

    const resolved: Array<{
      salaryComponentId: Id<"salaryComponents">;
      name: string;
      code: string;
      category: string;
      isPercentage: boolean;
      valueMinor: number;
    }> = [];
    for (const comp of args.components) {
      const def = await ctx.db.get(comp.salaryComponentId);
      if (!def) continue;
      resolved.push({
        salaryComponentId: def._id,
        name: def.name,
        code: def.code,
        category: def.category,
        isPercentage: def.isPercentage,
        valueMinor: comp.amountMinor,
      });
    }

    // Basic pay is the fixed (non-percentage) earnings of the structure.
    const basicSalaryMinor = resolved
      .filter((c) => c.category === "earnings" && !c.isPercentage)
      .reduce((total, c) => total + c.valueMinor, 0);

    await ctx.db.insert("salaryStructures", {
      organizationId: context.school.organizationId,
      schoolId: context.school._id,
      membershipId: employee.membershipId,
      effectiveFrom,
      basicSalaryMinor,
      components: resolved,
      status: "active",
      createdByUserId: context.access.userId,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });

    await auditSchool(ctx, context, {
      action: "hr.salary_structure_created",
      resourceType: "salaryStructure",
      metadata: {
        membershipId: employee.membershipId,
        effectiveFrom,
        componentCount: resolved.length,
        basicSalaryMinor,
      },
    });
  },
});

export const salaryComponents = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "hr.payroll.prepare",
    );

    const items = await ctx.db
      .query("salaryComponents")
      .withIndex("by_school", (q) => q.eq("schoolId", context.school._id))
      .collect();

    return items.map((c) => ({
      id: c._id,
      name: c.name,
      code: c.code,
      description: c.description ?? null,
      category: c.category,
      isPercentage: c.isPercentage,
      valueMinor: c.valueMinor,
      status: c.status,
    }));
  },
});

export const createSalaryComponent = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    name: v.string(),
    code: v.string(),
    description: v.optional(v.string()),
    category: v.string(),
    isPercentage: v.boolean(),
    valueMinor: v.number(),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "hr.payroll.prepare",
    );

    oneOf(args.category, ["earnings", "deduction"], "Component category");

    if (args.valueMinor < 0 || !Number.isInteger(args.valueMinor)) {
      throw appError(
        "VALIDATION",
        "Value must be a non-negative whole minor unit.",
      );
    }

    if (args.isPercentage && args.valueMinor > 10000) {
      throw appError(
        "VALIDATION",
        "Percentage components cannot exceed 100%.",
      );
    }

    const codeValue = code(args.code, "Component code", 24);

    const existing = await ctx.db
      .query("salaryComponents")
      .withIndex("by_school_code", (q) =>
        q.eq("schoolId", context.school._id).eq("code", codeValue),
      )
      .first();

    if (existing) {
      throw appError(
        "CONFLICT",
        "A salary component with that code already exists.",
      );
    }

    await ctx.db.insert("salaryComponents", {
      organizationId: context.school.organizationId,
      schoolId: context.school._id,
      name: text(args.name, "Component name"),
      code: codeValue,
      description: optionalText(args.description, "Description", 200),
      category: oneOf(
        args.category,
        ["earnings", "deduction"] as const,
        "Component category",
      ),
      isPercentage: args.isPercentage,
      valueMinor: args.valueMinor,
      status: "active",
      createdByUserId: context.access.userId,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });

    await auditSchool(ctx, context, {
      action: "hr.salary_component_created",
      resourceType: "salaryComponent",
      metadata: {
        name: args.name,
        code: codeValue,
        category: args.category,
      },
    });
  },
});

/* -------------------------------------------------------------------------- */
/* Staff documents                                                             */
/* -------------------------------------------------------------------------- */

export const staffDocuments = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    employmentId: v.optional(v.id("staffEmployment")),
    status: v.optional(v.string()),
    page: v.optional(v.number()),
    pageSize: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "hr.document.manage",
    );

    const page = Math.max(1, Math.trunc(args.page ?? 1) || 1);
    const pageSize = Math.min(
      50,
      Math.max(1, Math.trunc(args.pageSize ?? 20) || 20),
    );

    let items = await ctx.db
      .query("staffDocuments")
      .withIndex("by_school", (q) => q.eq("schoolId", context.school._id))
      .collect();

    if (args.employmentId) {
      const employment = await requireEmployment(
        ctx,
        context.school,
        args.employmentId,
      );
      items = items.filter(
        (d) => d.employeeMembershipId === employment.membershipId,
      );
    }

    if (args.status && args.status !== "all") {
      items = items.filter((d) => d.status === args.status);
    }

    items.sort((a, b) => (b.expiryDate ?? 0) - (a.expiryDate ?? 0));

    const total = items.length;
    const result = paginate(items, page, pageSize);

    const enriched = await Promise.all(
      result.items.map(async (d) => {
        const type = await ctx.db.get(d.documentTypeId);
        const emp = await ctx.db
          .query("staffEmployment")
          .withIndex("by_school_membership", (q) =>
            q
              .eq("schoolId", context.school._id)
              .eq("membershipId", d.employeeMembershipId),
          )
          .first();
        return {
          ...d,
          documentTypeName: type?.name ?? null,
          documentTypeCode: type?.code ?? null,
          employeeNumber: emp?.employeeNumber ?? null,
          expiryNoticeDays: type?.expiryNoticeDays ?? 30,
          isExpired: d.expiryDate ? d.expiryDate < Date.now() : false,
          isExpiringSoon: d.expiryDate
            ? d.expiryDate > Date.now() &&
              d.expiryDate <= Date.now() + 30 * 24 * 60 * 60 * 1000
            : false,
        };
      }),
    );

    return {
      items: enriched,
      total,
      page: result.page,
      pageSize: result.pageSize,
      totalPages: result.totalPages,
    };
  },
});

export const staffDocumentTypes = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "hr.document.manage",
    );

    const items = await ctx.db
      .query("staffDocumentTypes")
      .withIndex("by_school", (q) => q.eq("schoolId", context.school._id))
      .collect();

    return items.map((t) => ({
      id: t._id,
      name: t.name,
      code: t.code,
      description: t.description ?? null,
      requiresExpiry: t.requiresExpiry,
      expiryNoticeDays: t.expiryNoticeDays ?? null,
      status: t.status,
    }));
  },
});

export const createStaffDocumentType = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    name: v.string(),
    code: v.string(),
    description: v.optional(v.string()),
    requiresExpiry: v.boolean(),
    expiryNoticeDays: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "hr.document.manage",
    );

    if (
      args.expiryNoticeDays !== undefined &&
      (args.expiryNoticeDays < 0 || !Number.isInteger(args.expiryNoticeDays))
    ) {
      throw appError(
        "VALIDATION",
        "Remind before must be a non-negative whole number of days.",
      );
    }

    const codeValue = code(args.code, "Document type code", 24);

    const existingType = await ctx.db
      .query("staffDocumentTypes")
      .withIndex("by_school_code", (q) =>
        q.eq("schoolId", context.school._id).eq("code", codeValue),
      )
      .first();

    if (existingType) {
      throw appError(
        "CONFLICT",
        "A document type with that code already exists.",
      );
    }

    await ctx.db.insert("staffDocumentTypes", {
      organizationId: context.school.organizationId,
      schoolId: context.school._id,
      name: text(args.name, "Document type name"),
      code: codeValue,
      description: optionalText(args.description, "Description", 200),
      requiresExpiry: args.requiresExpiry,
      expiryNoticeDays: args.expiryNoticeDays,
      status: "active",
      createdByUserId: context.access.userId,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });

    await auditSchool(ctx, context, {
      action: "hr.document_type_created",
      resourceType: "staffDocumentType",
      metadata: { name: args.name, code: codeValue },
    });
  },
});

export const addStaffDocument = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    employmentId: v.id("staffEmployment"),
    documentTypeId: v.id("staffDocumentTypes"),
    issueDate: v.number(),
    expiryDate: v.optional(v.number()),
    note: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "hr.document.manage",
    );

    const employment = await requireEmployment(
      ctx,
      context.school,
      args.employmentId,
    );

    const type = await requireStaffDocumentType(
      ctx,
      context.school,
      args.documentTypeId,
    );

    const now = Date.now();
    const documentId = await ctx.db.insert("staffDocuments", {
      organizationId: context.school.organizationId,
      schoolId: context.school._id,
      employeeMembershipId: employment.membershipId,
      documentTypeId: args.documentTypeId,
      name: type.name,
      issueDate: args.issueDate ? day(args.issueDate, "Issue date") : undefined,
      expiryDate: args.expiryDate
        ? day(args.expiryDate, "Expiry date")
        : undefined,
      status: "received",
      note: optionalText(args.note, "Note", 200),
      storageAvailable: false,
      createdAt: now,
      updatedAt: now,
    });

    await auditSchool(ctx, context, {
      action: "hr.document_added",
      resourceType: "staffDocument",
      resourceId: documentId,
      metadata: {
        employeeMembershipId: employment.membershipId,
        documentTypeId: args.documentTypeId,
      },
    });

    return { documentId };
  },
});

export const verifyStaffDocument = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    documentId: v.id("staffDocuments"),
    verified: v.boolean(),
    note: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "hr.document.manage",
    );

    const doc = await ctx.db.get(args.documentId);
    if (
      !doc ||
      doc.schoolId !== context.school._id ||
      doc.organizationId !== context.school.organizationId
    ) {
      throw appError(
        "NOT_FOUND",
        "That document is not available.",
      );
    }

    if (args.verified) {
      await ctx.db.patch(args.documentId, {
        status: "verified",
        verifiedByUserId: context.access.userId,
        verifiedAt: Date.now(),
        note: optionalText(args.note, "Note", 200),
        updatedAt: Date.now(),
      });
    } else {
      await ctx.db.patch(args.documentId, {
        status: "pending",
        verifiedByUserId: undefined,
        verifiedAt: undefined,
        updatedAt: Date.now(),
      });
    }

    await auditSchool(ctx, context, {
      action: args.verified
        ? "hr.document_verified"
        : "hr.document_revoked",
      resourceType: "staffDocument",
      resourceId: args.documentId,
      metadata: {
        documentId: args.documentId,
        employeeMembershipId: doc.employeeMembershipId,
        note: args.note ?? undefined,
      },
    });
  },
});

/* -------------------------------------------------------------------------- */
/* Substitute assignments                                                      */
/* -------------------------------------------------------------------------- */

export const substituteAssignments = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    status: v.optional(v.string()),
    page: v.optional(v.number()),
    pageSize: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "hr.substitute.allocate",
    );

    const page = Math.max(1, Math.trunc(args.page ?? 1) || 1);
    const pageSize = Math.min(
      50,
      Math.max(1, Math.trunc(args.pageSize ?? 20) || 20),
    );

    let items = await ctx.db
      .query("substituteAssignments")
      .withIndex("by_school", (q) => q.eq("schoolId", context.school._id))
      .collect();

    if (args.status && args.status !== "all") {
      items = items.filter((a) => a.status === args.status);
    }

    items.sort((a, b) => b.effectiveDate - a.effectiveDate);

    const total = items.length;
    const result = paginate(items, page, pageSize);

    const enriched = await Promise.all(
      result.items.map(async (a) => {
        const subMembership = await ctx.db.get(a.substituteFacultyMembershipId);
        const subUser = subMembership?.userId
          ? await ctx.db.get(subMembership.userId)
          : null;
        const absentMembership = await ctx.db.get(a.absentFacultyMembershipId);
        const absentUser = absentMembership?.userId
          ? await ctx.db.get(absentMembership.userId)
          : null;
        const klazz = await ctx.db.get(a.classId);
        const section = await ctx.db.get(a.sectionId);
        const subject = await ctx.db.get(a.subjectId);
        return {
          ...a,
          substituteName: subUser?.name ?? null,
          substituteEmail: subUser?.email ?? null,
          absentName: absentUser?.name ?? null,
          absentEmail: absentUser?.email ?? null,
          className: klazz?.name ?? null,
          sectionName: section?.name ?? null,
          subjectName: subject?.name ?? null,
        };
      }),
    );

    return {
      items: enriched,
      total,
      page: result.page,
      pageSize: result.pageSize,
      totalPages: result.totalPages,
    };
  },
});

export const createSubstituteAssignment = mutation({
  args: {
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
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "hr.substitute.allocate",
    );

    // Validate original
    const original = await ctx.db.get(args.absentFacultyMembershipId);
    if (
      !original ||
      original.organizationId !== context.school.organizationId
    ) {
      throw appError(
        "NOT_FOUND",
        "The original staff member is not available.",
      );
    }
    if (
      original.schoolId &&
      original.schoolId !== context.school._id
    ) {
      throw appError(
        "FORBIDDEN",
        "The original staff member does not belong to this school.",
      );
    }

    // Validate substitute
    const substitute = await ctx.db.get(args.substituteFacultyMembershipId);
    if (
      !substitute ||
      substitute.organizationId !== context.school.organizationId
    ) {
      throw appError(
        "NOT_FOUND",
        "The substitute staff member is not available.",
      );
    }
    if (
      substitute.schoolId &&
      substitute.schoolId !== context.school._id
    ) {
      throw appError(
        "FORBIDDEN",
        "The substitute staff member does not belong to this school.",
      );
    }

    if (args.substituteFacultyMembershipId === args.absentFacultyMembershipId) {
      throw appError(
        "VALIDATION",
        "A staff member cannot substitute for themselves.",
      );
    }

    // The lesson being covered must belong to the authorized school.
    const klazz = await ctx.db.get(args.classId);
    if (!klazz || klazz.schoolId !== context.school._id) {
      throw appError("NOT_FOUND", "That class is not available.");
    }
    const section = await ctx.db.get(args.sectionId);
    if (!section || section.schoolId !== context.school._id) {
      throw appError("NOT_FOUND", "That section is not available.");
    }
    if (section.classId !== args.classId) {
      throw appError(
        "VALIDATION",
        "That section does not belong to the selected class.",
      );
    }
    const subject = await ctx.db.get(args.subjectId);
    if (!subject || subject.schoolId !== context.school._id) {
      throw appError("NOT_FOUND", "That subject is not available.");
    }

    const effectiveDate = day(args.effectiveDate, "Effective date");
    if (effectiveDate < day(Date.now(), "today")) {
      throw appError(
        "VALIDATION",
        "Substitute assignments cannot start in the past.",
      );
    }

    // A substitute cannot be double-booked for the same lesson slot.
    const existingAssignments = await ctx.db
      .query("substituteAssignments")
      .withIndex("by_substitute", (q) =>
        q
          .eq("schoolId", context.school._id)
          .eq(
            "substituteFacultyMembershipId",
            args.substituteFacultyMembershipId,
          ),
      )
      .collect();

    const clash = existingAssignments.find(
      (a) =>
        a.status === "active" &&
        a.effectiveDate === effectiveDate &&
        (args.periodNumber === undefined ||
          a.periodNumber === args.periodNumber),
    );
    if (clash) {
      throw appError(
        "CONFLICT",
        "The substitute is already allocated for that lesson slot.",
      );
    }

    const now = Date.now();
    const assignmentId = await ctx.db.insert("substituteAssignments", {
      organizationId: context.school.organizationId,
      schoolId: context.school._id,
      absentFacultyMembershipId: args.absentFacultyMembershipId,
      substituteFacultyMembershipId: args.substituteFacultyMembershipId,
      classId: args.classId,
      sectionId: args.sectionId,
      subjectId: args.subjectId,
      timetableVersionId: args.timetableVersionId,
      yearWeekday: args.yearWeekday,
      periodNumber: args.periodNumber,
      effectiveDate,
      reason: optionalText(args.reason, "Reason", 200),
      status: "active",
      createdByUserId: context.access.userId,
      createdAt: now,
      updatedAt: now,
    });

    await auditSchool(ctx, context, {
      action: "hr.substitute_assigned",
      resourceType: "substituteAssignment",
      resourceId: assignmentId,
      metadata: {
        absentFacultyMembershipId: args.absentFacultyMembershipId,
        substituteFacultyMembershipId: args.substituteFacultyMembershipId,
        classId: args.classId,
        sectionId: args.sectionId,
        effectiveDate,
      },
    });

    return { assignmentId };
  },
});

export const endSubstituteAssignment = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    assignmentId: v.id("substituteAssignments"),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "hr.substitute.allocate",
    );

    const assignment = await ctx.db.get(args.assignmentId);
    if (
      !assignment ||
      assignment.schoolId !== context.school._id ||
      assignment.organizationId !== context.school.organizationId
    ) {
      throw appError(
        "NOT_FOUND",
        "That substitute assignment is not available.",
      );
    }

    if (assignment.status !== "active") {
      throw appError(
        "VALIDATION",
        "Only active assignments can be ended.",
      );
    }

    // Ending is a status change; the original record stays intact.
    await ctx.db.patch(args.assignmentId, {
      status: "completed",
      updatedAt: Date.now(),
    });

    await auditSchool(ctx, context, {
      action: "hr.substitute_ended",
      resourceType: "substituteAssignment",
      resourceId: args.assignmentId,
      metadata: {
        absentFacultyMembershipId: assignment.absentFacultyMembershipId,
        substituteFacultyMembershipId: assignment.substituteFacultyMembershipId,
      },
    });
  },
});

/* -------------------------------------------------------------------------- */
/* Asset register                                                              */
/* -------------------------------------------------------------------------- */

export const assetRegister = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    category: v.optional(v.string()),
    status: v.optional(v.string()),
    search: v.optional(v.string()),
    page: v.optional(v.number()),
    pageSize: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "hr.asset.manage",
    );

    const page = Math.max(1, Math.trunc(args.page ?? 1) || 1);
    const pageSize = Math.min(
      50,
      Math.max(1, Math.trunc(args.pageSize ?? 20) || 20),
    );

    let items = await ctx.db
      .query("assets")
      .withIndex("by_school", (q) => q.eq("schoolId", context.school._id))
      .collect();

    if (args.category && args.category !== "all") {
      items = items.filter((a) => a.category === args.category);
    }

    if (args.status && args.status !== "all") {
      items = items.filter((a) => a.status === args.status);
    }

    if (args.search) {
      const term = args.search.trim().toLowerCase();
      items = items.filter(
        (a) =>
          a.assetTag.toLowerCase().includes(term) ||
          a.name.toLowerCase().includes(term) ||
          (a.description ?? "").toLowerCase().includes(term),
      );
    }

    items.sort((a, b) => (b.acquisitionDate ?? 0) - (a.acquisitionDate ?? 0));

    const total = items.length;
    const result = paginate(items, page, pageSize);

    // Enrich with assigned staff name
    const enriched = await Promise.all(
      result.items.map(async (a) => {
        const assignee = a.assignedToMembershipId
          ? await ctx.db.get(a.assignedToMembershipId)
          : null;
        const user = assignee?.userId
          ? await ctx.db.get(assignee.userId)
          : null;
        return {
          ...a,
          assetNumber: a.assetTag,
          assignedToName: user?.name ?? null,
          assignedToEmail: user?.email ?? null,
          maintenanceHistory: await ctx.db
            .query("assetMaintenanceHistory")
            .withIndex("by_asset", (q) =>
              q.eq("assetId", a._id),
            )
            .collect(),
        };
      }),
    );

    return {
      items: enriched,
      total,
      page: result.page,
      pageSize: result.pageSize,
      totalPages: result.totalPages,
    };
  },
});

export const createAsset = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    assetNumber: v.string(),
    name: v.optional(v.string()),
    category: v.string(),
    description: v.optional(v.string()),
    serialNumber: v.optional(v.string()),
    acquisitionDate: v.number(),
    costMinor: v.optional(v.number()),
    department: v.optional(v.string()),
    location: v.optional(v.string()),
    condition: v.optional(v.string()),
    assignedToMembershipId: v.optional(v.id("memberships")),
    warrantyExpiry: v.optional(v.number()),
    nextMaintenanceDate: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "hr.asset.manage",
    );

    oneOf(args.category, [
      "furniture",
      "electronics",
      "vehicles",
      "sports",
      "laboratory",
      "library",
      "computers",
      "instruments",
      "other",
    ], "Asset category");

    const assetNumber = code(
      args.assetNumber,
      "Asset number",
      32,
    ).toUpperCase();

    // Check for duplicate
    const existing = await ctx.db
      .query("assets")
      .withIndex("by_school_asset_tag", (q) =>
        q.eq("schoolId", context.school._id).eq("assetTag", assetNumber),
      )
      .first();

    if (existing) {
      throw appError(
        "CONFLICT",
        "An asset with that identifier already exists.",
      );
    }

    // Validate assignee if provided
    if (args.assignedToMembershipId) {
      const assignee = await ctx.db.get(args.assignedToMembershipId);
      if (
        !assignee ||
        assignee.organizationId !== context.school.organizationId
      ) {
        throw appError(
          "NOT_FOUND",
          "The assignee is not available.",
        );
      }
      if (
        assignee.schoolId &&
        assignee.schoolId !== context.school._id
      ) {
        throw appError(
          "FORBIDDEN",
          "The assignee does not belong to this school.",
        );
      }
    }

    const now = Date.now();
    const descriptionValue = text(
      args.description ?? args.name ?? assetNumber,
      "Description",
    );
    const serialNumber = optionalText(args.serialNumber, "Serial number", 64);
    const condition = oneOf(
      args.condition ?? "good",
      ["new", "good", "fair", "poor", "damaged", "retired"] as const,
      "Condition",
    );

    const assetId = await ctx.db.insert("assets", {
      organizationId: context.school.organizationId,
      schoolId: context.school._id,
      assetTag: assetNumber,
      name: args.name ?? descriptionValue,
      description: serialNumber
        ? `${descriptionValue} (Serial: ${serialNumber})`
        : descriptionValue,
      category: args.category,
      condition,
      acquisitionDate: day(args.acquisitionDate, "Acquisition date"),
      acquisitionCostMinor: args.costMinor,
      department: optionalText(args.department, "Department", 64),
      location: optionalText(args.location, "Location", 64),
      assignedToMembershipId: args.assignedToMembershipId,
      status: args.assignedToMembershipId ? "assigned" : "available",
      warrantyExpiryDate: args.warrantyExpiry
        ? day(args.warrantyExpiry, "Warranty expiry")
        : undefined,
      nextMaintenanceDate: args.nextMaintenanceDate
        ? day(args.nextMaintenanceDate, "Next maintenance date")
        : undefined,
      createdByUserId: context.access.userId,
      createdAt: now,
      updatedAt: now,
    });

    await auditSchool(ctx, context, {
      action: "hr.asset_created",
      resourceType: "assets",
      resourceId: assetId,
      metadata: {
        assetNumber,
        category: args.category,
        description: descriptionValue,
      },
    });
  },
});

export const updateAsset = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    assetId: v.id("assets"),
    patch: v.object({
      description: v.optional(v.string()),
      status: v.optional(v.string()),
      assignedToMembershipId: v.optional(v.id("memberships")),
      department: v.optional(v.string()),
      warrantyExpiry: v.optional(v.number()),
      costMinor: v.optional(v.number()),
    }),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "hr.asset.manage",
    );

    const asset = await requireAsset(
      ctx,
      context.school,
      args.assetId,
    );

    const patch: {
      description?: string;
      department?: string;
      warrantyExpiryDate?: number;
      acquisitionCostMinor?: number;
      status?: "available" | "assigned" | "maintenance" | "retired";
      assignedToMembershipId?: Id<"memberships">;
    } = {};

    if (args.patch.description !== undefined) {
      patch.description = text(args.patch.description, "Description");
    }
    if (args.patch.department !== undefined) {
      patch.department = optionalText(args.patch.department, "Department", 64);
    }
    if (args.patch.warrantyExpiry !== undefined) {
      patch.warrantyExpiryDate = day(
        args.patch.warrantyExpiry,
        "Warranty expiry",
      );
    }
    if (args.patch.costMinor !== undefined) {
      patch.acquisitionCostMinor = args.patch.costMinor;
    }

    const nextStatus = args.patch.status
      ? oneOf(
          args.patch.status,
          ["available", "assigned", "maintenance", "retired"] as const,
          "Asset status",
        )
      : undefined;

    const assignedToMembershipId = args.patch.assignedToMembershipId;

    if (assignedToMembershipId) {
      const assignee = await ctx.db.get(assignedToMembershipId);
      if (
        !assignee ||
        assignee.organizationId !== context.school.organizationId
      ) {
        throw appError(
          "NOT_FOUND",
          "The assignee is not available.",
        );
      }
      if (
        assignee.schoolId &&
        assignee.schoolId !== context.school._id
      ) {
        throw appError(
          "FORBIDDEN",
          "The assignee does not belong to this school.",
        );
      }
      patch.assignedToMembershipId = assignedToMembershipId;
      patch.status = "assigned";
    } else if (nextStatus) {
      if (nextStatus === "assigned" && !asset.assignedToMembershipId) {
        throw appError(
          "VALIDATION",
          "Assign a staff member before marking an asset as assigned.",
        );
      }
      patch.status = nextStatus;
      if (nextStatus !== "assigned") {
        // An asset that is no longer assigned is released to the register.
        patch.assignedToMembershipId = undefined;
      }
    }

    await ctx.db.patch(args.assetId, {
      ...patch,
      updatedAt: Date.now(),
    });

    await auditSchool(ctx, context, {
      action: "hr.asset_updated",
      resourceType: "assets",
      resourceId: args.assetId,
      metadata: {
        assetId: args.assetId,
        fields: Object.keys(patch),
      },
    });
  },
});

export const recordAssetMaintenance = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    assetId: v.id("assets"),
    description: v.string(),
    maintenanceDate: v.number(),
    costMinor: v.optional(v.number()),
    note: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "hr.asset.manage",
    );

    await requireAsset(
      ctx,
      context.school,
      args.assetId,
    );

    await ctx.db.insert("assetMaintenanceHistory", {
      organizationId: context.school.organizationId,
      schoolId: context.school._id,
      assetId: args.assetId,
      description: text(args.description, "Maintenance description"),
      servicedAt: day(args.maintenanceDate, "Maintenance date"),
      costMinor: args.costMinor,
      vendor: optionalText(args.note, "Vendor", 120),
      recordedByUserId: context.access.userId,
      createdAt: Date.now(),
    });

    await auditSchool(ctx, context, {
      action: "hr.asset_maintenance_recorded",
      resourceType: "assetMaintenanceHistory",
      metadata: {
        assetId: args.assetId,
        description: args.description,
      },
    });
  },
});

export const retireAsset = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    assetId: v.id("assets"),
    reason: v.string(),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "hr.asset.manage",
    );

    const asset = await requireAsset(
      ctx,
      context.school,
      args.assetId,
    );

    if (asset.status === "retired") {
      throw appError(
        "VALIDATION",
        "This asset is already retired.",
      );
    }

    await ctx.db.patch(args.assetId, {
      status: "retired",
      condition: "retired",
      note: text(args.reason, "Retirement reason"),
      updatedAt: Date.now(),
    });

    await auditSchool(ctx, context, {
      action: "hr.asset_retired",
      resourceType: "assets",
      resourceId: args.assetId,
      metadata: {
        assetId: args.assetId,
        assetTag: asset.assetTag,
        reason: args.reason,
      },
    });
  },
});
