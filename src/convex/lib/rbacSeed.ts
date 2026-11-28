import { Doc, Id } from "../_generated/dataModel";
import { MutationCtx } from "../_generated/server";
import {
  PERMISSIONS,
  PERMISSION_KEYS,
  ROLE_DEFINITIONS,
  ROLE_KEYS,
  RoleKey,
} from "../rbac";

export interface SeededRbac {
  roles: Map<string, Doc<"roles">>;
  permissions: Map<string, Doc<"permissions">>;
}

/**
 * Mirrors the code-defined catalogue into the database. Authorization always
 * reads the code catalogue; these rows support auditing, joins and future
 * custom roles. Idempotent and safe to call on every provisioning request.
 */
export async function ensureRbacSeeded(
  ctx: MutationCtx,
): Promise<SeededRbac> {
  const now = Date.now();
  const permissionDocs = await ctx.db.query("permissions").collect();
  const permissions = new Map(permissionDocs.map((doc) => [doc.key, doc]));

  for (const key of PERMISSION_KEYS) {
    if (permissions.has(key)) continue;
    const definition = PERMISSIONS[key];
    const id = await ctx.db.insert("permissions", {
      key,
      resource: definition.resource,
      action: definition.action,
      description: definition.description,
      createdAt: now,
    });
    permissions.set(key, {
      _id: id,
      _creationTime: now,
      key,
      resource: definition.resource,
      action: definition.action,
      description: definition.description,
      createdAt: now,
    });
  }

  const roleDocs = await ctx.db.query("roles").collect();
  const roles = new Map(roleDocs.map((doc) => [doc.key, doc]));

  for (const key of ROLE_KEYS) {
    if (roles.has(key)) continue;
    const definition = ROLE_DEFINITIONS[key as RoleKey];
    const id = await ctx.db.insert("roles", {
      key,
      name: definition.name,
      scope: definition.scope,
      description: definition.description,
      rank: definition.rank,
      isSystem: true,
      createdAt: now,
    });
    roles.set(key, {
      _id: id,
      _creationTime: now,
      key,
      name: definition.name,
      scope: definition.scope,
      description: definition.description,
      rank: definition.rank,
      isSystem: true,
      createdAt: now,
    });
  }

  const existingLinks = await ctx.db.query("rolePermissions").collect();
  const linkKeys = new Set(
    existingLinks.map((doc) => `${doc.roleId}:${doc.permissionId}`),
  );

  for (const roleKey of ROLE_KEYS) {
    const role = roles.get(roleKey);
    if (!role) continue;
    for (const permissionKey of ROLE_DEFINITIONS[roleKey].permissions) {
      const permission = permissions.get(permissionKey);
      if (!permission) continue;
      const linkKey = `${role._id}:${permission._id}`;
      if (linkKeys.has(linkKey)) continue;
      await ctx.db.insert("rolePermissions", {
        roleId: role._id,
        roleKey,
        permissionId: permission._id,
        permissionKey,
      });
      linkKeys.add(linkKey);
    }
  }

  return { roles, permissions };
}

export async function roleIdByKey(
  ctx: MutationCtx,
  key: RoleKey,
): Promise<Id<"roles">> {
  const seeded = await ensureRbacSeeded(ctx);
  const role = seeded.roles.get(key);
  if (!role) {
    throw new Error("RBAC catalogue is unavailable.");
  }
  return role._id;
}
