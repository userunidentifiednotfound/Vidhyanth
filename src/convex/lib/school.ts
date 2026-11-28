import { Doc, Id } from "../_generated/dataModel";
import { MutationCtx, QueryCtx } from "../_generated/server";
import { AuthorizedAccess, requirePermission } from "./authz";
import { writeAudit } from "./audit";
import { appError } from "./errors";
import {
  PermissionKey,
  ROLE_DEFINITIONS,
  canGrantRole,
} from "../rbac";

export type DbCtx = QueryCtx | MutationCtx;

export interface SchoolContext {
  access: AuthorizedAccess;
  school: Doc<"schools">;
  organization: Doc<"organizations">;
  permissions: Set<string>;
}

/**
 * The single entry point for every Phase 4 operation.
 *
 * Authorization is resolved from the signed-in user's active memberships for
 * the exact organization + school pair. The school must really belong to that
 * organization, so a valid membership in tenant A combined with a school id
 * from tenant B always fails.
 */
export async function schoolContext(
  ctx: DbCtx,
  organizationId: Id<"organizations">,
  schoolId: Id<"schools">,
  permission: PermissionKey,
): Promise<SchoolContext> {
  const access = await requirePermission(ctx, {
    permission,
    organizationId,
    schoolId,
  });

  const school = await ctx.db.get(schoolId);
  const organization = await ctx.db.get(organizationId);

  if (!school || !organization || school.organizationId !== organizationId) {
    throw appError("NOT_FOUND", "That school is not available.");
  }

  return {
    access,
    school,
    organization,
    permissions: permissionsOf(access),
  };
}

/** Writes are additionally blocked while a tenant is suspended or archived. */
export function assertTenantWritable(
  organization: Doc<"organizations">,
  school: Doc<"schools">,
): void {
  if (organization.status !== "active") {
    throw appError(
      "FORBIDDEN",
      "This organization is not active. Contact Vidhyanth support.",
    );
  }
  if (school.status !== "active") {
    throw appError(
      "FORBIDDEN",
      "This school is not active. Platform administrators control activation.",
    );
  }
}

export function permissionsOf(access: AuthorizedAccess): Set<string> {
  const granted = new Set<string>();
  for (const entry of access.matched) {
    for (const permission of entry.permissions) granted.add(permission);
  }
  return granted;
}

export async function auditSchool(
  ctx: MutationCtx,
  context: { access: AuthorizedAccess; school: Doc<"schools"> },
  entry: {
    action: string;
    resourceType: string;
    resourceId?: string;
    branchId?: Id<"branches">;
    metadata?: Record<string, unknown>;
    outcome?: "success" | "failure" | "denied";
  },
): Promise<void> {
  await writeAudit(ctx, {
    actorUserId: context.access.userId,
    actorEmail: context.access.user.email,
    organizationId: context.school.organizationId,
    schoolId: context.school._id,
    branchId: entry.branchId,
    action: entry.action,
    resourceType: entry.resourceType,
    resourceId: entry.resourceId,
    outcome: entry.outcome ?? "success",
    metadata: entry.metadata,
  });
}

/* -------------------------------------------------------------------------- */
/* Validation                                                                  */
/* -------------------------------------------------------------------------- */

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function text(
  value: string,
  label: string,
  min = 2,
  max = 160,
): string {
  const cleaned = value.trim().replace(/\s+/g, " ");
  if (cleaned.length < min || cleaned.length > max) {
    throw appError(
      "VALIDATION",
      `${label} must be between ${min} and ${max} characters.`,
    );
  }
  return cleaned;
}

/** Empty strings clear an optional text field. */
export function optionalText(
  value: string | undefined,
  label: string,
  max: number,
): string | undefined {
  if (value === undefined) return undefined;
  const cleaned = value.trim();
  if (!cleaned) return undefined;
  if (cleaned.length > max) {
    throw appError("VALIDATION", `${label} cannot exceed ${max} characters.`);
  }
  return cleaned;
}

export function optionalEmail(
  value: string | undefined,
  label: string,
): string | undefined {
  const cleaned = optionalText(value, label, 160);
  if (!cleaned) return undefined;
  if (!EMAIL_RE.test(cleaned)) {
    throw appError("VALIDATION", `${label} is not a valid email address.`);
  }
  return cleaned.toLowerCase();
}

export function optionalPhone(
  value: string | undefined,
  label: string,
): string | undefined {
  const cleaned = optionalText(value, label, 32);
  if (!cleaned) return undefined;
  if (!/^[+0-9()\-\s]{6,32}$/.test(cleaned)) {
    throw appError("VALIDATION", `${label} is not a valid phone number.`);
  }
  return cleaned;
}

export function optionalWebsite(
  value: string | undefined,
  label: string,
): string | undefined {
  const cleaned = optionalText(value, label, 200);
  if (!cleaned) return undefined;
  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      throw new Error("protocol");
    }
  } catch {
    throw appError("VALIDATION", `${label} must be a full http(s) URL.`);
  }
  return cleaned;
}

/** Normalizes a business code and rejects characters we cannot index safely. */
export function code(value: string, label: string, max = 24): string {
  const cleaned = value.trim().toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9_-]*$/.test(cleaned) || cleaned.length > max) {
    throw appError(
      "VALIDATION",
      `${label} may use letters, numbers, hyphens and underscores (max ${max}).`,
    );
  }
  return cleaned;
}

export function day(value: number, label: string): number {
  if (!Number.isFinite(value)) {
    throw appError("VALIDATION", `${label} is required.`);
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw appError("VALIDATION", `${label} is not a valid date.`);
  }
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

export function dateRange(
  startDate: number,
  endDate: number,
  label: string,
  allowSameDay = false,
): { startDate: number; endDate: number } {
  const start = day(startDate, `${label} start`);
  const end = day(endDate, `${label} end`);
  if (allowSameDay ? end < start : end <= start) {
    throw appError(
      "VALIDATION",
      `${label} must end after it starts.`,
    );
  }
  return { startDate: start, endDate: end };
}

export function containsRange(
  outerStart: number,
  outerEnd: number,
  innerStart: number,
  innerEnd: number,
): boolean {
  return innerStart >= outerStart && innerEnd <= outerEnd;
}

export function overlaps(
  aStart: number,
  aEnd: number,
  bStart: number,
  bEnd: number,
): boolean {
  return aStart < bEnd && bStart < aEnd;
}

export function oneOf<T extends string>(
  value: string,
  allowed: readonly T[],
  label: string,
): T {
  if (!(allowed as readonly string[]).includes(value)) {
    throw appError("VALIDATION", `${label} is not a supported option.`);
  }
  return value as T;
}

/**
 * Calendar date (YYYY-MM-DD) for an instant in the school's IANA timezone.
 * Transport trips are keyed by this local date, so a 06:00 IST boarding and the
 * office's own trip list agree even when UTC has not rolled over yet.
 */
export function localDate(instant: number, timeZone: string | undefined): string {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: timeZone || "UTC",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date(instant));
  } catch {
    return new Date(instant).toISOString().slice(0, 10);
  }
}

export function timezone(value: string): string {
  const cleaned = text(value, "Timezone", 2, 64);
  try {
    new Intl.DateTimeFormat("en", { timeZone: cleaned }).format(new Date());
  } catch {
    throw appError("VALIDATION", "Timezone must be a valid IANA time zone.");
  }
  return cleaned;
}

/** Collects per-field messages instead of failing on the first bad input. */
export function captureField<T>(
  errors: Record<string, string>,
  field: string,
  read: () => T,
  fallback: T,
): T {
  try {
    return read();
  } catch (error) {
    errors[field] = messageOf(error);
    return fallback;
  }
}

function messageOf(error: unknown): string {
  if (error && typeof error === "object" && "data" in error) {
    const data = (error as { data?: { message?: unknown } }).data;
    if (data && typeof data.message === "string") return data.message;
  }
  return "This value is not valid.";
}

/* -------------------------------------------------------------------------- */
/* Shared shapes                                                               */
/* -------------------------------------------------------------------------- */

export interface Paginated<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export function paginate<T>(
  items: T[],
  page: number,
  pageSize: number,
): Paginated<T> {
  const size = Math.min(Math.max(1, Math.trunc(pageSize) || 20), 50);
  const totalPages = Math.max(1, Math.ceil(items.length / size));
  const current = Math.min(Math.max(1, Math.trunc(page) || 1), totalPages);
  return {
    items: items.slice((current - 1) * size, current * size),
    total: items.length,
    page: current,
    pageSize: size,
    totalPages,
  };
}

export const PROFILE_FIELDS = [
  "name",
  "code",
  "schoolType",
  "addressLine1",
  "city",
  "state",
  "country",
  "email",
  "phone",
  "timezone",
  "defaultLanguage",
  "adminContactName",
  "adminContactEmail",
] as const;

export function profileState(school: Doc<"schools">): {
  percent: number;
  complete: boolean;
  missing: string[];
} {
  const missing = PROFILE_FIELDS.filter((field) => {
    const value = school[field];
    return !value || !String(value).trim();
  });
  const completed = PROFILE_FIELDS.length - missing.length;
  return {
    percent: Math.round((completed / PROFILE_FIELDS.length) * 100),
    complete: missing.length === 0,
    missing: [...missing],
  };
}

export function schoolMatchesMembership(
  membership: Doc<"memberships">,
  school: Doc<"schools">,
): boolean {
  if (!membership.organizationId) return false;
  if (membership.organizationId !== school.organizationId) return false;
  if (membership.schoolId) return membership.schoolId === school._id;
  return true;
}

export function roleOptionsFor(
  access: AuthorizedAccess,
  scope: "organization" | "school",
): {
  key: string;
  name: string;
  description: string;
  rank: number;
  permissionCount: number;
}[] {
  return Object.values(ROLE_DEFINITIONS)
    .filter((role) => role.scope === scope)
    .filter((role) => canGrantRole(access.roleKeys, role.key))
    .map((role) => ({
      key: role.key,
      name: role.name,
      description: role.description,
      rank: role.rank,
      permissionCount: role.permissions.length,
    }));
}

