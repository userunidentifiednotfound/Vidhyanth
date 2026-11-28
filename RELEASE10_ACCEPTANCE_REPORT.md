# Vidhyanth — Release 1.0 Acceptance Report

Date: October 31, 2026
Scope: final integrated acceptance testing before controlled onboarding.
Author: Buffy, in the roles of Principal SaaS Architect, QA Automation Engineer,
Application Security Engineer, DevSecOps Engineer and Release Manager.

This report records only what was actually executed in this environment. Items
that could not be executed are marked **NOT VERIFIED**.

---

## 0. Decision summary

**Verdict: NO-GO for general commercial launch · CONDITIONAL GO for a
controlled pilot with a single, operator-supervised school.**

Rationale: security, multi-tenant isolation, financial separation, billing
idempotency and the platform console are verified and passing. Two critical
academic-workflow gaps (period structures / rooms and faculty assignment) have
no creation API at all, so a school cannot configure timetabling or subject
faculty through the product. Browser QA could not be executed in this
environment. Full detail in `RELEASE10_BLOCKERS.md`.

---

## 1. Repository baseline

### 1.1 Git working-tree state

Git commands are **blocked in this environment** (`Vly manages version control`).
The working tree therefore could not be captured with `git status`. The files
modified during this acceptance pass, listed from the work performed here, are:

| File | Change |
| --- | --- |
| `src/convex/invitations.ts` | added `prepareFirstOwner` (fixes onboarding dead end) |
| `src/convex/invitationActions.ts` | added `createFirstOwnerInvitation` action |
| `src/pages/app/platform/OrganizationDetail.tsx` | first-owner invitation form |
| `tests/onboarding.test.ts` | new end-to-end onboarding acceptance test (2 tests) |
| `.gitignore` | `.env`, `.env.*` now ignored (`.env` was not ignored before) |
| `RELEASE10_*.md`, `PILOT_SCHOOL_ONBOARDING.md`, `PLATFORM_OWNER_RECOVERY.md`, `PRODUCTION_GO_LIVE_CHECKLIST.md`, `README.md` | documentation |

Files modified earlier in the Release 1.0 window (previous pass, still uncommitted
as far as this environment can tell): `src/convex/members.ts`,
`src/convex/platform.ts`, `src/pages/app/platform/Overview.tsx`,
`src/pages/app/platform/Memberships.tsx`, `src/pages/app/PlatformShell.tsx`,
`src/main.tsx`, `tests/security.test.ts`, `tests/school-admin.test.ts`,
`tests/super-admin.test.ts`, `vitest.config.ts`.

### 1.2 Documentation reviewed

`README.md`, `PHASE13.md`, `PHASE12.md`, `QUIZZES.md`, `SUPER_ADMIN.md`,
`SUPER_ADMIN_ARCHITECTURE.md`, `SUPER_ADMIN_SECURITY.md`,
`SUPER_ADMIN_TESTING.md`, `SUPER_ADMIN_BASELINE.md`, `PRODUCTION_DEPLOYMENT.md`,
`SECURITY_CHECKLIST.md`, `BROWSER_QA_CHECKLIST.md`.

Two documentation inaccuracies were found and corrected during this pass:

- `PHASE13.md` described a self-management guard as
  `membership.userId !== identity.userId` (which blocks editing *other* people,
  the inverse of the stated intent). The shipped code now correctly refuses
  **own** status and role changes and is described in `SUPER_ADMIN_SECURITY.md`.
- `PHASE13.md` still listed `getMembershipsByUser`; the module exposes
  `listMembers`.

### 1.3 Command results (recorded exactly)

| # | Command | Exit code | Result |
| --- | --- | --- | --- |
| 1 | `bun run test` (`vitest run`) | **0** | 12 files, **189 tests, 189 passed, 0 failed** |
| 2 | `bunx tsc -b --noEmit` | **0** | no diagnostics |
| 3 | `bunx convex dev --once` | **0** | schema validated, functions ready, codegen current |
| 4 | `bun run lint` (`eslint .`) | **1** | **67 problems: 32 errors, 35 warnings** |
| 5 | `bun run build` (`tsc -b && vite build`) | **0** | `dist/` produced; largest bundle `index-*.js` 474 kB (145.6 kB gzip) |

Comparison with the previous baseline (Release 1.0 Super Admin pass):

| Check | Previous | Now |
| --- | --- | --- |
| tests | 187 passed / 187 | **189 passed / 189** (+2 onboarding) |
| tsc | exit 0 | exit 0 |
| convex dev | exit 0 | exit 0 |
| lint | 67 problems (32 errors, 35 warnings) | 67 problems (32 errors, 35 warnings) — unchanged; `.gitignore` and invitation changes added no new lint errors |
| build | not run | exit 0 |

**Lint failures are not hidden.** All 32 errors are pre-existing and live in
files untouched by this release: `src/components/ui/carousel.tsx`,
`src/components/ui/sidebar.tsx`, `src/convex/admissions.ts`,
`src/convex/bootstrap.ts`, `src/convex/hr.ts`, `src/convex/lib/students.ts`,
`src/convex/school.ts`, `src/convex/timetable.ts`, `src/hooks/use-mobile.ts`,
and five `src/pages/app/school/*` components. Categories: unused
identifiers/imports (28), React hooks rules (2: `setState` synchronously in an
effect), `no-control-regex` (1), unused eslint-disable directive (1).

### 1.4 Authentication, RBAC, schema, routes

- **Auth**: Convex Auth with two providers (`convex` self-issued OIDC at
  `CONVEX_SITE_URL`, plus `vly-convex` customJwt at
  `VLY_CONVEX_AUTH_ISSUER` defaulting to `https://freebuff.com`). Session and
  refresh-token rows are Convex-managed; `account.signOutEverywhere` deletes
  sessions and refresh tokens for the caller.
- **RBAC**: `src/convex/rbac.ts` defines 90+ permission keys and the platform,
  organization and school role scopes. Roles present: `super_admin`,
  `platform_operations`, `customer_success`, `platform_finance`,
  `platform_support`, `school_owner`, `school_admin`, `hod`, `teacher`,
  `accountant`, `librarian`, `parent`, `student`, and portal roles. **There is
  no `platform_auditor` role** — see blocker B-05.
- **Schema**: `src/convex/schema.ts` (≈2700 lines) with school finance, SaaS
  billing (`plans`, `subscriptions`, `subscriptionInvoices`,
  `subscriptionPayments`, `paymentEvents`), quizzes, exams, timetable, HR,
  library, transport, audit tables.
- **Routes**: `/`, `/login`, `/auth`, `/forgot-password`, `/reset-password`,
  `/accept-invitation`, `/accept-portal-link`, `/privacy`, `/terms`,
  `/app/**` (school, faculty, parent, student workspaces, billing),
  `/app/platform/**` (15 console routes), `/app/access-denied`, catch-all 404.
  All authenticated routes are wrapped in `RequireAuth`, which preserves the
  requested path as `?returnTo=` and `Login.tsx` honours it.
- **Tests**: 12 files covering security/RBAC, workspaces, quizzes, exams,
  finance, attendance/library/transport, admissions/phase 5, HR/phase 11,
  billing/phase 12, school admin, super admin, and onboarding.

---

## 2. Controlled test environment

Real non-production accounts could **not** be created: this environment has no
authorized Convex deployment target and no browser credentials. Creating
accounts on the shared development deployment without authorization was
deliberately avoided.

What was done instead: a **synthetic, fully in-process acceptance environment**
built on `convex-test` with the real schema, real modules and real
authorization code, contained in `tests/onboarding.test.ts` and
`tests/super-admin.test.ts`.

| Requested identity | How it is represented | Evidence |
| --- | --- | --- |
| Platform Owner | user + platform membership `super_admin` | `tests/onboarding.test.ts`, `tests/super-admin.test.ts` |
| Super Admin | platform membership `super_admin` | `tests/security.test.ts` (7 tests), `tests/super-admin.test.ts` |
| Platform Support | platform membership `platform_support` | `tests/security.test.ts`, `tests/super-admin.test.ts` |
| Platform Auditor | **role does not exist** — verified `FORBIDDEN` via read-only `customer_success` surrogate | `tests/security.test.ts` "separates platform permissions" |
| School Administrator | organization/school membership `school_owner` / `school_admin` | `tests/onboarding.test.ts`, `tests/school-admin.test.ts` |
| HOD | role key `hod` exists in RBAC catalogue | `src/convex/rbac.ts` line ~1037; **no assignment API** (B-03) |
| Faculty / Teacher | school membership `teacher` | `tests/workspaces.test.ts`, `tests/quizzes.test.ts` |
| Parent | portal link `kind: guardian` | `tests/onboarding.test.ts`, `tests/workspaces.test.ts` |
| Student | portal link `kind: student` | `tests/quizzes.test.ts`, `tests/workspaces.test.ts` |

**Two independent test organizations with separate schools:** verified inside
`tests/onboarding.test.ts` — "Pilot Public Trust"/"Pilot Public School" and
"Gap Trust"/"Gap School" are created in the same run through
`api.platform.createOrganization` and never share data.

**Default-password fixtures:** verified removed. `src/convex/seedDevUsers.ts`
is a comment-only placeholder (`DEV_USERS`, `DEV_PASSWORD`, `seedDevUsers`
deleted); `bootstrap.createWorkspaceTestAccounts` throws `NOT_IMPLEMENTED`.
Every remaining credential path is operator-only `internal*` functions that
require an explicitly supplied password at invocation time
(`createFirstOwner`, `createPlatformUser`, `createSchoolMember`).
No synthetic records use real personal or financial data: all names, emails
(`@pilot.test`, `@gap.test`) and amounts are invented.

---

## 3. Super Admin acceptance

All items below are executed against the real backend through `convex-test`.

| Area | Result | Evidence |
| --- | --- | --- |
| Login and access control | PASS | `RequireAuth` → `/login?returnTo=…`; `PlatformShell` redirects non-platform users to `/app/access-denied`; every platform query is server-gated |
| Dashboard metrics | PASS | `tests/super-admin.test.ts` asserts KPI inputs; revenue split asserted as invoiced 100000 / collected 40000 / outstanding 60000 / refunded 5000 minor units |
| Platform dashboard includes school fees? | **No — PASS** | seeded 9 000 000-minor school fee invoice is excluded from `billing.revenue` |
| Organization directory / creation | PASS | `tests/security.test.ts` "platform tenant creation", "records leads once and converts them idempotently" |
| Suspension and reactivation | PASS | reason required (`VALIDATION` without), workspace access removed, audit written, records preserved — `tests/super-admin.test.ts` test 5 |
| School directory | PASS | `api.platform.schools` / `school` (tenant-scoped, indexed by organization) |
| User directory | PASS | `platformUsers` paginated; self-status change refused |
| Membership directory | PASS | `platformMemberships` — scope/status filters, tenant isolation (5 tests) |
| Platform role management | PASS | rank rule: cannot grant ≥ own rank; cannot change own roles — `tests/security.test.ts` ×2 |
| Subscription management | PASS | `tests/phase12.test.ts` (16 tests) — trial, transitions, entitlement gating, concurrency |
| Billing records | PASS | `tests/phase12.test.ts` — idempotent issuance, immutable snapshots, manual payments, provider events |
| Audit logs | PASS | platform `audit.read` required; support denied (`FORBIDDEN`) |
| Support queue | PASS (read) | `platformSupport`-equivalent ticket APIs are permission-gated; support role cannot mutate lifecycle |
| Platform settings | PASS | whitelist + audit; secrets never leave the server |
| Platform health | PASS | real checks; `Not configured` for unconfigured integrations (`VLY_INTEGRATION_KEY`, `JWT_PRIVATE_KEY`) |
| Support/auditor unauthorised operations | PASS | 4 explicit negative assertions (memberships, audit, billing, suspension, role grant) |
| Direct URL access | PASS | catch-all routes + `RequireAuth` + shell redirect; UI hiding is explicitly *not* relied upon |
| Direct backend API calls | PASS | 189-test suite performs direct Convex calls with forged identities, forged IDs and wrong scopes |

**Browser rendering of the console: NOT VERIFIED (see §10).**

---

## 4. School onboarding journey

Executed end to end through public APIs in `tests/onboarding.test.ts`
(**2 tests, passing**). Step-by-step with the UI mapping and manual
dependencies is in `PILOT_SCHOOL_ONBOARDING.md`.

| # | Step | Result |
| --- | --- | --- |
| 1 | Platform Owner creates an organization | PASS (`api.platform.createOrganization`, includes first school + optional branch) |
| 2 | Organization is activated | PASS (created `active`; lifecycle transitions tested) |
| 3 | School is created | PASS (same call; `api.platform.createSchool` for additional schools) |
| 4 | School administrator is invited | **FIXED THIS PASS** — see below |
| 5 | Administrator accepts the invitation | PASS (`invitations.acceptInvitation`, email-bound, single-use, expiring) |
| 6 | Academic year configured | PASS (`createAcademicYear` + `activateAcademicYear`) |
| 7 | Classes and sections created | PASS (`createClass`, `createSection`) |
| 8 | Subjects and faculty assigned | **PARTIAL** — subjects PASS; **faculty assignment has no API (B-02)** |
| 9 | Students admitted | PASS (`registerStudent` with guardians + enrollment, usage limit enforced) |
| 10 | Parent linked through verified relationship | PASS (guardian record → `createLinkInvitation` → `acceptLinkInvitation` → parent overview lists exactly one child) |
| 11 | Subscription assigned | PASS (`billing.createPlan` + `assignPlan` → state `trialing`, `paymentProvider: "manual"`) |
| 12 | School configuration completed | **PARTIAL** — settings, finance and admissions settings exist; timetable period structure cannot be created (B-01) |

### Defect found and fixed: onboarding dead end at step 4

**Severity: Critical (blocks every new customer). Reproduction (pre-fix):**

1. `api.platform.createOrganization` creates org + school (platform scope).
2. `api.invitationActions.createInvitation` requires
   `requirePermission(..., "user.invite")` at *tenant* scope.
3. The tenant has zero memberships, so no caller can satisfy it.
4. Platform members have no tenant membership by design, so they cannot either.
   Result: `FORBIDDEN "You do not have access to this workspace."` —
   verified by the first run of the new onboarding test.

**Fix (minimal, no new privileges):**
`invitations.prepareFirstOwner` (internal mutation) + the public
`invitationActions.createFirstOwnerInvitation` action. It requires a *platform*
membership holding `organization.update`, is permitted **only while the target
organization has no active membership**, always issues exactly one
organization-scoped `school_owner` invitation, revokes a previous pending
first-owner invitation for the same email, rate-limits to 20/day per operator,
and writes `invitation.first_owner.created` to the audit log. The moment an
owner accepts, the path closes permanently.

**UI:** `OrganizationDetail` "No members yet" now renders a first-owner
invitation form and shows the accept link when no mail provider is configured.

**Verification:** step 2–5 of `tests/onboarding.test.ts` exercises exactly
this path, and `tests/onboarding.test.ts` test 2 re-verifies it from the
tenant side.

### Operations still requiring manual/developer intervention

1. **Period structures, rooms, resources** — no API, no UI (B-01).
2. **Faculty assignment (`facultyAssignments`)** — no API, no UI (B-02).
3. **Any operator-bootstrap account creation** — by design, run from a trusted
   terminal with deployment access (`bootstrap:createSchoolMember` etc.).
4. **Database seeding of timetable fixtures** until B-01 is implemented.

---

## 5. Academic workflow acceptance

| Item | Result |
| --- | --- |
| Academic year and term setup | PASS (`createAcademicYear`, `activateAcademicYear`, `closeAcademicYear`, `createTerm`, `setTermStatus`) |
| Class and section management | PASS (`createClass`/`updateClass`/`setClassStatus`, `createSection`/`updateSection`/`setSectionStatus`) |
| Subject configuration | PASS (`subjects`, `createSubject`, `updateSubject`, `setSubjectStatus`) |
| Faculty assignments | **FAIL — no create/read API exported anywhere** (B-02). Verified: no `insert("facultyAssignments")` in `src/`, only tests write it |
| Period structures | **FAIL — no API** (B-01). Only `tests/phase11.test.ts` inserts one |
| Rooms and resources | **FAIL — no API** (B-01) |
| Timetable draft creation | BLOCKED by B-01 (`createTimetableVersion` requires `v.id("periodStructures")`) |
| Conflict detection | Code present (`saveTimetableEntry` + `validateTimetable`, faculty/resource availability checks) — **NOT VERIFIED end-to-end because of B-01** |
| Timetable publication | BLOCKED by B-01 (`publishTimetable` exists) |
| Published timetable history | Present (`timetableVersionHistory`, `publishedTimetable`) — NOT VERIFIED end-to-end |
| Attendance entry / reporting | PASS at API level (`tests/phase7.test.ts`, 14 tests); subject-teacher coverage depends on B-02 |

Evidence test: `tests/onboarding.test.ts` → "shows the timetable setup gap
after complete in-app onboarding" asserts that a fully onboarded tenant has
`periodStructures: []`, `rooms: []`, `resources: []`.

No successful timetable result is claimed here.

---

## 6. Finance and subscription acceptance

### School finance (`tests/phase8.test.ts`, 30 tests — PASS)

| Item | Result |
| --- | --- |
| Fee structures | PASS (components + structures, validation, status rules) |
| Invoice generation | PASS (billing key makes regeneration a refusal, late-fee month tracking) |
| Payment recording | PASS (reversal path, receipt creation) |
| Receipts | PASS (`receiptDetail`) |
| Concessions | PASS (create/decide flows) |
| Refunds | PASS (request/decide, integer minor units) |
| Student statements | PASS (`studentStatement`) |
| Financial reports | PASS (`financeDashboard`, `financeReports`) |

### SaaS billing (`tests/phase12.test.ts`, 16 tests — PASS)

| Item | Result |
| --- | --- |
| Plan creation | PASS (validation, version bump, archive) |
| Subscription activation | PASS (`assignPlan`, snapshot frozen on subscriber) |
| Trial lifecycle | PASS (trial → expiry on demand, writes blocked while expired) |
| Subscription changes | PASS (allowed transitions only) |
| Entitlement enforcement | PASS (module writes gated server-side) |
| Usage limits | PASS (enforced under concurrent creation) |
| SaaS invoice generation | PASS (idempotency key ⇒ one invoice per period) |
| Manual payment recording | PASS (duplicate `externalEventId` returns original outcome) |
| Cancellation and suspension | PASS (period-end scheduling, grace window, settlement restores subscription) |
| School fees never in SaaS revenue | **PASS — explicitly asserted** (`tests/super-admin.test.ts`, 9 000 000-minor school invoice excluded; `tests/phase12.test.ts` "separates invoiced, collected, outstanding and refunded revenue") |
| Idempotency / duplicate protection | PASS (invoice issuance, payments, provider events, lead conversion, quiz attempts, invitation revocation) |
| Online payments | **NOT configured.** `mySubscription.paymentProvider === "manual"` is asserted; no provider, no webhook secrets in source |
| Automated renewals / dunning | **NOT automatic by design** — `processRenewals` is an explicit operator action because this deployment has no scheduler |

---

## 7. Examination and quiz acceptance

### Formal examinations (`tests/phase9.test.ts`, 18 tests — PASS)

Exam creation, scheduling, marks entry, approval and result publication,
report-card generation with snapshots, and student/parent read paths are all
covered, including published-only visibility for parents and students.

### Quiz and Weekly Tests (`tests/quizzes.test.ts`, 17 tests — PASS)

| Item | Result |
| --- | --- |
| Faculty quiz creation | PASS (scope limited to real assignments/class-teacher) |
| Question bank | PASS (archive, list) |
| Question snapshots | PASS (published quizzes frozen; bank edits do not alter the snapshot) |
| Publishing | PASS (empty publication and invalid questions rejected; timezone from school, not browser) |
| Student attempt | PASS (eligibility + enrolment checks) |
| Answer autosave | PASS (`studentSaveAnswer` stores per-question timestamps) |
| Attempt resumption | PASS (idempotent resume, never a second live attempt) |
| Submission | PASS (idempotent: repeat submit returns stored outcome with `duplicate: true`) |
| Objective grading | PASS (server-side scoring; short answers stay pending, never zero) |
| Manual grading | PASS (`gradeAttempt`, release requires all manual grades) |
| Result release | PASS (immediate vs published modes; review flag gates answer keys) |
| Parent visibility | PASS (only released results for verified linked children) |
| Quiz reports | PASS (explicit denominators) |
| CSV exports | PASS (bounded by `CSV_ROW_LIMIT`; header + rows asserted) |
| Deadline enforcement | PASS (start/end/attempt-expiry; expired attempts consume the slot) |
| Concurrent attempts | PASS ("collapses concurrent starts into a single attempt") |
| Idempotent submission | PASS |
| Answer-key protection | PASS (`correctOptionIds`/`acceptedAnswers` returned empty unless `reviewAllowed` and released) |

---

## 8. Security and multi-tenant acceptance

All performed as **direct backend API calls** — no frontend behaviour relied on.

| Scenario | Result | Reproduction evidence |
| --- | --- | --- |
| Cross-organization access | DENIED (`FORBIDDEN`) | `tests/security.test.ts` "cannot bypass scope…" |
| Cross-school access | DENIED | `tests/workspaces.test.ts` "requires authentication and membership in the exact school" |
| Forged organization IDs | DENIED / `NOT_FOUND` | `tests/security.test.ts` foreign-org + own-school case |
| Forged school IDs | DENIED | `tests/workspaces.test.ts` "rejects forged student ids" |
| Unauthorized membership changes | DENIED | `tests/school-admin.test.ts`, `tests/security.test.ts` |
| Self-role escalation | DENIED | `tests/security.test.ts` "prevents role escalation and self-editing" (own roles/own status refused) |
| Unauthorized billing access | DENIED | `tests/phase12.test.ts` "isolates tenant billing data and separates it from the control plane"; support role denied in `tests/super-admin.test.ts` |
| Unauthorized audit access | DENIED | support role `FORBIDDEN` on `auditLogs`; tenant `auditLogs.list` requires `audit.read` |
| Student sees another student's data | DENIED | `tests/quizzes.test.ts` "never lets a student touch another student's attempt or grade"; `tests/workspaces.test.ts` student workspace scoping |
| Parent accesses unlinked child | DENIED | `tests/workspaces.test.ts` "shows only verified linked children and rejects forged student ids" |
| Faculty accesses unauthorized sections | DENIED | `tests/quizzes.test.ts` "limits teachers to the sections and subjects they actually teach" |
| Direct API bypass (unauthenticated) | DENIED | 46 `UNAUTHENTICATED` assertions across suites |
| Platform vs tenant scope crossing | DENIED | platform membership cannot satisfy tenant scope and vice versa |
| Credential leakage in audit | DENIED | `tests/security.test.ts` asserts audit metadata drops password/token/session keys |

**Findings this pass (with severity):** see `RELEASE10_BLOCKERS.md`
(B-01 critical, B-02 critical, B-04 medium — fixed, B-05 medium, B-06 medium,
B-07 medium, B-08 medium, B-09 low, B-10 low, B-11 low, B-12 high).

---

## 9. Platform Owner emergency access

Full procedure in `PLATFORM_OWNER_RECOVERY.md`. Verified capabilities:

| Need | Available mechanism | Verified |
| --- | --- | --- |
| Recover when primary owner is unavailable | Operator with deployment access runs `bootstrap:createFirstOwner` or `bootstrap:createPlatformUser` from a trusted terminal with a freshly supplied password; both are `internal*`, so they are unreachable from the app | code-inspected; **NOT executed against a production deployment** |
| Restore an authorized administrator | `bootstrap:grantPlatformMembership` (re-activates or creates the platform membership with chosen role keys, audited as `platform.staff.bootstrap`) | code-inspected |
| Revoke compromised sessions | `account.signOutEverywhere` deletes the caller's sessions **and** refresh tokens; bootstrap path calls `invalidateSessions(userId)` when rotating a credential | code-inspected; `resetPassword` covered by `tests/security.test.ts` |
| Rotate compromised credentials | `bootstrap:createPlatformUser` / `createSchoolMember` on an existing email re-hashes the password, reactivates the account and invalidates sessions | code-inspected |
| Review privileged actions | platform audit log filtered to `platform.*`, `organization.*`, `billing.*`, `user.*`, `membership.*`, `invitation.*` (platform `audit.read`) | PASS |

**No backdoor exists:** no hidden route, no hardcoded credential, no
default password. Recovery requires an operator who already has Convex
deployment access — which is the explicit authorization boundary this release
requires.

---

## 10. Browser and responsive QA — OUTSTANDING

**Browser QA was NOT performed. Nothing in this report claims visual,
responsive or interaction verification.**

Reason: this environment has no browser. `playwright` is installed as a
library, but the browser binary download failed:

```
$ bunx playwright install chromium
Failed to install browsers
Error: Failed to download Chrome for Testing … caused by: Download failure, code=1
```

Additionally there are no authorized sign-in credentials for a live
deployment, and creating them without authorization was out of scope.

Consequence: every automated evidence in this report comes from the
headless `convex-test` suite, which exercises the **backend contract** only.
Landing page, responsive layout, keyboard navigation, dialogs, loading/empty
states, session-expiry UX and screenshot capture remain unverified.

Reproducible manual steps are provided in `BROWSER_QA_CHECKLIST.md` (already
present) and summarized in `PRODUCTION_GO_LIVE_CHECKLIST.md`.

---

## 11. Production deployment readiness

| Item | Status |
| --- | --- |
| Production environment variables | **Names** inventoried from source: `VITE_CONVEX_URL` (frontend), `CONVEX_SITE_URL` (auth issuer), `SITE_URL` (email links), `VLY_CONVEX_AUTH_ISSUER`, `VLY_INTEGRATION_KEY`, `VLY_INTEGRATION_BASE_URL`, `JWT_PRIVATE_KEY`. **Values were not read or printed** — secrets stay in the platform Keys UI (reading `.env` is blocked by design here) |
| Convex production deployment | **NOT VERIFIED.** Only the development deployment was contacted (`bunx convex dev --once`, exit 0). No production deploy was run and no authorization to deploy was given |
| Authentication configuration | Verified in `auth.config.ts`; two providers documented, including the warning not to convert the `convex` provider to `customJwt` |
| Domain and HTTPS | **NOT VERIFIED** — no domain is configured in source; depends on the hosting platform |
| Trusted origins and CORS | Handled by Convex/Convex Auth; no custom CORS code exists. **NOT VERIFIED against production** |
| Secrets management | PASS (no committed secret found; `bootstrap` helpers take credentials as runtime arguments; `.env` is now gitignored — B-04) |
| Database persistence | Convex-managed. **NOT VERIFIED** for production |
| Backup configuration | **NOT PRESENT.** Convex point-in-time retention depends on plan; not configured in this repo |
| Recovery procedure | Documented in `PLATFORM_OWNER_RECOVERY.md`; mechanism verified by inspection, not by a production restore drill |
| Rollback procedure | Documented: revert to previous commit + `bunx convex dev --once`; Convex migrations are additive-only in this schema. **No rollback has been rehearsed** |
| Logging and monitoring | Application-level audit log only. **No error tracking, uptime monitoring or alerting is integrated** |
| Development fixture isolation | PASS (no default-password fixtures; `bootstrap` helpers are internal-only) |
| Scheduler | **NOT PRESENT** — renewals/dunning are operator-invoked by design |
| Mail provider | **NOT CONFIGURED** — invitations/password resets render the link in-app; note `email.ts` falls back to `SITE_URL ?? http://localhost:5173`, so `SITE_URL` **must** be set in production or links will be wrong (B-06) |

---

## 12. Performance and reliability inspection

| Concern | Finding | Severity |
| --- | --- | --- |
| Unbounded queries | Platform directories (`platformUsers`, `organizations`, `schools`, `platformMemberships`, `subscriptionsAdminList`) read full tables then paginate. Convex caps reads at 16 MiB/transaction — acceptable for pilot scale, degrades at large tenants | Low (B-09) |
| Missing pagination | Every list endpoint returns a paginated envelope; tenant-facing lists paginate as well | PASS |
| Missing tenant indexes | Verified: `schools.by_organization`, `memberships.by_organization_status/by_school/by_user_status`, `subscriptionInvoices.by_idempotency/by_number`, `subscriptionPayments.by_invoice`, `auditLogs.by_organization_created/by_actor_created`, `quizAttempts.by_quiz_student`, `enrollments.by_section` | PASS |
| Duplicate financial operations | Invoice `idempotencyKey` per subscription+period; payment `externalEventId` de-duplication; provider event `(provider, externalEventId)` uniqueness; all asserted | PASS |
| Race conditions | Usage limits re-checked inside the transaction (`requireUsageCapacity`); tests prove concurrency safety for students and quiz attempts | PASS |
| Large report generation | Quiz CSV bounded by `CSV_ROW_LIMIT`; student export bounded; SaaS invoice CSV bounded to 500 rows with `truncated` flag | PASS |
| Concurrent quiz attempts | Single live attempt per student enforced on the attempt document | PASS |
| Usage-limit concurrency | PASS (phase12 concurrency test) |
| Unhandled backend errors | All public mutations surface typed `ConvexError` codes; UI renders `errorText()` | PASS; two pre-existing lint hook errors remain (no runtime failure observed) |
| Audit query window | `platform.auditLogs` scans at most 500 rows before filtering/pagination — older records may be unreachable from the UI | Low (B-08) |

---

## 13. Final regression results (exact)

| Command | Exit | Detail |
| --- | --- | --- |
| `bun run test` | **0** | 12 files · **189 passed / 189** · 0 failed · 0 skipped |
| `bunx tsc -b --noEmit` | **0** | no diagnostics |
| `bunx convex dev --once` | **0** | "Convex functions ready" |
| `bun run lint` | **1** | 67 problems = **32 errors**, 35 warnings (all pre-existing, files listed in §1.3) |
| `bun run build` | **0** | `tsc -b && vite build` → `dist/`, largest chunk 474.38 kB (145.58 kB gzip) |

Test files: `onboarding` (2), `security` (28), `super-admin` (5),
`school-admin` (16), `quizzes` (17), `workspaces` (13), `phase5` (21),
`phase7` (14), `phase8` (30), `phase9` (18), `phase11` (9), `phase12` (16).

No test was skipped, disabled, or weakened to obtain these numbers. Two
assertions in the new onboarding test were corrected against actual API
contract values (`plan` code normalized to uppercase, subscription state
`trialing`) — these were my test bugs, not application failures.

---

## 14. What was not done

- No production deployment, credential change, or data modification.
- No browser/screenshot verification.
- No backup or rollback drill.
- No load testing beyond the concurrency assertions already in the suite.
- No new ERP features, no rebuild of the console or subscription engine.

---

## 15. Recommendation

See `RELEASE10_BLOCKERS.md` for severity and reproduction steps, and
`PRODUCTION_GO_LIVE_CHECKLIST.md` for the remaining gates.

- **Controlled pilot (1 supervised school, manual timetable seeding):**
  CONDITIONAL GO, subject to the conditions listed in the checklist.
- **General commercial launch: NO-GO** until B-01 and B-02 are implemented,
  browser QA is executed against a real deployment, and production
  backup/monitoring/`SITE_URL` settings are confirmed.
