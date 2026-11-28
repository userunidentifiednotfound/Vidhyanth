# Production Deployment — Vidhyanth

This document describes the operational prerequisites and sequence for deploying
Vidhyanth, and the checks that should be performed after deployment. It is written
from the current repository state and is intentionally conservative about what has
and has not been verified in this environment.

## 1. What this document covers

- Deployment prerequisites
- Environment and secrets handling
- Bootstrap and initial-setup sequence
- Post-deployment smoke checks
- Rollback considerations
- Operational ownership and access control
- Outstanding launch blockers

## 2. Deployment prerequisites

Vidhyanth is a Vite + React frontend with a Convex backend and Convex Auth for
identity.

At deployment time, the platform needs:

- A Convex deployment/project to host the database, server functions, and auth
  state.
- Convex Auth configured for the chosen identity providers.
- Email delivery configured if password reset, invitation, and account-link emails
  are expected to be delivered.
- Frontend environment configured to point at the deployed Convex deployment.
- Platform-level access to run Convex functions and manage the deployment.

The repository does **not** include a committed `.env` file. Provider secrets and
deployment-specific variables must be supplied through the deployment environment,
not inferred from source.

Do not commit secrets, API keys, passwords, or provider credentials into the repo.
The current tracked source contains no committed provider secret, but that is a
property that must be preserved during any real deployment.

## 3. Environment and secrets handling

### 3.1 Keep secrets out of source control

- No production secrets should live in committed source files.
- Do not paste credentials into client-side code.
- Do not add a default password or a default account fixture back into source.

### 3.2 Operator-supplied credentials only

Account creation and membership provisioning are done through operator-only
bootstrap helpers:

- `createFirstOwner`
- `createPlatformUser`
- `grantPlatformMembership`
- `grantSchoolMembership`
- `createSchoolMember`

These helpers are intentionally operator-only. They require a human with deployment
access to supply real credentials at runtime. The old source-controlled
`DEV_USERS` / `DEV_PASSWORD` fixture that used a stable default password has been
removed and must not be reintroduced.

### 3.3 Account for existing environment dependencies

- If email delivery is not configured, invitations and password resets may still be
  created, but delivery is not guaranteed.
- If a payment provider is not configured, online payment, webhook processing, and
  automated renewal behavior are not available.
- If backups, monitoring, or scheduled jobs are not configured, those capabilities
  are not magically present just because the application is deployed.

## 4. Bootstrap and initial-setup sequence

### 4.1 Create the first platform owner

On a fresh deployment, the first step is to create the initial platform owner using
`createFirstOwner` from a trusted terminal with deployment access. This should be
done with real operator-supplied credentials, not a default password.

The first owner bootstrap provisions the initial organization and school
foundation and records an audit event.

### 4.2 Seed roles and permissions

RBAC is seeded idempotently. After the initial owner exists, the role/permission
catalogue and any platform-level roles should be confirmed in place before
staff-level provisioning.

### 4.3 Create the first school and branches

Use the platform administration path to create the initial organization, school, and
any branches needed. School-scoped membership and role assignment depends on having
a school in place.

### 4.4 Create platform staff or school members as needed

Additional accounts should be created through the operator bootstrap helpers with
real supplied passwords and the correct scope:

- Platform staff: use the platform bootstrap path.
- School members: use the school-scoped bootstrap path.

If a test or QA account is needed, create it per deployment with a real password and
rotate it as part of QA cleanup. Do not rely on any legacy default-password fixture.

## 5. Post-deployment smoke checks

After deployment and initial bootstrap, perform at least the following checks:

- Sign in with the platform owner account.
- Open the platform administration area.
- Confirm organizations, schools, users, roles, and invitations are reachable as
  appropriate.
- Sign in with a school-scoped account and confirm the school workspace loads.
- Confirm the school people/membership UI can view staff and invitations.
- Confirm a member status change and a role assignment can be performed through the
  school Staff UI and that the backend enforces the relevant permission checks.
- Confirm Faculty, Student, and Parent workspaces surface correctly for the
  appropriate roles if those workspaces are in use.
- If subscription/billing is in scope, confirm plan and subscription administration
  is reachable where appropriate and that tenant billing views stay tenant-scoped.

These checks should be run from real accounts against the real deployment, not from
assumed fixture data.

## 6. Rollback considerations

### 6.1 Bootstrap is not runtime behavior

Operator bootstrap helpers are for setup and controlled QA. If something is created
incorrectly during setup, the fix is to correct it through the same administrative
and bootstrap paths, not to treat bootstrap as a runtime escape hatch.

### 6.2 Account problems

If a bad account is created:

- Reset credentials through the operator bootstrap path with a new password, or
- revoke sessions and correct membership/role state through administration tooling.

Because the source-controlled default password is gone, bad fixture accounts cannot
be recreated from source, which limits one class of rollback problem.

### 6.3 Deployment issues

If a Convex deployment or frontend configuration is broken:

- Revert the offending change.
- Re-run codegen if function signatures changed.
- Confirm the frontend points at the intended deployment.

Do not treat a failed deployment as “fixed” just because the app starts locally.

## 7. Operational ownership and access control

Launch readiness depends heavily on who can do what to the deployment:

- Who can create the first platform owner?
- Who can run operator-only bootstrap functions against production?
- Who can grant platform or school memberships?
- Who can revoke sessions or reset credentials on real accounts?
- Who can run Convex functions against the production deployment at all?

The operator-only helpers in `src/convex/bootstrap.ts` are powerful. They must be
gated behind deployment access controls and not exposed as normal runtime API for
untrusted users.

The school Staff UI enforces that a member cannot change their own membership status
or roles through the relevant backend operations. That guard is present in the
current members module.

A broader production concern remains: Convex Auth stores its browser refresh token in
browser storage rather than an HttpOnly cookie. This is documented and should be
explicitly accepted or addressed at the deployment/provider level before launch.

## 8. Outstanding launch blockers

The following were **not** verified from this environment and should be treated as
open until confirmed elsewhere:

- Automated browser QA end to end against the deployed app.
- Timetable dependency verification for any workflow that relies on it.
- End-to-end Phase 12 billing verification, including plan lifecycle, subscription
  transitions, entitlement enforcement, invoice separation, integer-minor-unit
  totals, duplicate prevention, and platform/tenant access boundaries.
- Full test suite and lint run after the final members module change.
- Any backup, monitoring, renewal, dunning, or payment-webhook capability that the
  product actually requires.

## 9. Summary

Vidhyanth can be deployed using the existing Convex and Convex Auth stack, with
operator-only bootstrap used for initial setup and any further account creation.

The most direct source-controlled credential exposure found in the current baseline
has been removed. The remaining launch risk is mostly operational and verification
based: access control around operator bootstrap, the browser refresh token storage
limitation, and the outstanding browser/QA/billing/timetable verifications.
