# Pilot School Onboarding Guide

Release 1.0 · October 31, 2026

This is the runbook for onboarding the first pilot school. Every step was
exercised by `tests/onboarding.test.ts` against the real backend in this
release, except where marked **MANUAL** or **BLOCKED**.

Only synthetic data was used during acceptance. The same steps apply to a real
school with real accounts.

---

## 0. Preconditions

| Item | Requirement |
| --- | --- |
| Convex deployment | provisioned, `bunx convex dev --once` clean against it |
| `SITE_URL` | set to the canonical HTTPS origin, otherwise invitation links fall back to localhost (blocker B-06) |
| Mail provider | optional. Without `VLY_INTEGRATION_KEY`, invitations are **not emailed** — the console shows the accept link to share manually |
| Payment provider | not applicable. SaaS billing is manual by design; there is no online payment |
| Scheduler | not present. Subscription renewals are run by an operator (`billing.processRenewals`) |
| Bootstrap access | a person with Convex deployment access for the very first accounts |

**No default password exists.** Never reuse a password across pilot accounts;
create each one through the operator bootstrap with a freshly supplied value.

---

## 1. Create the Platform Owner (first ever account)

```bash
bunx convex run bootstrap:createFirstOwner \
  '{"email":"owner@yourcompany.test","password":"<strong unique password>","name":"Platform Owner","organizationName":"Your Company","schoolName":"Internal School"}'
```

`internalAction`, runnable only with deployment access. It creates the
account, provisions the initial organization/school foundation and writes
`platform.owner.bootstrap` to the audit log.

Verified: code path inspected; the same account shape is exercised in
`tests/onboarding.test.ts`.

---

## 2. Create the pilot organization and school

UI: `/app/platform/organizations` → **Create organization** (requires
`organization.create`).

Backend: `api.platform.createOrganization({ organizationName, schoolName,
branchName? })` — creates the organization (status `active`), its first school
and an optional branch in one transaction, audited as
`organization.created`.

**No privileged account is created by this step.** The organization starts
with zero members.

Verified by `tests/onboarding.test.ts` (both pilot organizations) and
`tests/security.test.ts` ("platform tenant creation").

---

## 3. Invite the tenant's first owner  ← the step that was broken

Before Release 1.0 this was a dead end: the tenant had no members, so nobody
could satisfy `user.invite`, and platform staff have no tenant membership by
design (see `RELEASE10_ACCEPTANCE_REPORT.md` §4 — “Defect found and fixed”).

**UI:** `/app/platform/organizations/:organizationId` → the "No members yet"
panel → enter the owner's email → **Invite first owner**.

**Backend:** `api.invitationActions.createFirstOwnerInvitation({ organizationId,
email })`.

Rules enforced server-side:

- caller must hold `organization.update` on a platform membership;
- only possible while the organization has **no active member**;
- always issues exactly one `school_owner` (organization scope) invitation;
- replaces any pending first-owner invitation for the same email;
- rate limited to 20 per operator per day;
- audited as `invitation.first_owner.created`.

The response contains `acceptPath` (`/accept-invitation?token=…`). If
`emailed` is false, share the link over a secure channel — it expires in 7 days
and is single use.

---

## 4. Administrator accepts

The invited person signs up/signs in with the **same email address** and opens
the accept link (`/accept-invitation`). Acceptance requires an authenticated
account whose normalized email matches the invitation; a stolen link cannot be
redeemed by a different identity (covered in `tests/workspaces.test.ts`
"rejects acceptance by a different account and expired or reused tokens").

Result: an organization-scoped membership with `school_owner`, status
`active`, invitation marked `accepted`.

Verified: `tests/onboarding.test.ts` asserts
`workspace.roleKeys` contains `school_owner` after acceptance.

---

## 5. Academic year, classes, sections, subjects

All from `/app/school/academic-years` and `/app/school/classes` (requires
`academic.manage`):

| Step | API |
| --- | --- |
| Create year | `academics.createAcademicYear` |
| Activate it | `academics.activateAcademicYear` |
| Create class | `academics.createClass` (branch, code, display order) |
| Create section | `academics.createSection` (capacity, optional class teacher) |
| Create subject | `academics.createSubject` (code, curriculum, `classIds`) |
| Terms | `academics.createTerm` / `setTermStatus` |

Verified end to end in `tests/onboarding.test.ts`.

---

## 6. Faculty assignment  ← BLOCKED (blocker B-02)

**There is no UI or API to create `facultyAssignments`.** A subject teacher who
is not a class teacher therefore has no teaching scope:

- `quizzes.createQuiz` → `FORBIDDEN "You are not assigned to teach this class
  and subject, so you cannot manage quizzes for it."`;
- attendance coverage only honours class teachers.

**Pilot workaround (operator-only, requires deployment access):**

```bash
# Makes the account a class teacher of every section that has none.
bunx convex run bootstrap:createSchoolMember \
  '{"email":"teacher@pilot.test","password":"<unique password>","name":"Pilot Teacher","roleKeys":["teacher"],"makeClassTeacher":true}'
```

That helper sets `sections.classTeacherMembershipId`, which the existing scope
predicates already honour. It does **not** create `facultyAssignments`.

**Required before general launch:** implement the subject-assignment screen
(B-02).

---

## 7. Admit students and link parents

UI: `/app/school/students/new`. Backend:
`students.registerStudent({ organizationId, schoolId, firstName, lastName,
branchId, guardians: [...], enrollment: { academicYearId, classId, sectionId,
enrollmentDate, enrollmentType } })` — creates the student, the guardian row
and the enrollment in one operation, checks subscription usage capacity
inside the transaction, and is idempotent when `clientRequestId` is supplied.

Parent linking:

1. `portalActions.createLinkInvitation({ organizationId, schoolId, kind:
   "guardian", studentId, guardianId, email })` — the email must belong to a
   guardian of that student;
2. the guardian signs in with that email and opens
   `/accept-portal-link?token=…`;
3. `portals.acceptLinkInvitation` consumes the single-use token.

Verified: `tests/onboarding.test.ts` — parent overview lists exactly one child
after acceptance; forged/unlinked children are rejected in
`tests/workspaces.test.ts`.

---

## 8. Assign the SaaS subscription

UI: `/app/platform/subscriptions`. Backend (platform `billing.manage`):

```ts
billing.createPlan({ code, name, billingInterval, priceMinor, currency,
  trialDays, entitlements })
billing.assignPlan({ organizationId, planId, startTrial: true })
```

The tenant then sees `/app/billing` with `state: "trialing"`,
`accessGranted: true` and `paymentProvider: "manual"` — asserted in
`tests/onboarding.test.ts`.

Notes:

- plan codes are normalized to uppercase server-side (`pilot` → `PILOT`);
- entitlements gate module writes and usage limits server-side;
- school fee invoices are a separate table family and never appear in SaaS
  revenue.

---

## 9. School configuration

UI `/app/school/settings` (locale, timezone, term structure, notifications),
`/app/school/finance/settings`, `/app/school/admissions/settings`,
`/app/school/library/settings`, `/app/school/attendance/settings`,
`/app/school/transport` — all existing modules, all permission-gated and
audited.

**BLOCKED:** `/app/school/timetable` cannot be configured because period
structures, rooms and resources have no creation API (blocker B-01). Until it
ships, period-wise attendance also stays disabled.

---

## 10. Verification checklist for the pilot

Run against the real deployment with the real accounts:

1. Platform owner signs in and sees only permitted console sections.
2. First-owner invitation is issued and accepted; the "No members yet" panel
   then disappears (and a second first-owner invitation is refused).
3. Owner opens `/app/school/overview` with no errors in the browser console.
4. Academic year active, one class, one section, one subject visible.
5. Teacher (class-teacher workaround) creates and publishes a quiz; student
   attempts and submits; parent sees the released result only.
6. One student admitted with a guardian; parent link accepted; parent sees
   exactly that child.
7. Plan assigned; trial visible on `/app/billing`; a student registration past
   the usage limit is refused.
8. One fee invoice generated and one payment recorded; receipt visible;
   confirm the amounts do **not** appear in `/app/platform/subscriptions`
   revenue.
9. Audit log shows `organization.created`,
   `invitation.first_owner.created`, `membership.roles.updated`,
   `billing.plan.created`, `billing.invoice.issued`,
   `billing.payment.recorded`.

Steps requiring a browser are **NOT VERIFIED** in this environment — see
`BROWSER_QA_CHECKLIST.md`.

---

## 11. Manual/developer dependencies (summary)

| Dependency | Who performs it | Why |
| --- | --- | --- |
| First owner account | operator with deployment access | no default password exists |
| Additional accounts in QA | operator (`bootstrap:createSchoolMember` / `createPlatformUser`) | operator-only path by design |
| Period structures, rooms, resources | **developer/database** | no API or UI (B-01) |
| Faculty assignments | **developer/database** | no API or UI (B-02) |
| Subscription renewals, dunning | operator (`billing.processRenewals`) | no scheduler |
| Invitation/reset email delivery | operator shares the link | no mail provider configured |
| Payment receipt | operator records it manually | no payment provider |
