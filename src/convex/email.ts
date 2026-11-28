"use node";

import { v } from "convex/values";
import { internal } from "./_generated/api";
import { internalAction } from "./_generated/server";

/**
 * Transactional email.
 *
 * Delivery goes through the project's configured integration gateway
 * (`VLY_INTEGRATION_KEY` + `VLY_INTEGRATION_BASE_URL` on the Convex
 * deployment). If those variables are absent, sending fails closed and the
 * caller reports a neutral result; the app never claims an email was sent.
 */

function gatewayBase(): string {
  return (
    process.env.VLY_INTEGRATION_BASE_URL || "https://integrations.vly.ai"
  ).replace(/\/+$/, "");
}

export function siteBase(): string {
  return (process.env.SITE_URL || "http://localhost:5173").replace(/\/+$/, "");
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

async function sendEmail(input: {
  to: string;
  subject: string;
  html: string;
  text: string;
}): Promise<boolean> {
  const key = process.env.VLY_INTEGRATION_KEY;
  if (!key) return false;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15_000);
  try {
    const response = await fetch(`${gatewayBase()}/v1/email/send`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
        "X-Vly-Version": "0.1.0",
      },
      body: JSON.stringify({
        to: [input.to],
        from: "noreply@project.freebuff.dev",
        subject: input.subject,
        html: input.html,
        text: input.text,
      }),
      signal: controller.signal,
    });
    return response.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timeout);
  }
}

function shell(title: string, body: string, cta?: { href: string; label: string }) {
  return `<!doctype html>
<html><body style="margin:0;background:#FFFCF4;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif;color:#242424;">
  <div style="max-width:520px;margin:0 auto;padding:40px 24px;">
    <p style="font-size:20px;font-weight:700;margin:0 0 28px;">vidhyanth<span style="color:#FF6115;">.</span></p>
    <div style="background:#FFFFFF;border:1px solid #E9E2D8;border-radius:24px;padding:32px;">
      <h1 style="font-size:26px;line-height:1.2;margin:0 0 16px;">${title}</h1>
      <div style="font-size:15px;line-height:1.6;color:#66615B;">${body}</div>
      ${
        cta
          ? `<p style="margin:28px 0 0;"><a href="${escapeHtml(cta.href)}" style="display:inline-block;background:#FF6115;color:#FFFFFF;text-decoration:none;font-weight:600;padding:14px 22px;border-radius:999px;">${escapeHtml(cta.label)}</a></p>`
          : ""
      }
    </div>
    <p style="font-size:12px;line-height:1.6;color:#66615B;margin:20px 0 0;">If you were not expecting this email, you can ignore it.</p>
  </div>
</body></html>`;
}

export const sendPasswordReset = internalAction({
  args: { to: v.string(), token: v.string() },
  handler: async (ctx, args) => {
    const url = `${siteBase()}/reset-password?token=${encodeURIComponent(args.token)}`;
    const sent = await sendEmail({
      to: args.to,
      subject: "Reset your Vidhyanth password",
      text: `Reset your Vidhyanth password within 30 minutes: ${url}`,
      html: shell(
        "Reset your password",
        "Use the button below to choose a new password. This link can be used once and expires in 30 minutes.",
        { href: url, label: "Choose a new password" },
      ),
    });

    await ctx.runMutation(internal.lib.audit.record, {
      action: "auth.password_reset.email",
      resourceType: "user",
      outcome: sent ? "success" : "failure",
      metadata: { channel: "email" },
    });

    return { sent };
  },
});

/** Portal (parent/student) account-link invitation. */
export const sendPortalLink = internalAction({
  args: {
    to: v.string(),
    token: v.string(),
    schoolName: v.string(),
    studentName: v.string(),
    roleLabel: v.string(),
  },
  handler: async (ctx, args) => {
    const url = `${siteBase()}/accept-portal-link?token=${encodeURIComponent(args.token)}`;
    const sent = await sendEmail({
      to: args.to,
      subject: `Link your account at ${args.schoolName} on Vidhyanth`,
      text: `A school administrator linked your account to ${args.studentName} at ${args.schoolName} as ${args.roleLabel}. Accept within 7 days: ${url}`,
      html: shell(
        `Link your account at ${escapeHtml(args.schoolName)}`,
        `<p style="margin:0 0 12px;">A school administrator linked this address to <strong>${escapeHtml(args.studentName)}</strong> as <strong>${escapeHtml(args.roleLabel)}</strong>.</p><p style="margin:0;">Sign in (or sign up) with this email address, then accept within 7 days. The link works once.</p>`,
        { href: url, label: "Accept and open my workspace" },
      ),
    });

    await ctx.runMutation(internal.lib.audit.record, {
      action: "portal_link.email",
      resourceType: "portal_link_invitation",
      outcome: sent ? "success" : "failure",
      metadata: { channel: "email" },
    });

    return { sent };
  },
});

export const sendInvitation = internalAction({
  args: {
    to: v.string(),
    organizationName: v.string(),
    schoolName: v.optional(v.string()),
    roleLabels: v.array(v.string()),
    token: v.string(),
    invitedByName: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const url = `${siteBase()}/accept-invitation?token=${encodeURIComponent(args.token)}`;
    const place = args.schoolName
      ? `${args.schoolName} (${args.organizationName})`
      : args.organizationName;
    const roles = args.roleLabels.join(", ");

    const sent = await sendEmail({
      to: args.to,
      subject: `You are invited to ${place} on Vidhyanth`,
      text: `${args.invitedByName ?? "A school administrator"} invited you to ${place} as ${roles}. Accept within 7 days: ${url}`,
      html: shell(
        `You are invited to ${escapeHtml(place)}`,
        `<p style="margin:0 0 12px;">${escapeHtml(args.invitedByName ?? "A school administrator")} invited you to join Vidhyanth as <strong>${escapeHtml(roles)}</strong>.</p><p style="margin:0;">This invitation expires in 7 days.</p>`,
        { href: url, label: "Accept invitation" },
      ),
    });

    await ctx.runMutation(internal.lib.audit.record, {
      action: "invitation.email",
      resourceType: "invitation",
      outcome: sent ? "success" : "failure",
      metadata: { channel: "email", scopedToSchool: Boolean(args.schoolName) },
    });

    return { sent };
  },
});
