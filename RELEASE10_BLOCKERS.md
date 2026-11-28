# Vidhyanth — Release 1.0 Blockers

Date: October 31, 2026
Severity scale: **Critical** (blocks a core module for every customer) ·
**High** (blocks a documented acceptance criterion) · **Medium** (security or
operational gap with a workaround) · **Low** (quality/scalability).

Each entry states what, evidence, impact, reproduction, and status.

---

## B-01 — No API or UI to create period structures, rooms or resources

**Severity: Critical · Status: OPEN**

**What.** `periodStructures`, `rooms` and `resources` are schema tables that
the timetable module requires, but no mutation or UI exists to create them.

**Evidence.**

```
$ grep -rn 'insert("periodStructures"\|insert("rooms"\|insert("resources"' src/
(no matches)
$ grep -rn 'insert("periodStructures"' tests/
tests/phase11.test.ts:192: ctx.db.insert("periodStructures", {...})
$ grep -rn "createPeriodStructure|createRoom|createResource" src/pages/
(no matches)
```

`tests/onboarding.test.ts` — "shows the timetable setup gap after complete
in-app onboarding" asserts `periodStructures: []`, `rooms: []`,
`resources: []` after a full in-app onboarding.

**Impact.** `api.timetable.createTimetableVersion` requires
`periodStructureId: v.id("periodStructures")`. Without a way to create one,
timetable drafting, conflict detection, publication and the period-wise
attendance unlock are all unreachable. This breaks acceptance items 5
(academic workflow) and part of 4 (onboarding step 12).

**Reproduction.**

1. Sign in as a school owner of a new tenant.
2. Open `/app/school/timetable`.
3. No period structure can be selected and none can be created — the editor
   has no data source because no setup screen or endpoint exists.

**Required fix.** Add school-scoped CRUD for `periodStructures` (weekly
periods, breaks, working days, time ranges), `rooms` and `resources` guarded by
`academic.manage`, with audit entries, plus the setup screens they need.

---

## B-02 — No API or UI to create faculty assignments

**Severity: Critical · Status: OPEN**

**What.** `facultyAssignments` is read by `quizzes.ts`, `attendance.ts` and
`portals.ts` to decide what a subject teacher may author or record. Nothing
creates rows in it.

**Evidence.**

```
$ grep -rn "facultyAssignments" src/ | grep -v _generated
src/convex/portals.ts:1461  (read)
src/convex/quizzes.ts:410   (read)
src/convex/quizzes.ts:455   (read)
src/convex/attendance.ts:130(read)
src/convex/schema.ts:1266   (table definition)
(no insert anywhere in src/)
```

**Impact.** Onboarding step 8 ("Subjects and faculty are assigned") cannot be
completed through the product. A subject teacher who is not a class teacher
has no teaching scope, so:

- quiz authoring fails with `FORBIDDEN "You are not assigned to teach this
  class and subject…"`;
- attendance coverage falls back to class teachers only;
- the `hod` role exists in RBAC but has nothing to be assigned to.

Only the class-teacher path works today (and only via the operator helper
`bootstrap:createSchoolMember`, which can fill `classTeacherMembershipId`).

**Reproduction.**

1. Onboard a school as in `tests/onboarding.test.ts`.
2. Create a teacher membership with role `teacher` (not class teacher).
3. As that teacher, call `api.quizzes.createQuiz` for a class/subject.
4. `FORBIDDEN` — and there is no console screen that could make step 3 legal.

**Required fix.** Add a subject-allocation screen (staff → subject → class →
term → sections) writing `facultyAssignments`, guarded by `academic.manage`,
audited, with the existing scope predicates untouched.

---

## B-03 — No assignment path for the HOD role's responsibilities

**Severity: Medium · Status: OPEN**

`hod` exists in `src/convex/rbac.ts` (line ~1037) but no UI/API assigns it to a
person against a department/subject group. Blocked by B-02. Until B-02 ships,
HOD is a catalogue entry only.

---

## B-04 — `.env` was not gitignored

**Severity: Medium · Status: FIXED in this pass**

**What.** `.gitignore` contained `.env.local` only, so a developer-created
`.env` (holding `VLY_INTEGRATION_KEY`, `JWT_PRIVATE_KEY`, `VITE_CONVEX_URL`)
could be committed.

**Reproduction.**

```
$ cat .gitignore
.env.local        <- before
node_modules
dist
src/convex/_generated
```

**Fix applied.** `.gitignore` now ignores `.env` and `.env.*` while keeping
`!.env.example` available for a template. No existing secret was found in
tracked source during the credential audit, so no history rewrite is claimed or
performed — if a real secret was ever committed, rotate it and rewrite history
out of band.

---

## B-05 — No `Platform Auditor` role

**Severity: Medium · Status: OPEN (documented design decision)**

The Release 1.0 brief requires a Platform Auditor identity. The RBAC catalogue
has no `platform_auditor`. The closest real behaviour is:

- `customer_success` — read tenants, cannot mutate, **can** read audit;
- `platform_support` — read tenant configuration only, **cannot** read audit.

**Impact.** A strict read-only auditor who can read audit logs but cannot be
misused as an operator does not exist as a distinct role. Either add
`platform_auditor` (rank between super admin and operations, permissions
`organization.read`, `school.read`, `user.read`, `audit.read`) or document
`customer_success` as the auditor surrogate in onboarding material.

**Reproduction.** `grep -n "platform_auditor" src/convex/rbac.ts` → no match.

---

## B-06 — Email links fall back to `http://localhost:5173`

**Severity: Medium · Status: OPEN (configuration gate)**

**Evidence.** `src/convex/email.ts`:

```ts
return (process.env.SITE_URL || "http://localhost:5173").replace(/\/+$/, "");
```

**Impact.** If `SITE_URL` is unset in production, invitation and password-reset
links point at localhost and every onboarding email is unusable.

**Mitigation.** Set `SITE_URL` to the canonical HTTPS origin before go-live,
then send a test invitation and a test password reset and click both links.
Add this to `PRODUCTION_GO_LIVE_CHECKLIST.md` (already included).

---

## B-07 — No error tracking, uptime monitoring or alerting

**Severity: Medium · Status: OPEN (operational)**

There is an application audit log and Convex's own function logs, but no
integrated error tracker, no uptime probe and no alerting. A production
incident would be invisible until a customer reports it.

**Mitigation before go-live:** enable Convex dashboard monitoring at minimum;
preferably attach an error tracker to the frontend and a webhook to Convex
function failures.

---

## B-08 — No backup or restore procedure configured

**Severity: Medium · Status: OPEN (operational)**

The repo contains no backup configuration and no restore drill has been run.
Convex provides point-in-time recovery depending on the plan, but this has not
been verified.

**Mitigation:** confirm the production plan's retention window, document who
can trigger a restore, and rehearse one restore of the development deployment
before launch.

---

## B-09 — Platform console reads whole tables before paginating

**Severity: Low · Status: OPEN**

`platformUsers`, `organizations`, `schools`, `platformMemberships`,
`subscriptionsAdminList`, `invoicesList` and `paymentsList` call `.collect()`
on a whole table and then paginate in memory. Convex limits a read to 16 MiB
per transaction.

**Impact.** With thousands of tenants or invoices these queries will start
failing, and every keystroke in the search box re-reads the table.

**Mitigation:** acceptable for the pilot. Before scale, push filtering into
indexed ranges (there are already `by_status`, `by_slug`,
`by_organization_status`, `by_number` indexes to build on).

**Related:** `platform.auditLogs` scans at most the newest 500 audit rows
before applying filters and pagination, so older events are unreachable from
the UI. Bounded and safe, but worth widening with an indexed range scan.

---

## B-10 — 32 pre-existing lint errors

**Severity: Low · Status: OPEN (not a launch blocker)**

`bun run lint` exits 1 with 32 errors in 13 files, none of them touched by
Release 1.0. Two are React-hooks rule violations
(`setState` synchronously inside an effect in `src/pages/app/school/*`), one is
`no-control-regex`, the rest are unused variables/imports.

**Recommendation:** clean them up as maintenance work; they do not affect the
verified behaviour but they do keep the lint gate permanently red.

---

## B-11 — Convex Auth refresh token stored in browser storage

**Severity: Low (accepted risk) · Status: DOCUMENTED**

`@convex-dev/auth` keeps the refresh token in browser storage rather than an
HttpOnly cookie, so an XSS could steal it. Already documented in `PHASE13.md`
and `PRODUCTION_DEPLOYMENT.md`. Accepted for this release; revisit with the
provider or a cookie-based transport if XSS risk becomes material.

---

## B-12 — Browser QA outstanding

**Severity: High · Status: OPEN (environment limitation)**

See `RELEASE10_ACCEPTANCE_REPORT.md` §10. Playwright browsers cannot be
downloaded in this environment and no live credentials are available, so
desktop/mobile rendering, keyboard navigation, dialogs, empty/loading/error
states and session-expiry UX are **unverified**.

**Gate:** complete `BROWSER_QA_CHECKLIST.md` against a real deployment before
any customer-facing launch.

---

## Summary

| ID | Severity | Status |
| --- | --- | --- |
| B-01 | Critical | OPEN |
| B-02 | Critical | OPEN |
| B-12 | High | OPEN (environment) |
| B-03 | Medium | OPEN (blocked by B-02) |
| B-05 | Medium | OPEN (design decision) |
| B-06 | Medium | OPEN (configuration) |
| B-07 | Medium | OPEN (operational) |
| B-08 | Medium | OPEN (operational) |
| B-04 | Medium | **FIXED** |
| B-09 | Low | OPEN |
| B-10 | Low | OPEN |
| B-11 | Low | ACCEPTED |

**Decision impact:** B-01 and B-02 are release-blocking for general commercial
launch. For a supervised pilot they can be worked around only by seeding
period structures and faculty assignments through operator tooling — which is
exactly the "manual database intervention" this acceptance pass was asked to
identify.
