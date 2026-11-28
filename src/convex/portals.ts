/**
 * Phase 10 — Faculty, parent and student workspaces.
 *
 * Two responsibilities live here:
 *
 * 1. Account linking. A `portalLinks` row connects one authenticated user to
 *    exactly one student record (optionally through a specific guardian record)
 *    inside one school. Links are created by accepting a time-limited,
 *    single-use invitation issued by an authorized administrator.
 *
 * 2. Workspace reads. Every parent/student query verifies BOTH the required
 *    portal permission for the exact school scope AND an active link to the
 *    exact student being requested — a forged student id in the URL can never
 *    reach another family's data. Faculty queries scope class and student data
 *    to the teacher's real assignments (`sections.classTeacherMembershipId`
 *    and `facultyAssignments`).
 *
 * Parents and students only ever see published examination results and
 * published report cards, and fee data is read-only.
 */

import { v } from "convex/values";
import { Doc, Id } from "./_generated/dataModel";
import {
  MutationCtx,
  QueryCtx,
  internalMutation,
  mutation,
  query,
} from "./_generated/server";
import { loadAccess } from "./lib/authz";
import { writeAudit } from "./lib/audit";
import { appError } from "./lib/errors";
import { consumeRateLimit } from "./lib/rateLimit";
import { ensureRbacSeeded } from "./lib/rbacSeed";
import { SchoolContext, auditSchool, schoolContext } from "./lib/school";
import {
  INVITATION_TTL_MS,
  assertValidEmail,
  generateToken,
  hashToken,
  maskEmail,
  normalizeEmail,
} from "./lib/tokens";
import { roleLabel } from "./rbac";

type DbCtx = QueryCtx | MutationCtx;

/** Parents and students only see results of published or completed exams. */
const PUBLISHED_EXAM_STATUSES = new Set(["published", "completed"]);

const LINK_INVITE_RATE_LIMIT = 50;

/* -------------------------------------------------------------------------- */
/* Shared helpers                                                             */
/* -------------------------------------------------------------------------- */

async function requireStudentInSchool(
  ctx: DbCtx,
  school: Doc<"schools">,
  studentId: Id<"students">,
): Promise<Doc<"students">> {
  const student = await ctx.db.get(studentId);
  if (!student || student.schoolId !== school._id) {
    throw appError("NOT_FOUND", "That student is not available at this school.");
  }
  return student;
}

async function activeYearOf(
  ctx: DbCtx,
  schoolId: Id<"schools">,
): Promise<Doc<"academicYears"> | null> {
  const years = await ctx.db
    .query("academicYears")
    .withIndex("by_school", (q) => q.eq("schoolId", schoolId))
    .collect();
  return (
    years.find((year) => year.isActive) ??
    [...years].sort((a, b) => b.startDate - a.startDate)[0] ??
    null
  );
}

async function currentEnrollmentOf(
  ctx: DbCtx,
  school: Doc<"schools">,
  studentId: Id<"students">,
): Promise<Doc<"enrollments"> | null> {
  const rows = await ctx.db
    .query("enrollments")
    .withIndex("by_student", (q) => q.eq("studentId", studentId))
    .collect();
  const scoped = rows.filter(
    (row) => row.schoolId === school._id && row.status === "active",
  );
  if (scoped.length === 0) return null;
  const year = await activeYearOf(ctx, school._id);
  const inYear = year
    ? scoped.find((row) => row.academicYearId === year._id)
    : null;
  return inYear ?? [...scoped].sort((a, b) => b.enrollmentDate - a.enrollmentDate)[0];
}

interface EnrollmentView {
  enrollmentId: Id<"enrollments">;
  academicYearId: Id<"academicYears">;
  academicYearName: string;
  classId: Id<"classes">;
  className: string;
  sectionId: Id<"sections">;
  sectionName: string;
  enrollmentDate: number;
  status: string;
}

async function enrollmentView(
  ctx: DbCtx,
  school: Doc<"schools">,
  studentId: Id<"students">,
): Promise<EnrollmentView | null> {
  const enrollment = await currentEnrollmentOf(ctx, school, studentId);
  if (!enrollment) return null;
  const cls = await ctx.db.get(enrollment.classId);
  const section = await ctx.db.get(enrollment.sectionId);
  const year = await ctx.db.get(enrollment.academicYearId);
  return {
    enrollmentId: enrollment._id,
    academicYearId: enrollment.academicYearId,
    academicYearName: year?.name ?? "Unknown year",
    classId: enrollment.classId,
    className: cls?.name ?? "Unknown class",
    sectionId: enrollment.sectionId,
    sectionName: section?.name ?? "—",
    enrollmentDate: enrollment.enrollmentDate,
    status: enrollment.status,
  };
}

/**
 * The school-scoped membership for the signed-in user in this school, used for
 * faculty assignment lookups. Falls back to any matched membership so an
 * organization-wide administrator opening the faculty pages still resolves.
 */
function membershipIdFor(
  context: SchoolContext,
  schoolId: Id<"schools">,
): Id<"memberships"> {
  const matched = context.access.matched;
  const exact = matched.find((entry) => entry.membership.schoolId === schoolId);
  return (exact ?? matched[0]).membership._id;
}

async function activeLinksOf(
  ctx: DbCtx,
  userId: Id<"users">,
  schoolId: Id<"schools">,
  kind: "guardian" | "student",
): Promise<Doc<"portalLinks">[]> {
  const links = await ctx.db
    .query("portalLinks")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .collect();
  return links.filter(
    (link) => link.status === "active" && link.schoolId === schoolId && link.kind === kind,
  );
}

/** Verifies an active link to the exact student before any child-scoped read. */
async function requirePortalLink(
  ctx: DbCtx,
  userId: Id<"users">,
  schoolId: Id<"schools">,
  kind: "guardian" | "student",
  studentId: Id<"students">,
): Promise<Doc<"portalLinks">> {
  const links = await activeLinksOf(ctx, userId, schoolId, kind);
  const link = links.find((entry) => entry.studentId === studentId);
  if (!link) {
    throw appError(
      "NOT_FOUND",
      "That student is not linked to your account. Contact your school administrator.",
    );
  }
  return link;
}

interface FeeTotals {
  currency: string;
  invoicedMinor: number;
  paidMinor: number;
  outstandingMinor: number;
  overdueMinor: number;
  overdueCount: number;
  invoices: {
    _id: Id<"invoices">;
    number: string;
    status: string;
    totalMinor: number;
    paidMinor: number;
    dueDate: number;
    createdAt: number;
  }[];
}

/** Server-calculated, read-only fee figures for one student. */
async function feeTotalsOf(
  ctx: DbCtx,
  school: Doc<"schools">,
  studentId: Id<"students">,
): Promise<FeeTotals> {
  const invoices = await ctx.db
    .query("invoices")
    .withIndex("by_student", (q) => q.eq("studentId", studentId))
    .collect();
  const scoped = invoices.filter(
    (row) =>
      row.schoolId === school._id &&
      row.status !== "draft" &&
      row.status !== "cancelled",
  );
  const now = Date.now();
  const overdue = scoped.filter(
    (row) => row.dueDate < now && row.totalMinor - row.paidMinor > 0,
  );
  const settings = await ctx.db
    .query("financeSettings")
    .withIndex("by_school", (q) => q.eq("schoolId", school._id))
    .unique();
  const invoicedMinor = scoped.reduce((sum, row) => sum + row.totalMinor, 0);
  const paidMinor = scoped.reduce((sum, row) => sum + row.paidMinor, 0);
  return {
    currency: settings?.currency ?? "INR",
    invoicedMinor,
    paidMinor,
    outstandingMinor: invoicedMinor - paidMinor,
    overdueMinor: overdue.reduce(
      (sum, row) => sum + (row.totalMinor - row.paidMinor),
      0,
    ),
    overdueCount: overdue.length,
    invoices: scoped.map((row) => ({
      _id: row._id,
      number: row.number,
      status: row.status,
      totalMinor: row.totalMinor,
      paidMinor: row.paidMinor,
      dueDate: row.dueDate,
      createdAt: row.createdAt,
    })),
  };
}

interface ChildSummary {
  linkId: Id<"portalLinks">;
  studentId: Id<"students">;
  studentName: string;
  admissionNumber: string;
  relationship: string | null;
  enrollment: EnrollmentView | null;
  latestResult: {
    examName: string;
    examCode: string;
    percentage: number;
    grade: string;
    resultStatus: string;
    computedAt: number;
  } | null;
  publishedResultCount: number;
  reportCardCount: number;
  fees: FeeTotals | null;
}

async function childSummaryOf(
  ctx: DbCtx,
  school: Doc<"schools">,
  link: Doc<"portalLinks">,
  includeFees: boolean,
): Promise<ChildSummary> {
  const student = await ctx.db.get(link.studentId);
  if (!student) {
    throw appError("NOT_FOUND", "That student record is no longer available.");
  }

  const results = await ctx.db
    .query("examResults")
    .withIndex("by_student", (q) => q.eq("studentId", student._id))
    .collect();
  const publishedResults: {
    row: Doc<"examResults">;
    exam: Doc<"exams">;
  }[] = [];
  for (const row of results) {
    if (row.schoolId !== school._id) continue;
    const exam = await ctx.db.get(row.examId);
    if (!exam || !PUBLISHED_EXAM_STATUSES.has(exam.status)) continue;
    publishedResults.push({ row, exam });
  }
  publishedResults.sort((a, b) => b.row.computedAt - a.row.computedAt);

  const reportCards = await ctx.db
    .query("reportCards")
    .withIndex("by_student", (q) => q.eq("studentId", student._id))
    .collect();
  const publishedCards = reportCards.filter(
    (row) =>
      row.schoolId === school._id &&
      Boolean(row.publishedAt) &&
      publishedResults.some((entry) => entry.exam._id === row.examId),
  );

  let relationship: string | null = null;
  if (link.kind === "guardian" && link.guardianId) {
    const guardian = await ctx.db.get(link.guardianId);
    relationship = guardian?.relationship ?? null;
  }

  const latest = publishedResults[0];
  return {
    linkId: link._id,
    studentId: student._id,
    studentName: `${student.firstName} ${student.lastName}`,
    admissionNumber: student.admissionNumber,
    relationship,
    enrollment: await enrollmentView(ctx, school, student._id),
    latestResult: latest
      ? {
          examName: latest.exam.name,
          examCode: latest.exam.code,
          percentage: latest.row.percentage,
          grade: latest.row.grade,
          resultStatus: latest.row.resultStatus,
          computedAt: latest.row.computedAt,
        }
      : null,
    publishedResultCount: publishedResults.length,
    reportCardCount: publishedCards.length,
    fees: includeFees ? await feeTotalsOf(ctx, school, student._id) : null,
  };
}

/* -------------------------------------------------------------------------- */
/* Account linking — administration                                           */
/* -------------------------------------------------------------------------- */

export const linkInvitations = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
  },
  handler: async (ctx, args) => {
    await schoolContext(ctx, args.organizationId, args.schoolId, "portal.link.manage");

    const invitations = await ctx.db
      .query("portalLinkInvitations")
      .withIndex("by_school", (q) => q.eq("schoolId", args.schoolId))
      .collect();
    const now = Date.now();
    const rows = [];
    for (const invitation of invitations) {
      const student = await ctx.db.get(invitation.studentId);
      rows.push({
        id: invitation._id,
        kind: invitation.kind,
        email: invitation.email,
        emailMasked: maskEmail(invitation.email),
        studentId: invitation.studentId,
        studentName: student
          ? `${student.firstName} ${student.lastName}`
          : "Unknown student",
        status: invitation.status,
        expired: invitation.expiresAt <= now,
        createdAt: invitation.createdAt,
        expiresAt: invitation.expiresAt,
      });
    }
    rows.sort((a, b) => b.createdAt - a.createdAt);

    const links = await ctx.db
      .query("portalLinks")
      .withIndex("by_school", (q) => q.eq("schoolId", args.schoolId))
      .collect();
    const linkRows = [];
    for (const link of links) {
      const student = await ctx.db.get(link.studentId);
      const user = await ctx.db.get(link.userId);
      linkRows.push({
        id: link._id,
        kind: link.kind,
        userId: link.userId,
        userEmail: user?.email ?? "Unknown account",
        studentId: link.studentId,
        studentName: student
          ? `${student.firstName} ${student.lastName}`
          : "Unknown student",
        status: link.status,
        linkedAt: link.linkedAt,
        revokedAt: link.revokedAt ?? null,
      });
    }
    linkRows.sort((a, b) => b.linkedAt - a.linkedAt);

    return { invitations: rows.slice(0, 100), links: linkRows.slice(0, 200) };
  },
});

/** Authorized preparation step; returns the raw token to the delivery action. */
export const prepareLinkInvitation = internalMutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    kind: v.union(v.literal("guardian"), v.literal("student")),
    studentId: v.id("students"),
    guardianId: v.optional(v.id("studentGuardians")),
    email: v.string(),
  },
  handler: async (ctx, args) => {
    const email = assertValidEmail(args.email);
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "portal.link.manage",
    );
    const school = context.school;
    const student = await requireStudentInSchool(ctx, school, args.studentId);
    if (student.status === "archived") {
      throw appError("VALIDATION", "Archived students cannot receive portal links.");
    }

    const roleKey = args.kind === "guardian" ? "parent" : "student";

    if (args.kind === "guardian") {
      if (!args.guardianId) {
        throw appError("VALIDATION", "Choose the guardian record for this link.");
      }
      const guardian = await ctx.db.get(args.guardianId);
      if (!guardian || guardian.studentId !== student._id) {
        throw appError(
          "VALIDATION",
          "That guardian record does not belong to this student.",
        );
      }
      if (guardian.email && normalizeEmail(guardian.email) !== email) {
        throw appError(
          "VALIDATION",
          `This guardian's record lists ${maskEmail(guardian.email)}. Use that address, or update the guardian record first.`,
        );
      }
    } else if (student.email && normalizeEmail(student.email) !== email) {
      throw appError(
        "VALIDATION",
        `This student's record lists ${maskEmail(student.email)}. Use that address, or update the student record first.`,
      );
    }

    // An account that already holds an active link for this student+kind would
    // be duplicated by another invitation.
    const existingUser = await ctx.db
      .query("users")
      .withIndex("by_email", (q) => q.eq("email", email))
      .unique();
    if (existingUser) {
      const links = await ctx.db
        .query("portalLinks")
        .withIndex("by_user", (q) => q.eq("userId", existingUser._id))
        .collect();
      const active = links.find(
        (link) =>
          link.status === "active" &&
          link.schoolId === school._id &&
          link.kind === args.kind &&
          link.studentId === student._id,
      );
      if (active) {
        throw appError(
          "CONFLICT",
          "That account is already linked to this student. Revoke the existing link first.",
        );
      }
    }

    // Re-inviting replaces any pending invitation for the same target.
    const previous = await ctx.db
      .query("portalLinkInvitations")
      .withIndex("by_email", (q) => q.eq("email", email))
      .collect();
    for (const invitation of previous) {
      if (
        invitation.status === "pending" &&
        invitation.schoolId === school._id &&
        invitation.kind === args.kind &&
        invitation.studentId === student._id
      ) {
        await ctx.db.patch(invitation._id, {
          status: "revoked",
          updatedAt: Date.now(),
        });
      }
    }

    const limit = await consumeRateLimit(
      ctx,
      `portal_link_create:${context.access.userId}`,
      LINK_INVITE_RATE_LIMIT,
      24 * 60 * 60 * 1000,
    );
    if (!limit.allowed) {
      throw appError(
        "RATE_LIMITED",
        "You have sent the maximum number of portal invitations today.",
      );
    }

    const now = Date.now();
    const token = generateToken();
    const expiresAt = now + INVITATION_TTL_MS;

    const invitationId = await ctx.db.insert("portalLinkInvitations", {
      organizationId: school.organizationId,
      schoolId: school._id,
      kind: args.kind,
      email,
      studentId: student._id,
      guardianId: args.guardianId,
      roleKey,
      tokenHash: hashToken(token),
      status: "pending",
      invitedByUserId: context.access.userId,
      expiresAt,
      createdAt: now,
      updatedAt: now,
    });

    await auditSchool(ctx, context, {
      action: "portal_link.invitation.created",
      resourceType: "portal_link_invitation",
      resourceId: invitationId,
      metadata: {
        kind: args.kind,
        studentId: student._id,
        roleKey,
      },
    });

    return {
      invitationId,
      token,
      email,
      schoolName: school.name,
      studentName: `${student.firstName} ${student.lastName}`,
      roleLabel: roleLabel(roleKey),
      expiresAt,
    };
  },
});

export const revokeLinkInvitation = mutation({
  args: { invitationId: v.id("portalLinkInvitations") },
  handler: async (ctx, args) => {
    const invitation = await ctx.db.get(args.invitationId);
    if (!invitation) {
      throw appError("NOT_FOUND", "That invitation is not available.");
    }
    const context = await schoolContext(
      ctx,
      invitation.organizationId,
      invitation.schoolId,
      "portal.link.manage",
    );
    if (invitation.status !== "pending") {
      throw appError("CONFLICT", "That invitation is no longer pending.");
    }
    await ctx.db.patch(invitation._id, {
      status: "revoked",
      updatedAt: Date.now(),
    });
    await auditSchool(ctx, context, {
      action: "portal_link.invitation.revoked",
      resourceType: "portal_link_invitation",
      resourceId: invitation._id,
      metadata: { kind: invitation.kind, studentId: invitation.studentId },
    });
    return { ok: true };
  },
});

/** Public preview: the token itself is the capability. Never returns the email. */
export const previewLinkInvitation = query({
  args: { token: v.string() },
  handler: async (ctx, args) => {
    if (!args.token) return { valid: false as const };
    const invitation = await ctx.db
      .query("portalLinkInvitations")
      .withIndex("by_token_hash", (q) => q.eq("tokenHash", hashToken(args.token)))
      .unique();
    if (
      !invitation ||
      invitation.status !== "pending" ||
      invitation.expiresAt <= Date.now()
    ) {
      return { valid: false as const };
    }
    const organization = await ctx.db.get(invitation.organizationId);
    const school = await ctx.db.get(invitation.schoolId);
    if (!organization || organization.status !== "active") {
      return { valid: false as const };
    }
    if (!school || school.status !== "active") {
      return { valid: false as const };
    }
    return {
      valid: true as const,
      kind: invitation.kind,
      kindLabel: invitation.kind === "guardian" ? "Parent / Guardian" : "Student",
      schoolName: school.name,
      emailMasked: maskEmail(invitation.email),
      expiresAt: invitation.expiresAt,
    };
  },
});

/**
 * Accepting requires an authenticated account whose normalized email matches
 * the invitation. A browser holding the link cannot claim a different identity,
 * and each invitation can be redeemed exactly once.
 */
export const acceptLinkInvitation = mutation({
  args: { token: v.string() },
  handler: async (ctx, args) => {
    const access = await loadAccess(ctx);
    const invitation = await ctx.db
      .query("portalLinkInvitations")
      .withIndex("by_token_hash", (q) => q.eq("tokenHash", hashToken(args.token)))
      .unique();
    if (
      !invitation ||
      invitation.status !== "pending" ||
      invitation.expiresAt <= Date.now()
    ) {
      throw appError(
        "VALIDATION",
        "This portal invitation is no longer valid. Ask your school administrator for a new one.",
      );
    }

    const userEmail = normalizeEmail(access.user.email);
    if (!userEmail || userEmail !== invitation.email) {
      throw appError(
        "FORBIDDEN",
        "This portal invitation was issued to a different email address.",
      );
    }

    const organization = await ctx.db.get(invitation.organizationId);
    const school = await ctx.db.get(invitation.schoolId);
    if (!organization || organization.status !== "active") {
      throw appError("NOT_FOUND", "That organization is not available.");
    }
    if (!school || school.status !== "active") {
      throw appError("NOT_FOUND", "That school is not available.");
    }

    const allMemberships = await ctx.db
      .query("memberships")
      .withIndex("by_user", (q) => q.eq("userId", access.userId))
      .collect();
    const existing = allMemberships.find(
      (membership) =>
        membership.organizationId === invitation.organizationId &&
        membership.schoolId === invitation.schoolId,
    );
    if (existing && existing.status === "suspended") {
      throw appError(
        "FORBIDDEN",
        "Your membership is suspended. Contact your school administrator.",
      );
    }

    const existingLinks = await ctx.db
      .query("portalLinks")
      .withIndex("by_user", (q) => q.eq("userId", access.userId))
      .collect();
    const duplicate = existingLinks.find(
      (link) =>
        link.status === "active" &&
        link.schoolId === invitation.schoolId &&
        link.studentId === invitation.studentId,
    );
    if (duplicate) {
      throw appError(
        "CONFLICT",
        "Your account is already linked to this student.",
      );
    }

    const seeded = await ensureRbacSeeded(ctx);
    const now = Date.now();
    let membershipId = existing?._id;
    if (existing) {
      if (existing.status !== "active") {
        await ctx.db.patch(existing._id, { status: "active", updatedAt: now });
        membershipId = existing._id;
      }
    } else {
      membershipId = await ctx.db.insert("memberships", {
        userId: access.userId,
        scope: "school",
        organizationId: invitation.organizationId,
        schoolId: invitation.schoolId,
        status: "active",
        createdByUserId: invitation.invitedByUserId,
        createdAt: now,
        updatedAt: now,
      });
    }
    if (!membershipId) {
      throw appError("CONFLICT", "Your membership could not be created.");
    }

    const grants = await ctx.db
      .query("membershipRoles")
      .withIndex("by_membership", (q) => q.eq("membershipId", membershipId))
      .collect();
    if (!grants.some((grant) => grant.roleKey === invitation.roleKey)) {
      const role = seeded.roles.get(invitation.roleKey);
      if (!role) {
        throw appError("NOT_FOUND", "The requested portal role is unavailable.");
      }
      await ctx.db.insert("membershipRoles", {
        membershipId,
        roleId: role._id,
        roleKey: invitation.roleKey,
        organizationId: invitation.organizationId,
        schoolId: invitation.schoolId,
        assignedByUserId: invitation.invitedByUserId,
        assignedAt: now,
      });
    }

    const linkId = await ctx.db.insert("portalLinks", {
      organizationId: invitation.organizationId,
      schoolId: invitation.schoolId,
      userId: access.userId,
      kind: invitation.kind,
      studentId: invitation.studentId,
      guardianId: invitation.guardianId,
      status: "active",
      invitedByUserId: invitation.invitedByUserId,
      linkedAt: now,
      createdAt: now,
      updatedAt: now,
    });

    await ctx.db.patch(invitation._id, {
      status: "accepted",
      acceptedByUserId: access.userId,
      acceptedAt: now,
      updatedAt: now,
    });

    if ((access.user.status ?? "active") === "invited") {
      await ctx.db.patch(access.userId, { status: "active", updatedAt: now });
    }

    await writeAudit(ctx, {
      actorUserId: access.userId,
      organizationId: invitation.organizationId,
      schoolId: invitation.schoolId,
      action: "portal_link.accepted",
      resourceType: "portal_link",
      resourceId: linkId,
      outcome: "success",
      metadata: {
        kind: invitation.kind,
        studentId: invitation.studentId,
        roleKey: invitation.roleKey,
      },
    });

    return {
      organizationId: invitation.organizationId,
      schoolId: invitation.schoolId,
      kind: invitation.kind,
    };
  },
});

export const revokeLink = mutation({
  args: { linkId: v.id("portalLinks") },
  handler: async (ctx, args) => {
    const link = await ctx.db.get(args.linkId);
    if (!link) {
      throw appError("NOT_FOUND", "That link is not available.");
    }
    const context = await schoolContext(
      ctx,
      link.organizationId,
      link.schoolId,
      "portal.link.manage",
    );
    if (link.status !== "active") {
      throw appError("CONFLICT", "That link is no longer active.");
    }
    const now = Date.now();
    await ctx.db.patch(link._id, {
      status: "revoked",
      revokedAt: now,
      updatedAt: now,
    });
    await auditSchool(ctx, context, {
      action: "portal_link.revoked",
      resourceType: "portal_link",
      resourceId: link._id,
      metadata: {
        kind: link.kind,
        studentId: link.studentId,
        userId: link.userId,
      },
    });
    return { ok: true };
  },
});

/** The signed-in user's own active links, used for landing and navigation. */
export const myPortalLinks = query({
  args: {},
  handler: async (ctx) => {
    const access = await loadAccess(ctx);
    const links = await ctx.db
      .query("portalLinks")
      .withIndex("by_user", (q) => q.eq("userId", access.userId))
      .collect();
    const rows = [];
    for (const link of links) {
      if (link.status !== "active") continue;
      const school = await ctx.db.get(link.schoolId);
      const organization = await ctx.db.get(link.organizationId);
      if (!school || school.status !== "active") continue;
      if (!organization || organization.status !== "active") continue;
      const student = await ctx.db.get(link.studentId);
      rows.push({
        linkId: link._id,
        kind: link.kind,
        organizationId: link.organizationId,
        schoolId: link.schoolId,
        schoolName: school.name,
        studentId: link.studentId,
        studentName: student
          ? `${student.firstName} ${student.lastName}`
          : "Unknown student",
      });
    }
    return { links: rows };
  },
});

/* -------------------------------------------------------------------------- */
/* Parent workspace                                                           */
/* -------------------------------------------------------------------------- */

async function parentContext(
  ctx: DbCtx,
  organizationId: Id<"organizations">,
  schoolId: Id<"schools">,
) {
  const context = await schoolContext(
    ctx,
    organizationId,
    schoolId,
    "portal.parent.read",
  );
  const userId = context.access.userId;
  return { context, userId };
}

export const parentOverview = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
  },
  handler: async (ctx, args) => {
    const { context, userId } = await parentContext(
      ctx,
      args.organizationId,
      args.schoolId,
    );
    const includeFees = context.permissions.has("portal.parent.fees");
    const links = await activeLinksOf(ctx, userId, args.schoolId, "guardian");
    const children: ChildSummary[] = [];
    for (const link of links) {
      children.push(await childSummaryOf(ctx, context.school, link, includeFees));
    }
    return {
      schoolName: context.school.name,
      userName: context.access.user.name ?? context.access.user.email ?? "",
      children,
      canViewFees: includeFees,
    };
  },
});

export const parentChild = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    studentId: v.id("students"),
  },
  handler: async (ctx, args) => {
    const { context, userId } = await parentContext(
      ctx,
      args.organizationId,
      args.schoolId,
    );
    const link = await requirePortalLink(
      ctx,
      userId,
      args.schoolId,
      "guardian",
      args.studentId,
    );
    const student = await requireStudentInSchool(
      ctx,
      context.school,
      args.studentId,
    );
    const guardian = link.guardianId ? await ctx.db.get(link.guardianId) : null;
    return {
      schoolName: context.school.name,
      student: {
        id: student._id,
        name: `${student.firstName} ${student.lastName}`,
        preferredName: student.preferredName ?? null,
        admissionNumber: student.admissionNumber,
        studentNumber: student.studentNumber,
        dateOfBirth: student.dateOfBirth ?? null,
        gender: student.gender ?? null,
        status: student.status,
      },
      enrollment: await enrollmentView(ctx, context.school, student._id),
      guardian: guardian
        ? {
            fullName: guardian.fullName,
            relationship: guardian.relationship,
            isPrimary: guardian.isPrimary,
          }
        : null,
    };
  },
});

export const parentChildResults = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    studentId: v.id("students"),
    academicYearId: v.optional(v.id("academicYears")),
  },
  handler: async (ctx, args) => {
    const { context, userId } = await parentContext(
      ctx,
      args.organizationId,
      args.schoolId,
    );
    await requirePortalLink(ctx, userId, args.schoolId, "guardian", args.studentId);
    await requireStudentInSchool(ctx, context.school, args.studentId);

    const rows = await ctx.db
      .query("examResults")
      .withIndex("by_student", (q) => q.eq("studentId", args.studentId))
      .collect();
    const items = [];
    for (const row of rows) {
      if (row.schoolId !== args.schoolId) continue;
      const exam = await ctx.db.get(row.examId);
      if (!exam || !PUBLISHED_EXAM_STATUSES.has(exam.status)) continue;
      if (args.academicYearId && exam.academicYearId !== args.academicYearId) {
        continue;
      }
      const year = await ctx.db.get(exam.academicYearId);
      items.push({
        examId: exam._id,
        examName: exam.name,
        examCode: exam.code,
        examStartDate: exam.startDate,
        academicYearId: exam.academicYearId,
        academicYearName: year?.name ?? "—",
        totalMax: row.totalMax,
        totalMarks: row.totalMarks,
        percentage: row.percentage,
        grade: row.grade,
        points: row.points ?? null,
        resultStatus: row.resultStatus,
        rank: row.rank ?? null,
        subjectResults: row.subjectResults.map((entry) => ({
          subjectName: entry.subjectName,
          maxMarks: entry.maxMarks,
          marks: entry.marks,
          percentage: entry.percentage,
          grade: entry.grade,
          passed: entry.passed,
        })),
      });
    }
    items.sort((a, b) => b.examStartDate - a.examStartDate);

    const years = await ctx.db
      .query("academicYears")
      .withIndex("by_school", (q) => q.eq("schoolId", args.schoolId))
      .collect();

    return {
      items,
      academicYears: years
        .sort((a, b) => b.startDate - a.startDate)
        .map((year) => ({ id: year._id, name: year.name })),
    };
  },
});

export const parentChildReportCards = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    studentId: v.id("students"),
  },
  handler: async (ctx, args) => {
    const { context, userId } = await parentContext(
      ctx,
      args.organizationId,
      args.schoolId,
    );
    await requirePortalLink(ctx, userId, args.schoolId, "guardian", args.studentId);
    await requireStudentInSchool(ctx, context.school, args.studentId);

    const rows = await ctx.db
      .query("reportCards")
      .withIndex("by_student", (q) => q.eq("studentId", args.studentId))
      .collect();
    const items = [];
    for (const row of rows) {
      if (row.schoolId !== args.schoolId || !row.publishedAt) continue;
      const exam = await ctx.db.get(row.examId);
      if (!exam || !PUBLISHED_EXAM_STATUSES.has(exam.status)) continue;
      items.push({
        id: row._id,
        number: row.number,
        examId: exam._id,
        examName: exam.name,
        examCode: exam.code,
        className: row.snapshot.className,
        sectionName: row.snapshot.sectionName ?? null,
        totalMax: row.snapshot.totalMax,
        totalMarks: row.snapshot.totalMarks,
        percentage: row.snapshot.percentage,
        grade: row.snapshot.grade,
        resultStatus: row.snapshot.resultStatus,
        rank: row.snapshot.rank ?? null,
        remarks: row.remarks ?? row.snapshot.remarks ?? null,
        generatedAt: row.generatedAt,
        publishedAt: row.publishedAt,
        subjectResults: row.snapshot.subjectResults.map((entry) => ({
          subjectName: entry.subjectName,
          maxMarks: entry.maxMarks,
          marks: entry.marks,
          percentage: entry.percentage,
          grade: entry.grade,
          passed: entry.passed,
        })),
      });
    }
    items.sort((a, b) => b.publishedAt - a.publishedAt);
    return { items };
  },
});

export const parentChildFees = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    studentId: v.id("students"),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "portal.parent.fees",
    );
    await requirePortalLink(
      ctx,
      context.access.userId,
      args.schoolId,
      "guardian",
      args.studentId,
    );
    const student = await requireStudentInSchool(
      ctx,
      context.school,
      args.studentId,
    );

    const invoices = await ctx.db
      .query("invoices")
      .withIndex("by_student", (q) => q.eq("studentId", student._id))
      .collect();
    const now = Date.now();
    const scoped = invoices.filter(
      (row) =>
        row.schoolId === args.schoolId &&
        row.status !== "draft" &&
        row.status !== "cancelled",
    );
    const payments = await ctx.db
      .query("payments")
      .withIndex("by_school", (q) => q.eq("schoolId", args.schoolId))
      .collect();
    const studentPayments = payments
      .filter((row) => row.studentId === student._id)
      .sort((a, b) => b.paymentDate - a.paymentDate);

    const receiptByPayment = new Map<Id<"payments">, string>();
    for (const payment of studentPayments) {
      const receipt = await ctx.db
        .query("receipts")
        .withIndex("by_payment", (q) => q.eq("paymentId", payment._id))
        .unique();
      if (receipt) receiptByPayment.set(payment._id, receipt.number);
    }

    return {
      studentName: `${student.firstName} ${student.lastName}`,
      totals: await feeTotalsOf(ctx, context.school, student._id),
      invoices: [...scoped]
        .sort((a, b) => b.createdAt - a.createdAt)
        .map((row) => ({
          id: row._id,
          number: row.number,
          status: row.status,
          totalMinor: row.totalMinor,
          paidMinor: row.paidMinor,
          outstandingMinor: row.totalMinor - row.paidMinor,
          dueDate: row.dueDate,
          overdue: row.dueDate < now && row.totalMinor - row.paidMinor > 0,
          issuedAt: row.issuedAt ?? null,
          lines: row.lines.map((line) => ({
            name: line.name,
            code: line.code,
            amountMinor: line.amountMinor,
          })),
        })),
      payments: studentPayments.map((row) => ({
        id: row._id,
        amountMinor: row.amountMinor,
        method: row.method,
        reference: row.reference ?? null,
        paymentDate: row.paymentDate,
        status: row.status,
        receiptNumber: receiptByPayment.get(row._id) ?? null,
      })),
    };
  },
});

/* -------------------------------------------------------------------------- */
/* Student workspace                                                          */
/* -------------------------------------------------------------------------- */

async function studentContext(
  ctx: DbCtx,
  organizationId: Id<"organizations">,
  schoolId: Id<"schools">,
) {
  const context = await schoolContext(
    ctx,
    organizationId,
    schoolId,
    "portal.student.read",
  );
  const links = await activeLinksOf(ctx, context.access.userId, schoolId, "student");
  if (links.length === 0) {
    throw appError(
      "NOT_FOUND",
      "Your account is not linked to a student record. Contact your school administrator.",
    );
  }
  return { context, link: links[0] };
}

export const studentOverview = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
  },
  handler: async (ctx, args) => {
    const { context, link } = await studentContext(
      ctx,
      args.organizationId,
      args.schoolId,
    );
    const student = await ctx.db.get(link.studentId);
    if (!student) {
      throw appError("NOT_FOUND", "That student record is no longer available.");
    }
    const includeFees = context.permissions.has("portal.student.fees");
    const summary = await childSummaryOf(ctx, context.school, link, includeFees);
    return {
      schoolName: context.school.name,
      student: {
        id: student._id,
        name: `${student.firstName} ${student.lastName}`,
        preferredName: student.preferredName ?? null,
        admissionNumber: student.admissionNumber,
        studentNumber: student.studentNumber,
        dateOfBirth: student.dateOfBirth ?? null,
        gender: student.gender ?? null,
        status: student.status,
        email: student.email ?? null,
        phone: student.phone ?? null,
      },
      enrollment: summary.enrollment,
      publishedResultCount: summary.publishedResultCount,
      reportCardCount: summary.reportCardCount,
      latestResult: summary.latestResult,
      fees: summary.fees,
      canViewFees: includeFees,
    };
  },
});

export const studentResults = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    academicYearId: v.optional(v.id("academicYears")),
  },
  handler: async (ctx, args) => {
    const { link } = await studentContext(
      ctx,
      args.organizationId,
      args.schoolId,
    );
    const rows = await ctx.db
      .query("examResults")
      .withIndex("by_student", (q) => q.eq("studentId", link.studentId))
      .collect();
    const items = [];
    for (const row of rows) {
      if (row.schoolId !== args.schoolId) continue;
      const exam = await ctx.db.get(row.examId);
      if (!exam || !PUBLISHED_EXAM_STATUSES.has(exam.status)) continue;
      if (args.academicYearId && exam.academicYearId !== args.academicYearId) {
        continue;
      }
      const year = await ctx.db.get(exam.academicYearId);
      items.push({
        examId: exam._id,
        examName: exam.name,
        examCode: exam.code,
        examStartDate: exam.startDate,
        academicYearName: year?.name ?? "—",
        totalMax: row.totalMax,
        totalMarks: row.totalMarks,
        percentage: row.percentage,
        grade: row.grade,
        resultStatus: row.resultStatus,
        rank: row.rank ?? null,
        subjectResults: row.subjectResults.map((entry) => ({
          subjectName: entry.subjectName,
          maxMarks: entry.maxMarks,
          marks: entry.marks,
          percentage: entry.percentage,
          grade: entry.grade,
          passed: entry.passed,
        })),
      });
    }
    items.sort((a, b) => b.examStartDate - a.examStartDate);
    return { items };
  },
});

export const studentReportCards = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
  },
  handler: async (ctx, args) => {
    const { link } = await studentContext(ctx, args.organizationId, args.schoolId);
    const rows = await ctx.db
      .query("reportCards")
      .withIndex("by_student", (q) => q.eq("studentId", link.studentId))
      .collect();
    const items = [];
    for (const row of rows) {
      if (row.schoolId !== args.schoolId || !row.publishedAt) continue;
      const exam = await ctx.db.get(row.examId);
      if (!exam || !PUBLISHED_EXAM_STATUSES.has(exam.status)) continue;
      items.push({
        id: row._id,
        number: row.number,
        examName: exam.name,
        examCode: exam.code,
        className: row.snapshot.className,
        sectionName: row.snapshot.sectionName ?? null,
        totalMax: row.snapshot.totalMax,
        totalMarks: row.snapshot.totalMarks,
        percentage: row.snapshot.percentage,
        grade: row.snapshot.grade,
        resultStatus: row.snapshot.resultStatus,
        rank: row.snapshot.rank ?? null,
        remarks: row.remarks ?? row.snapshot.remarks ?? null,
        generatedAt: row.generatedAt,
        publishedAt: row.publishedAt,
        subjectResults: row.snapshot.subjectResults.map((entry) => ({
          subjectName: entry.subjectName,
          maxMarks: entry.maxMarks,
          marks: entry.marks,
          percentage: entry.percentage,
          grade: entry.grade,
          passed: entry.passed,
        })),
      });
    }
    items.sort((a, b) => b.publishedAt - a.publishedAt);
    return { items };
  },
});

export const studentFees = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
  },
  handler: async (ctx, args) => {
    // Fee visibility for students is opt-in per school policy; without the
    // permission this rejects before any data is read.
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "portal.student.fees",
    );
    const links = await activeLinksOf(
      ctx,
      context.access.userId,
      args.schoolId,
      "student",
    );
    if (links.length === 0) {
      throw appError(
        "NOT_FOUND",
        "Your account is not linked to a student record.",
      );
    }
    const link = links[0];
    const student = await ctx.db.get(link.studentId);
    if (!student) {
      throw appError("NOT_FOUND", "That student record is no longer available.");
    }
    const totals = await feeTotalsOf(ctx, context.school, student._id);
    const now = Date.now();
    return {
      studentName: `${student.firstName} ${student.lastName}`,
      totals,
      invoices: totals.invoices
        .sort((a, b) => b.createdAt - a.createdAt)
        .map((row) => ({
          id: row._id,
          number: row.number,
          status: row.status,
          totalMinor: row.totalMinor,
          paidMinor: row.paidMinor,
          outstandingMinor: row.totalMinor - row.paidMinor,
          dueDate: row.dueDate,
          overdue: row.dueDate < now && row.totalMinor - row.paidMinor > 0,
        })),
    };
  },
});

/* -------------------------------------------------------------------------- */
/* Faculty workspace                                                          */
/* -------------------------------------------------------------------------- */

async function facultyContext(
  ctx: DbCtx,
  organizationId: Id<"organizations">,
  schoolId: Id<"schools">,
) {
  const context = await schoolContext(
    ctx,
    organizationId,
    schoolId,
    "portal.faculty.read",
  );
  const membershipId = membershipIdFor(context, schoolId);
  const year = await activeYearOf(ctx, schoolId);
  return { context, membershipId, year };
}

interface CoveredClass {
  classId: Id<"classes">;
  className: string;
  /** Section ids the teacher may open. */
  sectionIds: Set<string>;
  /** A subject assignment without a section covers every section. */
  coversWholeClass: boolean;
  isClassTeacher: boolean;
  subjects: Map<string, string>;
}

/**
 * The teacher's real scope: sections where they are the class teacher, plus
 * active subject assignments for the current academic year. Students and
 * marks lists outside this scope are never returned.
 */
async function coveredClassesOf(
  ctx: DbCtx,
  school: Doc<"schools">,
  membershipId: Id<"memberships">,
  year: Doc<"academicYears"> | null,
): Promise<Map<Id<"classes">, CoveredClass>> {
  const covered = new Map<Id<"classes">, CoveredClass>();

  const sections = await ctx.db
    .query("sections")
    .withIndex("by_school", (q) => q.eq("schoolId", school._id))
    .collect();
  const classes = await ctx.db
    .query("classes")
    .withIndex("by_school", (q) => q.eq("schoolId", school._id))
    .collect();
  const classNames = new Map(classes.map((entry) => [entry._id, entry.name]));

  const ensure = (classId: Id<"classes">): CoveredClass => {
    let entry = covered.get(classId);
    if (!entry) {
      entry = {
        classId,
        className: classNames.get(classId) ?? "Unknown class",
        sectionIds: new Set(),
        coversWholeClass: false,
        isClassTeacher: false,
        subjects: new Map(),
      };
      covered.set(classId, entry);
    }
    return entry;
  };

  for (const section of sections) {
    if (section.status !== "active") continue;
    if (section.classTeacherMembershipId !== membershipId) continue;
    const entry = ensure(section.classId);
    entry.sectionIds.add(section._id);
    entry.isClassTeacher = true;
  }

  const assignments = await ctx.db
    .query("facultyAssignments")
    .withIndex("by_school_faculty", (q) =>
      q.eq("schoolId", school._id).eq("facultyMembershipId", membershipId),
    )
    .collect();
  const subjects = await ctx.db
    .query("subjects")
    .withIndex("by_school", (q) => q.eq("schoolId", school._id))
    .collect();
  const subjectNames = new Map(subjects.map((entry) => [entry._id, entry.name]));

  for (const assignment of assignments) {
    if (assignment.status !== "active") continue;
    if (year && assignment.academicYearId !== year._id) continue;
    const entry = ensure(assignment.classId);        if (assignment.sectionId) entry.sectionIds.add(assignment.sectionId);
    else entry.coversWholeClass = true;
    entry.subjects.set(
      assignment.subjectId,
      subjectNames.get(assignment.subjectId) ?? "Subject",
    );
  }

  return covered;
}

interface FacultySectionRequest {
  sectionId: Id<"sections">;
  yearWeekday: number;
  periodNumber: number;
  sessionMinutes: number;
  notes: string | null;
}

export type FacultySectionRequestType = FacultySectionRequest;

/**
 * A gateway mutation for the future Phase 6 faculty-to-section assignment
 * workflow. It is intentionally not implemented yet and surfaces a clear
 * unavailable message when the client calls it, so the faculty workspace can
 * keep a stable API surface without pretending the feature exists.
 */
export const reserveFacultySectionAssignment = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    sectionId: v.id("sections"),
    slot: v.object({
      sectionId: v.id("sections"),
      yearWeekday: v.number(),
      periodNumber: v.number(),
      sessionMinutes: v.number(),
      notes: v.optional(v.string()),
    }),
  },
  handler: async () => {
    throw appError(
      "UNAVAILABLE",
      "Faculty section assignment is not available yet in this deployment. The timetable backend required for this action is planned but has not been wired up.",
    );
  },
});


function sectionIsCovered(
  covered: CoveredClass | undefined,
  sectionId: Id<"sections">,
): boolean {
  if (!covered) return false;
  // Class-teacher access is limited to the sections they actually hold; a
  // subject assignment without a section covers the whole class.
  return covered.coversWholeClass || covered.sectionIds.has(sectionId);
}

async function classStudentCounts(
  ctx: DbCtx,
  school: Doc<"schools">,
  year: Doc<"academicYears"> | null,
): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  if (!year) return counts;
  const enrollments = await ctx.db
    .query("enrollments")
    .withIndex("by_school_year", (q) =>
      q.eq("schoolId", school._id).eq("academicYearId", year._id),
    )
    .collect();
  for (const enrollment of enrollments) {
    if (enrollment.status !== "active") continue;
    const key = `${enrollment.classId}:${enrollment.sectionId}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

export const facultyOverview = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
  },
  handler: async (ctx, args) => {
    const { context, membershipId, year } = await facultyContext(
      ctx,
      args.organizationId,
      args.schoolId,
    );
    const covered = await coveredClassesOf(
      ctx,
      context.school,
      membershipId,
      year,
    );
    const counts = await classStudentCounts(ctx, context.school, year);

    const sections = await ctx.db
      .query("sections")
      .withIndex("by_school", (q) => q.eq("schoolId", args.schoolId))
      .collect();

    const classRows = [];
    for (const entry of covered.values()) {
      const entrySections = entry.coversWholeClass
        ? sections.filter((section) => section.classId === entry.classId)
        : sections.filter(
            (section) =>
              section.classId === entry.classId &&
              entry.sectionIds.has(section._id),
          );
      classRows.push({
        classId: entry.classId,
        className: entry.className,
        isClassTeacher: entry.isClassTeacher,
        subjects: Array.from(entry.subjects.values()),
        sections: entrySections.map((section) => ({
          sectionId: section._id,
          sectionName: section.name,
          studentCount: counts.get(`${entry.classId}:${section._id}`) ?? 0,
        })),
        studentCount: entrySections.reduce(
          (sum, section) =>
            sum + (counts.get(`${entry.classId}:${section._id}`) ?? 0),
          0,
        ),
      });
    }
    classRows.sort((a, b) => a.className.localeCompare(b.className));

    const classIds = new Set(covered.keys());
    const exams = await ctx.db
      .query("exams")
      .withIndex("by_school", (q) => q.eq("schoolId", args.schoolId))
      .collect();
    const relevantExams = exams.filter(
      (exam) =>
        exam.classIds.some((classId) => classIds.has(classId)) &&
        exam.status !== "cancelled",
    );

    const papers = await ctx.db
      .query("examSubjects")
      .withIndex("by_school", (q) => q.eq("schoolId", args.schoolId))
      .collect();
    const relevantPapers = papers.filter(
      (paper) =>
        classIds.has(paper.classId) &&
        paper.status === "active" &&

        paper.marksStatus !== "published",
    );
    const examNames = new Map(relevantExams.map((exam) => [exam._id, exam.name]));
    const classNames = new Map(classRows.map((row) => [row.classId, row.className]));
    const subjects = await ctx.db
      .query("subjects")
      .withIndex("by_school", (q) => q.eq("schoolId", args.schoolId))
      .collect();
    const subjectNames = new Map(subjects.map((entry) => [entry._id, entry.name]));

    const today = Date.now();
    const marksTasks = relevantPapers
      .filter((paper) => examNames.has(paper.examId))
      .sort((a, b) => a.examDate - b.examDate)
      .slice(0, 8)
      .map((paper) => ({
        examSubjectId: paper._id,
        examName: examNames.get(paper.examId) ?? "Exam",
        className: classNames.get(paper.classId) ?? "Class",
        subjectName: subjectNames.get(paper.subjectId) ?? "Subject",
        examDate: paper.examDate,
        marksStatus: paper.marksStatus,
      }));

    const upcoming = relevantExams
      .filter((exam) => exam.status === "draft" || exam.endDate >= today)
      .sort((a, b) => a.startDate - b.startDate)
      .slice(0, 6)
      .map((exam) => ({
        id: exam._id,
        name: exam.name,
        code: exam.code,
        startDate: exam.startDate,
        endDate: exam.endDate,
        status: exam.status,
      }));

    return {
      schoolName: context.school.name,
      academicYearName: year?.name ?? null,
      roleLabels: context.access.roleKeys.map(roleLabel),
      classes: classRows,
      marksTasks,
      pendingMarksCount: relevantPapers.length,
      upcomingExams: upcoming,
      publishedExamCount: relevantExams.filter(
        (exam) => exam.status === "published" || exam.status === "completed",
      ).length,
      canEnterMarks: context.permissions.has("exam.marks.entry"),
      hasAssignments: covered.size > 0,
    };
  },
});

export const facultyClasses = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
  },
  handler: async (ctx, args) => {
    const { context, membershipId, year } = await facultyContext(
      ctx,
      args.organizationId,
      args.schoolId,
    );
    const covered = await coveredClassesOf(
      ctx,
      context.school,
      membershipId,
      year,
    );
    const counts = await classStudentCounts(ctx, context.school, year);
    const sections = await ctx.db
      .query("sections")
      .withIndex("by_school", (q) => q.eq("schoolId", args.schoolId))
      .collect();
    const rows = [];
    for (const entry of covered.values()) {
      const entrySections = sections.filter(
        (section) =>
          section.classId === entry.classId &&
          (entry.coversWholeClass || entry.sectionIds.has(section._id)),
      );
      rows.push({
        classId: entry.classId,
        className: entry.className,
        isClassTeacher: entry.isClassTeacher,
        subjects: Array.from(entry.subjects.values()),
        sections: entrySections.map((section) => ({
          sectionId: section._id,
          sectionName: section.name,
          studentCount: counts.get(`${entry.classId}:${section._id}`) ?? 0,
        })),
      });
    }
    rows.sort((a, b) => a.className.localeCompare(b.className));
    return { classes: rows, hasAssignments: rows.length > 0 };
  },
});

export const facultyClassStudents = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    sectionId: v.id("sections"),
  },
  handler: async (ctx, args) => {
    const { context, membershipId, year } = await facultyContext(
      ctx,
      args.organizationId,
      args.schoolId,
    );
    const section = await ctx.db.get(args.sectionId);
    if (!section || section.schoolId !== args.schoolId) {
      throw appError("NOT_FOUND", "That section is not available.");
    }
    const covered = await coveredClassesOf(
      ctx,
      context.school,
      membershipId,
      year,
    );
    if (!sectionIsCovered(covered.get(section.classId), section._id)) {
      throw appError(
        "FORBIDDEN",
        "You are not assigned to that class or section.",
      );
    }
    const cls = await ctx.db.get(section.classId);

    const enrollments = await ctx.db
      .query("enrollments")
      .withIndex("by_section", (q) => q.eq("sectionId", section._id))
      .collect();
    const active = enrollments.filter(
      (enrollment) =>
        enrollment.schoolId === args.schoolId &&
        enrollment.status === "active" &&
        (!year || enrollment.academicYearId === year._id),
    );
    const rows = [];
    for (const enrollment of active) {
      const student = await ctx.db.get(enrollment.studentId);
      if (!student) continue;
      rows.push({
        studentId: student._id,
        name: `${student.firstName} ${student.lastName}`,
        admissionNumber: student.admissionNumber,
        status: student.status,
      });
    }
    rows.sort((a, b) => a.name.localeCompare(b.name));
    return {
      className: cls?.name ?? "Class",
      sectionName: section.name,
      students: rows,
    };
  },
});

export const facultyStudent = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    studentId: v.id("students"),
  },
  handler: async (ctx, args) => {
    const { context, membershipId, year } = await facultyContext(
      ctx,
      args.organizationId,
      args.schoolId,
    );
    const student = await requireStudentInSchool(
      ctx,
      context.school,
      args.studentId,
    );
    const enrollment = await currentEnrollmentOf(
      ctx,
      context.school,
      student._id,
    );
    const covered = await coveredClassesOf(
      ctx,
      context.school,
      membershipId,
      year,
    );
    if (
      !enrollment ||
      !sectionIsCovered(covered.get(enrollment.classId), enrollment.sectionId)
    ) {
      throw appError(
        "FORBIDDEN",
        "You are not assigned to that student's class.",
      );
    }

    const mySubjectIds = new Set(covered.get(enrollment.classId)?.subjects.keys());

    const results = await ctx.db
      .query("examResults")
      .withIndex("by_student", (q) => q.eq("studentId", student._id))
      .collect();
    const published = [];
    for (const row of results) {
      if (row.schoolId !== args.schoolId) continue;
      const exam = await ctx.db.get(row.examId);
      if (!exam || !PUBLISHED_EXAM_STATUSES.has(exam.status)) continue;
      published.push({
        examId: exam._id,
        examName: exam.name,
        examCode: exam.code,
        examStartDate: exam.startDate,
        totalMax: row.totalMax,
        totalMarks: row.totalMarks,
        percentage: row.percentage,
        grade: row.grade,
        resultStatus: row.resultStatus,
        rank: row.rank ?? null,
        // Subject detail is limited to subjects this teacher is assigned.
        subjectResults: row.subjectResults
          .filter((entry) => mySubjectIds.size === 0 || mySubjectIds.has(entry.subjectId))
          .map((entry) => ({
            subjectName: entry.subjectName,
            maxMarks: entry.maxMarks,
            marks: entry.marks,
            percentage: entry.percentage,
            grade: entry.grade,
            passed: entry.passed,
          })),
      });
    }
    published.sort((a, b) => b.examStartDate - a.examStartDate);

    return {
      student: {
        id: student._id,
        name: `${student.firstName} ${student.lastName}`,
        admissionNumber: student.admissionNumber,
        status: student.status,
      },
      enrollment: await enrollmentView(ctx, context.school, student._id),
      results: published,
    };
  },
});

export const facultyExaminations = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
  },
  handler: async (ctx, args) => {
    const { context, membershipId, year } = await facultyContext(
      ctx,
      args.organizationId,
      args.schoolId,
    );
    const covered = await coveredClassesOf(
      ctx,
      context.school,
      membershipId,
      year,
    );
    const classIds = new Set(covered.keys());
    const exams = await ctx.db
      .query("exams")
      .withIndex("by_school", (q) => q.eq("schoolId", args.schoolId))
      .collect();
    const papers = await ctx.db
      .query("examSubjects")
      .withIndex("by_school", (q) => q.eq("schoolId", args.schoolId))
      .collect();

    const rows = exams
      .filter(
        (exam) =>
          exam.status !== "cancelled" &&
          exam.classIds.some((classId) => classIds.has(classId)),
      )
      .sort((a, b) => b.startDate - a.startDate)
      .map((exam) => {
        const ownPapers = papers.filter(
          (paper) =>
            paper.examId === exam._id &&
            classIds.has(paper.classId) &&
            paper.status === "active",
        );
        return {
          id: exam._id,
          name: exam.name,
          code: exam.code,
          startDate: exam.startDate,
          endDate: exam.endDate,
          status: exam.status,
          paperCount: ownPapers.length,
          publishedPapers: ownPapers.filter(
            (paper) => paper.marksStatus === "published",
          ).length,
          pendingPapers: ownPapers.filter(
            (paper) =>
              paper.marksStatus === "draft" || paper.marksStatus === "submitted",
          ).length,
        };
      });

    return { exams: rows, hasAssignments: covered.size > 0 };
  },
});

export const facultyExamDetail = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    examId: v.id("exams"),
  },
  handler: async (ctx, args) => {
    const { context, membershipId, year } = await facultyContext(
      ctx,
      args.organizationId,
      args.schoolId,
    );
    const exam = await ctx.db.get(args.examId);
    if (!exam || exam.schoolId !== args.schoolId) {
      throw appError("NOT_FOUND", "That examination is not available.");
    }
    const covered = await coveredClassesOf(
      ctx,
      context.school,
      membershipId,
      year,
    );
    const classIds = new Set(covered.keys());
    const classNames = new Map(
      (await ctx.db
        .query("classes")
        .withIndex("by_school", (q) => q.eq("schoolId", args.schoolId))
        .collect()).map((entry) => [entry._id, entry.name]),
    );
    const subjects = await ctx.db
      .query("subjects")
      .withIndex("by_school", (q) => q.eq("schoolId", args.schoolId))
      .collect();
    const subjectNames = new Map(subjects.map((entry) => [entry._id, entry.name]));

    const papers = await ctx.db
      .query("examSubjects")
      .withIndex("by_exam", (q) => q.eq("examId", exam._id))
      .collect();
    const rows = papers
      .filter((paper) => classIds.has(paper.classId) && paper.status === "active")
      .sort((a, b) => a.examDate - b.examDate)
      .map((paper) => ({
        examSubjectId: paper._id,
        classId: paper.classId,
        className: classNames.get(paper.classId) ?? "Class",
        subjectName: subjectNames.get(paper.subjectId) ?? "Subject",
        examDate: paper.examDate,
        maxMarks: paper.maxMarks,
        marksStatus: paper.marksStatus,
      }));

    return {
      exam: {
        id: exam._id,
        name: exam.name,
        code: exam.code,
        startDate: exam.startDate,
        endDate: exam.endDate,
        status: exam.status,
        instructions: exam.instructions ?? null,
      },
      papers: rows,
      hasAssignments: covered.size > 0,
    };
  },
});

export const facultyMarksTasks = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
  },
  handler: async (ctx, args) => {
    const { context, membershipId, year } = await facultyContext(
      ctx,
      args.organizationId,
      args.schoolId,
    );
    const covered = await coveredClassesOf(
      ctx,
      context.school,
      membershipId,
      year,
    );
    const classIds = new Set(covered.keys());
    const exams = await ctx.db
      .query("exams")
      .withIndex("by_school", (q) => q.eq("schoolId", args.schoolId))
      .collect();
    const examNames = new Map(
      exams
        .filter((exam) => exam.status !== "cancelled")
        .map((exam) => [exam._id, exam.name]),
    );
    const classNames = new Map(
      (await ctx.db
        .query("classes")
        .withIndex("by_school", (q) => q.eq("schoolId", args.schoolId))
        .collect()).map((entry) => [entry._id, entry.name]),
    );
    const subjects = await ctx.db
      .query("subjects")
      .withIndex("by_school", (q) => q.eq("schoolId", args.schoolId))
      .collect();
    const subjectNames = new Map(subjects.map((entry) => [entry._id, entry.name]));

    const papers = await ctx.db
      .query("examSubjects")        .withIndex("by_school", (q) => q.eq("schoolId", args.schoolId))
      .collect();

    const rows = papers
      .filter(
        (paper) =>
          classIds.has(paper.classId) &&
          paper.status === "active" &&
          examNames.has(paper.examId) &&
          (paper.marksStatus === "draft" || paper.marksStatus === "submitted"),
      )
      .sort((a, b) => a.examDate - b.examDate)
      .map((paper) => ({
        examSubjectId: paper._id,
        examId: paper.examId,
        examName: examNames.get(paper.examId) ?? "Exam",
        className: classNames.get(paper.classId) ?? "Class",
        subjectName: subjectNames.get(paper.subjectId) ?? "Subject",
        examDate: paper.examDate,
        maxMarks: paper.maxMarks,
        marksStatus: paper.marksStatus,
      }));

    return {
      tasks: rows,
      hasAssignments: covered.size > 0,
      canEnterMarks: context.permissions.has("exam.marks.entry"),
    };
  },});

export const facultyResults = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    examId: v.optional(v.id("exams")),
  },
  handler: async (ctx, args) => {
    const { context, membershipId, year } = await facultyContext(
      ctx,
      args.organizationId,
      args.schoolId,
    );
    const covered = await coveredClassesOf(
      ctx,
      context.school,
      membershipId,
      year,
    );

    const classIds = new Set(covered.keys());
    const exams = await ctx.db
      .query("exams")
      .withIndex("by_school", (q) => q.eq("schoolId", args.schoolId))
      .collect();
    const examMap = new Map(exams.map((exam) => [exam._id, exam]));
    const classNames = new Map(
      (await ctx.db
        .query("classes")
        .withIndex("by_school", (q) => q.eq("schoolId", args.schoolId))
        .collect()).map((entry) => [entry._id, entry.name]),
    );
    const sectionNames = new Map(
      (await ctx.db
        .query("sections")
        .withIndex("by_school", (q) => q.eq("schoolId", args.schoolId))
        .collect()).map((entry) => [entry._id, entry.name]),
    );
    const students = await ctx.db
      .query("students")
      .withIndex("by_school", (q) => q.eq("schoolId", args.schoolId))
      .collect();
    const studentNames = new Map(
      students.map((entry) => [entry._id, `${entry.firstName} ${entry.lastName}`]),
    );

    const sections = await ctx.db
      .query("sections")
      .withIndex("by_school", (q) => q.eq("schoolId", args.schoolId))
      .collect();
    const coveredSectionIds = new Set<Id<"sections">>();
    for (const section of sections) {
      if (!classIds.has(section.classId)) continue;
      if (year && section.academicYearId !== year._id) continue;
      // Class-level coverage is not enough: a class teacher only sees the
      // sections they actually hold, so sibling sections of the same class
      // stay out of the faculty results view.
      if (!sectionIsCovered(covered.get(section.classId), section._id)) continue;
      coveredSectionIds.add(section._id);
    }
    const enrollmentIdsForCoveredClasses = new Set<Id<"enrollments">>();
    const candidateEnrollments = await ctx.db
      .query("enrollments")
      .withIndex("by_school", (q) => q.eq("schoolId", args.schoolId))
      .collect();
    for (const enrollment of candidateEnrollments) {
      if (enrollment.status !== "active") continue;
      if (!classIds.has(enrollment.classId)) continue;
      if (year && enrollment.academicYearId !== year._id) continue;
      const section = await ctx.db.get(enrollment.sectionId);
      if (section && !coveredSectionIds.has(section._id)) continue;
      enrollmentIdsForCoveredClasses.add(enrollment._id);
    }

    const results = await ctx.db
      .query("examResults")
      .withIndex("by_school", (q) => q.eq("schoolId", args.schoolId))
      .collect();
    const rows = [];
    for (const row of results) {
      if (!classIds.has(row.classId)) continue;
      if (row.sectionId && !coveredSectionIds.has(row.sectionId)) continue;
      if (!enrollmentIdsForCoveredClasses.has(row.enrollmentId)) continue;
      const exam = examMap.get(row.examId);
      if (!exam || !PUBLISHED_EXAM_STATUSES.has(exam.status)) continue;
      if (args.examId && row.examId !== args.examId) continue;
      rows.push({
        examId: exam._id,
        examName: exam.name,
        examCode: exam.code,
        studentId: row.studentId,
        studentName: studentNames.get(row.studentId) ?? "Unknown student",
        className: classNames.get(row.classId) ?? "Class",
        sectionId: row.sectionId ?? null,
        sectionName: row.sectionId
          ? (sectionNames.get(row.sectionId) ?? null)
          : null,
        totalMax: row.totalMax,
        totalMarks: row.totalMarks,
        percentage: row.percentage,
        grade: row.grade,
        resultStatus: row.resultStatus,
        rank: row.rank ?? null,
      });
    }
    rows.sort(
      (a, b) =>
        a.examName.localeCompare(b.examName) ||
        (a.rank ?? 9_999) - (b.rank ?? 9_999),
    );

    return {
      items: rows,
      examList: exams
        .filter(
          (exam) =>
            (exam.status === "published" ||
              exam.status === "completed") &&
            exam.classIds.some((classId) => classIds.has(classId)),
        )
        .sort((a, b) => b.startDate - a.startDate)
        .map((exam) => ({ id: exam._id, name: exam.name, code: exam.code })),
      hasAssignments: covered.size > 0,
    };
  },
});
