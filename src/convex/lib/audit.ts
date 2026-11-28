import { v } from "convex/values";
import { Doc, Id } from "../_generated/dataModel";
import { internalMutation, MutationCtx } from "../_generated/server";
import { newCorrelationId } from "./tokens";

const SENSITIVE_KEY = /(password|secret|token|authorization|cookie|hash|session)/i;
const MAX_METADATA_KEYS = 20;
const MAX_STRING_LENGTH = 200;

export type AuditOutcome = "success" | "failure" | "denied";

export interface AuditEntry {
  actorUserId?: Id<"users">;
  actorEmail?: string;
  organizationId?: Id<"organizations">;
  schoolId?: Id<"schools">;
  branchId?: Id<"branches">;
  action: string;
  resourceType: string;
  resourceId?: string;
  outcome?: AuditOutcome;
  correlationId?: string;
  metadata?: Record<string, unknown>;
}

type Metadata = Record<string, string | number | boolean | null>;

/** Flat, length-capped metadata only. Secret-shaped keys are always dropped. */
export function redactMetadata(
  input: Record<string, unknown> | undefined,
): Metadata | undefined {
  if (!input) return undefined;
  const output: Metadata = {};
  for (const [key, value] of Object.entries(input)) {
    if (Object.keys(output).length >= MAX_METADATA_KEYS) break;
    if (SENSITIVE_KEY.test(key)) continue;
    if (typeof value === "string") {
      output[key] = value.slice(0, MAX_STRING_LENGTH);
    } else if (
      typeof value === "number" ||
      typeof value === "boolean" ||
      value === null
    ) {
      output[key] = value;
    }
  }
  return Object.keys(output).length > 0 ? output : undefined;
}

/**
 * Writes an audit record inside the caller's transaction. Callers provide the
 * tenant scope they already authorized; the helper never accepts raw secrets.
 */
export async function writeAudit(
  ctx: MutationCtx,
  entry: AuditEntry,
): Promise<Id<"auditLogs">> {
  return await ctx.db.insert("auditLogs", {
    actorUserId: entry.actorUserId,
    actorEmail: entry.actorEmail,
    organizationId: entry.organizationId,
    schoolId: entry.schoolId,
    branchId: entry.branchId,
    action: entry.action,
    resourceType: entry.resourceType,
    resourceId: entry.resourceId,
    outcome: entry.outcome ?? "success",
    correlationId: entry.correlationId ?? newCorrelationId(),
    metadata: redactMetadata(entry.metadata),
    createdAt: Date.now(),
  });
}

/** Used by actions (login, reset, email) that cannot insert directly. */
export const record = internalMutation({
  args: {
    actorUserId: v.optional(v.id("users")),
    actorEmail: v.optional(v.string()),
    organizationId: v.optional(v.id("organizations")),
    schoolId: v.optional(v.id("schools")),
    branchId: v.optional(v.id("branches")),
    action: v.string(),
    resourceType: v.string(),
    resourceId: v.optional(v.string()),
    outcome: v.union(
      v.literal("success"),
      v.literal("failure"),
      v.literal("denied"),
    ),
    correlationId: v.optional(v.string()),
    metadata: v.optional(
      v.record(
        v.string(),
        v.union(v.string(), v.number(), v.boolean(), v.null()),
      ),
    ),
  },
  handler: async (ctx, args) => {
    await writeAudit(ctx, {
      ...args,
      metadata: args.metadata,
    });
  },
});

export type AuditLog = Doc<"auditLogs">;
