import { v } from "convex/values";
import { internal } from "./_generated/api";
import { Id } from "./_generated/dataModel";
import { action } from "./_generated/server";

interface PreparedLinkInvitation {
  invitationId: Id<"portalLinkInvitations">;
  token: string;
  email: string;
  schoolName: string;
  studentName: string;
  roleLabel: string;
  expiresAt: number;
}

interface LinkInvitationResult {
  invitationId: Id<"portalLinkInvitations">;
  acceptPath: string;
  emailed: boolean;
  expiresAt: number;
}

/**
 * Creates a guardian/student account-link invitation and attempts delivery.
 * The acceptance link is returned to the authorized administrator so it can be
 * shared manually when email delivery is unavailable; the UI must state which
 * happened.
 */
export const createLinkInvitation = action({
  args: {
    organizationId: v.id("organizations"),
    schoolId: v.id("schools"),
    kind: v.union(v.literal("guardian"), v.literal("student")),
    studentId: v.id("students"),
    guardianId: v.optional(v.id("studentGuardians")),
    email: v.string(),
  },
  handler: async (ctx, args): Promise<LinkInvitationResult> => {
    const prepared: PreparedLinkInvitation = await ctx.runMutation(
      internal.portals.prepareLinkInvitation,
      args,
    );

    const delivery: { sent: boolean } = await ctx.runAction(
      internal.email.sendPortalLink,
      {
        to: prepared.email,
        token: prepared.token,
        schoolName: prepared.schoolName,
        studentName: prepared.studentName,
        roleLabel: prepared.roleLabel,
      },
    );

    return {
      invitationId: prepared.invitationId,
      acceptPath: `/accept-portal-link?token=${prepared.token}`,
      emailed: delivery.sent,
      expiresAt: prepared.expiresAt,
    };
  },
});
