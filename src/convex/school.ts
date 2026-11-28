import { v } from "convex/values";
import { Id } from "./_generated/dataModel";
import { mutation, query } from "./_generated/server";
import {
  assertTenantWritable,
  auditSchool,
  code,
  optionalEmail,
  optionalPhone,
  optionalText,
  optionalWebsite,
  paginate,
  permissionsOf,
  profileState,
  roleOptionsFor,
  schoolContext,
  schoolMatchesMembership,
  text,
  timezone,
} from "./lib/school";
import { appError, appFieldErrors } from "./lib/errors";
import { requireUsageCapacity } from "./lib/subscription";
import { ROLE_DEFINITIONS, isRoleKey, roleLabel } from "./rbac";

const BRANCH_STATUSES = ["active", "suspended", "archived"] as const;
const TERM_STRUCTURES = ["terms", "semesters", "trimesters"] as const;

/* -------------------------------------------------------------------------- */
/* Overview                                                                    */
/* -------------------------------------------------------------------------- */

export const overview = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "school.read",
    );
    const { school, organization, access } = context;

    const branches = await ctx.db
      .query("branches")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const years = await ctx.db
      .query("academicYears")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const terms = await ctx.db
      .query("terms")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const classes = await ctx.db
      .query("classes")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const sections = await ctx.db
      .query("sections")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const subjects = await ctx.db
      .query("subjects")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const events = await ctx.db
      .query("schoolEvents")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const settings = await ctx.db
      .query("schoolSettings")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .unique();
    const memberships = await ctx.db
      .query("memberships")
      .withIndex("by_organization_status", (q) =>
        q.eq("organizationId", school.organizationId),
      )
      .collect();
    const invitations = await ctx.db
      .query("invitations")
      .withIndex("by_organization", (q) =>
        q.eq("organizationId", school.organizationId),
      )
      .collect();

    const activeYear = years.find((year) => year.isActive) ?? null;
    const yearTerms = activeYear
      ? terms
          .filter((term) => term.academicYearId === activeYear._id)
          .sort((a, b) => a.startDate - b.startDate)
      : [];
    const activeTerm =
      yearTerms.find((term) => term.status === "active") ?? null;

    const activeClasses = activeYear
      ? classes.filter(
          (entry) =>
            entry.academicYearId === activeYear._id &&
            entry.status === "active",
        )
      : [];
    const activeSections = activeYear
      ? sections.filter(
          (entry) =>
            entry.academicYearId === activeYear._id &&
            entry.status === "active",
        )
      : [];

    const scopedStaff = memberships.filter((membership) =>
      schoolMatchesMembership(membership, school),
    );
    const activeStaff = scopedStaff.filter(
      (membership) => membership.status === "active",
    );
    const suspendedStaff = scopedStaff.filter(
      (membership) => membership.status === "suspended",
    );

    const now = Date.now();
    const pendingInvitations = invitations.filter(
      (invitation) =>
        invitation.status === "pending" &&
        invitation.expiresAt > now &&
        invitation.schoolId === school._id,
    );

    const profile = profileState(school);

    const hasOtherStaff =
      activeStaff.some((membership) => membership.userId !== access.userId) ||
      pendingInvitations.length > 0;

    const checklist = [
      {
        key: "profile",
        label: "Complete the school profile",
        description: "Name, code, address, contacts and regional defaults.",
        done: profile.complete,
        detail: profile.complete
          ? "All required details saved"
          : `${profile.percent}% complete · ${profile.missing.length} fields missing`,
      },
      {
        key: "academic-year",
        label: "Configure an academic year",
        description: "Define the working year and its terms.",
        done: Boolean(activeYear),
        detail: activeYear
          ? `${activeYear.name} is the active year`
          : years.length > 0
            ? `${years.length} year${years.length === 1 ? "" : "s"} created, none active`
            : "No academic year yet",
      },
      {
        key: "classes",
        label: "Create classes and sections",
        description: "Set up grade levels and their sections.",
        done: activeClasses.length > 0 && activeSections.length > 0,
        detail: `${activeClasses.length} active class${activeClasses.length === 1 ? "" : "es"} · ${activeSections.length} section${activeSections.length === 1 ? "" : "s"}`,
      },
      {
        key: "subjects",
        label: "Configure the subject catalogue",
        description: "Define subjects and the classes that study them.",
        done: subjects.some((subject) => subject.status === "active"),
        detail: `${subjects.filter((subject) => subject.status === "active").length} active subject${subjects.filter((subject) => subject.status === "active").length === 1 ? "" : "s"}`,
      },
      {
        key: "staff",
        label: "Invite school staff",
        description: "Bring colleagues in with scoped roles.",
        done: hasOtherStaff,
        detail: `${activeStaff.length} active member${activeStaff.length === 1 ? "" : "s"}${pendingInvitations.length > 0 ? ` · ${pendingInvitations.length} pending` : ""}`,
      },
      {
        key: "settings",
        label: "Review school settings",
        description: "Confirm locale, timezone and academic defaults.",
        done: Boolean(settings),
        detail: settings ? "Preferences saved" : "Using defaults",
      },
    ];

    const upcomingEvents = events.filter(
      (event) => event.status === "scheduled" && event.endDate >= now,
    );

    const auditWindow = await ctx.db
      .query("auditLogs")
      .withIndex("by_organization_created", (q) =>
        q.eq("organizationId", school.organizationId),
      )
      .order("desc")
      .take(150);

    const recentActivity = [];
    for (const row of auditWindow) {
      if (recentActivity.length >= 8) break;
      if (row.schoolId !== school._id) continue;
      const actor = row.actorUserId ? await ctx.db.get(row.actorUserId) : null;
      recentActivity.push({
        id: row._id,
        action: row.action,
        outcome: row.outcome,
        resourceType: row.resourceType,
        createdAt: row.createdAt,
        actorName: actor?.name ?? null,
      });
    }

    return {
      organization: {
        id: organization._id,
        name: organization.name,
        status: organization.status,
      },
      school: {
        id: school._id,
        name: school.name,
        displayName: school.displayName ?? null,
        code: school.code ?? null,
        status: school.status,
        city: school.city ?? null,
        state: school.state ?? null,
      },
      profile,
      activeYear: activeYear
        ? {
            id: activeYear._id,
            name: activeYear.name,
            startDate: activeYear.startDate,
            endDate: activeYear.endDate,
          }
        : null,
      activeTerm: activeTerm
        ? {
            id: activeTerm._id,
            name: activeTerm.name,
            startDate: activeTerm.startDate,
            endDate: activeTerm.endDate,
          }
        : null,
      counts: {
        branches: {
          total: branches.length,
          active: branches.filter((branch) => branch.status === "active").length,
        },
        classes: {
          total: years.length > 0 ? classes.length : 0,
          active: activeClasses.length,
        },
        sections: { total: sections.length, active: activeSections.length },
        subjects: {
          total: subjects.length,
          active: subjects.filter((subject) => subject.status === "active")
            .length,
        },
        staff: {
          active: activeStaff.length,
          suspended: suspendedStaff.length,
          pendingInvitations: pendingInvitations.length,
        },
        events: { total: events.length, upcoming: upcomingEvents.length },
      },
      checklist,
      recentActivity,
      canConfigure: context.permissions.has("academic.manage"),
      permissions: Array.from(context.permissions),
    };
  },
});

/* -------------------------------------------------------------------------- */
/* School profile                                                              */
/* -------------------------------------------------------------------------- */

export const profile = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "school.read",
    );
    const { school, organization } = context;

    return {
      organization: {
        id: organization._id,
        name: organization.name,
        status: organization.status,
      },
      school: {
        id: school._id,
        name: school.name,
        displayName: school.displayName ?? "",
        code: school.code ?? "",
        schoolType: school.schoolType ?? "",
        board: school.board ?? "",
        addressLine1: school.addressLine1 ?? "",
        addressLine2: school.addressLine2 ?? "",
        city: school.city ?? "",
        state: school.state ?? "",
        postalCode: school.postalCode ?? "",
        country: school.country ?? "",
        email: school.email ?? "",
        phone: school.phone ?? "",
        website: school.website ?? "",
        timezone: school.timezone ?? "",
        defaultLanguage: school.defaultLanguage ?? "",
        adminContactName: school.adminContactName ?? "",
        adminContactEmail: school.adminContactEmail ?? "",
        adminContactPhone: school.adminContactPhone ?? "",
        status: school.status,
        createdAt: school.createdAt,
        updatedAt: school.updatedAt,
      },
      profile: profileState(school),
      canEdit: context.permissions.has("school.update"),
      canManageStatus: false,
    };
  },
});

export const updateProfile = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    name: v.string(),
    displayName: v.string(),
    code: v.string(),
    schoolType: v.string(),
    board: v.string(),
    addressLine1: v.string(),
    addressLine2: v.string(),
    city: v.string(),
    state: v.string(),
    postalCode: v.string(),
    country: v.string(),
    email: v.string(),
    phone: v.string(),
    website: v.string(),
    timezone: v.string(),
    defaultLanguage: v.string(),
    adminContactName: v.string(),
    adminContactEmail: v.string(),
    adminContactPhone: v.string(),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "school.update",
    );
    assertTenantWritable(context.organization, context.school);
    const { school } = context;

    const errors: Record<string, string> = {};

    const name = (() => {
      try {
        return text(args.name, "Official school name", 2, 140);
      } catch (error) {
        errors.name =
          error && typeof error === "object" && "data" in error
            ? ((error as { data?: { message?: string } }).data?.message ??
              "Enter a valid school name.")
            : "Enter a valid school name.";
        return school.name;
      }
    })();

    let schoolCode: string | undefined;
    try {
      schoolCode = code(args.code, "School code", 24);
    } catch (error) {
      errors.code =
        (error as { data?: { message?: string } }).data?.message ??
        "Enter a valid school code.";
    }

    const displayName = optionalText(args.displayName, "Display name", 140);
    const schoolType = optionalText(args.schoolType, "School type", 60);
    const board = optionalText(args.board, "Board or curriculum", 80);
    const addressLine1 = optionalText(args.addressLine1, "Address line 1", 160);
    const addressLine2 = optionalText(args.addressLine2, "Address line 2", 160);
    const city = optionalText(args.city, "City", 80);
    const state = optionalText(args.state, "State", 80);
    const postalCode = optionalText(args.postalCode, "Postal code", 16);
    const country = optionalText(args.country, "Country", 80);

    let email: string | undefined;
    try {
      email = optionalEmail(args.email, "Official email");
    } catch (error) {
      errors.email =
        (error as { data?: { message?: string } }).data?.message ??
        "Enter a valid email address.";
    }

    let phone: string | undefined;
    try {
      phone = optionalPhone(args.phone, "Contact number");
    } catch (error) {
      errors.phone =
        (error as { data?: { message?: string } }).data?.message ??
        "Enter a valid phone number.";
    }

    let website: string | undefined;
    try {
      website = optionalWebsite(args.website, "Website");
    } catch (error) {
      errors.website =
        (error as { data?: { message?: string } }).data?.message ??
        "Enter a valid website URL.";
    }

    let zone: string;
    try {
      zone = timezone(args.timezone);
    } catch (error) {
      errors.timezone =
        (error as { data?: { message?: string } }).data?.message ??
        "Choose a valid time zone.";
      zone = school.timezone ?? "Asia/Kolkata";
    }

    let defaultLanguage: string;
    try {
      defaultLanguage = text(args.defaultLanguage, "Default language", 2, 40);
    } catch (error) {
      errors.defaultLanguage =
        (error as { data?: { message?: string } }).data?.message ??
        "Enter a default language.";
      defaultLanguage = school.defaultLanguage ?? "English";
    }

    const adminContactName = optionalText(
      args.adminContactName,
      "Administrative contact name",
      120,
    );
    let adminContactEmail: string | undefined;
    try {
      adminContactEmail = optionalEmail(
        args.adminContactEmail,
        "Administrative contact email",
      );
    } catch (error) {
      errors.adminContactEmail =
        (error as { data?: { message?: string } }).data?.message ??
        "Enter a valid email address.";
    }
    let adminContactPhone: string | undefined;
    try {
      adminContactPhone = optionalPhone(
        args.adminContactPhone,
        "Administrative contact phone",
      );
    } catch (error) {
      errors.adminContactPhone =
        (error as { data?: { message?: string } }).data?.message ??
        "Enter a valid phone number.";
    }

    if (schoolCode) {
      const siblings = await ctx.db
        .query("schools")
        .withIndex("by_organization", (q) =>
          q.eq("organizationId", school.organizationId),
        )
        .collect();
      const duplicate = siblings.find(
        (entry) =>
          entry._id !== school._id &&
          (entry.code ?? "").toUpperCase() === schoolCode,
      );
      if (duplicate) {
        errors.code = "That school code is already used in this organization.";
      }
    }

    if (Object.keys(errors).length > 0) {
      appFieldErrors(errors);
    }

    const next = {
      name,
      displayName,
      code: schoolCode,
      schoolType,
      board,
      addressLine1,
      addressLine2,
      city,
      state,
      postalCode,
      country,
      email,
      phone,
      website,
      timezone: zone,
      defaultLanguage,
      adminContactName,
      adminContactEmail,
      adminContactPhone,
    };

    const changed: string[] = [];
    for (const [key, value] of Object.entries(next)) {
      const current = (school as unknown as Record<string, unknown>)[key];
      if ((current ?? undefined) !== (value ?? undefined)) changed.push(key);
    }

    await ctx.db.patch(school._id, {
      ...next,
      updatedAt: Date.now(),
    });

    await auditSchool(ctx, context, {
      action: "school.profile.updated",
      resourceType: "school",
      resourceId: school._id,
      metadata: {
        changedFields: changed.join(",") || "none",
        changedCount: changed.length,
      },
    });

    return { ok: true, changed };
  },
});

/* -------------------------------------------------------------------------- */
/* Branches                                                                    */
/* -------------------------------------------------------------------------- */

function branchStatus(value: string): "active" | "suspended" | "archived" {
  if (!(BRANCH_STATUSES as readonly string[]).includes(value)) {
    throw appError("VALIDATION", "That branch status is not supported.");
  }
  return value as (typeof BRANCH_STATUSES)[number];
}

export const branches = query({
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
      "branch.read",
    );
    const { school } = context;

    const all = await ctx.db
      .query("branches")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();

    const search = (args.search ?? "").trim().toLowerCase();
    const status = args.status && args.status !== "all" ? args.status : null;

    const filtered = all
      .filter((branch) => {
        if (status && branch.status !== status) return false;
        if (!search) return true;
        return [branch.name, branch.code, branch.city, branch.state]
          .filter(Boolean)
          .some((value) => String(value).toLowerCase().includes(search));
      })
      .sort((a, b) => a.name.localeCompare(b.name));

    const page = paginate(filtered, args.page ?? 1, args.pageSize ?? 20);

    const items = [];
    for (const branch of page.items) {
      const branchClasses = await ctx.db
        .query("classes")
        .withIndex("by_branch", (q) => q.eq("branchId", branch._id))
        .collect();
      items.push({
        id: branch._id,
        name: branch.name,
        code: branch.code,
        status: branch.status,
        city: branch.city ?? null,
        state: branch.state ?? null,
        country: branch.country ?? null,
        phone: branch.phone ?? null,
        email: branch.email ?? null,
        classCount: branchClasses.length,
        createdAt: branch.createdAt,
        updatedAt: branch.updatedAt,
      });
    }

    return {
      ...page,
      items,
      counts: {
        all: all.length,
        active: all.filter((branch) => branch.status === "active").length,
        suspended: all.filter((branch) => branch.status === "suspended").length,
        archived: all.filter((branch) => branch.status === "archived").length,
      },
      canCreate: context.permissions.has("branch.create"),
      canEdit: context.permissions.has("branch.update"),
      canManageStatus: context.permissions.has("branch.update"),
    };
  },
});

export const branch = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    branchId: v.id("branches"),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "branch.read",
    );

    const record = await ctx.db.get(args.branchId);
    if (
      !record ||
      record.schoolId !== context.school._id ||
      record.organizationId !== context.school.organizationId
    ) {
      throw appError("NOT_FOUND", "That branch is not available.");
    }

    const classes = await ctx.db
      .query("classes")
      .withIndex("by_branch", (q) => q.eq("branchId", record._id))
      .collect();
    const years = await ctx.db
      .query("academicYears")
      .withIndex("by_school", (q) => q.eq("schoolId", context.school._id))
      .collect();
    const yearNames = new Map(years.map((year) => [year._id, year.name]));

    return {
      branch: {
        id: record._id,
        name: record.name,
        code: record.code,
        status: record.status,
        addressLine1: record.addressLine1 ?? "",
        city: record.city ?? "",
        state: record.state ?? "",
        postalCode: record.postalCode ?? "",
        country: record.country ?? "",
        phone: record.phone ?? "",
        email: record.email ?? "",
        createdAt: record.createdAt,
        updatedAt: record.updatedAt,
      },
      classes: classes
        .map((entry) => ({
          id: entry._id,
          name: entry.name,
          code: entry.code,
          status: entry.status,
          yearName: yearNames.get(entry.academicYearId) ?? "Unknown year",
        }))
        .sort((a, b) => a.name.localeCompare(b.name)),
      canEdit: context.permissions.has("branch.update"),
      canCreate: context.permissions.has("branch.create"),
    };
  },
});

export const createBranch = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    name: v.string(),
    code: v.string(),
    addressLine1: v.string(),
    city: v.string(),
    state: v.string(),
    postalCode: v.string(),
    country: v.string(),
    phone: v.string(),
    email: v.string(),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "branch.create",
    );
    assertTenantWritable(context.organization, context.school);
    // Subscription usage limit: active branches counted from live records.
    await requireUsageCapacity(ctx, args.organizationId, "branches");

    const errors: Record<string, string> = {};
    let name: string;
    try {
      name = text(args.name, "Branch name", 2, 120);
    } catch {
      errors.name = "Enter a branch name between 2 and 120 characters.";
      name = "";
    }
    let branchCode: string;
    try {
      branchCode = code(args.code, "Branch code", 24);
    } catch {
      errors.code = "Use letters, numbers, hyphens or underscores (max 24).";
      branchCode = "";
    }
    let email: string | undefined;
    try {
      email = optionalEmail(args.email, "Branch email");
    } catch {
      errors.email = "Enter a valid email address.";
    }
    let phone: string | undefined;
    try {
      phone = optionalPhone(args.phone, "Branch phone");
    } catch {
      errors.phone = "Enter a valid phone number.";
    }
    if (Object.keys(errors).length > 0 || !name || !branchCode) {
      appFieldErrors(
        Object.keys(errors).length > 0
          ? errors
          : { name: "Enter a branch name.", code: "Enter a branch code." },
      );
    }

    const siblings = await ctx.db
      .query("branches")
      .withIndex("by_school", (q) => q.eq("schoolId", context.school._id))
      .collect();
    if (siblings.some((entry) => entry.code.toUpperCase() === branchCode)) {
      appFieldErrors({ code: "That branch code is already in use." });
    }

    const now = Date.now();
    const branchId = await ctx.db.insert("branches", {
      organizationId: context.school.organizationId,
      schoolId: context.school._id,
      name,
      code: branchCode,
      status: "active",
      addressLine1: optionalText(args.addressLine1, "Address", 160),
      city: optionalText(args.city, "City", 80),
      state: optionalText(args.state, "State", 80),
      postalCode: optionalText(args.postalCode, "Postal code", 16),
      country: optionalText(args.country, "Country", 80),
      phone,
      email,
      createdAt: now,
      updatedAt: now,
    });

    await auditSchool(ctx, context, {
      action: "branch.created",
      resourceType: "branch",
      resourceId: branchId,
      branchId,
      metadata: { name, code: branchCode },
    });

    return { branchId };
  },
});

export const updateBranch = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    branchId: v.id("branches"),
    name: v.string(),
    code: v.string(),
    addressLine1: v.string(),
    city: v.string(),
    state: v.string(),
    postalCode: v.string(),
    country: v.string(),
    phone: v.string(),
    email: v.string(),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "branch.update",
    );
    assertTenantWritable(context.organization, context.school);

    const record = await ctx.db.get(args.branchId);
    if (
      !record ||
      record.schoolId !== context.school._id ||
      record.organizationId !== context.school.organizationId
    ) {
      throw appError("NOT_FOUND", "That branch is not available.");
    }

    const errors: Record<string, string> = {};
    let name = record.name;
    try {
      name = text(args.name, "Branch name", 2, 120);
    } catch {
      errors.name = "Enter a branch name between 2 and 120 characters.";
    }
    let branchCode = record.code;
    try {
      branchCode = code(args.code, "Branch code", 24);
    } catch {
      errors.code = "Use letters, numbers, hyphens or underscores (max 24).";
    }
    let email: string | undefined;
    try {
      email = optionalEmail(args.email, "Branch email");
    } catch {
      errors.email = "Enter a valid email address.";
    }
    let phone: string | undefined;
    try {
      phone = optionalPhone(args.phone, "Branch phone");
    } catch {
      errors.phone = "Enter a valid phone number.";
    }

    if (Object.keys(errors).length > 0) appFieldErrors(errors);

    const siblings = await ctx.db
      .query("branches")
      .withIndex("by_school", (q) => q.eq("schoolId", context.school._id))
      .collect();
    if (
      siblings.some(
        (entry) =>
          entry._id !== record._id &&
          entry.code.toUpperCase() === branchCode,
      )
    ) {
      appFieldErrors({ code: "That branch code is already in use." });
    }

    const next = {
      name,
      code: branchCode,
      addressLine1: optionalText(args.addressLine1, "Address", 160),
      city: optionalText(args.city, "City", 80),
      state: optionalText(args.state, "State", 80),
      postalCode: optionalText(args.postalCode, "Postal code", 16),
      country: optionalText(args.country, "Country", 80),
      phone,
      email,
    };
    const changed: string[] = [];
    for (const [key, value] of Object.entries(next)) {
      const current = (record as unknown as Record<string, unknown>)[key];
      if ((current ?? undefined) !== (value ?? undefined)) changed.push(key);
    }

    await ctx.db.patch(record._id, { ...next, updatedAt: Date.now() });

    await auditSchool(ctx, context, {
      action: "branch.updated",
      resourceType: "branch",
      resourceId: record._id,
      branchId: record._id,
      metadata: { changedFields: changed.join(",") || "none" },
    });

    return { ok: true, changed };
  },
});

export const setBranchStatus = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    branchId: v.id("branches"),
    status: v.string(),
    reason: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "branch.update",
    );
    assertTenantWritable(context.organization, context.school);

    const record = await ctx.db.get(args.branchId);
    if (
      !record ||
      record.schoolId !== context.school._id ||
      record.organizationId !== context.school.organizationId
    ) {
      throw appError("NOT_FOUND", "That branch is not available.");
    }

    const status = branchStatus(args.status);
    if (record.status === status) {
      return { ok: true };
    }
    if (status === "active" && record.status === "archived") {
      throw appError(
        "VALIDATION",
        "An archived branch cannot be reactivated. Create a new branch instead.",
      );
    }

    await ctx.db.patch(record._id, { status, updatedAt: Date.now() });

    const reason = optionalText(args.reason, "Reason", 200);
    await auditSchool(ctx, context, {
      action:
        status === "active"
          ? "branch.reactivated"
          : status === "suspended"
            ? "branch.suspended"
            : "branch.archived",
      resourceType: "branch",
      resourceId: record._id,
      branchId: record._id,
      metadata: reason ? { reason } : undefined,
    });

    return { ok: true };
  },
});

/* -------------------------------------------------------------------------- */
/* Staff                                                                       */
/* -------------------------------------------------------------------------- */

function rankOf(roleKeys: readonly string[]): number {
  let rank = 0;
  for (const key of roleKeys) {
    if (isRoleKey(key)) rank = Math.max(rank, ROLE_DEFINITIONS[key].rank);
  }
  return rank;
}

export const staff = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    search: v.optional(v.string()),
    status: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "membership.read",
    );
    const { school, access } = context;

    const memberships = await ctx.db
      .query("memberships")
      .withIndex("by_organization_status", (q) =>
        q.eq("organizationId", school.organizationId),
      )
      .collect();

    const scoped = memberships.filter((membership) =>
      schoolMatchesMembership(membership, school),
    );

    const actorRank = rankOf(access.roleKeys);
    const search = (args.search ?? "").trim().toLowerCase();
    const statusFilter =
      args.status && args.status !== "all" ? args.status : null;

    const branchCache = new Map<string, string>();
    async function branchName(id: Id<"branches">) {
      const cached = branchCache.get(id);
      if (cached) return cached;
      const record = await ctx.db.get(id);
      branchCache.set(id, record?.name ?? "");
      return record?.name ?? "";
    }

    const rows = [];
    for (const membership of scoped) {
      const user = await ctx.db.get(membership.userId);
      if (!user) continue;
      if (statusFilter && membership.status !== statusFilter) continue;
      const grants = await ctx.db
        .query("membershipRoles")
        .withIndex("by_membership", (q) =>
          q.eq("membershipId", membership._id),
        )
        .collect();
      const roleKeys = grants.map((grant) => grant.roleKey);
      const name = user.name ?? "Unnamed member";
      const email = user.email ?? "";
      if (
        search &&
        !`${name} ${email} ${roleKeys.map(roleLabel).join(" ")}`
          .toLowerCase()
          .includes(search)
      ) {
        continue;
      }
      rows.push({
        membershipId: membership._id,
        userId: user._id,
        name,
        email,
        accountStatus: user.status ?? "active",
        membershipStatus: membership.status,
        scope: membership.scope,
        schoolId: membership.schoolId ?? null,
        branchId: membership.branchId ?? null,
        branchName: membership.branchId
          ? await branchName(membership.branchId)
          : null,
        jobTitle: membership.jobTitle ?? null,
        roleKeys,
        roleLabels: roleKeys.map(roleLabel),
        rank: rankOf(roleKeys),
        isSelf: membership.userId === access.userId,
        canManage:
          access.roleKeys.length > 0 &&
          actorRank > rankOf(roleKeys) &&
          membership.userId !== access.userId,
        createdAt: membership.createdAt,
      });
    }

    rows.sort((a, b) => {
      if (a.isSelf && !b.isSelf) return -1;
      if (b.isSelf && !a.isSelf) return 1;
      return a.name.localeCompare(b.name);
    });

    const canInvite = context.permissions.has("user.invite");
    const now = Date.now();
    let invitations: {
      id: Id<"invitations">;
      email: string;
      status: string;
      expired: boolean;
      roleKeys: string[];
      roleLabels: string[];
      createdAt: number;
      expiresAt: number;
    }[] = [];

    if (canInvite) {
      const all = await ctx.db
        .query("invitations")
        .withIndex("by_organization", (q) =>
          q.eq("organizationId", school.organizationId),
        )
        .collect();
      invitations = all
        .filter(
          (invitation) =>
            invitation.schoolId === school._id &&
            invitation.status !== "revoked",
        )
        .sort((a, b) => b.createdAt - a.createdAt)
        .slice(0, 30)
        .map((invitation) => ({
          id: invitation._id,
          email: invitation.email,
          status: invitation.status,
          expired: invitation.expiresAt <= now,
          roleKeys: invitation.roleKeys,
          roleLabels: invitation.roleKeys.map(roleLabel),
          createdAt: invitation.createdAt,
          expiresAt: invitation.expiresAt,
        }));
    }

    return {
      members: rows,
      invitations,
      canInvite,
      canAssignRoles: context.permissions.has("membership.assign_role"),
      canSuspend: context.permissions.has("membership.suspend"),
      schoolRoles: roleOptionsFor(access, "school"),
      organizationRoles: roleOptionsFor(access, "organization"),
      actorRank,
    };
  },
});

/* -------------------------------------------------------------------------- */
/* Settings                                                                    */
/* -------------------------------------------------------------------------- */

const SETTINGS_DEFAULTS = {
  defaultLocale: "en-IN",
  timezone: "Asia/Kolkata",
  termStructure: "terms" as const,
  gradeNaming: "Grade",
  sectionNaming: "Section",
  communicationLanguage: "English",
  notifyInvitations: true,
  notifyCalendar: false,
};

export const settings = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "settings.read",
    );
    const { school, organization } = context;

    const record = await ctx.db
      .query("schoolSettings")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .unique();

    const memberships = await ctx.db
      .query("memberships")
      .withIndex("by_organization_status", (q) =>
        q.eq("organizationId", school.organizationId),
      )
      .collect();
    const scoped = memberships.filter((membership) =>
      schoolMatchesMembership(membership, school),
    );
    const invitations = await ctx.db
      .query("invitations")
      .withIndex("by_organization", (q) =>
        q.eq("organizationId", school.organizationId),
      )
      .collect();
    const years = await ctx.db
      .query("academicYears")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const activeYear = years.find((year) => year.isActive) ?? null;
    const now = Date.now();

    const roleCounts = new Map<string, number>();
    for (const membership of scoped) {
      if (membership.status !== "active") continue;
      const grants = await ctx.db
        .query("membershipRoles")
        .withIndex("by_membership", (q) =>
          q.eq("membershipId", membership._id),
        )
        .collect();
      for (const grant of grants) {
        roleCounts.set(grant.roleKey, (roleCounts.get(grant.roleKey) ?? 0) + 1);
      }
    }

    return {
      school: {
        id: school._id,
        name: school.name,
        code: school.code ?? "",
        timezone: school.timezone ?? "",
        defaultLanguage: school.defaultLanguage ?? "",
      },
      organization: { id: organization._id, name: organization.name },
      activeYear: activeYear
        ? { id: activeYear._id, name: activeYear.name, startDate: activeYear.startDate, endDate: activeYear.endDate }
        : null,
      configured: Boolean(record),
      settings: record
        ? {
            defaultLocale: record.defaultLocale,
            timezone: record.timezone,
            termStructure: record.termStructure,
            gradeNaming: record.gradeNaming,
            sectionNaming: record.sectionNaming,
            subjectNotes: record.subjectNotes ?? "",
            communicationLanguage: record.communicationLanguage,
            notifyInvitations: record.notifyInvitations,
            notifyCalendar: record.notifyCalendar,
            updatedAt: record.updatedAt,
          }
        : {
            defaultLocale: SETTINGS_DEFAULTS.defaultLocale,
            timezone: school.timezone ?? SETTINGS_DEFAULTS.timezone,
            termStructure: SETTINGS_DEFAULTS.termStructure,
            gradeNaming: SETTINGS_DEFAULTS.gradeNaming,
            sectionNaming: SETTINGS_DEFAULTS.sectionNaming,
            subjectNotes: "",
            communicationLanguage: SETTINGS_DEFAULTS.communicationLanguage,
            notifyInvitations: SETTINGS_DEFAULTS.notifyInvitations,
            notifyCalendar: SETTINGS_DEFAULTS.notifyCalendar,
            updatedAt: null as number | null,
          },
      summary: {
        activeMembers: scoped.filter((entry) => entry.status === "active")
          .length,
        pendingInvitations: invitations.filter(
          (invitation) =>
            invitation.schoolId === school._id &&
            invitation.status === "pending" &&
            invitation.expiresAt > now,
        ).length,
        roleCounts: Array.from(roleCounts.entries())
          .map(([key, count]) => ({
            key,
            label: roleLabel(key),
            count,
          }))
          .sort((a, b) => a.label.localeCompare(b.label)),
        permissions: Array.from(context.permissions).sort(),
      },
      canManage: context.permissions.has("settings.manage"),
    };
  },
});

export const updateSettings = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    defaultLocale: v.string(),
    timezone: v.string(),
    termStructure: v.string(),
    gradeNaming: v.string(),
    sectionNaming: v.string(),
    subjectNotes: v.string(),
    communicationLanguage: v.string(),
    notifyInvitations: v.boolean(),
    notifyCalendar: v.boolean(),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "settings.manage",
    );
    assertTenantWritable(context.organization, context.school);

    const errors: Record<string, string> = {};
    let defaultLocale = "";
    try {
      defaultLocale = text(args.defaultLocale, "Default locale", 2, 20);
      if (!/^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8})?$/.test(defaultLocale)) {
        throw appError("VALIDATION", "Use a locale such as en-IN or en.");
      }
    } catch (error) {
      errors.defaultLocale =
        (error as { data?: { message?: string } }).data?.message ??
        "Enter a valid locale.";
    }
    let zone = "";
    try {
      zone = timezone(args.timezone);
    } catch (error) {
      errors.timezone =
        (error as { data?: { message?: string } }).data?.message ??
        "Choose a valid time zone.";
    }
    let termStructure: (typeof TERM_STRUCTURES)[number] = "terms";
    try {
      if (!(TERM_STRUCTURES as readonly string[]).includes(args.termStructure)) {
        throw appError("VALIDATION", "Choose a supported term structure.");
      }
      termStructure = args.termStructure as (typeof TERM_STRUCTURES)[number];
    } catch (error) {
      errors.termStructure =
        (error as { data?: { message?: string } }).data?.message ??
        "Choose a supported term structure.";
    }
    let gradeNaming = "";
    try {
      gradeNaming = text(args.gradeNaming, "Grade naming", 2, 40);
    } catch (error) {
      errors.gradeNaming =
        (error as { data?: { message?: string } }).data?.message ??
        "Enter a grade label.";
    }
    let sectionNaming = "";
    try {
      sectionNaming = text(args.sectionNaming, "Section naming", 2, 40);
    } catch (error) {
      errors.sectionNaming =
        (error as { data?: { message?: string } }).data?.message ??
        "Enter a section label.";
    }
    let communicationLanguage = "";
    try {
      communicationLanguage = text(
        args.communicationLanguage,
        "Communication language",
        2,
        40,
      );
    } catch (error) {
      errors.communicationLanguage =
        (error as { data?: { message?: string } }).data?.message ??
        "Enter a communication language.";
    }
    const subjectNotes = optionalText(args.subjectNotes, "Subject notes", 600);

    if (Object.keys(errors).length > 0) appFieldErrors(errors);

    const existing = await ctx.db
      .query("schoolSettings")
      .withIndex("by_school", (q) => q.eq("schoolId", context.school._id))
      .unique();

    const now = Date.now();
    const next = {
      defaultLocale,
      timezone: zone,
      termStructure,
      gradeNaming,
      sectionNaming,
      subjectNotes,
      communicationLanguage,
      notifyInvitations: args.notifyInvitations,
      notifyCalendar: args.notifyCalendar,
      updatedByUserId: context.access.userId,
      updatedAt: now,
    };

    const changed: string[] = [];
    if (existing) {
      for (const [key, value] of Object.entries(next)) {
        const current = (existing as unknown as Record<string, unknown>)[key];
        if ((current ?? undefined) !== (value ?? undefined)) changed.push(key);
      }
      await ctx.db.patch(existing._id, next);
    } else {
      await ctx.db.insert("schoolSettings", {
        organizationId: context.school.organizationId,
        schoolId: context.school._id,
        createdAt: now,
        ...next,
      });
      changed.push("created");
    }

    await auditSchool(ctx, context, {
      action: "school.settings.updated",
      resourceType: "schoolSettings",
      resourceId: existing?._id,
      metadata: { changedFields: changed.join(",") || "none" },
    });

    return { ok: true, changed };
  },
});

/* -------------------------------------------------------------------------- */
/* School-scoped audit activity                                                */
/* -------------------------------------------------------------------------- */

export const auditLogs = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    search: v.optional(v.string()),
    outcome: v.optional(v.string()),
    category: v.optional(v.string()),
    from: v.optional(v.number()),
    to: v.optional(v.number()),
    page: v.optional(v.number()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "audit.read",
    );
    const { school } = context;

    const rows = await ctx.db
      .query("auditLogs")
      .withIndex("by_organization_created", (q) =>
        q.eq("organizationId", school.organizationId),
      )
      .order("desc")
      .take(400);

    const scoped = rows.filter((row) => row.schoolId === school._id);

    const categories = Array.from(
      new Set(scoped.map((row) => row.action.split(".")[0])),
    ).sort();

    const search = (args.search ?? "").trim().toLowerCase();
    const outcome = args.outcome && args.outcome !== "all" ? args.outcome : null;
    const category =
      args.category && args.category !== "all" ? args.category : null;

    const filtered = scoped.filter((row) => {
      if (outcome && row.outcome !== outcome) return false;
      if (category && row.action.split(".")[0] !== category) return false;
      if (args.from !== undefined && row.createdAt < args.from) return false;
      if (args.to !== undefined && row.createdAt > args.to) return false;
      if (!search) return true;
      return [
        row.action,
        row.resourceType,
        row.resourceId ?? "",
        row.actorEmail ?? "",
      ]
        .join(" ")
        .toLowerCase()
        .includes(search);
    });

    const page = paginate(filtered, args.page ?? 1, args.limit ?? 25);

    const items = [];
    const actorCache = new Map<string, string | null>();
    for (const row of page.items) {
      let actorName: string | null = null;
      if (row.actorUserId) {
        const key = row.actorUserId;
        if (actorCache.has(key)) {
          actorName = actorCache.get(key) ?? null;
        } else {
          const actor = await ctx.db.get(row.actorUserId);
          actorName = actor?.name ?? null;
          actorCache.set(key, actorName);
        }
      }
      items.push({
        id: row._id,
        action: row.action,
        outcome: row.outcome,
        resourceType: row.resourceType,
        resourceId: row.resourceId ?? null,
        actorName,
        actorEmail: row.actorEmail ?? null,
        metadata: row.metadata ?? null,
        createdAt: row.createdAt,
      });
    }

    return { ...page, items, categories, truncated: rows.length >= 400 };
  },
});

/**
 * Guarded helper for pages that need to know a permission set without loading
 * a full page payload. The server still checks every actual operation.
 */
export const accessSummary = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "school.read",
    );
    return {
      permissions: Array.from(permissionsOf(context.access)).sort(),
      roleKeys: context.access.roleKeys,
      roleLabels: context.access.roleKeys.map(roleLabel),
    };
  },
});
