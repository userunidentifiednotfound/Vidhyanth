# Vidhyanth — Super Admin Security Model

Release 1.0 · October 31, 2026

## 1. Threat model

The control plane assumes:

- The browser is untrusted. UI filtering is convenience, never enforcement.
- Tenant identifiers (organization, school, branch, membership) can be forged
  or replayed by a malicious client.
- A tenant administrator may attempt to reach platform authority through
  invitation, role assignment or direct function calls.
- A platform operator may attempt self-escalation, self-demotion of peers, or
  lateral privilege denial.
- Audit records may be used to exfiltrate secrets if metadata is not sanitized.

## 2. Authentication

- Convex Auth credentials provider; sessions are server-validated per request.
- Account status is checked on every authorization resolution. A suspended or
  deactivated account cannot act even with a live session.
- Sign-in is rate limited; repeated failures are audited.
- There are no default-password fixtures in source control. Provisioning a
  real operator is an explicit, audited action.

## 3. Authorization

`requirePlatform(ctx, permission)` is called at the top of every platform query
and mutation. It:

1. loads the signed-in identity and active account;
2. keeps only active memberships with `scope === "platform"`;
3. unions their permissions from the code-defined role catalogue;
4. throws `FORBIDDEN` unless the requested permission is present;
5. returns the actor's highest platform rank for later rank checks.

Tenant functions use `requirePermission(ctx, { organizationId, schoolId,
permission })`, which requires an active membership **in that exact scope**, so a
forged tenant id cannot borrow authority from another membership.

### Role boundaries

| Capability | super_admin | platform_operations | customer_success | platform_finance | platform_support |
| --- | --- | --- | --- | --- | --- |
| Read organizations/schools | ✅ | ✅ | ✅ | ✅ | ✅ |
| Create/suspend organizations | ✅ | ✅ | ❌ | ❌ | ❌ |
| Read platform accounts | ✅ | ✅ | ✅ | ✅ | ✅ |
| Read memberships | ✅ | ✅ | ✅ | ❌ | ❌ |
| Change account status | ✅ | ❌ | ❌ | ❌ | ❌ |
| Read audit logs | ✅ | ✅ | ✅ | ❌ | ❌ |
| Read billing | ✅ | ❌ | ❌ | ✅ | ❌ |
| Manage billing | ✅ | ❌ | ❌ | ✅ | ❌ |
| Manage platform staff | ✅ | ❌ | ❌ | ❌ | ❌ |
| Change platform settings | ✅ | ❌ | ❌ | ❌ | ❌ |

Read-only roles cannot mutate. Billing roles cannot touch school records.
Support cannot read audit history, billing or memberships.

## 4. Rank and self-editing rules

- Role grants require `canGrantRole`: the actor's highest rank must be
  **strictly greater** than the target role's rank.
- Platform roles cannot be granted to a school/organization membership.
- Changing your own membership status is refused.
- Changing your own membership roles is refused.
- Changing your own platform role set is refused.
- Changing your own account status is refused.
- Changing an account whose platform rank is at or above your own is refused
  (prevents lateral denial-of-service against peers).

These guards live in the mutation handlers, not in the UI.

## 5. Tenant isolation

- Platform queries return tenant metadata only; they do not read student,
  financial, examination or staffing records.
- `listMembers` in the tenant module returns an empty list for a scope the
  caller cannot access, rather than revealing whether it exists.
- Organization-wide memberships cover every school in that organization;
  school-scoped memberships cover only their own school.
- Platform memberships never satisfy a tenant permission, and tenant
  memberships never satisfy a platform permission.

## 6. Sensitive operations

| Operation | Server checks | Audit |
| --- | --- | --- |
| Create organization | `organization.create` | `organization.created` |
| Suspend/archive/reactivate organization | `organization.update`, reason required | `organization.<status>` with previous status |
| Suspend/activate school | `school.update`, parent org active, reason required | `school.<status>` |
| Change account status | `user.update`, rank check, reason required | `user.<status>` |
| Grant/remove platform roles | `membership.assign_role`, rank check, self guard | role change event |
| Change membership status/roles | tenant `membership.suspend` / `membership.assign_role`, self guard | `membership.suspended`, `membership.roles.updated` |
| Plan create/edit/archive | `billing.manage` | `billing.plan.*` |
| Assign/cancel/override subscription | `billing.manage` | `billing.subscription.*` |
| Issue/void invoice, record payment | `billing.manage` | `billing.invoice.*`, `billing.payment.recorded` |
| Change platform setting | `organization.update` + whitelist | `platform.setting.updated` |

## 7. Audit hygiene

- `writeAudit` strips credential-like keys (`password`, `token`, `secret`,
  `cookie`, `authorization`) and never records raw session material.
- Metadata is restricted to string, number, boolean and null values.
- Audit reads require `audit.read`; tenant audit reads require the tenant scope.
- The platform console exposes no student personal data.

## 8. Configuration and secrets

- Platform settings are whitelisted server-side and typed.
- Environment variables and provider keys are never sent to the frontend.
- Maintenance mode, if enabled through settings, must keep an authorized
  recovery path; this release does not add a lockout mechanism.

## 9. Known limitations

- No impersonation or time-limited support session grants.
- No custom roles or per-organization feature overrides beyond plan
  entitlements.
- No MFA, SSO or SCIM provisioning in this release.
- No external monitoring integration; health checks report “Not configured”
  rather than guessing.
- Session revocation is limited to the provider's supported operations; the
  console surfaces account suspension, which invalidates authorization
  immediately.
