# Platform Owner Recovery Runbook

Release 1.0 · October 31, 2026

This runbook describes how an **authorized operator** recovers platform access
when the primary Platform Owner is unavailable, restores an administrator,
revokes sessions, rotates credentials and reviews privileged activity.

**There is no backdoor.** Every path below requires one of:

- an existing authorized account that still signs in, or
- Convex deployment access (the Convex CLI / dashboard) — the explicit
  authorization boundary for this release.

No credential is stored in source. The Phase 13 `DEV_USERS` / `DEV_PASSWORD`
fixtures were removed and `seedDevUsers.ts` is a placeholder that must not be
reintroduced.

---

## 1. Decide which situation applies

| Situation | Use |
| --- | --- |
| Owner still has email + password, just locked out | §2 Password reset |
| Owner signed in somewhere, suspects compromise | §3 Sign out everywhere |
| Owner cannot sign in at all and no other admin exists | §4 Operator bootstrap |
| Owner's machine/session may be compromised | §5 Rotate credentials |
| Someone changed roles or accounts without explanation | §6 Audit review |

---

## 2. Password reset (owner has email access)

1. Open `/forgot-password`, enter the owner email.
2. `account.requestPasswordReset` creates a single-use token
   (`passwordResetTokens`, SHA-256 hashed, time limited).
3. Open the link from the email and choose a new password.
4. `account.resetPassword` consumes the token; reuse or expiry is rejected.

**If no mail provider is configured** (`VLY_INTEGRATION_KEY` absent), delivery
does not happen. In that case an operator with deployment access can mint the
reset out of band — see §4 — rather than trying to read a token from the
database. Never paste tokens into chat or tickets.

Verified: `tests/security.test.ts` exercises the reset flow, including invalid
and expired tokens.

---

## 3. Revoke sessions ("sign out everywhere")

Available to the signed-in person from `/app/account`:

```ts
account.signOutEverywhere()
```

Requires the `account.manage_sessions` account permission. It deletes every
`authSessions` row and every `authRefreshToken` for that user, then writes
`account.sessions.revoked` with the count. Any stolen refresh token stops
working immediately.

Scope note: this only revokes **your own** sessions. To revoke someone else's
sessions, use §5 (rotation, which calls `invalidateSessions` on that user) or
suspend the account (§7).

---

## 4. Operator bootstrap — recover the owner account

Requires Convex deployment access. Run from a trusted terminal.

### 4.1 An operator account exists but cannot sign in

```bash
bunx convex run bootstrap:createPlatformUser \
  '{"email":"owner@yourcompany.test","password":"<new unique password>","name":"Platform Owner","roleKeys":["super_admin"]}'
```

When the email already exists this path:

1. re-hashes and stores the new password through Convex Auth
   (`modifyAccountCredentials`),
2. reactivates the account if it was suspended
   (`bootstrap.reactivateAccount`),
3. **invalidates all existing sessions** (`invalidateSessions`) — a stolen
   session dies with the old credential,
4. recreates/updates the platform membership with the requested role keys.

### 4.2 No account can be used at all (fresh or wiped deployment)

```bash
bunx convex run bootstrap:createFirstOwner \
  '{"email":"owner@yourcompany.test","password":"<new unique password>","name":"Platform Owner","organizationName":"Your Company","schoolName":"Internal School"}'
```

Refuses with `CONFLICT` if the email already exists — which is the safety
check that stops this from being a silent privilege-escalation path.

### 4.3 Restore an authorized administrator

```bash
bunx convex run bootstrap:grantPlatformMembership \
  '{"userId":"<users id>","roleKeys":["super_admin"],"jobTitle":"Platform Owner"}'
```

- re-activates an existing platform membership (or creates one),
- replaces its role grants with exactly the requested keys,
- writes `platform.staff.bootstrap` to the audit log with the role list.

All three helpers are `internal*`: they are **not callable from the app**, not
by a super admin, not by an anonymous client. They must not be exposed as
runtime API — `PRODUCTION_DEPLOYMENT.md` §7 makes that an operational
requirement.

---

## 5. Rotate a compromised credential

1. Run §4.1 with a fresh password for the affected account (rotation always
   comes with session invalidation).
2. If the person also had tenant access, rotate their school account the same
   way:

```bash
bunx convex run bootstrap:createSchoolMember \
  '{"email":"admin@pilot.test","password":"<new unique password>","name":"School Admin","roleKeys":["school_owner"]}'
```

3. If the account should be shut off instead of recovered, suspend it from the
   console: `/app/platform/users` → Suspend (requires `user.update`, a reason,
   and a **rank check** — you cannot suspend an account at or above your own
   platform authority).

Never reuse the old password after rotation.

---

## 6. Review privileged administrative actions

Console: `/app/platform/audit-logs` (requires `audit.read`).

Suggested filters for a recovery review:

| Filter | What it shows |
| --- | --- |
| `platform.` | role grants, platform staff bootstrap, account changes |
| `organization.` | tenant status changes (suspension/reactivation) |
| `billing.` | plan, subscription, invoice and payment operations |
| `user.` | account status changes with actor and reason |
| `membership.` | role/status changes per membership |
| `invitation.` | invitations created, including `invitation.first_owner.created` |
| outcome = `failure` | denied attempts — a signature of probing or a mis-scoped account |

Audit rows are append-only, include actor, resource, correlation id and
timestamp, and their metadata is sanitized on write (password/token/session
keys are stripped — asserted by `tests/security.test.ts`).

Note: the platform audit view scans the newest 500 rows (blocker B-08/B-09 in
`RELEASE10_BLOCKERS.md`). For an incident review, query `auditLogs` by
`by_created` / `by_actor_created` ranges directly or export from the
deployment.

---

## 7. Prevent the next occurrence

- Two independent people hold platform access (`super_admin` or
  `platform_operations`), each with their own password manager entry.
- The `platform_finance` and `platform_support` roles are used instead of
  sharing `super_admin`.
- Passwords come from an operator, never from source; `.env` is gitignored as
  of this release.
- After any recovery, record what happened in the incident log and confirm the
  audit entries in §6.

---

## 8. What this runbook deliberately does not do

- No hidden route, hidden flag, hardcoded credential or emergency account.
- No SQL/database surgery as a routine procedure — bootstrap helpers are the
  supported path; direct DB edits are a last resort and must be audited.
- No claim that session revocation covers *another* user's active browser
  except through §5 rotation (which does invalidate their sessions).
- No claim that these procedures were rehearsed against a production
  deployment: **verified by code inspection and by the automated suite where
  noted; a live restore drill is still outstanding**
  (`PRODUCTION_GO_LIVE_CHECKLIST.md`).
