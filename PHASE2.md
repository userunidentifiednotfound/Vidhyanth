# Vidhyanth — Phase 2: Identity, Multi-Tenancy, Authorization & Security Foundation

Phase 2 turns the Phase 1 marketing site into the secure foundation of a
multi-tenant School ERP SaaS. The Phase 1 landing page (`/`) is unchanged in
design and behavior; everything below it is new: real authentication, a tenant
data model, centralized RBAC, a protected application shell, and audit logging.

---

## 1. Stack and why

| Layer          | Choice                                            | Why |
|----------------|---------------------------------------------------|-----|
| Frontend       | Vite + React 19 + Tailwind v4 + shadcn/ui         | Phase 1 stack, preserved. |
| Routing        | React Router v7 (`react-router`)                  | Existing template convention. |
| Backend        | Convex functions (queries, mutations, actions)    | Already the project's backend; every function runs server-side with transactional guarantees. |
| Database       | Convex (document store with indexes/constraints)  | Already provisioned for this project; Convex owns schema migration, so no separate SQL migration runner is needed. |
| Authentication | Convex Auth (`@convex-dev/auth` v0.0.90)          | Framework-native auth for Convex; cookie sessions, hashed secrets, provider system. |

No framework migration was introduced. Convex enforces the schema declared in
`src/convex/schema.ts` at push time, and every query/mutation validates its
arguments — this replaces hand-written SQL migrations while still giving
declarative, version-controlled schema changes (see §3).

---

## 2. What was built

### Public routes (Phase 1 + auth pages)

| Route | Page | Notes |
|-------|------|-------|
| `/` | `src/pages/Landing.tsx` | Phase 1 landing page, preserved. Demo form now submits to the real `demoRequests` table (rate-limited, validated). |
| `/login` (alias `/auth`) | `src/pages/Login.tsx` | Email + password sign-in. |
| `/forgot-password` | `src/pages/ForgotPassword.tsx` | Recovery request. Always shows a neutral response (no account enumeration). |
| `/reset-password` | `src/pages/ResetPassword.tsx` | Single-use, 30-minute token reset. |
| `/accept-invitation` | `src/pages/AcceptInvitation.tsx` | Invitation acceptance (7-day tokens). |
| `/privacy`, `/terms` | `src/pages/Legal.tsx` | Placeholder policy pages. |

### Protected routes (all behind `RequireAuth`)

| Route | Page | Notes |
|-------|------|-------|
| `/app` | `src/pages/app/Overview.tsx` | Identity, current school context, roles, security status. |
| `/app/school` | `src/pages/app/SchoolWorkspace.tsx` | Minimal, real tenant-scoped workspace (details, branches, membership). |
| `/app/account` | `src/pages/app/Account.tsx` | Profile, password change (revokes other sessions), active sessions, recent security activity. |
| `/app/select-school` | `src/pages/app/SelectSchool.tsx` | School picker limited to the user's own memberships; creates a workspace only with `organization.create`. |
| `/app/access-denied` | `src/pages/app/AccessDenied.tsx` | Authorization failure page. |

The shell (`src/pages/app/AppShell.tsx`) provides the sidebar, top bar with
school-context switcher, account dropdown, and a mobile drawer. Navigation
items are filtered by real permissions from `usePermissions()`. No operational
metrics are fabricated anywhere.

### Backend modules

| Module | Responsibility |
|--------|----------------|
| `src/convex/schema.ts` | Full data model (see §4). |
| `src/convex/rbac.ts` | Code-defined role/permission catalogue — the single source of truth. |
| `src/convex/lib/authz.ts` | `loadAccess`, `requirePermission`, `assertCanGrantRoles`, scope matching. **Every protected endpoint must use these.** |
| `src/convex/lib/audit.ts` | `writeAudit` / `internal.audit.record` with metadata redaction. |
| `src/convex/lib/tokens.ts` | Email/password validation, CSPRNG tokens, SHA-256 token hashing, TTLs. |
| `src/convex/lib/rateLimit.ts` | Transactional fixed-window counters. |
| `src/convex/lib/errors.ts` + `convexErrors.ts` | `AppError` with `UNAUTHENTICATED`/`FORBIDDEN`/`NOT_FOUND`/`VALIDATION`/`CONFLICT`/`RATE_LIMITED` codes mapped to HTTP semantics (401/403/404/400/409/429). |
| `src/convex/lib/provision.ts` | Transactional creation of organization → school → branch → owner membership. |
| `src/convex/auth/password.ts` | Custom Convex Auth credentials provider (sign-up/sign-in with status checks, throttling, audit). |
| `src/convex/account.ts` | Profile updates, password change, password-reset request/confirm, session list/revoke. |
| `src/convex/tenancy.ts` | `overview`, `schoolDetails`, `branches` — all permission- and scope-checked. |
| `src/convex/members.ts` | Membership & role management (hierarchy- and scope-enforced). |
| `src/convex/invitations.ts` | Invite create/list/revoke/preview/accept. |
| `src/convex/organizations.ts` | Self-serve workspace creation (permission- and rate-limited). |
| `src/convex/security.ts` | Login failure throttling + generic public rate-limit helpers (subjects are hashed). |
| `src/convex/foundation.ts` | Operator-only RBAC seeding and first-owner provisioning. |
| `src/convex/bootstrap.ts` | `bootstrap:createFirstOwner` internal action (see §6). |
| `src/convex/email.ts` | Password-reset and invitation emails through the configured gateway; fails closed when unconfigured. |
| `src/convex/demoRequests.ts` | Public, validated, rate-limited demo request endpoint. |

Frontend helpers: `src/hooks/use-auth.ts` (template hook, unchanged),
`src/hooks/use-permissions.ts` (permission gates from server data),
`src/hooks/use-workspace.ts` (school context persisted in localStorage and
**revalidated server-side on every request** — localStorage is a display hint,
never authority).

---

## 3. Setup, environment variables and migrations

### Local development

```bash
bun install
bun convex dev --once      # connects the deployment, applies schema, runs codegen
bun tsc -b --noEmit        # typecheck
bunx vitest run            # backend security suite (tests/security.test.ts)
bun run dev                # Vite dev server
```

The Freebuff environment runs `bun convex dev --once` and the typecheck
automatically after edits; schema and generated types stay in sync.

### Environment variables

**Browser/local (Vite):**

| Variable | Purpose |
|----------|---------|
| `VITE_CONVEX_URL` | Convex deployment URL (already set by the environment). |
| `CONVEX_DEPLOYMENT` | Deployment used by `bun convex dev` (already set). |
| `CONVEX_SITE_URL` | Site URL used by Convex Auth HTTP routes (already set). |

**Convex deployment (server-side only — never shipped to the browser):**

| Variable | Purpose | Required? |
|----------|---------|-----------|
| `SITE_URL` | Base URL for reset/invitation links (defaults to `http://localhost:5173`). | Recommended in production. |
| `VLY_INTEGRATION_KEY` | Credential for the transactional-email gateway. | Only for real email delivery. |
| `VLY_INTEGRATION_BASE_URL` | Email gateway base URL (defaults to `https://integrations.vly.ai`). | Optional. |
| `JWT_PRIVATE_KEY`, `JWKS` | Convex Auth signing keys, generated with `bunx convex auth` and stored via `bun convex env set`. | Already provisioned in this environment. |

Set Convex variables with `bunx convex env set NAME value` (deployment-scoped,
encrypted). They are only readable inside Convex functions — there is no
privileged secret in any browser bundle.

### Migrations

Convex applies `src/convex/schema.ts` declaratively: `bun convex dev --once`
validates the schema against the deployment and pushes additive changes
(new tables, fields, indexes) while preserving data. There are no manual table
edits and no separate migration files to run. For a production deployment,
promote the same schema with `bunx convex deploy`.

---

## 4. Data model and tenant ownership

All IDs are Convex document IDs (stable, opaque, URL-safe). Every tenant-owned
record carries an explicit ownership chain; nothing is "shared table" without
a scope.

```
users (Convex Auth, + status, lastLoginAt, deactivatedAt)
  └─ memberships (userId, scope: platform|organization|school|branch,
                  organizationId?, schoolId?, branchId?, status)
       ├─ organization scope: organizationId set, schoolId MUST be null
       ├─ school scope: organizationId + schoolId set
       └─ platform scope: no organization — NEVER grants school-record access
  └─ membershipRoles (membershipId, roleId, roleKey, scope ids, assignedBy)

organizations (name, slug unique, status) ─┐ unique slug index
  └─ schools (organizationId, name, slug,  ├ unique (organizationId, slug))
       └─ branches (schoolId, code,        └ unique (schoolId, code))

roles (key unique, scope, rank, isSystem)
permissions (key unique, resource, action)
rolePermissions (roleId ↔ permissionId)

invitations (organizationId [+ schoolId], email, roleKeys, tokenHash,
             status pending|accepted|revoked, expiresAt, invitedBy)
passwordResetTokens (userId, email, tokenHash, expiresAt, usedAt)
auditLogs (actor, tenant scope, action, resource, outcome, correlationId,
           redacted metadata)        ← write-only from app APIs
rateLimits (key, count, windowStart)
demoRequests (landing page form)
```

Key constraints:

- Organization slugs are globally unique; school slugs are unique within the
  organization; branch codes unique within the school — all enforced by
  indexes at the database layer.
- A platform membership deliberately has **no** organization, so platform
  staff cannot reach school records without an explicit school-scoped
  membership.
- `memberships.status` gates all access; `suspended`/`revoked` take effect on
  the very next authorization check.
- `auditLogs` has no public update/delete function anywhere in the codebase;
  ordinary users cannot modify or purge audit records.

---

## 5. RBAC model

Defined once in `src/convex/rbac.ts` (code is the source of truth;
`foundation:seedCatalogue` mirrors it into the `roles`, `permissions` and
`rolePermissions` tables idempotently so DB state can be inspected).

**Roles** — all roadmap roles exist as structured data:

- Platform: `platform_super_admin`, `platform_ops_admin`,
  `platform_csm`, `platform_finance`, `platform_support`.
- School: `school_owner`, `school_admin`, `principal`,
  `academic_coordinator`, `hod`, `class_teacher`, `teacher`,
  `admissions_officer`, `accountant`, `hr_staff_admin`, `librarian`,
  `transport_manager`, `welfare_officer`, `parent`, `student`,
  `auditor`.

**Scopes** — platform, organization, school, branch. Role grants resolve only
inside the membership that carries them; a school-scoped grant cannot be used
on organization resources and vice versa. Hierarchy (school_owner 100 →
school_admin 90 → … → student 10) enforces who may assign/revoke whom:
equal-or-higher ranks are protected, and platform roles can never be granted
from a school membership.

**Permission keys** follow `<resource>.<action>` (the requested examples —
`organization.read/update`, `school.read/update`, `user.read/invite/update`,
`membership.assign_role`, `audit.read`, `account.read` — are all present),
plus school-module placeholders for later phases (academics, attendance,
fees, transport, library, HR, clinic, parents, students, reports, settings).

**Deliberate safe defaults:**

- `school_support_agent` holds only `school.read` — support agents get no
  unrestricted access; time-limited/audited impersonation is future work.
- `parent` holds `parent.*` only; `student` holds `student.*` only — both
  strictly restrictive by default.
- `platform_super_admin`/`platform_ops_admin` hold **no** school-record
  permissions; platform authority is operational (schools list, suspensions),
  not record access.
- Role assignment requires `membership.assign_role` **and** rank strictly
  above the role being granted; editing your own membership/roles is denied.

Authorization is policy-on-data: adding a permission means adding a catalogue
entry and calling `requirePermission` — never scattering role-name checks.

---

## 6. Provisioning a new tenant (runbook)

Two supported paths; both are transactional and end with a `school_owner`
membership.

**A. Self-serve (authenticated):** sign up / sign in, then
`/app/select-school` → "Set up a school workspace" → `organizations.create`
(requires `organization.create`; 3 creations per user per 24 h). The creator
becomes the school owner and is redirected into the workspace.

**B. Operator bootstrap (deployment access only):**

```bash
bunx convex run bootstrap:createFirstOwner '{
  "email": "principal@school.edu",
  "password": "a-long-unique-password",
  "name": "School Principal",
  "organizationName": "Riverside Education Trust",
  "schoolName": "Riverside Public School",
  "branchName": "Main Campus"
}'
```

This internal action is not callable from any browser. It validates input,
creates a verified password account, provisions org/school/branch/membership,
and audits the bootstrap. Afterwards, staff are added through invitations —
there is no public endpoint that grants roles or creates privileged tenants.

Invitations (`invitations.create`, requires `user.invite` + rank above the
granted roles) email a 32-byte CSPRNG token; only its SHA-256 hash is stored.
Acceptance (`/accept-invitation`) is single-use, email-matched, 7-day expiry,
creates or reuses the account, and creates only the invited membership —
a school invitation can never mint an organization role.

---

## 7. Authentication and session design

- **Sign-up / sign-in** go through the custom `password` provider
  (`src/convex/auth/password.ts`): emails normalized, generic errors
  ("Email or password is incorrect") for all credential failures, dummy Scrypt
  work for unknown accounts to blunt timing tells, inactive accounts
  (`suspended`/`deactivated`) rejected before a session is issued.
- **Password hashing:** Scrypt (Lucia's memory-hard implementation, per-hash
  salt). Argon2id would be an equivalent modern choice; Scrypt is the one
  shipped by the Convex Auth/Lucia stack and is still considered strong.
  Plaintext passwords never touch the database, logs, or audit metadata.
- **Password policy:** ≥ 10 characters, ≤ 200, at least one letter and one
  number (new/changed passwords only).
- **Sessions:** Convex Auth JWT sessions in `HttpOnly`, `SameSite=Lax`
  cookies (`Secure` in production over HTTPS), signed with the deployment's
  `JWT_PRIVATE_KEY` (JWKS published for verification). Sessions slide on use
  with a 30-day cap (`auth.config.ts`). `src/convex/users.ts` exposes
  `getCurrentUser`/`requireUser`, which every protected endpoint calls —
  authentication is enforced server-side, not by frontend guards.
- **Logout** calls `auth.signOut()`, which deletes the server-side session and
  clears the cookie.
- **Password change** (current password required) rotates the secret and
  deletes all other `authSessions` rows — a stolen session dies immediately.
  Password reset marks the token used, deletes all sessions, and rotates the
  password secret.
- **Recovery tokens:** 32-byte CSPRNG, SHA-256-hashed at rest, single-use
  (`usedAt`), 30-minute expiry, 3 reset requests per 15 minutes per email.
  The API response never depends on whether the account exists.
- **CSRF / CORS:** auth HTTP endpoints live on the Convex deployment
  (`auth.addHttpRoutes`) with same-site cookie semantics and same-origin
  checks built into Convex Auth; Convex restricts function access to the
  configured deployment origin. No CORS wildcards are configured anywhere.
- **MFA:** not implemented in Phase 2. The provider-based auth layer can add
  TOTP/WebAuthn later without reworking sessions; do not claim MFA exists.

---

## 8. Tenant isolation — the enforcement rules

Every protected endpoint runs the same pipeline (`lib/authz.ts`):

1. `ctx.auth.getUserIdentity()` — authenticated? (`loadAccess` → FORBIDDEN/UNAUTHENTICATED)
2. `users.status === "active"` — account in good standing?
3. Load memberships for the **requested scope**; require `status === "active"` —
   and re-read the membership from the database on every request, so
   suspension/revocation is effective immediately.
4. Validate tenant context: the school must belong to the claimed organization
   and the membership must cover that exact (org, school) pair. A forged
   `organizationId` in the request body changes nothing.
5. `requirePermission(ctx, access, permissionKey)` — catalogue lookup on the
   roles of the matching membership; unknown roles fail closed.
6. Verify the **target resource** (e.g. `branches.schoolId`, invitation
   `organizationId`) belongs to the authorized scope — checking the URL is
   not enough.

The client never decides scope: `useWorkspace` persists the chosen school id
in localStorage purely for display; the backend independently confirms the
user's membership on every single call and returns nothing otherwise. IDOR is
addressed by resolving every target id through the ownership check above —
guessing a valid document id still fails at step 6.

---

## 9. Rate limiting

Fixed-window counters evaluated inside Convex transactions (`lib/rateLimit.ts`),
keyed by hashed subjects so raw emails are never database keys:

| Endpoint | Limit |
|----------|-------|
| Failed sign-ins per email | 10 per 15 min (checked before verification; cleared on success) |
| Sign-ups per email | 5 per hour |
| Password-reset requests per email | 3 per 15 min |
| Workspace creation per user | 3 per 24 h |
| Invitation creation per user | 50 per 24 h |
| Demo requests per email | 5 per hour |

The `rateLimits` table is written only by internal mutations — not reachable
from the browser. Login throttling counts failures only, so legitimate users
are never locked out by their own successful sign-ins, and per-subject windows
avoid a global lockout that would be an easy denial-of-service vector.

---

## 10. Audit logging

`writeAudit` (`lib/audit.ts`) records inside the caller's transaction; actions
that cannot transact (login, email delivery) use `internal.audit.record` from
actions. Every entry carries actor, tenant scope, action, resource,
outcome (`success | failure | denied`), a correlation id, and metadata that is
**redacted defensively**: keys matching `password|secret|token|authorization|
cookie|hash|session` are dropped, values are capped in length and count.

Recorded events include: `auth.signup.success`, `auth.login.success`,
`auth.login.failure`, `auth.login.denied`, `auth.password_reset.email`,
`auth.password_reset.completed`, `auth.password.changed`,
`auth.session.revoked`, `auth.profile.updated`, `invitation.created`,
`invitation.accepted`, `invitation.revoked`, `invitation.email`,
`membership.role.assigned`, `membership.role.revoked`,
`membership.status_changed`, `organization.provisioned`, `organization.created`,
`school.workspace.updated`, `school.branch.created`, `audit.access.denied`,
`platform.owner.bootstrap`.

Honest limitation: audit records are ordinary documents with **no**
tamper-evident or immutable storage controls yet, and no application API can
modify or delete them. Investigate via the Convex dashboard; immutable
retention is future work.

---

## 11. Security controls — summary and honest gaps

Implemented: server-side authn on every protected function; server-side authz
on every protected function; tenant scoping derived from server-side
membership (§8); generic auth errors; login/reset/invite rate limiting (§9);
Scrypt password hashing; hashed single-use expiring tokens; session
invalidation on password change/reset; HttpOnly/SameSite cookie sessions with
same-origin CSRF defenses; deployment-scoped secrets (no browser secrets);
server-side validation of every mutation's arguments plus output encoding via
React (no `dangerouslySetInnerHTML` anywhere); structured `AppError` codes so
clients never see internal messages in production; audit logging with
redaction (§10); dependency install respects the committed lockfile
(`bun install --frozen-lockfile` in CI).

Explicitly **not** done / limitations:

- **No MFA** (see §7).
- **No email provider is configured in this environment.** Reset and
  invitation emails fail closed and are reported neutrally in the UI; every
  email attempt is audited with its outcome. Configure
  `VLY_INTEGRATION_KEY`/`VLY_INTEGRATION_BASE_URL` on the Convex deployment
  to enable delivery. During development, reset/invitation tokens can be read
  from the audit-safe server flow or the dashboard for testing — never from
  client code.
- The starter **email-OTP and anonymous providers** remain registered in
  `src/convex/auth.ts` (template constraint — that file must not be modified).
  Neither is linked to any Vidhyanth membership, so an anonymous/OTP session
  passes `RequireAuth` but has zero permissions and sees only the
  "no workspace" state; it can never reach tenant data.
- **Rate limiting is per-deployment fixed-window**, not distributed; an
  edge-level WAF/rate limiter should complement it in production.
- Audit storage is append-only **by convention** (no public writers exist),
  not cryptographically tamper-evident.
- Security headers (CSP, HSTS, etc.) are configured at the hosting layer;
  the SPA sets `Referrer-Policy` and a theme-color and relies on Convex Auth's
  hardened HTTP responses for auth routes.
- `npm audit`/registry advisory scanning was not run in this sandboxed
  environment; run `bun audit` in CI.

---

## 12. Testing

### Backend security suite — `bunx vitest run`

`tests/security.test.ts` (18 tests, all executed and passing in this
environment) covers the required scenarios end-to-end against an in-memory
Convex instance, including real Scrypt hashing through the auth provider:

1. creates the tenant, first school, branch and owner membership
2. requires authentication to create a workspace
3. rejects an inactive account even with a valid identity
4. denies reading and listing another tenant's records
5. cannot bypass scope by supplying a foreign organization with an own school
6. loses access when a membership is suspended and when a role is revoked
7. keeps platform roles out of school records
8. denies members without a permission and audits denials by recording them
9. prevents role escalation and self-editing
10. keeps parent and student permissions restrictive by default
11. invitation: enforces email matching, single use and expiry
12. invitation: rejects expired invitations
13. invitation: a school invitation cannot grant an organization role
14. reset tokens: validate, consume once, reject expiry and reuse
15. reset tokens: unknown token rejected without revealing anything
16. blocks sign-in checks after ten failed attempts (login throttle)
17. never writes secrets into audit metadata (redaction)
18. validates and stores a demo request, then rate limits abuse

Valid-credential sign-in success and logout/session-invalidation are exercised
by the browser QA flow below (real provider against the live deployment),
since the in-memory test environment does not emulate Convex Auth's HTTP
cookie endpoints.

### Browser/interface QA — `bun qa-phase2.mjs`

A Playwright harness (25 checks, all executed and passing) runs against the
real app + Convex dev deployment with two schools and three users. It
verifies: login UI validation and password visibility, real sign-in and
redirect to `/app`, landing page preservation and responsiveness, protected
route redirects for signed-out users, role-aware sidebar rendering, full
school-context switching, **cross-tenant read/write isolation** (user B never
sees school A's data, and a create request forged with school A's id is
rejected server-side), session invalidation after password change,
invitation issuance and one-time acceptance, the forgot-password flow, the
404 page, mobile navigation, and zero console errors.

### Verification commands

```bash
bun tsc -b --noEmit      # typecheck (also run by the platform after edits)
bunx eslint .            # lint (Phase 2 files are clean; remaining warnings
                         # are pre-existing in stock shadcn/ui components)
bunx vitest run          # backend security suite
bun qa-phase2.mjs        # browser QA (requires running dev/preview)
```

---

## 13. Known limitations / remaining work (Phase 3+)

- Super Admin and School Admin dashboards, admissions, attendance, fees,
  HR, transport, library and reporting modules — all intentionally deferred.
- User administration UI is minimal: invitations, membership/role management
  and audit viewing have functional backends and only minimal test interfaces.
- Platform role management UI, support-access workflows (time-limited,
  approved, audited), custom roles, MFA, email provider configuration,
  immutable audit retention, and org/branch-level provisioning UI are the
  next security-relevant milestones.
- Legal pages (`/privacy`, `/terms`) remain placeholders pending reviewed copy.
