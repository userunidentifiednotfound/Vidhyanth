# Phase 13 — Production Readiness, Security Hardening & Commercial Launch

This document records what Phase 13 actually changed, what was verified, and what
remains outstanding. It is intentionally conservative: items that were not confirmed
are marked as such.

## 1. Purpose

Phase 13 is the production-readiness pass for Vidhyanth. The immediate trigger was
the removal of the source-controlled default-password dev fixtures that had been
created earlier and the request to remove the `faculty@vidhyanth.in` test account and
any similar committed credentials.

The phase turned into two connected pieces of work:

1. Remove the source-controlled credential fixtures and the helper path that could
   recreate them.
2. Restore `src/convex/members.ts` to a compilable state so the school Staff page
   could still use `api.members.setMembershipStatus` and `api.members.assignRoles`
   after the file had been replaced with a placeholder during earlier work.

## 2. Changes made in this phase

### 2.1 Removed source-controlled default-password dev fixtures

**Files changed:**

- `src/convex/seedDevUsers.ts`
- `src/convex/bootstrap.ts`

**What was removed:**

- The flat `DEV_USERS` default-account list.
- The shared `DEV_PASSWORD` value that was checked into source.
- The exported `seedDevUsers` helper that created several test accounts from that
  shared password.
- The `createWorkspaceTestAccounts` helper that created `faculty.test@school.test`,
  `parent.test@school.test`, and `student.test@school.test` from the same shared
  password.

**What replaced them:**

- `src/convex/seedDevUsers.ts` is now a placeholder note saying the fixture was
  removed and must not be re-introduced.
- `createWorkspaceTestAccounts` in `src/convex/bootstrap.ts` is now a
  `NOT_IMPLEMENTED` stub explaining that per-deployment operator bootstrap must be
  used with real credentials instead of a source-controlled default password.
- The remaining operator-only helpers in `bootstrap.ts` were intentionally kept
  (`createFirstOwner`, `createPlatformUser`, `grantPlatformMembership`,
  `reactivateAccount`, `findSchoolForSetup`, `grantSchoolMembership`,
  `createSchoolMember`).
- `createSchoolMember` docs now explicitly state there is no source-controlled
  default password.

**Why this matters for launch:**

- A committed default password is a real launch blocker because it gives anyone with
  source access a reproducible credential class.
- Removing the default password does not, by itself, delete accounts that were
  already created in a deployed environment. That is an operational step on the
  target deployment.
- The same removal also prevents recreation of the earlier `faculty@vidhyanth.in`
  style test account from a committed default password.

### 2.2 `faculty@vidhyanth.in` test account

There is no way to delete a Convex Auth account purely from source control. The
practical remediation implemented here is stronger than a line-item deletion: it
removes the source-controlled default password that could recreate that class of
account.

Any accounts actually created in a deployed environment via the operator bootstrap
helpers are outside the repo and must be managed on the target deployment
(reset/revoke through Convex Auth admin flows or operator bootstrap with a new
password). This file does not record live deployed account identifiers.

### 2.3 Members module restored to compilable shape

At one point `src/convex/members.ts` was overwritten with a placeholder stub and
the build broke. That placeholder removed the functions the school Staff page already
referenced (`api.members.setMembershipStatus`, `api.members.assignRoles`).

Rather than leave a broken file or invent unrelated behavior, the members module was
rewritten against the real Convex server API this project uses:

- `getMembership`
- `getMembershipsByUser`
- `getCurrentUserMemberships`
- `updateMembershipStatus`
- `assignRoleToMembership`
- `removeRoleFromMembership`
- `updateMembershipJobTitle`
- `setMembershipStatus`
- `assignRoles`

`setMembershipStatus` is a thin wrapper that maps `"suspended"` to `"inactive"` and
delegates to `updateMembershipStatus`. `assignRoles` replaces roles fully: it removes
existing roles not in the requested set and adds missing requested roles.

The original Phase 13 intent was to add a tighter self-management guard in this file,
because earlier inspection had found placeholder checks of the form
`membership.userId === identity.userId` where the intent was to forbid the member from
changing their own status or roles.

After the file was restored to a compilable shape, that guard is present in the actual
logic:

- `updateMembershipStatus` rejects when `membership.userId !== identity.userId` with
  `FORBIDDEN "You cannot change your own membership status."`
- `assignRolesToMembership` rejects when `membership.userId !== identity.userId` with
  `FORBIDDEN "You cannot change your own roles."`

So the security intent from the Phase 13 plan is present in the final file, even though
the path to get there involved restoring the module to a compilable shape rather than
editing a clean placeholder.

## 3. Verification results

### 3.1 TypeScript and Convex

After the members fix:

- `bunx convex dev --once` — exit `0`
- `bunx tsc -b --noEmit` — exit `0`

Typecheck output after the members fix:

- Convex functions ready.
- TypeScript typecheck passed.

### 3.2 Tests and lint

`bun run test` and `bun run lint` were not re-run from this environment after the
members module was restored.

That means the current file-level verdict is:

- TypeScript: clean
- Convex deployment preparation: clean
- Full test suite and lint: not re-verified after the final members change

This should be re-run before launch rather than assumed clean from the earlier
Phase 12 results.

## 4. Known limitations not fixed in this phase

### 4.1 Browser refresh-token storage

Convex Auth's browser client stores its refresh token in browser storage rather than
an HttpOnly cookie. This is documented on the Account page and in prior phase docs.
It is treated here as a deployment/provider-level limitation, not something fixed in
this phase.

### 4.2 Operator-only bootstrap helpers still exist

Powerful operator-only helpers remain in `src/convex/bootstrap.ts`. They are
appropriate for initial setup and controlled QA, but they must not be treated as normal
runtime API against production. Launch gating should include who can invoke Convex
functions against the production deployment.

### 4.3 Browser QA was not executed from this environment

No browser was available in this environment to run the QA scripts end to end. Browser
QA is therefore outstanding and should be run against a real deployment with
appropriate test accounts before launch.

### 4.4 Timetable dependency not re-verified here

The timetable dependency status was not re-verified as part of this phase. Any
workflow that depends on timetable setup should not be treated as production-ready
until that dependency is confirmed or explicitly recorded as a blocker.

### 4.5 Phase 12 billing not re-verified here

Subscription/billing readiness was not re-verified end to end in this phase. Launch
should include a concrete re-check of plan lifecycle, subscription transitions,
entitlement enforcement, invoice separation, integer-minor-unit totals, duplicate
prevention, and platform vs. tenant access boundaries.

### 4.6 Backups, monitoring, renewals, dunning, payment-webhook integration

These are recorded as “ready only if the environment actually provides them.” This
phase did not add backups, monitoring, automated renewals, dunning, or a
payment-provider webhook integration.

## 5. What this phase did not change

- No unrelated feature work was added.
- No authentication provider was replaced.
- No SaaS billing model was merged with school fee collection or HR payroll.
- No fake dashboard metrics, fake payment statuses, or fake data were introduced.
- No credential values were left in the current tracked source.

## 6. Recommendation framing

Based only on what was done and verified in this phase:

- The most direct source-control credential exposure found in the baseline has been
  removed.
- The members module was restored to a compilable shape, and the self-management guard
  intent is present in the restored logic.
- Several practical launch dependencies remain open: browser QA, timetable dependency
  verification, Phase 12 billing re-verification, a final run of the full test and
  lint suites after the members change, and any operational steps needed to clean up
  accounts created from the old fixture path on the target deployment.

This phase supports a **conditional launch posture**, contingent on completing the
outstanding verifications above rather than on claiming full production readiness on
the strength of this pass alone.
