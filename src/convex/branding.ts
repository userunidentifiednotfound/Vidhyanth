/**
 * Phase 16 — school branding and white-label identity.
 *
 * Identity is stored in `schoolBranding` (one row per school) and the logo in
 * Convex file storage. Uploads are validated **on the server** from the stored
 * object's metadata (size and content type), never from the browser's claim,
 * and are readable to signed-out users only through the
 * `/branding/logo/<schoolId>` route — private documents are never exposed.
 *
 * Platform pages always keep Vidhyanth branding; only school-scoped surfaces
 * resolve a school identity.
 */
import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import { Doc, Id } from "./_generated/dataModel";
import {
  MutationCtx,
  QueryCtx,
  internalQuery,
  mutation,
  query,
} from "./_generated/server";
import { appError } from "./lib/errors";
import {
  assertTenantWritable,
  auditSchool,
  optionalEmail,
  optionalPhone,
  optionalText,
  schoolContext,
} from "./lib/school";

const ALLOWED_IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"] as const;
const MAX_LOGO_BYTES = 2 * 1024 * 1024;
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

const DEFAULT_PRIMARY = "#0f766e";
const DEFAULT_SECONDARY = "#f59e0b";

function brandColor(value: string | undefined, label: string): string | undefined {
  if (value === undefined) return undefined;
  const cleaned = value.trim();
  if (!cleaned) return undefined;
  if (!HEX_COLOR_RE.test(cleaned)) {
    throw appError("VALIDATION", `${label} must be a hex colour like #0f766e.`);
  }
  return cleaned.toLowerCase();
}

async function brandingRow(
  ctx: QueryCtx | MutationCtx,
  schoolId: Id<"schools">,
): Promise<Doc<"schoolBranding"> | null> {
  return await ctx.db
    .query("schoolBranding")
    .withIndex("by_school", (q) => q.eq("schoolId", schoolId))
    .unique();
}

function brandingView(
  school: Doc<"schools">,
  branding: Doc<"schoolBranding"> | null,
  logoUrl: string | null,
) {
  return {
    displayName: branding?.displayName ?? school.displayName ?? school.name,
    shortName: branding?.shortName ?? null,
    primaryColor: branding?.primaryColor ?? DEFAULT_PRIMARY,
    secondaryColor: branding?.secondaryColor ?? DEFAULT_SECONDARY,
    welcomeMessage: branding?.welcomeMessage ?? null,
    tagline: branding?.tagline ?? null,
    contactEmail: branding?.contactEmail ?? school.email ?? null,
    contactPhone: branding?.contactPhone ?? school.phone ?? null,
    addressLine:
      branding?.addressLine ??
      [school.addressLine1, school.city, school.state]
        .filter(Boolean)
        .join(", ") ??
      null,
    logoUrl,
    logoUpdatedAt: branding?.logoUpdatedAt ?? null,
    hasLogo: Boolean(branding?.logoStorageId),
    hasFavicon: Boolean(branding?.faviconStorageId),
  };
}

/** Logo URLs go through our route so storage ids stay private. */
function publicLogoUrl(schoolId: Id<"schools">, kind: "logo" | "favicon", version: number | undefined): string {
  const base = (process.env["CONVEX_SITE_URL"] ?? "").replace(/\/+$/, "");
  const stamp = version ? `?v=${version}` : "";
  if (kind === "favicon") return `${base}/branding/logo/${schoolId}/favicon${stamp}`;
  return `${base}/branding/logo/${schoolId}${stamp}`;
}

/**
 * Logo and brand colours for a school, resolved on the server for printed
 * documents such as ID cards.
 */
export async function schoolCardIdentity(
  ctx: QueryCtx | MutationCtx,
  schoolId: Id<"schools">,
): Promise<{
  logoUrl: string | null;
  primaryColor: string;
  secondaryColor: string;
}> {
  const branding = await brandingRow(ctx, schoolId);
  return {
    logoUrl: branding?.logoStorageId
      ? publicLogoUrl(schoolId, "logo", branding.logoUpdatedAt)
      : null,
    primaryColor: branding?.primaryColor ?? DEFAULT_PRIMARY,
    secondaryColor: branding?.secondaryColor ?? DEFAULT_SECONDARY,
  };
}

/* -------------------------------------------------------------------------- */
/* Admin settings                                                              */
/* -------------------------------------------------------------------------- */

export const schoolBrandingSettings = query({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "school.branding.manage",
    );
    const branding = await brandingRow(ctx, context.school._id);
    return {
      ...brandingView(
        context.school,
        branding,
        branding?.logoStorageId
          ? publicLogoUrl(context.school._id, "logo", branding.logoUpdatedAt)
          : null,
      ),
      schoolName: context.school.name,
      displayNameOverride: branding?.displayName ?? null,
      shortNameOverride: branding?.shortName ?? null,
      welcomeMessageOverride: branding?.welcomeMessage ?? null,
      taglineOverride: branding?.tagline ?? null,
      contactEmailOverride: branding?.contactEmail ?? null,
      contactPhoneOverride: branding?.contactPhone ?? null,
      addressLineOverride: branding?.addressLine ?? null,
      updatedAt: branding?.updatedAt ?? null,
    };
  },
});

export const updateSchoolBranding = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    displayName: v.optional(v.string()),
    shortName: v.optional(v.string()),
    primaryColor: v.optional(v.string()),
    secondaryColor: v.optional(v.string()),
    welcomeMessage: v.optional(v.string()),
    tagline: v.optional(v.string()),
    contactEmail: v.optional(v.string()),
    contactPhone: v.optional(v.string()),
    addressLine: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "school.branding.manage",
    );
    assertTenantWritable(context.organization, context.school);
    const displayName = optionalText(args.displayName, "Display name", 80);
    const shortName = optionalText(args.shortName, "Short name", 24);
    const primaryColor = brandColor(args.primaryColor, "Primary colour");
    const secondaryColor = brandColor(args.secondaryColor, "Secondary colour");
    const welcomeMessage = optionalText(
      args.welcomeMessage,
      "Welcome message",
      200,
    );
    const tagline = optionalText(args.tagline, "Tagline", 120);
    const contactEmail = optionalEmail(args.contactEmail, "Contact email");
    const contactPhone = optionalPhone(args.contactPhone, "Contact phone");
    const addressLine = optionalText(args.addressLine, "Address line", 200);

    const existing = await brandingRow(ctx, context.school._id);
    const now = Date.now();
    const patch = {
      displayName,
      shortName,
      primaryColor,
      secondaryColor,
      welcomeMessage,
      tagline,
      contactEmail,
      contactPhone,
      addressLine,
      updatedByUserId: context.access.userId,
      updatedAt: now,
    };
    if (existing) {
      await ctx.db.patch(existing._id, patch);
    } else {
      await ctx.db.insert("schoolBranding", {
        organizationId: context.school.organizationId,
        schoolId: context.school._id,
        ...patch,
        primaryColor: primaryColor ?? DEFAULT_PRIMARY,
        secondaryColor: secondaryColor ?? DEFAULT_SECONDARY,
        createdAt: now,
      });
    }

    await auditSchool(ctx, context, {
      action: "school.branding.updated",
      resourceType: "schoolBranding",
      resourceId: context.school._id,
      metadata: {
        fields: [
          displayName ? "displayName" : null,
          shortName ? "shortName" : null,
          primaryColor ? "primaryColor" : null,
          secondaryColor ? "secondaryColor" : null,
          welcomeMessage ? "welcomeMessage" : null,
          contactEmail ? "contactEmail" : null,
        ]
          .filter(Boolean)
          .join(","),
      },
    });
    return { ok: true };
  },
});

/** Short-lived upload URL, issued only to an authorized school administrator. */
export const generateLogoUploadUrl = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "school.branding.manage",
    );
    assertTenantWritable(context.organization, context.school);
    const uploadUrl = await ctx.storage.generateUploadUrl();
    return { uploadUrl };
  },
});

/** Records an uploaded image after validating its real metadata. */
export const setSchoolLogo = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    storageId: v.id("_storage"),
    kind: v.union(v.literal("logo"), v.literal("favicon")),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "school.branding.manage",
    );
    assertTenantWritable(context.organization, context.school);

    const metadata = await ctx.db.system.get("_storage", args.storageId);
    if (!metadata) {
      throw appError("VALIDATION", "That upload was not found.");
    }
    // Storage metadata carries the type in production; the blob itself is the
    // fallback for environments that only persist the file body.
    let contentType = metadata.contentType ?? "";
    if (!contentType) {
      const blob = await ctx.storage.get(args.storageId);
      contentType = blob?.type ?? "";
    }
    if (!ALLOWED_IMAGE_TYPES.includes(contentType as never)) {
      await ctx.storage.delete(args.storageId);
      throw appError(
        "VALIDATION",
        "Logos must be a PNG, JPEG or WebP image. SVG uploads are not accepted.",
      );
    }
    if (metadata.size > MAX_LOGO_BYTES) {
      await ctx.storage.delete(args.storageId);
      throw appError("VALIDATION", "Logos must be 2 MB or smaller.");
    }

    const existing = await brandingRow(ctx, context.school._id);
    const now = Date.now();

    // Never leave another tenant's or an older blob reachable.
    const previous =
      args.kind === "logo" ? existing?.logoStorageId : existing?.faviconStorageId;

    if (existing) {
      await ctx.db.patch(
        existing._id,
        args.kind === "logo"
          ? {
              logoStorageId: args.storageId,
              logoContentType: contentType,
              logoUpdatedAt: now,
              updatedAt: now,
              updatedByUserId: context.access.userId,
            }
          : {
              faviconStorageId: args.storageId,
              faviconContentType: contentType,
              updatedAt: now,
              updatedByUserId: context.access.userId,
            },
      );
    } else {
      await ctx.db.insert("schoolBranding", {
        organizationId: context.school.organizationId,
        schoolId: context.school._id,
        ...(args.kind === "logo"
          ? {
              logoStorageId: args.storageId,
              logoContentType: contentType,
              logoUpdatedAt: now,
            }
          : {
              faviconStorageId: args.storageId,
              faviconContentType: contentType,
            }),
        primaryColor: DEFAULT_PRIMARY,
        secondaryColor: DEFAULT_SECONDARY,
        updatedByUserId: context.access.userId,
        createdAt: now,
        updatedAt: now,
      });
    }
    if (previous && previous !== args.storageId) {
      await ctx.storage.delete(previous);
    }

    await auditSchool(ctx, context, {
      action: args.kind === "logo" ? "school.branding.logo_updated" : "school.branding.favicon_updated",
      resourceType: "schoolBranding",
      resourceId: context.school._id,
      metadata: { contentType, size: metadata.size },
    });
    return { ok: true, logoUrl: publicLogoUrl(context.school._id, args.kind, now) };
  },
});

export const removeSchoolLogo = mutation({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    kind: v.union(v.literal("logo"), v.literal("favicon")),
  },
  handler: async (ctx, args) => {
    const context = await schoolContext(
      ctx,
      args.organizationId,
      args.schoolId,
      "school.branding.manage",
    );
    const existing = await brandingRow(ctx, context.school._id);
    if (!existing) return { ok: true };
    const target =
      args.kind === "logo" ? existing.logoStorageId : existing.faviconStorageId;
    if (target) {
      await ctx.storage.delete(target);
    }
    await ctx.db.patch(
      existing._id,
      args.kind === "logo"
        ? {
            logoStorageId: undefined,
            logoContentType: undefined,
            logoUpdatedAt: undefined,
            updatedAt: Date.now(),
          }
        : {
            faviconStorageId: undefined,
            faviconContentType: undefined,
            updatedAt: Date.now(),
          },
    );
    await auditSchool(ctx, context, {
      action: "school.branding.logo_removed",
      resourceType: "schoolBranding",
      resourceId: context.school._id,
      metadata: { kind: args.kind },
    });
    return { ok: true };
  },
});

/* -------------------------------------------------------------------------- */
/* Public / login resolution                                                   */
/* -------------------------------------------------------------------------- */

/**
 * Public branding for a school slug. Used by the sign-in screen before a user
 * is authenticated; it exposes only presentational data and the logo route.
 */
export const publicBrandingBySlug = query({
  args: { slug: v.string() },
  handler: async (ctx, args) => {
    const slug = args.slug.trim().toLowerCase();
    if (!slug) return null;
    const schools = await ctx.db
      .query("schools")
      .filter((q) => q.eq(q.field("slug"), slug))
      .collect();
    const school = schools.find((row) => row.status === "active");
    if (!school) return null;
    const branding = await brandingRow(ctx, school._id);
    return {
      schoolId: school._id,
      schoolName: school.name,
      slug: school.slug,
      ...brandingView(
        school,
        branding,
        branding?.logoStorageId
          ? publicLogoUrl(school._id, "logo", branding.logoUpdatedAt)
          : null,
      ),
      faviconUrl: branding?.faviconStorageId
        ? publicLogoUrl(school._id, "favicon", branding.updatedAt)
        : null,
    };
  },
});

/** Branding for the signed-in user's schools (portal and dashboard chrome). */
export const mySchoolBranding = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) return [];
    const memberships = await ctx.db
      .query("memberships")
      .withIndex("by_user_status", (q) =>
        q.eq("userId", userId).eq("status", "active"),
      )
      .collect();
    const schoolIds = Array.from(
      new Set(
        memberships
          .map((membership) => membership.schoolId)
          .filter((value): value is Id<"schools"> => Boolean(value)),
      ),
    );
    const results = [];
    for (const schoolId of schoolIds) {
      const school = await ctx.db.get(schoolId);
      if (!school || school.status !== "active") continue;
      const branding = await brandingRow(ctx, schoolId);
      results.push({
        schoolId,
        organizationId: school.organizationId,
        schoolName: school.name,
        ...brandingView(
          school,
          branding,
          branding?.logoStorageId
            ? publicLogoUrl(schoolId, "logo", branding.logoUpdatedAt)
            : null,
        ),
      });
    }
    return results;
  },
});

/** Internal: the asset behind the public logo route. */
export const brandingAsset = internalQuery({
  args: {
    schoolId: v.id("schools"),
    kind: v.union(v.literal("logo"), v.literal("favicon")),
  },
  handler: async (ctx, args) => {
    const school = await ctx.db.get(args.schoolId);
    if (!school || school.status !== "active") return null;
    const branding = await brandingRow(ctx, args.schoolId);
    if (!branding) return null;
    const storageId =
      args.kind === "logo" ? branding.logoStorageId : branding.faviconStorageId;
    if (!storageId) return null;
    const contentType =
      args.kind === "logo"
        ? branding.logoContentType
        : branding.faviconContentType;
    return { storageId, contentType: contentType ?? "image/png" };
  },
});

/**
 * Resolves the branding a signed-in user should see for one school. Only
 * schools the user actually belongs to are returned, so branding can never be
 * chosen by a browser-supplied id for a school the user is not part of.
 */
export const brandingForMembership = query({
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
    const branding = await brandingRow(ctx, context.school._id);
    return {
      schoolId: context.school._id,
      schoolName: context.school.name,
      ...brandingView(
        context.school,
        branding,
        branding?.logoStorageId
          ? publicLogoUrl(context.school._id, "logo", branding.logoUpdatedAt)
          : null,
      ),
    };
  },
});
