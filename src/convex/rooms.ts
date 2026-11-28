import { v } from "convex/values";
import { Doc, Id } from "./_generated/dataModel";
import { mutation, query, type MutationCtx } from "./_generated/server";
import {
  auditSchool,
  oneOf,
  paginate,
  schoolContext,
  text,
} from "./lib/school";
import {
  RESOURCE_TYPES,
  resourceTypeLabel,
  resourceCapacityLine,
} from "../lib/resourceTypes";
import { appError, appFieldErrors } from "./lib/errors";

/**
 * Rooms and resources are two separate tables with identical shapes (the schema
 * keeps physical rooms in `rooms` and other resources such as laboratories,
 * auditoria, sports facilities in `resources`). This module manages both with
 * the same controlled vocabulary and validation rules.
 *
 * resourceType is validated against RESOURCE_TYPES on every create/update.
 */

export const rooms = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    branchId: v.optional(v.id("branches")),
    resourceType: v.optional(v.array(v.string())),
    capacityMin: v.optional(v.number()),
    capacityMax: v.optional(v.number()),
    status: v.optional(v.string()),
    search: v.optional(v.string()),
    codeOnly: v.optional(v.boolean()),
    page: v.optional(v.number()),
    pageSize: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "academic.read",
    );
    const { school } = context;

    const all = await ctx.db
      .query("rooms")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const branches = await ctx.db
      .query("branches")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const branchNames = new Map(branches.map((b) => [b._id, b.name]));

    const typeFilter = (args.resourceType ?? []).filter(
      (t) => RESOURCE_TYPES.includes(t as (typeof RESOURCE_TYPES)[number]),
    );
    const statusFilter =
      args.status && args.status !== "all" ? args.status : null;
    const search = (args.search ?? "").trim().toLowerCase();
    const codeOnly = Boolean(args.codeOnly);

    const filtered = all.filter((r) => {
      if (args.branchId && r.branchId !== args.branchId) return false;
      if (typeFilter.length > 0) {
        if (!r.resourceType.some((t) => typeFilter.includes(t))) return false;
      }
      if (statusFilter && r.status !== statusFilter) return false;
      if (args.capacityMin != null && (r.capacity ?? 0) < args.capacityMin)
        return false;
      if (args.capacityMax != null && (r.capacity ?? Infinity) > args.capacityMax)
        return false;
      if (codeOnly) return r.code != null;
      if (!search) return true;
      const haystack = `${r.name} ${r.code ?? ""} ${r.resourceType.join(" ")}`.toLowerCase();
      return haystack.includes(search);
    });

    const page = paginate(filtered, args.page ?? 1, args.pageSize ?? 20);

    return {
      ...page,
      items: page.items.map((r) => ({
        id: r._id,
        name: r.name,
        code: r.code,
        resourceType: r.resourceType,
        resourceTypeLabel: resourceTypeLabel(r.resourceType),
        capacity: r.capacity,
        capacityLine: resourceCapacityLine(r.capacity, resourceTypeLabel(r.resourceType)),
        notes: r.notes,
        branchId: r.branchId,
        branchName: r.branchId != null ? branchNames.get(r.branchId) ?? null : null,
        status: r.status,
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
      })),
      branches: branches
        .filter((b) => b.status !== "archived")
        .map((b) => ({ id: b._id, name: b.name }))
        .sort((a, b) => a.name.localeCompare(b.name)),
      counts: {
        total: all.length,
        active: all.filter((r) => r.status === "active").length,
        inactive: all.filter((r) => r.status === "inactive").length,
        withCode: all.filter((r) => r.code != null).length,
      },
      canManage: context.permissions.has("academic.resource.manage"),
    };
  },
});

export const resources = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    branchId: v.optional(v.id("branches")),
    resourceType: v.optional(v.array(v.string())),
    capacityMin: v.optional(v.number()),
    capacityMax: v.optional(v.number()),
    status: v.optional(v.string()),
    search: v.optional(v.string()),
    codeOnly: v.optional(v.boolean()),
    page: v.optional(v.number()),
    pageSize: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "academic.read",
    );
    const { school } = context;

    const all = await ctx.db
      .query("resources")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const branches = await ctx.db
      .query("branches")
      .withIndex("by_school", (q) => q.eq("schoolId", school._id))
      .collect();
    const branchNames = new Map(branches.map((b) => [b._id, b.name]));

    const typeFilter = (args.resourceType ?? []).filter(
      (t) => RESOURCE_TYPES.includes(t as (typeof RESOURCE_TYPES)[number]),
    );
    const statusFilter =
      args.status && args.status !== "all" ? args.status : null;
    const search = (args.search ?? "").trim().toLowerCase();
    const codeOnly = Boolean(args.codeOnly);

    const filtered = all.filter((r) => {
      if (args.branchId && r.branchId !== args.branchId) return false;
      if (typeFilter.length > 0) {
        if (!r.resourceType.some((t) => typeFilter.includes(t))) return false;
      }
      if (statusFilter && r.status !== statusFilter) return false;
      if (args.capacityMin != null && (r.capacity ?? 0) < args.capacityMin)
        return false;
      if (args.capacityMax != null && (r.capacity ?? Infinity) > args.capacityMax)
        return false;
      if (codeOnly) return r.code != null;
      if (!search) return true;
      const haystack = `${r.name} ${r.code ?? ""} ${r.resourceType.join(" ")}`.toLowerCase();
      return haystack.includes(search);
    });

    const page = paginate(filtered, args.page ?? 1, args.pageSize ?? 20);

    return {
      ...page,
      items: page.items.map((r) => ({
        id: r._id,
        name: r.name,
        code: r.code,
        resourceType: r.resourceType,
        resourceTypeLabel: resourceTypeLabel(r.resourceType),
        capacity: r.capacity,
        capacityLine: resourceCapacityLine(r.capacity, resourceTypeLabel(r.resourceType)),
        notes: r.notes,
        branchId: r.branchId,
        branchName: r.branchId != null ? branchNames.get(r.branchId) ?? null : null,
        status: r.status,
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
      })),
      branches: branches
        .filter((b) => b.status !== "archived")
        .map((b) => ({ id: b._id, name: b.name }))
        .sort((a, b) => a.name.localeCompare(b.name)),
      counts: {
        total: all.length,
        active: all.filter((r) => r.status === "active").length,
        inactive: all.filter((r) => r.status === "inactive").length,
        withCode: all.filter((r) => r.code != null).length,
      },
      canManage: context.permissions.has("academic.resource.manage"),
    };
  },
});

export const room = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    roomId: v.id("rooms"),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "academic.read",
    );
    const { school } = context;

    const r = await ctx.db.get(args.roomId);
    if (
      !r ||
      r.schoolId !== school._id ||
      r.organizationId !== school.organizationId
    ) {
      throw appError("NOT_FOUND", "That room is not available.");
    }
    return {
      id: r._id,
      name: r.name,
      code: r.code,
      resourceType: r.resourceType,
      capacity: r.capacity,
      notes: r.notes,
      branchId: r.branchId,
      status: r.status,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
    };
  },
});

export const resource = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    resourceId: v.id("resources"),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "academic.read",
    );
    const { school } = context;

    const r = await ctx.db.get(args.resourceId);
    if (
      !r ||
      r.schoolId !== school._id ||
      r.organizationId !== school.organizationId
    ) {
      throw appError("NOT_FOUND", "That resource is not available.");
    }
    return {
      id: r._id,
      name: r.name,
      code: r.code,
      resourceType: r.resourceType,
      capacity: r.capacity,
      notes: r.notes,
      branchId: r.branchId,
      status: r.status,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
    };
  },
});

// Shared mutation helpers so rooms/resources stay consistent.
async function upsertRoomOrResource(
  ctx: MutationCtx,
  context: { access: Awaited<ReturnType<typeof schoolContext>>["access"]; school: Doc<"schools"> },
  table: "rooms" | "resources",
  args: {
    name: string;
    code: string | null;
    resourceType: string[];
    capacity: number | null;
    notes: string | null;
    branchId: Id<"branches"> | null;
  },
  existingId: Id<"rooms"> | Id<"resources"> | null,
): Promise<Id<"rooms"> | Id<"resources">> {
  const errors: Record<string, string> = {};
  let name = "";
  try {
    name = text(args.name, "Name", 2, 160);
  } catch {
    errors.name = "Enter a name between 2 and 160 characters.";
  }
  let code: string | null = null;
  if (args.code != null) {
    try {
      code = args.code.trim().toUpperCase();
      if (!/^[A-Z0-9][A-Z0-9_-]*$/.test(code) || code.length > 24) {
        errors.code = "Use letters, numbers, hyphens or underscores (max 24).";
      }
    } catch {
      errors.code = "Enter a code.";
    }
  }
  let resourceType: string[] = [];
  try {
    resourceType = args.resourceType.filter(
      (t: string) => RESOURCE_TYPES.includes(t as (typeof RESOURCE_TYPES)[number]),
    );
    if (resourceType.length === 0) errors.resourceType = "Select at least one resource type.";
    const unique = new Set(resourceType);
    if (unique.size !== resourceType.length) errors.resourceType = "Resource type must not repeat.";
  } catch {
    errors.resourceType = "Resource type must be selected.";
  }
  let capacity: number | null = null;
  if (args.capacity != null) {
    if (
      !Number.isInteger(args.capacity) ||
      args.capacity < 1 ||
      args.capacity > 10000
    ) {
      errors.capacity = "Capacity must be a whole number from 1 to 10000.";
    } else {
      capacity = args.capacity;
    }
  }
  let notes: string | null = null;
  if (args.notes != null) {
    notes = args.notes.trim();
    if (notes.length > 500) errors.notes = "Notes cannot exceed 500 characters.";
  }
  if (Object.keys(errors).length > 0) appFieldErrors(errors);

  const now = Date.now();

  // duplicate checks before any write
  if (existingId == null) {
    const siblings = await ctx.db
      .query(table)
      .withIndex("by_school", (q) => q.eq("schoolId", context.school._id))
      .collect();
    if (code != null && siblings.some((s) => s.code === code)) {
      appFieldErrors({ code: `That ${table === "rooms" ? "room" : "resource"} code is already in use.` });
    }
    if (
      siblings.some(
        (s) =>
          s.name.toLowerCase() === name.toLowerCase() &&
          s.branchId === args.branchId &&
          s.resourceType.join(",") === resourceType.join(","),
      )
    ) {
      appFieldErrors({
        name: `A ${table === "rooms" ? "room" : "resource"} with that name, type and branch already exists.`,
      });
    }
  }    if (existingId != null) {
    await ctx.db.patch(existingId, {
      name,
      code: code ?? undefined,
      resourceType,
      capacity: capacity ?? undefined,
      notes: notes && notes.length > 0 ? notes : undefined,
      branchId: args.branchId ?? undefined,
      updatedAt: now,
    });
    await auditSchool(ctx, context, {
      action: "room_resource.updated",
      resourceType: table === "rooms" ? "room" : "resource",
      resourceId: existingId,
      metadata: {
        name,
        code: code,
        resourceType,
        capacity,
        branchId: args.branchId ?? null,
      },
    });
    return existingId;
  }
  const id = await ctx.db.insert(table, {
    organizationId: context.school.organizationId,
    schoolId: context.school._id,
    name,
    code: code ?? undefined,
    resourceType,
    capacity: capacity ?? undefined,
    notes: notes && notes.length > 0 ? notes : undefined,
    branchId: args.branchId ?? undefined,
    status: "active",
    createdAt: now,
    updatedAt: now,
  });


  await auditSchool(ctx, context, {
    action: "room_resource.created",
    resourceType: table === "rooms" ? "room" : "resource",
    resourceId: id,
    metadata: {
      name,
      code: code,
      resourceType,
      capacity,
      branchId: args.branchId,
    },
  });

  return id;
}

export const createRoom = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    name: v.string(),
    code: v.union(v.string(), v.null()),
    resourceType: v.array(v.string()),
    capacity: v.union(v.number(), v.null()),
    notes: v.union(v.string(), v.null()),
    branchId: v.union(v.id("branches"), v.null()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "academic.resource.manage",
    );
    const { school } = context;

    let branchId: Id<"branches"> | null = null;
    if (args.branchId != null) {
      const branch = await ctx.db.get(args.branchId);
      if (
        !branch ||
        branch.schoolId !== school._id ||
        branch.organizationId !== school.organizationId
      ) {
        throw appError(
          "VALIDATION",
          "That branch does not belong to this school.",
        );
      }
      branchId = args.branchId;
    }

    const id = await upsertRoomOrResource(
      ctx,
      context,
      "rooms",
      {
        name: args.name,
        code: args.code,
        resourceType: args.resourceType,
        capacity: args.capacity,
        notes: args.notes,
        branchId,
      },
      null,
    );
    return { roomId: id as Id<"rooms"> };
  },
});

export const updateRoom = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    roomId: v.id("rooms"),
    name: v.string(),
    code: v.union(v.string(), v.null()),
    resourceType: v.array(v.string()),
    capacity: v.union(v.number(), v.null()),
    notes: v.union(v.string(), v.null()),
    branchId: v.union(v.id("branches"), v.null()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "academic.resource.manage",
    );
    const { school } = context;

    const r = await ctx.db.get(args.roomId);
    if (
      !r ||
      r.schoolId !== school._id ||
      r.organizationId !== school.organizationId
    ) {
      throw appError("NOT_FOUND", "That room is not available.");
    }

    let branchId: Id<"branches"> | null = r.branchId ?? null;
    if (args.branchId != null) {
      const branch = await ctx.db.get(args.branchId);
      if (
        !branch ||
        branch.schoolId !== school._id ||
        branch.organizationId !== school.organizationId
      ) {
        throw appError(
          "VALIDATION",
          "That branch does not belong to this school.",
        );
      }
      branchId = args.branchId;
    }

    await upsertRoomOrResource(
      ctx,
      context,
      "rooms",
      {
        name: args.name,
        code: args.code,
        resourceType: args.resourceType,
        capacity: args.capacity,
        notes: args.notes,
        branchId,
      },
      args.roomId,
    );
    return { ok: true };
  },
});

export const setRoomStatus = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    roomId: v.id("rooms"),
    status: v.string(),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "academic.resource.manage",
    );
    const { school } = context;

    const r = await ctx.db.get(args.roomId);
    if (
      !r ||
      r.schoolId !== school._id ||
      r.organizationId !== school.organizationId
    ) {
      throw appError("NOT_FOUND", "That room is not available.");
    }
    const status = oneOf(args.status, ["active", "inactive"], "Status");

    if (r.status === status) return { ok: true };

    await ctx.db.patch(args.roomId, {
      status,
      updatedAt: Date.now(),
    });

    await auditSchool(ctx, context, {
      action:
        status === "active"
          ? "room.reactivated"
          : "room.deactivated",
      resourceType: "room",
      resourceId: args.roomId,
      metadata: { name: r.name, status },
    });

    return { ok: true };
  },
});

export const createResource = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    name: v.string(),
    code: v.union(v.string(), v.null()),
    resourceType: v.array(v.string()),
    capacity: v.union(v.number(), v.null()),
    notes: v.union(v.string(), v.null()),
    branchId: v.union(v.id("branches"), v.null()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "academic.resource.manage",
    );
    const { school } = context;

    let branchId: Id<"branches"> | null = null;
    if (args.branchId != null) {
      const branch = await ctx.db.get(args.branchId);
      if (
        !branch ||
        branch.schoolId !== school._id ||
        branch.organizationId !== school.organizationId
      ) {
        throw appError(
          "VALIDATION",
          "That branch does not belong to this school.",
        );
      }
      branchId = args.branchId;
    }

    const id = await upsertRoomOrResource(
      ctx,
      context,
      "resources",
      {
        name: args.name,
        code: args.code,
        resourceType: args.resourceType,
        capacity: args.capacity,
        notes: args.notes,
        branchId,
      },
      null,
    );
    return { resourceId: id as Id<"resources"> };
  },
});

export const updateResource = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    resourceId: v.id("resources"),
    name: v.string(),
    code: v.union(v.string(), v.null()),
    resourceType: v.array(v.string()),
    capacity: v.union(v.number(), v.null()),
    notes: v.union(v.string(), v.null()),
    branchId: v.union(v.id("branches"), v.null()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "academic.resource.manage",
    );
    const { school } = context;

    const r = await ctx.db.get(args.resourceId);
    if (
      !r ||
      r.schoolId !== school._id ||
      r.organizationId !== school.organizationId
    ) {
      throw appError("NOT_FOUND", "That resource is not available.");
    }

    let branchId: Id<"branches"> | null = r.branchId ?? null;
    if (args.branchId != null) {
      const branch = await ctx.db.get(args.branchId);
      if (
        !branch ||
        branch.schoolId !== school._id ||
        branch.organizationId !== school.organizationId
      ) {
        throw appError(
          "VALIDATION",
          "That branch does not belong to this school.",
        );
      }
      branchId = args.branchId;
    }

    await upsertRoomOrResource(
      ctx,
      context,
      "resources",
      {
        name: args.name,
        code: args.code,
        resourceType: args.resourceType,
        capacity: args.capacity,
        notes: args.notes,
        branchId,
      },
      args.resourceId,
    );
    return { ok: true };
  },
});

export const setResourceStatus = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    resourceId: v.id("resources"),
    status: v.string(),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "academic.resource.manage",
    );
    const { school } = context;

    const r = await ctx.db.get(args.resourceId);
    if (
      !r ||
      r.schoolId !== school._id ||
      r.organizationId !== school.organizationId
    ) {
      throw appError("NOT_FOUND", "That resource is not available.");
    }
    const status = oneOf(args.status, ["active", "inactive"], "Status");

    if (r.status === status) return { ok: true };

    await ctx.db.patch(args.resourceId, {
      status,
      updatedAt: Date.now(),
    });

    await auditSchool(ctx, context, {
      action:
        status === "active"
          ? "resource.reactivated"
          : "resource.deactivated",
      resourceType: "resource",
      resourceId: args.resourceId,
      metadata: { name: r.name, status },
    });

    return { ok: true };
  },
});
