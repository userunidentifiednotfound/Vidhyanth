import { v } from "convex/values";
import { query } from "./_generated/server";
import { requirePermission } from "./lib/authz";

/**
 * Audit records are append-only through application APIs: there is no update or
 * delete function. Only actors with `audit.read` in the relevant scope may read
 * them. Metadata was redacted at write time.
 */
export const list = query({
  args: {
    organizationId: v.optional(v.id("organizations")),
    schoolId: v.optional(v.id("schools")),
  },
  handler: async (ctx, args) => {
    await requirePermission(ctx, {
      permission: "audit.read",
      ...(args.organizationId ? { organizationId: args.organizationId } : {}),
      ...(args.schoolId ? { schoolId: args.schoolId } : {}),
    });

    const rows = args.organizationId
      ? await ctx.db
          .query("auditLogs")
          .withIndex("by_organization_created", (q) =>
            q.eq("organizationId", args.organizationId),
          )
          .order("desc")
          .take(150)
      : await ctx.db
          .query("auditLogs")
          .withIndex("by_created")
          .order("desc")
          .take(100);

    const enriched = [];
    for (const row of rows) {
      if (enriched.length >= 50) break;
      if (args.organizationId && row.organizationId !== args.organizationId) {
        continue;
      }
      // A school-scoped reader only sees events explicitly recorded for that
      // school, never another school's or the organization's activity.
      if (args.schoolId && row.schoolId !== args.schoolId) {
        continue;
      }
      const actor = row.actorUserId ? await ctx.db.get(row.actorUserId) : null;
      enriched.push({
        id: row._id,
        action: row.action,
        outcome: row.outcome,
        resourceType: row.resourceType,
        resourceId: row.resourceId ?? null,
        createdAt: row.createdAt,
        correlationId: row.correlationId,
        actorName: actor?.name ?? null,
        metadata: row.metadata ?? null,
      });
    }

    return enriched;
  },
});
