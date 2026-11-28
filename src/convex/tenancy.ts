import { v } from "convex/values";
import { query } from "./_generated/server";
import { Id } from "./_generated/dataModel";
import { PermissionKey, roleLabel } from "./rbac";
import { appError } from "./lib/errors";
import { loadAccess, requirePermission } from "./lib/authz";

/**
 * Everything the signed-in person may enter. This is the only list the school
 * switcher offers; the client cannot invent a workspace by editing a URL.
 */
export const myWorkspaces = query({
  args: {},
  handler: async (ctx) => {
    const access = await loadAccess(ctx);

    const workspaces = [];
    for (const entry of access.memberships) {
      const membership = entry.membership;
      const organization = membership.organizationId
        ? await ctx.db.get(membership.organizationId)
        : null;
      const school = membership.schoolId
        ? await ctx.db.get(membership.schoolId)
        : null;
      const branch = membership.branchId
        ? await ctx.db.get(membership.branchId)
        : null;

      // A suspended or archived tenant cannot be entered even if a membership
      // row is still active.
      if (organization && organization.status !== "active") continue;
      if (school && school.status !== "active") continue;
      if (branch && branch.status !== "active") continue;

      const base = {
        membershipId: entry.membership._id,
        jobTitle: membership.jobTitle ?? null,
        roleKeys: entry.roleKeys,
        roleLabels: entry.roleKeys.map(roleLabel),
        permissions: entry.permissions as PermissionKey[],
      };

      // An organization-wide membership can enter any of its schools. Offer
      // each school as an explicit workspace so school-scoped invitations and
      // views are reachable without inventing a second membership.
      if (
        organization &&
        membership.scope === "organization" &&
        !membership.schoolId
      ) {
        workspaces.push({
          ...base,
          // Unique per expansion row: one membership can yield several
          // workspaces, so membershipId alone is not a usable React key or
          // switcher value.
          key: `${entry.membership._id}:${workspaceKey({
            organizationId: organization._id,
          })}`,
          scope: membership.scope,
          organizationId: organization._id,
          organizationName: organization.name,
          organizationSlug: organization.slug,
          schoolId: null,
          schoolName: null,
          branchId: null,
          branchName: null,
          label: organization.name,
        });

        const schools = await ctx.db
          .query("schools")
          .withIndex("by_organization", (q) =>
            q.eq("organizationId", organization._id),
          )
          .collect();
        for (const orgSchool of schools) {
          if (orgSchool.status !== "active") continue;
          workspaces.push({
            ...base,
            key: `${entry.membership._id}:${workspaceKey({
              organizationId: organization._id,
              schoolId: orgSchool._id,
            })}`,
            scope: "school",
            organizationId: organization._id,
            organizationName: organization.name,
            organizationSlug: organization.slug,
            schoolId: orgSchool._id,
            schoolName: orgSchool.name,
            branchId: null,
            branchName: null,
            label: orgSchool.name,
          });
        }
        continue;
      }

      workspaces.push({
        ...base,
        key: `${entry.membership._id}:${workspaceKey({
          organizationId: organization?._id ?? null,
          schoolId: school?._id ?? null,
          branchId: branch?._id ?? null,
        })}`,
        scope: membership.scope,
        organizationId: organization?._id ?? null,
        organizationName: organization?.name ?? null,
        organizationSlug: organization?.slug ?? null,
        schoolId: school?._id ?? null,
        schoolName: school?.name ?? null,
        branchId: branch?._id ?? null,
        branchName: branch?.name ?? null,
        label:
          school?.name ??
          organization?.name ??
          (membership.scope === "platform" ? "Vidhyanth Platform" : "Workspace"),
      });
    }

    workspaces.sort((a, b) => a.label.localeCompare(b.label));

    return {
      user: {
        id: access.userId,
        name: access.user.name ?? "",
        email: access.user.email ?? "",
      },
      workspaces,
      hasPlatformAccess: workspaces.some((entry) => entry.scope === "platform"),
    };
  },
});

/**
 * Validates the workspace encoded in the URL against the user's active
 * memberships and returns the permissions granted in that exact context.
 * Every route change passes through here, so switching schools is revalidated
 * server-side rather than trusted from the address bar.
 */
export const resolveWorkspace = query({
  args: {
    organizationId: v.optional(v.id("organizations")),
    schoolId: v.optional(v.id("schools")),
    branchId: v.optional(v.id("branches")),
  },
  handler: async (ctx, args) => {
    if (!args.organizationId && (args.schoolId || args.branchId)) {
      throw appError("VALIDATION", "A school context requires an organization.");
    }

    let organization = null;
    let school = null;
    let branch = null;

    if (args.organizationId) {
      organization = await ctx.db.get(args.organizationId);
      if (!organization || organization.status !== "active") {
        throw appError("NOT_FOUND", "That workspace is not available.");
      }
    }

    if (args.schoolId) {
      school = await ctx.db.get(args.schoolId);
      if (
        !school ||
        school.status !== "active" ||
        !organization ||
        school.organizationId !== organization._id
      ) {
        throw appError("NOT_FOUND", "That school is not available.");
      }
    }

    if (args.branchId) {
      branch = await ctx.db.get(args.branchId);
      if (
        !branch ||
        branch.status !== "active" ||
        !school ||
        branch.schoolId !== school._id
      ) {
        throw appError("NOT_FOUND", "That branch is not available.");
      }
    }

    const permission: PermissionKey = school ? "school.read" : "organization.read";

    const access = await requirePermission(ctx, {
      permission,
      organizationId: args.organizationId,
      schoolId: args.schoolId,
      branchId: args.branchId,
    });

    const permissions = Array.from(
      new Set(access.matched.flatMap((entry) => entry.permissions)),
    ) as PermissionKey[];

    const primary = access.matched[0];

    return {
      context: {
        organization: organization
          ? { id: organization._id, name: organization.name, slug: organization.slug }
          : null,
        school: school ? { id: school._id, name: school.name } : null,
        branch: branch ? { id: branch._id, name: branch.name } : null,
        scope: school ? "school" : organization ? "organization" : "platform",
      },
      membership: {
        id: primary.membership._id,
        scope: primary.membership.scope,
        jobTitle: primary.membership.jobTitle ?? null,
      },
      roleKeys: access.roleKeys,
      roleLabels: access.roleKeys.map(roleLabel),
      permissions,
      user: {
        id: access.userId,
        name: access.user.name ?? "",
        email: access.user.email ?? "",
      },
    };
  },
});

export function workspaceKey(ids: {
  organizationId?: Id<"organizations"> | null;
  schoolId?: Id<"schools"> | null;
  branchId?: Id<"branches"> | null;
}): string {
  return [ids.organizationId ?? "platform", ids.schoolId ?? "", ids.branchId ?? ""]
    .join("|")
    .replace(/\|+$/, "");
}
