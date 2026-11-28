# Vidhyanth — Phase 3: Platform control plane

The Super Admin console for the business that operates Vidhyanth. Phase 1
(public site) and Phase 2 (identity, tenancy, RBAC, audit) are reused, not
replaced.

---

## 1. Routes

All routes live under `/app/platform` and are wrapped in `RequireAuth` +
`AppErrorBoundary`, inside `PlatformShell`.

| Route | Purpose |
|-------|---------|
| `/app/platform/overview` | Business overview, KPIs, activity, pipeline, attention |
| `/app/platform/organizations` | Organization directory (search, filter, create, suspend) |
| `/app/platform/organizations/:organizationId` | Organization detail, lifecycle, schools, members, subscription, audit |
| `/app/platform/schools` | School directory across tenants |
| `/app/platform/schools/:schoolId` | School detail, branches, members, lifecycle |
| `/app/platform/users` | Platform account directory |
| `/app/platform/roles` | Platform staff and role catalogue |
| `/app/platform/leads` | Lead / demo-request pipeline |
| `/app/platform/leads/:id` | Lead detail, transitions, notes, conversion |
| `/app/platform/subscriptions` | Platform SaaS subscription foundation |
| `/app/platform/support` | Support ticket queue |
| `/app/platform/health` | Live operational checks |
| `/app/platform/audit-logs` | Audit trail viewer |
| `/app/platform/settings` | Whitelisted platform settings |

`/app` now routes platform-only accounts straight into the console, and the
school shell exposes a "Super Admin console" link to anyone holding a platform
membership.

## 2. Permission model

Platform authority is a **platform-scoped membership** (`memberships.scope =
"platform"`). `requirePlatform()` in `src/convex/platform.ts` resolves the
session, filters to platform memberships only, and checks the requested
permission. Consequences:

- A school or organization membership can never satisfy a platform permission.
- A platform membership can never satisfy a tenant scope — platform staff cannot
  open a school workspace through `tenancy.resolveWorkspace`.
- Suspending a membership or changing roles takes effect on the next request.

Mapping of the Phase 3 role names to the Phase 2 catalogue (`src/convex/rbac.ts`):

| Planned name | Existing role key |
|--------------|-------------------|
| Super Admin | `super_admin` |
| Platform Operations Admin | `platform_operations` |
| Customer Success Manager | `customer_success` |
| Platform Finance Manager | `platform_finance` |
| Platform Support Agent | `platform_support` |

Capability matrix (enforced server-side):

| Capability | Permission | Super Admin | Ops | CSM | Finance | Support |
|------------|-----------|:-----------:|:---:|:---:|:-------:|:-------:|
| Read tenants/schools | `organization.read`, `school.read` | ✓ | ✓ | ✓ | ✓ | ✓ |
| Create/edit/suspend tenants | `organization.create/update` | ✓ | ✓ | — | — | — |
| Create/edit/suspend schools | `school.create/update` | ✓ | ✓ | — | — | — |
| Read accounts | `user.read` | ✓ | ✓ | ✓ | — | ✓ |
| Change account status | `user.update` | ✓ | — | — | — | — |
| Manage platform roles | `membership.read` / `assign_role` | ✓ | — | ✓ (read) | — | — |
| Audit log | `audit.read` | ✓ | ✓ | ✓ | — | — |
| Subscriptions | `billing.read` | ✓ | — | — | ✓ | — |

Rank rules apply on top: a role can only be granted by someone with a strictly
higher rank, and nobody can change their own account status or platform roles.

## 3. Bootstrap the platform owner

There is **no** browser endpoint that grants platform access. The owner is
created from a trusted terminal:

```bash
bunx convex run bootstrap:createPlatformAdmin '{
  "email": "owner@your-domain.com",
  "password": "a-long-unique-password",
  "name": "Platform Owner",
  "roleKeys": ["super_admin"]
}'
```

`bootstrap:createPlatformAdmin` is an `internalAction`: it is not callable from
any client. It creates (or reactivates and re-credentials) the account, grants a
platform membership, and writes a `platform.staff.bootstrap` audit entry. Never
commit credentials or paste them into client code; rotate the password after
first sign-in if it was shared over an insecure channel.

School tenants are still created through `organizations.createOrganization`
(self-serve) or `bootstrap:createFirstOwner` (operator), unchanged from Phase 2.

## 4. Server API (`src/convex/platform.ts`)

Queries: `myPlatformAccess`, `pendingActions`, `platformOverview`,
`organizations`, `organization`, `schools`, `school`, `platformUsers`,
`platformStaff`, `leads`, `lead`, `subscriptions`, `tickets`, `auditLogs`,
`platformHealth`, `platformSettings`, `organizationsForPicker`.

Mutations: `createOrganization`, `updateOrganization`,
`updateOrganizationStatus`, `createSchool`, `updateSchool`,
`updateSchoolStatus`, `createBranch`, `updateUserStatus`, `setPlatformRoles`,
`createLead`, `updateLead`, `convertLead`, `updateTicket`,
`updatePlatformSetting`.

Behaviour worth knowing:

- **Pagination** is server-side (`page`, `limit`, capped at 100) and returns
  `total`/`totalPages`.
- **Organization suspension** requires a reason, is audited, keeps all records,
  and immediately removes the tenant's workspaces from `tenancy.myWorkspaces`.
- **School activation** is refused while the parent organization is inactive.
- **Lead transitions** are validated against an explicit state machine;
  `converted` cannot be set directly. `convertLead` is idempotent: a converted
  lead returns the existing organization, and an organization with the same slug
  is reused instead of duplicated. Conversion never creates an account.
- **Health** performs real reads (database, audit pipeline, ticket backlog,
  invitation expiry) and reports unconfigured email/signing keys as
  `not_configured`/`degraded`. No uptime percentage is fabricated.
- **Settings** accept only the six whitelisted, non-secret keys; secrets remain
  deployment environment variables.

## 5. Error propagation fix

`appError()` now throws `ConvexError({ code, message })`. A plain `Error` had its
custom fields stripped at the Convex boundary, so every failure surfaced to the
browser as a generic "Server Error". The client's `errorCodeOf` reads
`error.data.code`, so specific messages (rate limits, inactive accounts,
validation) now reach the UI, and the Phase 2 security suite passes again.

## 6. Tests

```bash
bun convex dev --once      # push schema + codegen
bun tsc -b --noEmit        # typecheck
bunx vitest run            # 28 backend tests (18 Phase 2 + 10 Phase 3)
QA_PLATFORM_EMAIL=… QA_PLATFORM_PASSWORD=… bun qa-platform.mjs   # 19 browser checks
```

Phase 3 backend tests cover: unauthenticated platform denial, school-owner
denial, platform membership not satisfying tenant scope, suspension blocking
workspace entry plus its audit record, support-agent permission separation
(no audit read, no suspension), lead creation/duplicate rejection, idempotent
conversion, self-status/self-role protection, rank-blocked role grants, console
tenant creation with school/branch detail reads, duplicate branch codes, and
CSM denial of `organization.create`.

Browser checks cover sign-in, landing in the console, every console page
rendering, a real settings write that survives reload, signed-out redirect with
`returnTo`, and zero console errors.

## 7. Known gaps (deliberately not faked)

- **Platform staff invitations.** School invitations (Phase 2) are
  org/school-scoped; a platform-scoped invitation flow is not built. Add staff
  with the bootstrap action or by granting roles to an existing account.
- **Subscriptions** render real records only. No plan catalogue, invoice,
  payment provider, dunning or revenue reporting exists; the page states this.
- **Support tickets** are real records but there is no customer-facing portal,
  SLA engine or canned-response library. Ticket creation is not exposed in the
  console yet.
- **External monitoring** (job queues, error tracking, uptime history) is absent;
  `/app/platform/health` reports only what it can measure.
- **Support impersonation is intentionally not implemented.** Any future
  time-limited, approved, audited access must be designed separately.
- **Audit immutability** is by convention (no update/delete API). Records are not
  cryptographically tamper-evident.
- **Email delivery** requires `VLY_INTEGRATION_KEY`; without it invitations and
  resets fail closed and are audited.
- Fee collection, admissions and academic modules remain out of scope for
  Phase 3.
