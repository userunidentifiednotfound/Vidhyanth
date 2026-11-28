import { Id } from "../_generated/dataModel";
import { MutationCtx } from "../_generated/server";
import { appError } from "./errors";
import { writeAudit } from "./audit";
import { ensureRbacSeeded } from "./rbacSeed";
import { slugify } from "./tokens";

export interface ProvisionInput {
  ownerUserId: Id<"users">;
  organizationName: string;
  schoolName: string;
  branchName?: string;
}

export interface ProvisionResult {
  organizationId: Id<"organizations">;
  schoolId: Id<"schools">;
  branchId?: Id<"branches">;
  membershipId: Id<"memberships">;
}

function cleanName(value: string, label: string): string {
  const name = value.trim().replace(/\s+/g, " ");
  if (name.length < 2 || name.length > 120) {
    throw appError("VALIDATION", `${label} must be 2–120 characters.`);
  }
  return name;
}

/**
 * Creates an organization, its first school (and optional branch), and the
 * owner's organization-wide membership with the School Owner role.
 *
 * Used by the authenticated self-serve flow and by the operator bootstrap
 * action. Callers are responsible for authentication/authorization decisions.
 */
export async function provisionOrganization(
  ctx: MutationCtx,
  input: ProvisionInput,
): Promise<ProvisionResult> {
  const organizationName = cleanName(
    input.organizationName,
    "Organization name",
  );
  const schoolName = cleanName(input.schoolName, "School name");
  const branchName = input.branchName?.trim()
    ? cleanName(input.branchName, "Branch name")
    : undefined;

  const seeded = await ensureRbacSeeded(ctx);
  const ownerRole = seeded.roles.get("school_owner");
  if (!ownerRole) {
    throw appError("NOT_FOUND", "The role catalogue is unavailable.");
  }

  const baseSlug = slugify(organizationName);
  let slug = baseSlug;
  for (let attempt = 2; attempt < 25; attempt += 1) {
    const existing = await ctx.db
      .query("organizations")
      .withIndex("by_slug", (q) => q.eq("slug", slug))
      .unique();
    if (!existing) break;
    slug = `${baseSlug}-${attempt}`;
  }
  const slugTaken = await ctx.db
    .query("organizations")
    .withIndex("by_slug", (q) => q.eq("slug", slug))
    .unique();
  if (slugTaken) {
    throw appError("CONFLICT", "That organization name is already in use.");
  }

  const now = Date.now();
  const organizationId = await ctx.db.insert("organizations", {
    name: organizationName,
    slug,
    status: "active",
    createdByUserId: input.ownerUserId,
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

  const branchId = branchName
    ? await ctx.db.insert("branches", {
        organizationId,
        schoolId,
        name: branchName,
        code: slugify(branchName, "main").slice(0, 24),
        status: "active",
        createdAt: now,
        updatedAt: now,
      })
    : undefined;

  const membershipId = await ctx.db.insert("memberships", {
    userId: input.ownerUserId,
    scope: "organization",
    organizationId,
    status: "active",
    jobTitle: "School Owner",
    createdByUserId: input.ownerUserId,
    createdAt: now,
    updatedAt: now,
  });

  await ctx.db.insert("membershipRoles", {
    membershipId,
    roleId: ownerRole._id,
    roleKey: "school_owner",
    organizationId,
    assignedByUserId: input.ownerUserId,
    assignedAt: now,
  });

  await writeAudit(ctx, {
    actorUserId: input.ownerUserId,
    organizationId,
    schoolId,
    branchId,
    action: "organization.created",
    resourceType: "organization",
    resourceId: organizationId,
    outcome: "success",
    metadata: { scope: "organization", seededOwnerRole: true },
  });

  return { organizationId, schoolId, branchId, membershipId };
}
