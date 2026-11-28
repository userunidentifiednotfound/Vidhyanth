# Vidhyanth — Super Admin Operations Guide

Release 1.0 · October 31, 2026

This guide is for platform operators working in `/app/platform`. It describes
what each screen does, which actions are audited, and what the console
deliberately cannot do.

## 1. Getting access

1. A platform owner (`super_admin`) opens **People → Platform Roles**.
2. They pick an existing account and assign one or more platform roles.
3. The person signs in normally; the console link appears when their platform
   membership grants a platform permission.

Platform roles never grant school-record access. A platform operator who needs
tenant access must be invited by that tenant as a member.

## 2. Dashboard

**Overview → Platform Dashboard** shows:

- organization counts (total, active, suspended, archived, awaiting onboarding)
- school and branch counts
- account counts and pending invitations
- subscription lifecycle counts (trial, active, past due, suspended, cancelled,
  expired)
- real SaaS revenue: invoiced, collected, outstanding, refunded
- six-month organisation/school growth and monthly collected revenue
- plan distribution and the sales/onboarding pipeline
- recent audited activity and items that need attention

Every value is computed from persisted records. If no billing exists, the
revenue panel says so instead of inventing numbers. The reporting window
selector (7/30/90 days) affects the period-scoped figures; lifetime revenue
totals are labelled as lifetime.

## 3. Organizations

**Organizations → Organization Directory**

- Search by name or slug, filter by status.
- Create an organization with its first school and optional branch. No
  privileged account is created: invite the school owner through the normal
  invitation flow.
- Lifecycle: `active → suspended → active`, and `archived`.
- Suspension requires a reason and is audited. Suspended tenants keep all data,
  lose workspace access, and are excluded from onboarding counts.
- Reactivating a school requires its parent organization to be active first.

**Organization detail** adds schools, branches, members, pending invitations,
the platform subscription and recent audit history, plus renaming.

## 4. Schools

**Organizations → School Directory**

- Platform-wide list with search, organization filter and status filter.
- Detail shows the parent organization, branches, members and lifecycle.
- Activation/suspension is allowed only where the data model supports it, and
  is audited with the previous status and reason.
- The control plane never edits academic or financial records.

## 5. People

**User Directory** — every account with status, platform roles, membership
count and last sign-in where recorded. Suspending or deactivating an account
blocks sign-in immediately, requires a reason, and is audited. Operators cannot
change their own account, nor an account at or above their own platform rank.

**Memberships** — read-only directory of every membership across the platform,
filterable by scope, status and free text. Use it to answer “who belongs where”
without opening a tenant. Changes are made in the tenant or on the platform
roles screen.

**Platform Roles** — assign or remove platform roles. Rules enforced server-side:

- a role can only be granted by someone with a strictly higher rank;
- platform roles cannot be granted to a school membership;
- you cannot change your own roles.

## 6. Monetization

**Plans, Subscriptions and Invoices** is the Phase 12 control plane and remains
the single source of truth for SaaS billing.

- **Plans** — create, edit and archive. Editing bumps the plan version;
  existing subscribers keep the commercial snapshot they agreed to.
- **Subscriptions** — assign a plan, start a trial, cancel immediately or at
  period end, override a status with a reason, and run lifecycle processing on
  demand.
- **Invoices** — issue for a billing period, void an unpaid invoice with a
  reason, and export a bounded CSV. Issuance is idempotent per subscription and
  period.
- **Payments** — record manual payments against an invoice. Settling the
  outstanding balance restores a suspended or past-due subscription. No online
  payment provider is connected.
- **Entitlements** — plan limits and live usage are shown from
  `resolveSubscription`; over-limit organisations surface as violations.

If no scheduler is configured, renewals, trial expiry and grace expiry happen
only when an operator runs the lifecycle action. The UI says this explicitly
and never claims automatic renewal.

## 7. Governance

**Audit Logs** shows actor, action, resource type, organization, outcome,
timestamp and metadata. Sensitive records are read-only. Audit metadata is
sanitized on write: passwords, tokens and session cookies never appear.

Entries are written for organization/school lifecycle changes, account status
changes, role changes, plan edits, subscription changes, invoice/payment
operations, support notes and platform settings.

## 8. Operations

- **Support Center** — the existing ticket queue with internal notes. Support
  staff can read tenant configuration but not audit history, billing or
  lifecycle mutations.
- **Platform Health** — live checks against this deployment. Unconfigured
  integrations render as “Not configured”; no CPU/RAM/uptime numbers are
  invented.
- **Platform Settings** — a whitelist of server-side settings. Secrets and
  environment variables are never exposed to the browser.
- **Leads and Demos** — the sales pipeline, with idempotent conversion into an
  organization.

## 9. Common procedures

**Onboard a customer**

1. Create the organization and first school.
2. Invite the school owner from the tenant invitation flow.
3. Assign a plan and, if appropriate, start a trial.
4. Confirm the owner can sign in and reach their workspace.

**Suspend for non-payment**

1. Confirm the outstanding invoice in Monetization.
2. Suspend the organization with a clear reason; data is preserved.
3. When payment is recorded and the invoice is settled, the subscription is
   restored; reactivate the organization explicitly.

**Offboard an operator**

1. Remove their platform roles (People → Platform Roles).
2. If needed, suspend the account.
3. Confirm the audit log records both actions.

## 10. Limits of this release

- No destructive organization deletion.
- No impersonation or silent “log in as” feature.
- No custom role builder; roles come from the code catalogue.
- No automatic renewals, dunning or email delivery without a configured
  provider/scheduler.
- Browser QA against a live deployment must be performed separately; it is not
  claimed here.
