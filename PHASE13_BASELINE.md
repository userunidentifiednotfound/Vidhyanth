# Phase 13 — Baseline Findings

Baseline for Vidhyanth production-readiness audit. Findings are limited to what
could be demonstrated from the repository or from the recorded Phase 12
implementation history. This document is the starting point for hardening work;
it is not a declaration that the platform is production-ready.

## 1. Inspection summary

- Framework: Vite + React + Convex (serverless DB + auth).
- Auth provider: Convex Auth with email + password, email OTP, and anonymous
  providers. Password hashing/validation lives in `src/convex/auth/password.ts`
  and `src/convex/lib/tokens.ts`.
- RBAC: centralized role/permission catalog seeded idempotently; school-scoped
  memberships with `schoolContext` used by most workspace APIs.
- Tenant model: organizations → schools → branches, with school-scoped
  memberships, invitations, and account-link tokens.
- Implemented modules (from prior phases): school administration, admissions,
  attendance, library, transport, finance, examinations/report cards, HR + payroll,
  SaaS subscriptions/billing/entitlements, and the Quiz & Weekly Tests feature.
- QA artifacts: browser-automation scripts exist in the repo root
  (`qa-phase2.mjs`, `qa-platform.mjs`, `qa-school.mjs`, `qa-admissions.mjs`), but
  they require a running browser and operator-provided QA credentials; they are not
  executed automatically in this environment.

## 2. Findings already remediated in this phase

### CR-01 — Source-controlled default-password dev fixtures

- **Severity:** High (pre-launch).
- **Affected files:**
  - `src/convex/seedDevUsers.ts`
  - `src/convex/bootstrap.ts` (DEV_USERS list and shared DEV_PASSWORD in the
    removed helper section)
- **What was present:** A flat `DEV_USERS` array and a shared `DEV_PASSWORD` value
  were checked into source, including stable test emails such as
  `admin.karthik.dev@example.com`, `faculty.test@school.test`, and
  `student.test@school.test`, all sharing one default password.
- **Remediation:**
  - `src/convex/seedDevUsers.ts` replaced with a placeholder note explaining the
    fixture was removed and must not be re-introduced.
  - `src/convex/bootstrap.ts`: removed the exported `seedDevUsers` helper and the
    source-controlled `DEV_USERS` list / shared `DEV_PASSWORD` used by the removed
    `createWorkspaceTestAccounts` helper.
  - `createWorkspaceTestAccounts` replaced with a `NOT_IMPLEMENTED` stub explaining
    that per-deployment operator bootstrap must be used with real credentials.
  - Dev-only helper `createSchoolMember` kept intentionally, but its docs now
    explicitly state there is no source-controlled default password.
- **Verification status:** file-level removal confirmed by repo search; remaining
  source references to the removed fixture are only migration notes, not live secret
  values. The removed account values no longer appear as literals in the current
  tracked source.

### CR-02 — Operator-created Faculty test account

- **Severity:** Medium (post-removal residual risk if operator bootstrap without
  per-deployment credentials is reused).
- **Affected path:** operator bootstrap tooling (`bootstrap:createSchoolMember`) that
  was used earlier to create `faculty@vidhyanth.in`.
- **Remediation:** there is no way to delete a Convex Auth account purely from
  source control. The practical remediation implemented here is to remove the
  source-controlled default password so this class of account cannot be recreated
  from a stable committed secret. Any operator-created accounts must now be created
  with an operator-supplied real password and rotated per deployment.
- **Residual note:** any accounts actually created in the deployed environment via
  this helper are outside the repo and must be managed on the target deployment
  (reset/revoke through Convex Auth admin flows or operator bootstrap with a new
  password). This file does not record live deployed account identifiers.

## 3. Findings not introduced by this phase, but worth noting for launch

### I-01 — No committed environment file

- **Severity:** Informational / operational.
- **Observation:** There are no tracked `.env` / `.env.local` files in the repo.
- **Impact:** no provider secrets appear committed in source. This is correct for
  launch, but it also means deployment-specific variables must be supplied through
  the deployment environment, not inferred from source.

### I-02 — Browser refresh-token storage

- **Severity:** Medium (documented limitation, not fixed here).
- **Observation:** Convex Auth's browser client stores its refresh token in browser
  storage rather than an HttpOnly cookie. The app surfaces this explicitly on the
  Account page and in prior phase docs.
- **Impact:** local-storage tokens are more exposed to XSS than HttpOnly cookies.
  This is a deployment/provider-level decision, not something fixed in this phase.
  It should be explicitly reviewed before production launch and either accepted or
  migrated by the platform owner.

### I-03 — Operator-only bootstrap helpers still exist

- **Severity:** Medium if misused in production.
- **Observation:** `src/convex/bootstrap.ts` still exposes powerful operator-only
  helpers (`createFirstOwner`, `createPlatformUser`, `grantPlatformMembership`,
  `grantSchoolMembership`, `findSchoolForSetup`, `createSchoolMember`).
- **Impact:** these are intended for initial setup and controlled QA only. If they
  can be invoked against the production deployment, they can mint accounts and
  memberships. Launch preparation must restrict who can run Convex functions against
  the production deployment and must not treat these helpers as normal runtime API.

### I-04 — Dev browser-automation scripts live in the repo

- **Severity:** Low (process-oriented).
- **Observation:** QA scripts are present in the repo root and reference credential
  variables such as `QA_PLATFORM_EMAIL` / `QA_PLATFORM_PASSWORD`.
- **Impact:** these scripts must not contain real credentials, and any credentials
  used against a real deployment must be treated as sensitive and rotated as needed.
  The scripts themselves are acceptable as tooling, but the credentials they consume
  should never be committed.

## 4. Out of scope for this baseline

The following are documented as assumptions / pending work, not as new defects:
- Automated browser QA was not executed from this environment.
- Timetable dependency status should be verified separately before any workflow that
  depends on it is treated as production-ready.
- Subscription/billing readiness should be re-verified against the actual deployed
  Phase 12 implementation rather than assumed from documentation.
- Backup, recovery, monitoring, automated renewals, dunning, and payment-provider
  webhook integration are only "ready" if the environment actually provides them.

## 5. Baseline verdict

The most direct release-relevant defect found in this baseline — a source-controlled
default-password dev fixture and a related operator path capable of recreating that
class of credential — has been removed from tracked source. No committed provider
secret or `.env` file was found in the repo.

Remaining items are mostly operational or documented limitations: browser refresh-token
storage, operator-only bootstrap tooling, and the absence of automated browser QA in
this environment. These should be tracked explicitly in the launch checklist rather
than silently assumed away.
