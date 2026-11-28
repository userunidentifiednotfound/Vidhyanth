import { v } from "convex/values";
import { internal } from "./_generated/api";
import { Id } from "./_generated/dataModel";
import { action } from "./_generated/server";

interface PreparedInvitation {
  invitationId: Id<"invitations">;
  token: string;
  email: string;
  organizationName: string;
  schoolName?: string;
  roleLabels: string[];
  expiresAt: number;
}

interface InvitationResult {
  invitationId: Id<"invitations">;
  acceptPath: string;
  emailed: boolean;
  expiresAt: number;
}

/**
 * Creates an invitation and attempts delivery. The acceptance link is returned
 * to the authorized inviter so it can be shared manually when email delivery is
 * unavailable; the UI must state which happened.
 */
/**
 * Invites the first owner of a newly created organization.
 *
 * Only works while the tenant has no active member, and only for a platform
 * operator with `organization.update`. This closes the onboarding gap where a
 * brand-new tenant had nobody who could satisfy the normal invite permission.
 */
export const createFirstOwnerInvitation = action({
  args: {
    organizationId: v.id("organizations"),
    email: v.string(),
    invitedByName: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<InvitationResult> => {
    const prepared: PreparedInvitation = await ctx.runMutation(
      internal.invitations.prepareFirstOwner,
      args,
    );

    const delivery: { sent: boolean } = await ctx.runAction(
      internal.email.sendInvitation,
      {
        to: prepared.email,
        token: prepared.token,
        organizationName: prepared.organizationName,
        roleLabels: prepared.roleLabels,
        invitedByName: args.invitedByName,
      },
    );

    return {
      invitationId: prepared.invitationId,
      acceptPath: `/accept-invitation?token=${prepared.token}`,
      emailed: delivery.sent,
      expiresAt: prepared.expiresAt,
    };
  },
});

export const createInvitation = action({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.optional(v.id("schools")),
    email: v.string(),
    roleKeys: v.array(v.string()),
    invitedByName: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<InvitationResult> => {
    const prepared: PreparedInvitation = await ctx.runMutation(
      internal.invitations.prepare,
      args,
    );

    const delivery: { sent: boolean } = await ctx.runAction(
      internal.email.sendInvitation,
      {
        to: prepared.email,
        token: prepared.token,
        organizationName: prepared.organizationName,
        schoolName: prepared.schoolName,
        roleLabels: prepared.roleLabels,
        invitedByName: args.invitedByName,
      },
    );

    return {
      invitationId: prepared.invitationId,
      acceptPath: `/accept-invitation?token=${prepared.token}`,
      emailed: delivery.sent,
      expiresAt: prepared.expiresAt,
    };
  },
});
