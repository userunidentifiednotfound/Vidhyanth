# Phase 4 — School Administration, Institutional Configuration and Workspace Management

Phase 4 adds the protected school workspace that a school uses to configure
itself before admissions, attendance, fees and examinations exist. It builds on
the Phase 2 identity/tenancy/RBAC/audit model and leaves the Phase 3 platform
control plane untouched.

> Everything below reflects code that is deployed to the development Convex
> deployment and verified by the commands listed in **Verification**.

---

## 1. Routes

All routes are nested under the existing authenticated `/app` shell and the
existing `RequireAuth` guard. `/app/school` redirects to `/app/school/overview`
while preserving the workspace query (`?org=…&school=…`).

| Route | Purpose |
| --- | --- |
| `/app/school/overview` | School overview, setup checklist and recent activity |
| `/app/school/profile` | Institutional profile and regional defaults |
| `/app/school/branches` | Branch/campus directory |
| `/app/school/branches/:branchId` | Branch detail, edit and lifecycle |
| `/app/school/academic-years` | Academic years, terms and active-year switching |
| `/app/school/classes` | Class/grade directory and filters |
| `/app/school/classes/:classId` | Class detail and section management |
| `/app/school/subjects` | Subject catalogue and class mappings |
| `/app/school/staff` | Staff directory, invitations and role assignment |
| `/app/school/roles` | Central role catalogue and authority explanation |
| `/app/school/calendar` | Holidays, closures, term dates and events |
| `/app/school/settings` | Grouped institutional/academic/access/communication settings |
| `/app/school/audit-logs` | School-scoped, read-only audit activity |

The sidebar is permission-filtered for convenience, but every read and write is
authorized again on the server. The previous `/app/school` member page was
replaced by `/app/school/staff`; its invitation, suspension and member-list
functionality now lives there with role assignment added.

## 2. Authorization model

`src/convex/lib/school.ts` exposes `schoolContext(ctx, organizationId, schoolId,
permission)`, which is the single entry point for the new APIs:

1. `getAuthUserId` → signed-in user, else `UNAUTHENTICATED`.
2. Account status must be `active`.
3. A **matching active membership** must cover the exact organization + school.
   Platform-scoped memberships never satisfy a tenant scope. Narrower
   memberships never satisfy a broader one.
4. The membership's roles must grant the required permission.
5. The school must belong to the supplied organization, otherwise `NOT_FOUND`.

Writes additionally call `assertTenantWritable`: a suspended/archived
organization or school cannot be configured from the workspace. School status,
organization ownership, platform subscriptions and tenant activation are **not**
accepted arguments on any Phase 4 mutation.

Tenant IDs on every entity are validated against the authorized school on create
and on every update. Cross-tenant IDs therefore fail closed (`FORBIDDEN` or
`NOT_FOUND`), including through direct Convex API calls that bypass the UI.

### New permission keys

Added to the central catalogue in `src/convex/rbac.ts`:

- `academic.read`, `academic.manage`
- `calendar.read`, `calendar.manage`
- `settings.read`, `settings.manage`

Granted conservatively:

- School Owner and School Admin: all six.
- Principal: read-only academic/settings, read calendar.
- Academic Coordinator: academic and calendar manage, settings read.
- HOD, Class Teacher, Teacher, Librarian, Transport, Nurse: read only.
- Admissions Officer and Accountant: read academic/calendar.
- Auditor: read academic/calendar/settings plus existing audit.

Platform roles are excluded from school role selection by the existing
`assertCanGrantRoles` checks.

## 3. Backend API surface

### `src/convex/school.ts`

- `overview` — counts, profile completion, active year/term, checklist, recent
  school audit activity.
- `profile`, `updateProfile` — validated profile with per-field errors, unique
  school code per organization, audit of changed fields.
- `branches`, `branch`, `createBranch`, `updateBranch`, `setBranchStatus` —
  search/filter/pagination, unique codes per school, soft lifecycle
  (`active → suspended → archived`; archived is terminal).
- `staff` — memberships covering the school (organization-wide and
  school-scoped), branch labels, rank-aware action flags, pending/expired
  invitations (only for callers with `user.invite`), assignable role options.
- `settings`, `updateSettings` — one row per school with defaults; validated
  locale/timezone/term structure and naming; audited change list.
- `auditLogs` — school-filtered, searchable by text/outcome/action area/date,
  paginated; no mutation exists for audit rows.
- `accessSummary` — permission set for the exact school context.

Staff mutations reuse the Phase 2 APIs rather than duplicating them:

- `members.setMembershipStatus`, `members.assignRoles` (self-edit blocked,
  strict rank hierarchy, platform roles rejected in school scope).
- `invitationActions.createInvitation` / `invitations.revokeInvitation`
  (single-use hashed tokens, seven-day expiry, email-match on acceptance).

### `src/convex/academics.ts`

- `academicYears`, `createAcademicYear`, `updateAcademicYear`,
  `activateAcademicYear`, `closeAcademicYear`
- `createTerm`, `updateTerm`, `setTermStatus`
- `classes`, `classDetail`, `createClass`, `updateClass`, `setClassStatus`
- `createSection`, `updateSection`, `setSectionStatus`
- `subjects`, `createSubject`, `updateSubject`, `setSubjectStatus`
- `calendarEvents`, `createCalendarEvent`, `updateCalendarEvent`,
  `setCalendarEventStatus`

## 4. Data model

`src/convex/schema.ts` adds normalized tables without altering or deleting
existing records. Convex applies the schema through `bun convex dev --once`;
there is no separate migration runner and no data reset.

| Table | Key fields | Indexes |
| --- | --- | --- |
| `schools` (extended) | display name, code, type, board, address, contacts, website, timezone, language, admin contact | existing |
| `branches` (extended) | address, city/state/postal/country, phone, email | existing |
| `academicYears` | organizationId, schoolId, name, start/end, status, isActive, timestamps | `by_school`, `by_school_start`, `by_school_name` |
| `terms` | academicYearId, schoolId, name, dates, status | `by_year`, `by_school`, `by_year_name` |
| `classes` | academicYearId, branchId?, name, code, displayOrder, status | `by_school`, `by_school_year`, `by_branch`, `by_school_name` |
| `sections` | classId, academicYearId, name, capacity?, classTeacherMembershipId?, status | `by_class`, `by_school`, `by_class_name` |
| `subjects` | schoolId, name, code, description?, curriculum?, status | `by_school`, `by_school_code`, `by_school_name` |
| `subjectClasses` | subjectId, classId, schoolId | `by_subject`, `by_class`, `by_school` |
| `schoolEvents` | schoolId, branchId?, title, category, dates, status | `by_school`, `by_school_start`, `by_branch` |
| `schoolSettings` | one row per school: locale, timezone, term structure, naming, communication prefs | `by_school` |

Every school-owned row carries `organizationId` + `schoolId` and is validated
against the authorized school before use. Stable configuration is deactivated,
never hard-deleted, so future student/attendance/fee records keep valid
references.

## 5. Lifecycle and validation rules

- **Profile** — official name, code, timezone and language required; email,
  phone and website format validated; code unique (case-insensitive) within the
  organization; status never writable from the workspace.
- **Branches** — code unique within the school; names/addresses editable;
  archived branches cannot be reactivated.
- **Academic years** — end after start; ranges cannot overlap; names unique per
  school; only one active year. Activating another year requires explicit
  confirmation and closes the previous one; classes and terms stay in their
  original year. Closed years are read-only and cannot be reopened.
- **Terms** — must sit inside the year boundaries; may not overlap; one active
  term per year (activating a term completes the previously active one);
  completed/closed periods are historical and immutable.
- **Classes** — name unique within school + year + branch; code unique within
  school + year; integer display order `0–999`; closed years refuse edits.
- **Sections** — name unique within the class; capacity optional and, when set,
  a positive integer `1–1000`; class teacher must be an active membership
  covering the school.
- **Subjects** — code unique within the school; class mappings accept only
  classes from the same school; deactivation keeps mappings and history.
- **Calendar** — start must not follow end (single-day events allowed); category
  limited to holiday/term/event/closure/exam; optional branch must belong to the
  school; cancel/restore is audited.
- **Settings** — IANA timezone, BCP-47-shaped locale, supported term structure,
  bounded labels, booleans; no secrets or provider credentials are accepted.

## 6. Audit

All Phase 4 writes call the Phase 2 `writeAudit` service with the authorized
organization/school. Recorded actions include:

`school.profile.updated`, `branch.created/updated/suspended/reactivated/archived`,
`academic_year.created/updated/activated/closed`, `term.created/updated/
activated/completed`, `class.created/updated/deactivated/reactivated`,
`section.*`, `subject.*`, `calendar.event_*`, `school.settings.updated`,
plus the existing `invitation.*`, `membership.*` and `organization.created`
events.

The school audit view only returns rows whose `schoolId` is the authorized
school. Metadata is flat and redacted by the Phase 2 writer (no password/token/
secret-shaped keys). There is no update or delete API for audit rows.

## 7. UX and design

- Reuses Phase 1 tokens: porcelain `#FFFCF4`, orange `#FF6115`, ink `#242424`,
  muted `#66615B`, border `#E9E2D8`, white surfaces, Inter, oversized headings,
  thin borders and clay shadows.
- Dedicated pages and inline forms instead of large modals; sticky save action
  bars on long profile/settings forms; unsaved-change indicator and
  `beforeunload` warning.
- Field-level client and server errors beside inputs; loading, empty, error and
  retry states; disabled pending submits; success toasts.
- Search, filters and pagination on branches, classes, subjects and audit;
  search/filter on staff and calendar.
- Permission-aware navigation and read-only notices (hiding is never the only
  control).
- Responsive sidebar, tables wrapped in horizontal scroll containers, and no
  page-level horizontal overflow from 320px upward. Reduced-motion support for
  the progress transition.
- No images, illustrations, 3D models, unrelated colours or decorative
  animations.

## 8. Verification

Commands run in this environment after the final edits:

```bash
bun convex dev --once     # functions ready
bun tsc -b --noEmit       # clean
bunx vitest run           # 44/44 tests

node qa-school.mjs        # 23/23 Phase 4 browser checks
node qa-phase2.mjs        # 25/25 Phase 1–2 regression checks
QA_PLATFORM_EMAIL=… QA_PLATFORM_PASSWORD=… node qa-platform.mjs
                          # 19/19 Phase 3 regression checks
```

Vitest files:

- `tests/security.test.ts` — 28 Phase 2/3 tests (unchanged, still passing).
- `tests/school-admin.test.ts` — 16 Phase 4 tests covering profile, invalid
  fields, ownership/status immutability, tenant isolation, auth requirements,
  branches, academic-year/term validation and activation, class/section
  uniqueness and soft deactivation, subject scoping, invite permissions,
  platform-role denial, suspension, settings validation and audit scope.

Browser checks (`qa-school.mjs`) exercise a real signed-in school owner against
the running app and Convex deployment:

- overview heading and checklist with live counts;
- profile edit persists after reload;
- branch create, open, confirm deactivation, status reflected;
- academic year create + activation, term create + activation;
- class create, section create with capacity;
- subject create with class mapping;
- staff invitation returns a hashed-token acceptance link; revoke removes it;
- roles catalogue renders;
- calendar event create;
- settings save persists after reload;
- audit shows profile/settings/academic events;
- mobile 390px navigation and no horizontal overflow;
- zero unexpected console/page errors.

Additional responsive audit across all 11 Phase 4 routes at 1440px, 834px and
390px found no horizontal overflow and no `undefined`/`NaN`/`Invalid Date`
rendering. The body background computed to `rgb(255, 252, 244)`.

A fresh signed-out context visiting `/app/school/settings?…` was redirected to
`/login?returnTo=%2Fapp%2Fschool%2Fsettings%3F…` and did not render school data.

## 9. Known limitations and deliberate exclusions

- **Email delivery** requires a configured integration (`VLY_INTEGRATION_KEY`
  / the managed email service). Without it, invitations are still created and
  the single-use acceptance link is shown once; the UI states that email was not
  sent. Raw tokens are never stored or logged.
- **No student data.** Admission, registration, IDs, promotion, attendance,
  timetables, fees, examinations and report cards are intentionally absent. The
  overview shows no fabricated student, attendance or revenue numbers.
- **Audit view window.** The school audit query reads the latest 400 events for
  the organization before filtering to the school, then paginates. Older records
  remain in the database and the Convex dashboard; narrow the date range for
  older activity. Immutability is by application convention, not cryptographic
  tamper evidence.
- **Staff scope changes.** Phase 4 displays but does not reassign a membership's
  branch; changing scope safely is an organization-level operation reserved for
  a later staff-administration refinement.
- **No bulk import or export.** All configuration is entered through validated
  forms; there is no CSV/import surface to exploit.
- **Academic year switching** closes the previously active year and is
  irreversible in the UI. That is deliberate: history is not silently moved or
  reopened.
- **Branch deactivation** does not cascade to classes; classes keep their
  branch reference and remain manageable through their own class pages.
- **Communication preferences** are stored and audited but no notification is
  sent until a mail provider is connected.
- **Unsaved edits** warn on reload/close via `beforeunload`; in-app navigation
  is not intercepted because the app uses `BrowserRouter` without a data router.
  Long forms keep a visible "Unsaved changes" indicator and an explicit discard.
- **Subject mappings** are per class, and classes are year-scoped. The picker
  labels each class with its academic year so mappings across years are explicit
  rather than hidden.
- **Role catalogue** includes every Phase 4 role, but parent/student onboarding
  remains for the later portal phases.
- **No image uploads, payment configuration, fee policies, attendance rules or
  examination grading** — as required for this phase.
