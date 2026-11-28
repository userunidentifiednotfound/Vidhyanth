# Vidhyanth — Super Admin Control Center Architecture

Release 1.0 · October 31, 2026

## 1. Purpose

Vidhyanth is a multi-tenant school ERP. `/app/platform` is the **platform control
plane**: it belongs to the business that operates Vidhyanth, not to any school.
This document describes how the control center is structured, which modules it
reuses, and where its boundaries are.

## 2. Module map

| Layer | Module | Responsibility |
| --- | --- | --- |
| Auth | `src/convex/auth/*` | Convex Auth credentials provider, sessions, account status, rate limits, password reset |
| Authorization | `src/convex/lib/authz.ts` | `loadAccess`, `requirePermission`, `assertCanGrantRoles`, scope matching |
| Platform authority | `src/convex/platform.ts` | `requirePlatform`, the platform console queries and mutations |
| RBAC catalogue | `src/convex/rbac.ts` | Permission keys, role definitions, ranks, `canGrantRole` |
| Membership admin | `src/convex/members.ts` | School/platform membership reads, status changes, role replacement |
| Tenant models | `src/convex/organizations.ts`, `school.ts`, `tenancy.ts` | Organizations, schools, branches, workspace resolution |
| SaaS billing | `src/convex/billing.ts` + `lib/subscription.ts` | Plans, subscriptions, lifecycle, invoices, payments, entitlements, usage |
| Audit | `src/convex/lib/audit.ts` | Append-only audit writes with actor, tenant, action, outcome, metadata |
| Frontend shell | `src/pages/app/PlatformShell.tsx` | Sidebar, permission-filtered navigation, platform identity |
| Frontend pages | `src/pages/app/platform/*` | Dashboard, directories, billing, support, health, audit, settings |

## 3. Authorization model

Platform authority is carried by a **platform-scoped membership**
(`memberships.scope === "platform"`).

```
request
  → Convex Auth identity (getAuthUserId)
  → active user account (status = active)
  → active memberships for that user
  → keep only memberships with scope "platform"
  → union of role permissions
  → require the requested permission
```

Key invariants:

1. A school or organization membership can never satisfy a platform permission
   (`requirePlatform` filters to platform scope only).
2. A platform membership can never unlock tenant workspace data
   (`membershipMatchesScope` returns false when a tenant scope is requested).
3. Roles are read from the code catalogue, not from database rows supplied by a
   caller.
4. `canGrantRole` requires a **strictly higher** rank, so no one can grant a role
   at or above their own.
5. Self-editing is refused: an actor cannot change their own membership status,
   their own roles, or their own platform role set.

The existing platform roles are reused unchanged:

| Role | Scope | Intended use |
| --- | --- | --- |
| `super_admin` | platform | Full control plane, including billing and staff |
| `platform_operations` | platform | Tenant provisioning and operations, audit read |
| `customer_success` | platform | Read-only tenant visibility |
| `platform_finance` | platform | Billing read and manage |
| `platform_support` | platform | Read tenant configuration only |

No new roles were created for Release 1.0. The requested “Platform Owner”,
“Platform Auditor” and “Platform Support” concepts map onto `super_admin`,
the read-only platform roles, and `platform_support` respectively; creating
synonyms would have duplicated the catalogue.

## 4. Data flow for the dashboard

`api.platform.platformOverview` is a single server query that reads persisted
records and returns:

- `organizations` — total, active, suspended, archived, awaiting onboarding
- `schools` — total, active, branches
- `people` — total, active, suspended, pending invitations
- `pipeline` — demo requests and leads by stage
- `billing` — subscription status counts, plan distribution, currency and
  revenue `{invoicedMinor, collectedMinor, outstandingMinor, refundedMinor}`
- `trends.months` — six whole UTC months of organisation creations, school
  creations, subscription starts, invoiced and collected amounts
- `recentActivity`, `recentOrganizations`, `attention`

Revenue is derived **only** from `subscriptionInvoices` (void invoices excluded)
and `subscriptionPayments` (succeeded and refunded). School fee `invoices` and
`payments` are a separate domain and are never read by the platform dashboard.
Amounts are integer minor units; the UI formats them for display.

If no subscription records exist, the dashboard says so instead of showing a
fabricated zero. If an external integration is not configured, the health page
says “Not configured”.

## 5. Data flow for the membership directory

`api.platform.platformMemberships` requires `membership.read` and returns a
paginated, filterable list of memberships across every scope: person, account
status, membership scope/status, organisation, school, role keys and labels,
and creation date.

It is deliberately **read-only**. Status and role changes stay on:

- `/app/school/staff` for tenant memberships (`api.members.setMembershipStatus`,
  `api.members.assignRoles`), where the server re-checks the actor's authority
  over that specific membership;
- `/app/platform/roles` for platform staff (`api.platform.setPlatformRoles`),
  where rank and self-escalation rules are enforced.

## 6. Billing and entitlements

The control center does not contain a second billing engine. It reuses:

- `api.billing.plans` — catalogue with subscriber counts
- `api.billing.createPlan` / `updatePlan` / `archivePlan` — versioned plan edits
  (subscribers keep their frozen `planSnapshot`)
- `api.billing.subscriptionsAdminList` — subscription directory
- `api.billing.assignPlan`, `cancelSubscription`, `overrideSubscriptionStatus`,
  `processRenewals` — lifecycle transitions validated by the billing engine
- `api.billing.invoicesList`, `issueInvoice`, `voidInvoice`, `exportInvoices` —
  SaaS invoices, physically separate from school fee invoices
- `api.billing.paymentsList`, `recordPayment` — manual, operator-verified
  payments (no payment provider is connected)
- `api.billing.billingDashboard` — revenue, renewals, entitlement violations
- `api.billing.subscriptionHistory` — append-only lifecycle events

Entitlements are evaluated by `resolveSubscription` in `lib/subscription.ts`.
The frontend never re-implements entitlement logic; it renders what the server
resolved. No entitlement override table exists, so no override UI is offered.

## 7. Navigation

`/app/platform` groups match the release brief:

- **Overview** — Platform Dashboard
- **Organizations** — Organization Directory, School Directory
- **People** — User Directory, Memberships, Platform Roles
- **Monetization** — Plans, Subscriptions and Invoices (one control plane page)
- **Governance** — Audit Logs
- **Operations** — Leads and Demos, Support Center, Platform Health, Platform Settings

Every item is filtered by the permission returned from
`api.platform.myPlatformAccess`. A hidden link is never the security boundary;
the server re-checks each query and mutation.

## 8. Deliberate boundaries

- No destructive organization deletion from the control plane. Suspension and
  archiving preserve all tenant data.
- No silent impersonation and no unrestricted access to student records.
- No online payment processing, automatic renewals or dunning claims; there is
  no scheduler in this deployment, so lifecycle processing is an explicit
  operator action (`processRenewals`).
- No duplicate organization, subscription, payment, user or membership tables.
- Platform staff do not appear as members of customer tenants unless they hold a
  real tenant membership.
