# Security Checklist — Vidhyanth

This checklist reflects the current repository state and the work done in Phase 13.
It is a practical pre-launch checklist, not a claim that everything has been
verified in this environment.

## 1. Authentication and session security

- [x] Sign-in uses Convex Auth with email + password, email OTP, and anonymous
      providers.
- [x] Password policy, password change, password reset request/confirm, and session
      revocation paths exist in the current codebase.
- [x] Protected pages and APIs rely on Convex Auth for session validation.
- [ ] Confirm from a real deployment that protected pages and APIs reject
      unauthenticated requests as expected.
- [ ] Confirm from a real deployment that account deactivation/deactivation and
      membership revocation take effect on subsequent protected operations.

### Launch decision point: browser refresh-token storage

- The Convex Auth browser client stores its refresh token in browser storage rather
  than an HttpOnly cookie.
- This is documented in the app and prior phase docs.
- This is a deployment/provider-level decision point, not something fixed in this
  phase. Before launch, either accept this model or migrate to a more restrictive
  token-storage approach.

## 2. Authorization and RBAC

- [x] RBAC is centralized and seeded idempotently.
- [x] Protected backend operations use backend authorization checks, not only UI
      visibility.
- [x] School-scoped operations use `schoolContext`-style membership/permission
      enforcement where appropriate.
- [x] Platform administration is separated from school administration.
- [x] The current members module rejects a member from changing their own membership
      status through `updateMembershipStatus`.
- [x] The current members module rejects a member from granting their own roles
      through `assignRolesToMembership`.
- [ ] Confirm that role/permission changes cannot be used to elevate beyond the
      actor’s authority in the current RBAC rules in use.

## 3. Tenant isolation

- [x] Tenants are organized as organizations, schools, and branches.
- [x] Memberships and roles are scoped to platform, organization, or school.
- [x] School-scoped operations should verify organization/school membership and
      relevant permissions.
- [ ] Confirm from a real deployment that cross-school and cross-organization access
      is rejected where intended.
- [ ] Confirm from a real deployment that revoked or inactive memberships do not
      continue to grant access.
- [ ] Confirm that member-status and role-assignment mutations are tenant-scoped and
      cannot be used to touch another tenant’s memberships.

## 4. Secrets and environment

- [x] There is no committed `.env` file in the current tracked source.
- [x] Current tracked source contains no committed provider secret.
- [x] Source-controlled default-password fixtures were removed in Phase 13
      (`src/convex/seedDevUsers.ts`, related code in `src/convex/bootstrap.ts`).
- [x] Operator-only bootstrap helpers still exist, but require real operator-supplied
      credentials and must not be exposed as normal runtime API against production.
- [ ] Confirm that QA/browser-automation scripts (`qa-phase2.mjs`, `qa-platform.mjs`,
      `qa_school.mjs`, `qa-admissions.mjs`) are run with real credentials supplied
      through the environment and never committed.
- [ ] Confirm no new secrets are introduced during deployment.

## 5. Account lifecycle and bootstrap hygiene

- [x] First-owner bootstrap is operator-only and should be run from a trusted
      terminal.
- [x] Additional accounts should be created per deployment with real supplied
      passwords.
- [x] There is no stable default password in source.
- [ ] If any test or QA accounts are created against a real deployment, rotate or
      revoke them before launch.
- [ ] If any accounts were created earlier from a default-password fixture path,
      manage them on the target deployment (reset credentials, revoke sessions, or
      remove the accounts) rather than relying on source control.

## 6. Audit and error handling

- [x] Audit writing exists for relevant security-sensitive actions.
- [x] Audit metadata redacts secret-shaped keys in `src/convex/lib/audit.ts`.
- [ ] Confirm audit events cover the actor, action, target, and tenant context where
      relevant.
- [ ] Confirm user-facing errors do not leak tokens, secrets, stack traces, or
      unnecessary internal details.
- [ ] Confirm critical operations do not silently swallow errors.

## 7. Frontend and access control

- [ ] Confirm direct URL access enforcement for protected routes from a real
      deployment.
- [ ] Confirm role-specific navigation matches the underlying permissions.
- [ ] Confirm the school Staff UI cannot be used to change your own status or grant
      your own roles through the backend.

## 8. Outstanding items

The following are **not** verified from this environment and remain open:

- Automated browser QA end to end.
- Timetable dependency verification for affected workflows.
- End-to-end Phase 12 billing verification.
- Full test suite and lint run after the final members module change.
- Backup, monitoring, renewal, dunning, and payment-webhook capability, if those are
  required for launch.

## 9. Release posture summary

- **Done:** source-controlled default-password fixtures removed; operator bootstrap
      path clarified; members self-management guard present in the restored members
      module; no committed `.env` and no committed provider secret found in current
      tracked source.
- **Conditional:** browser QA, timetable dependency verification, Phase 12 billing
      re-verification, final test/lint run after the members change, and operational
      control of operator-only bootstrap access.
- **Recommendation:** conditional launch readiness. The most direct source-control
      credential exposure is removed, but launch should not be declared solely on that
      basis without the outstanding verifications above.
