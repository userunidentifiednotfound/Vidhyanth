# Vidhyanth — Super Admin Control Center Baseline

Date: October 31, 2026
Context: Release 1.0 platform-wide administration hardening.
Author: Buffy, on behalf of the Vidhyanth engineering team.

## 1. Objective

This baseline documents the existing Super Admin control center before any Release 1.0
changes beyond hardening, and identifies the gap between current implementation and the
requested platform control-plane scope.

The target is a production-grade SaaS Platform Control Center that:
- runs on the existing Convex backend, Convex Auth, RBAC, membership, organization,
  school, subscription/billing and audit infrastructure;
- adds no duplicate auth, no duplicate billing engine, no duplicate RBAC;
- enforces every privileged operation server-side;
- surfaces only real persisted data in the dashboard and directories.

## 2. Existing implementation discovered

### 2.1 Frontend routes and shell

- A protected `/app/platform` route tree already exists in `src/main.tsx`, wrapped in
  `RequireAuth` and `PlatformShell`.
- Existing platform routes:
  - `/app/platform/overview`
  - `/app/platform/organizations`
  - `/app/platform/organizations/:organizationId`
  - `/app/platform/schools`
  - `/app/platform/schools/:schoolId`
  - `/app/platform/users`
  - `/app/platform/roles`
  - `/app/platform/leads`
  - `/app/platform/leads/:id`
  - `/app/platform/subscriptions`
  - `/app/platform/support`
  - `/app/platform/health`
  - `/app/platform/audit-logs`
  - `/app/platform/settings`

- The requested route prefix `/app/platform/...` is already the established convention.
- The shell already computes visible navigation from the current platform access query and
  filters pages by granted permissions.

### 2.2 Shell and navigation

- `src/pages/app/PlatformShell.tsx` provides the platform sidebar, current user display,
  platform access state from `api.platform.myPlatformAccess`, and pending-action state from
  `api.platform.pendingActions`.
- Navigation groups currently include:
  - Overview
  - Customers (Organizations, Schools and Branches, Platform Users, Leads and Demos)
  - Operations (Subscriptions, Support, Platform Health, Audit Logs)
  - Administration (Staff and Roles, Platform Settings)

### 2.3 Existing platform console pages

These pages already exist and already render real backend data:

- **Overview** — `src/pages/app/platform/Overview.tsx`
  - KPI cards sourced from `api.platform.platformOverview`
  - Recent activity, recent organizations, attention items
  - Direct links into Organizations, Schools, Users, Leads, Subscriptions and Support
- **Organizations** — `src/pages/app/platform/Organizations.tsx`
  - Search and status filter
  - Create organization from the platform console
  - Suspend/reactivate/archive with reason capture
  - Links into organization detail
- **OrganizationDetail** — `src/pages/app/platform/OrganizationDetail.tsx`
  - Lifecycle controls
  - Profile rename
  - Schools, branches, members, pending invitations, platform subscription and audit
- **Schools** — `src/pages/app/platform/Schools.tsx`
  - Platform-wide school directory with search, organization and status filters
  - Platform school status changes from the console
  - Links into school detail and organization management
- **SchoolDetail** — `src/pages/app/platform/SchoolDetail.tsx`
  - School profile
  - Branches, members, lifecycle and associated organization
- **Users** — `src/pages/app/platform/Users.tsx`
  - Platform user directory
  - Account status controls via `api.platform.updateUserStatus`
- **Roles** — `src/pages/app/platform/Roles.tsx`
  - Platform staff and role catalogue
  - Role assignment against platform memberships where supported
- **Leads** — `src/pages/app/platform/Leads.tsx`
  - Sales pipeline
  - Lead creation and status transitions
- **LeadDetail** — `src/pages/app/platform/LeadDetail.tsx`
  - Lead detail and transitions, internal notes, conversion
- **Subscriptions** — `src/pages/app/platform/Subscriptions.tsx`
  - Reuses Phase 12 SaaS billing backend
- **Support** — `src/pages/app/platform/Support.tsx`
  - Support queue and internal support notes
- **Health** — `src/pages/app/platform/Health.tsx`
  - Operational status from `api.platform.platformHealth`
  - States that unconfigured integrations are unconfigured, not fabricated healthy
- **AuditLogs** — `src/pages/app/platform/AuditLogs.tsx`
  - Audit history viewer
- **Settings** — `src/pages/app/platform/Settings.tsx`
  - Whitelisted platform settings via `api.platform.platformSettings` and
    `api.platform.updatePlatformSetting`

### 2.4 Existing backend contracts (already used by the platform console)

These are already defined and reachable from the frontend:

- `api.platform.myPlatformAccess`
- `api.platform.platformOverview`
- `api.platform.organizations`
- `api.platform.organization`
- `api.platform.updateOrganizationStatus`
- `api.platform.createOrganization`
- `api.platform.updateOrganization`
- `api.platform.schools`
- `api.platform.school`
- `api.platform.updateSchoolStatus`
- `api.platform.updateSchool`
- `api.platform.createSchool`
- `api.platform.createBranch`
- `api.platform.platformUsers`
- `api.platform.updateUserStatus`
- `api.platform.platformStaff`
- `api.platform.setPlatformRoles`
- `api.platform.leads`
- `api.platform.lead`
- `api.platform.createLead`
- `api.platform.updateLead`
- `api.platform.convertLead`
- `api.platform.subscriptions`
- `api.platform.tickets`
- `api.platform.updateTicket`
- `api.platform.platformHealth`
- `api.platform.auditLogs`
- `api.platform.platformSettings`
- `api.platform.updatePlatformSetting`
- `api.platform.pendingActions`
- `api.platform.organizationsForPicker`

### 2.5 Existing organization, membership and RBAC backend modules

- `src/convex/platform.ts` — platform control-plane authorization via `requirePlatform`,
  platform access query, overview, organizations, schools, leads, platform users, platform
  subscriptions, support, platform health, audit logs and platform settings.
- `src/convex/organizations.ts` — tenant-facing organization helpers.
- `src/convex/members.ts` — membership query and role/status helpers used by school Staff UI.
  Public exports include `getMembership`, `listMembers`, `getCurrentUserMemberships`,
  `updateMembershipStatus`, `assignRoleToMembership`, `removeRoleFromMembership`,
  `updateMembershipJobTitle`, `setMembershipStatus`, `assignRoles`.
- `src/convex/rbac.ts` — role catalogue including platform roles such as `super_admin`,
  `platform_operations`, `customer_success`, `platform_finance`, `platform_support` and
  school roles.
- `src/convex/auth` — Convex Auth credentials provider and account management.
- `src/convex/billing.ts` — Phase 12 SaaS billing, plans, subscriptions, invoices, payments,
  refunds, usage.
- `src/convex/lib/audit.ts` — audit writing.
- `src/convex/lib/authz.ts` — access loading and permission resolution.

### 2.6 Existing tests

- `tests/security.test.ts` — platform authorization and membership security tests.
- `tests/school-admin.test.ts` — school administrator tests.
- `tests/phase12.test.ts` — Phase 12 billing tests.

### 2.7 Docs already in place for Phase 13 / Release 1.0

- `PHASE13_BASELINE.md`
- `PHASE13.md`
- `PRODUCTION_DEPLOYMENT.md`
- `SECURITY_CHECKLIST.md`
- `BROWSER_QA_CHECKLIST.md`
- Updated `README.md`

## 3. Existing implementation gaps relative to the requested scope

Compared with the requested Super Admin Control Center features, the following are missing or
incomplete:

### 3.1 Dashboard

- The existing overview is an operational attention dashboard, not a full platform KPI panel.
- Missing dedicated KPI cards for:
  - Total vs active vs suspended organizations
  - Total vs active schools
  - Total vs active users
  - Subscription lifecycle counts by status
  - MRR and invoiced/collected/outstanding revenue when billing records actually exist
- Missing visualizations:
  - Organization growth over time
  - Subscription distribution by status
  - Plan distribution
  - Monthly subscription revenue
  - Organization onboarding trend
  - Subscription lifecycle trend
- There is no date-range filter on the overview query in its current form.

### 3.2 Organization management

- Organization listing, search, status filter, create, rename and lifecycle are already
  implemented.
- What is missing or thin:
  - A dedicated, richer organization KPI structure and table supporting larger directories
    and pagination in the dashboard context
  - A more complete organization details view that already exists in
    `OrganizationDetail.tsx` but may be expanded for platform operations use
  - Explicit documentation of suspended-organization auth and entitlement behavior in the
    console UX

### 3.3 School management

- Platform school directory, search, organization and status filters, create, rename, and
  status transitions already exist in `platform.ts` and the schools pages.
- Missing or incomplete:
  - A platform-wide school directory page that is distinct from organization-scoped school
    management is mostly present, but the requested richer school profile actions need to be
    checked against the existing data model before expanding
  - Any claims about school activation/suspension should be validated against the existing
    schema and RBAC before adding new actions
  - The requested rule that Super Admin must never silently alter school academic or financial
    records must be verified in behavior, not assumed

### 3.4 Global user and membership management

- Platform user directory and user status mutation exist.
- Missing or incomplete:
  - A richer platform user directory that surfaces organization and school memberships,
    platform role labels, creation date and last-login info only where the backend actually
    has it
  - A dedicated membership management experience around `api.members.*` with full server-side
    authorization and self-escalation guards
  - Explicit support-session revocation behavior depends on the auth provider; the request
    should not assume arbitrary session revocation exists

### 3.5 Role management

- `Roles.tsx` already renders platform staff and the role catalogue.
- Missing or incomplete:
  - A clear implementation/unimplementation decision for the requested platform roles
    (Platform Owner, Super Admin, Platform Support, Platform Auditor) relative to the existing
    catalogue, specifically not auto-creating equivalence roles when equivalent roles already
    exist
  - Explicit server-side prevention of self-escalation and self-demotion must be verified and
    surfaced, not just declared
  - Platform Support least-privilege boundaries against billing/security/platform-owner
    operations must be explicit and tested

### 3.6 Subscription and SaaS billing control center

- `Subscriptions.tsx` integrates Phase 12.
- Missing or incomplete:
  - A dedicated plan management surface that reuses Phase 12 plan functions without duplicating
    billing logic
  - A richer subscription management directory, still reusing existing billing queries
  - Clear separation of invoiced, collected, outstanding and refunded amounts where the backend
    actually supports it
  - No invented automatic-renewal or dunning claims

### 3.7 Platform feature and entitlement management

- Entitlement/usage is available through Phase 12 usage definitions and billing helpers.
- Missing or incomplete:
  - A centralized entitlement view that shows available features, subscription-linked
    entitlements, organization-specific feature access, usage limits, current usage and
    organizations approaching limits
  - Controlled override management only if the backend supports it, with full audit and
    reason capture

### 3.8 Platform audit center

- `AuditLogs.tsx` exists.
- Missing or incomplete:
  - Richer filters (date range, administrator, organization, action category, target type)
    as requested, using the existing audit model
  - Clear read-only posture for sensitive audit records for ordinary platform administrators
  - Confirmation that credentials, tokens, passwords and unnecessary student PII are not
    exposed

### 3.9 Platform support center

- `Support.tsx` exists.
- Missing or incomplete:
  - Explicit least-privilege boundary that support users must not automatically access private
    school records
  - Audited, time-limited, reason-captured privileged access only if a suitable model exists,
    without silent impersonation

### 3.10 Platform configuration

- `Settings.tsx` exists with a whitelist.
- Missing or incomplete:
  - Explicit confirmation that sensitive configuration stays server-side
  - Explicit maintenance-mode behavior that does not lock out authorized recovery
    administrators
  - No exposure of secrets or environment variables in the frontend

### 3.11 Platform operational health

- `Health.tsx` exists.
- Missing or incomplete:
  - Presentation should stay truthful: backend availability, database connectivity, recent
    errors, failed operations, authentication failures, background job status, data freshness
    and deployment/version information only where genuinely available
  - Unconfigured external monitoring must remain explicitly unconfigured

### 3.12 Navigation structure requested vs present

- The requested navigation structure is largely reflected already, but a few requested labels
  and groupings are not exact matches:
  - Requested: “Monetization: Subscription Plans, Subscriptions, SaaS Invoices, Payment Records,
    Entitlements”
  - Present: a single Subscriptions page that leans on Phase 12
- Requested dedicated pages such as Subscription Plans, SaaS Invoices and Payment Records may
  already be backed by Phase 12 backend APIs, but are not currently exposed as separate
  platform pages. This is the main concrete feature gap.

### 3.13 Visual design

- The platform console already uses Vidhyanth design tokens.
- The existing rooms use the established minimal enterprise SaaS style.
- No major visual redesign is assumed necessary unless a specific page is deficient.

## 4. Existing backend APIs available for reuse

Reuse these instead of rebuilding:

- `api.platform.platformOverview` for dashboard metrics
- `api.platform.organizations` for organization directory
- `api.platform.organization` for organization detail
- `api.platform.updateOrganizationStatus` for lifecycle transitions
- `api.platform.createOrganization` for organization creation
- `api.platform.updateOrganization` for renaming
- `api.platform.schools` for school directory
- `api.platform.school` for school profile
- `api.platform.updateSchoolStatus` and `api.platform.updateSchool` and `api.platform.createSchool`
- `api.platform.platformUsers` and `api.platform.updateUserStatus`
- `api.platform.platformStaff` and `api.platform.setPlatformRoles` for staff/role administration
- `api.platform.leads`, `api.platform.lead`, `api.platform.createLead`,
  `api.platform.updateLead`, `api.platform.convertLead` for the outbound pipeline
- `api.billing.subscriptionsAdminList` for the subscription directory
- `api.platform.tickets` and `api.platform.updateTicket` for the support queue
- `api.platform.platformHealth` for operational health
- `api.platform.auditLogs` for audit viewer
- `api.platform.platformSettings` and `api.platform.updatePlatformSetting` for configuration
- `api.billing.*` functions for plans, subscriptions, invoices, payments, refunds and usage
- `api.members.*` for membership and role operations in the school Staff UI context
- `requirePlatform` from `src/convex/platform.ts` for all new privileged platform operations

## 5. Database schema and indexes to inspect before adding anything

Before adding tables or indexes, inspect:

- `organizations`
- `schools`
- `branches`
- `users`
- `memberships`
- `membershipRoles`
- `invitations`
- `subscriptions`
- `subscriptionPlans`
- `invoices`
- `payments`
- `refunds`
- `auditLogs`
- `leads`
- `tickets`
- `demoRequests`
- platform settings storage

Look for:
- existing indexed queries on `by_organization`, `by_school`, `by_organization_status`,
  `by_slug`, `by_created`, `by_organization_created` and similar
- whether MRR/revenue fields already exist on billing tables
- whether entitlement/override tables already exist

Do not add redundant organization, subscription, payment, user or membership tables.

## 6. Security concerns to verify before declaring the console complete

- Platform routes must be inaccessible to non-platform users even if a browser reaches them.
- `requirePlatform` must be invoked on every privileged platform mutation and sensitive query.
- School administrators must not be able to reach platform routes through forged IDs or
  membership tricks.
- A platform Support user must not reach billing.manage, security configuration or owner-level
  operations by default.
- A Platform Auditor must not receive write capabilities beyond the audited read posture.
- `api.members` operations must continue to reject self-status and self-role escalation.
- Organization and school IDs must not be forgeable across tenant boundaries.
- Sensitive mutations must be audited with actor, target, organization and outcome.
- The console pages must not be the only enforcement mechanism.

## 7. Testing and verification status before work

Current automated verification, captured before Super Admin work:

- `bun run test` — 1 failed test file (`tests/security.test.ts`) with a duplicate-declaration
  error; `tests/school-admin.test.ts` does not run in this environment because it uses
  `import.meta.glob` at module load and fails immediately.
- `bun tsc -b --noEmit` — not yet re-run in this turn.
- `bun convex dev --once` — not yet re-run in this turn.
- `bun run lint` — 147 problems, 112 errors, 35 warnings. Notable current errors in
  `tests/school-admin.test.ts` (3 `no-explicit-any`), plus many pre-existing warnings and
  errors elsewhere. Several warnings are React-refresh “only-export-components” warnings in
  `PlatformShell.tsx` and `vly-toolbar-readonly.tsx`.

Because the requested Super Admin work is an expansion on an existing console, the current
failing/rough test and lint state is relevant context. The Super Admin work itself should not
be declared complete until TypeScript, Convex validation and the relevant tests are clean.

## 8. Suggested implementation sequence

Only if the current console is acceptable as the foundation:

1. Finish the failing `tests/security.test.ts` duplicate-binding issue and re-run the relevant
   tests so the platform authorization assertions are actually executable.
2. Re-run `bun tsc -b --noEmit`, `bun convex dev --once`, and `bun run lint` after the test
   fix, then record exact results.
3. Add a richer platform overview KPI panel and, where the billing backend genuinely supports
   it, MRR/revenue breakdown. Keep it on real persisted data.
4. Add requested missing platform pages where Phase 12 already provides the backend
   capabilities: Subscription Plans, SaaS Invoices, Payment Records, Entitlements. Reuse
   existing billing functions.
5. Expand organization and school management only where the existing schema and RBAC justify
   new actions; avoid inventing new status transitions or new tables.
6. Add a global membership management experience integrated with `api.members.*`, preserving
   self-escalation/self-status guards.
7. Add date filters where the backend can support them.
8. Harden navigation and permissions so the requested role boundaries are explicit.
9. Add focused Super Admin tests for the new and existing capabilities listed in the request.
10. Write `SUPER_ADMIN_ARCHITECTURE.md`, `SUPER_ADMIN.md`,
    `SUPER_ADMIN_SECURITY.md`, `SUPER_ADMIN_TESTING.md`, and update `README.md`.

## 9. Relevant files

- `src/main.tsx`
- `src/convex/platform.ts`
- `src/convex/platform.ts.bak`
- `src/convex/organizations.ts`
- `src/convex/members.ts`
- `src/convex/rbac.ts`
- `src/convex/billing.ts`
- `src/convex/schema.ts`
- `src/pages/app/PlatformShell.tsx`
- `src/pages/app/platform/Overview.tsx`
- `src/pages/app/platform/Organizations.tsx`
- `src/pages/app/platform/OrganizationDetail.tsx`
- `src/pages/app/platform/Schools.tsx`
- `src/pages/app/platform/SchoolDetail.tsx`
- `src/pages/app/platform/Users.tsx`
- `src/pages/app/platform/Roles.tsx`
- `src/pages/app/platform/Leads.tsx`
- `src/pages/app/platform/LeadDetail.tsx`
- `src/pages/app/platform/Subscriptions.tsx`
- `src/pages/app/platform/Support.tsx`
- `src/pages/app/platform/Health.tsx`
- `src/pages/app/platform/AuditLogs.tsx`
- `src/pages/app/platform/Settings.tsx`
- `tests/security.test.ts`
- `tests/school-admin.test.ts`
- `tests/phase12.test.ts`
- `PHASE3.md`, `PHASE13.md`, `PHASE12.md`, `PHASE13_BASELINE.md`,
  `PRODUCTION_DEPLOYMENT.md`, `SECURITY_CHECKLIST.md`, `BROWSER_QA_CHECKLIST.md`, `README.md`

## 10. Immediate next action

Finish the `tests/security.test.ts` duplicate-declaration failure so platform authorization
tests can actually run, then re-verify TypeScript, Convex validation and lint before adding any
Super Admin expansion.

---

_Post-implementation note (same day):_ the test harness was repaired, the membership module was
rebuilt on the shared authorization helpers, the dashboard gained real subscription/revenue
metrics and trends, a platform-wide membership directory was added, and the console navigation
was regrouped. Final verification is recorded in `SUPER_ADMIN_TESTING.md`:
`bun run test` 187/187 passing, `bunx tsc -b --noEmit` exit 0, `bunx convex dev --once` exit 0,
`bun run lint` exit 1 with 32 pre-existing errors outside the changed files.
