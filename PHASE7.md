# VIDHYANTH — PHASE 7: Attendance, Library & Transport Management

Phase 7 adds three school-operations modules to the existing Vidhyanth School
ERP: **attendance**, **library** and **transport**. Every screen is backed by
real Convex queries and mutations that run through the shared `schoolContext`
authorization path — no hard-coded dashboard numbers, no simulated GPS, no
fabricated timetable periods.

---

## 1. Repository inspection findings

Verified against the actual repository before coding:

| Claim | Finding |
| --- | --- |
| Phase 6 timetable backend | **Schema only.** `schema.ts` defines `periodStructures`, timetable entry and `timetableVersions` tables with indexes, and `src/convex/timetable.ts` contains shared helper functions — but the file exports **no** queries or mutations. There is no working timetable backend or UI. |
| Phase 7 modules | **Absent before this phase.** No attendance/library/transport tables, functions, permissions, routes or UI existed. |
| Phase 8 finance | Implemented (`src/convex/finance.ts`, finance console pages). Preserved unchanged. |
| Phase 9 examinations | Implemented (`src/convex/examinations.ts`, exam console pages). Preserved unchanged. |
| Phase 5 students/enrollments | Implemented; reused as the source of truth for rosters and borrowers. |
| Phase 4 academics | Implemented; reused academic years, classes, sections and staff memberships. |

Because the timetable backend does not exist, **period-wise attendance is
gated honestly**: `attendanceDashboard` returns
`periodWiseAvailable: publishedVersions.length > 0` (query on
`timetableVersions.by_school_status`). No version has ever been published, so
the UI shows school-day attendance plus an explicit notice instead of
inventing periods.

---

## 2. Workspace routes and navigation

All routes sit inside the existing authenticated `/app/school` layout and keep
the workspace query string (`?organizationId&schoolId`) via `useSchoolContext().href`.

### Attendance (`attendance.*` permissions)

| Route | Page | Purpose |
| --- | --- | --- |
| `/app/school/attendance` | `school/Attendance.tsx` | Daily KPIs, trend, period-wise availability notice |
| `/app/school/attendance/entry` | `school/attendance/Entry.tsx` | Roster marking, bulk actions, save/finalize/reopen |
| `/app/school/attendance/report` | `school/attendance/Report.tsx` | Date-range report + CSV export |
| `/app/school/attendance/settings` | `school/attendance/Settings.tsx` | late/leave/correction-reason policy |

### Library (`library.*` permissions)

| Route | Page | Purpose |
| --- | --- | --- |
| `/app/school/library` | `school/Library.tsx` | Overview: loans, overdue, fines |
| `/app/school/library/catalogue` | `school/library/Catalogue.tsx` | Titles + physical copies, add/edit |
| `/app/school/library/circulation` | `school/library/Circulation.tsx` | Issue, return, renew, loans list |
| `/app/school/library/fines` | `school/library/Fines.tsx` | Fine ledger, waive/settle |
| `/app/school/library/reports` | `school/library/Reports.tsx` | Circulation/inventory report |
| `/app/school/library/settings` | `school/library/Settings.tsx` | Loan days, limits, fine per day |

### Transport (`transport.*` permissions)

| Route | Page | Purpose |
| --- | --- | --- |
| `/app/school/transport` | `school/Transport.tsx` | Routes/vehicles/assignments/trips KPIs, document reminders |
| `/app/school/transport/routes` | `school/transport/Routes.tsx` | Routes, ordered stops, vehicle+personnel assignment, roster |
| `/app/school/transport/vehicles` | `school/transport/Vehicles.tsx` | Fleet, documents, maintenance history |
| `/app/school/transport/assignments` | `school/transport/Assignments.tsx` | Student↔route↔stop assignments with pagination |
| `/app/school/transport/trips` | `school/transport/Trips.tsx` | Trip attendance entry, finalize/reopen, history |
| `/app/school/transport/reports` | `school/transport/Reports.tsx` | Route/vehicle utilization + CSV export |

The `AppShell` navigation gained three sections (Attendance, Library,
Transport) whose entries are gated by `attendance.read`, `library.read` and
`transport.read`. Hiding nav is cosmetic only — every backend function repeats
the permission check.

---

## 3. Schema changes

New validators (top of `src/convex/schema.ts`):
`attendanceStatusValidator` (present/absent/late/leave),
`attendanceSessionStatusValidator`, `libraryMaterialTypeValidator`,
`libraryBookStatusValidator`, `libraryConditionValidator`,
`libraryCopyStatusValidator`, `libraryLoanStatusValidator`,
`libraryFineTypeValidator`, `libraryFineStatusValidator`,
`libraryInventoryEventTypeValidator`, `transportRouteStatusValidator`,
`transportVehicleStatusValidator`, `transportDirectionValidator`,
`transportAssignmentStatusValidator`, `transportTripStatusValidator`.

New tables and indexes:

| Table | Indexes |
| --- | --- |
| `attendanceSettings` | `by_school` |
| `attendanceSessions` | `by_school`, `by_school_date`, `by_section_date` |
| `attendanceRecords` | `by_school`, `by_section_date`, `by_school_date`, `by_student` |
| `librarySettings` | `by_school` |
| `libraryBooks` | `by_school`, `by_school_status` |
| `libraryCopies` | `by_school`, `by_book`, `by_accession` (unique accession per school) |
| `libraryLoans` | `by_school`, `by_copy`, `by_school_status`, `by_student` |
| `libraryFines` | `by_school`, `by_loan`, `by_school_status`, `by_student` |
| `libraryInventoryEvents` | `by_school`, `by_copy` (append-only) |
| `transportRoutes` | `by_school`, `by_school_status` |
| `transportStops` | `by_route` |
| `transportVehicles` | `by_school`, `by_registration` (unique registration per school) |
| `transportRouteVehicles` | `by_route`, `by_vehicle`, `by_school` |
| `transportStudentAssignments` | `by_school`, `by_student`, `by_route` |
| `transportTrips` | `by_school`, `by_route_date` |
| `transportTripAttendance` | `by_trip`, `by_student` |
| `transportMaintenance` | `by_vehicle`, `by_school` |

`attendanceRecords.periodNumber` exists for a future period-wise mode but is
left unset (school-day rows) because no timetable is published.

No finance, examination, student, enrollment or authentication table was
changed.

---

## 4. Permissions

Nine new permissions, following the existing `domain.action` convention:

```
attendance.read   attendance.entry   attendance.manage   attendance.report
library.read      library.circulate  library.manage
transport.read    transport.manage
```

Seeded idempotently by the existing catalogue seeder (`foundation.seedCatalogue`
→ `lib/rbacSeed`, which skips keys that already exist). Role grants:

| Role | Grants |
| --- | --- |
| `school_owner`, `school_admin` | all nine |
| `principal` | attendance.read/report, library.read, transport.read |
| `academic_coordinator` | attendance.read/entry/manage/report, library.read |
| `hod` | attendance.read/entry/report |
| `teacher` | attendance.read/entry/report |
| `principal_observer` | attendance.read |
| `auditor` | attendance.read/report, library.read, transport.read |
| `admissions_officer`, `parent`, `student` | none |

Teachers, parents and students therefore receive **no** library or transport
capability by default. `attendance.entry` alone is additionally scoped in
code: an entry-only teacher may read/write only sections they hold as class
teacher plus sections covered by an active `facultyAssignments` row
(`coveredSectionsOf`), so guessing a section id never exposes another
teacher's roster.

---

## 5. Backend functions

### `src/convex/attendance.ts`
Queries: `attendanceDashboard`, `attendanceSettingsQuery`,
`attendanceRoster`, `attendanceDay`, `attendanceHistory`, `attendanceReport`.
Mutations: `updateAttendanceSettings`, `saveAttendance`, `finalizeAttendance`,
`reopenAttendance`.

### `src/convex/library.ts`
Queries: `libraryDashboard`, `librarySettingsQuery`, `libraryBooks`,
`libraryBook`, `libraryLoans`, `libraryFines`, `libraryReport`,
`libraryStudentPicker`, `libraryStaffPicker`, `libraryAvailableCopies`.
Mutations: `updateLibrarySettings`, `createLibraryBook`, `updateLibraryBook`,
`setLibraryBookStatus`, `addLibraryCopy`, `updateLibraryCopy`, `issueLoan`,
`returnLoan`, `renewLoan`, `markCopyLost`, `resolveLibraryFine`.

### `src/convex/transport.ts`
Queries: `transportDashboard`, `transportRoutes`, `transportRouteDetail`,
`transportVehicles`, `transportVehicle`, `transportStudents`,
`transportStudentPicker`, `transportTrip`, `transportTripHistory`,
`transportReports`.
Mutations: `createTransportRoute`, `updateTransportRoute`,
`setTransportRouteStatus`, `createTransportStop`, `updateTransportStop`,
`deleteTransportStop`, `createTransportVehicle`, `updateTransportVehicle`,
`setTransportVehicleStatus`, `assignTransportVehicle`,
`removeTransportRouteVehicle`, `assignTransportStudent`,
`endTransportStudentAssignment`, `saveTripAttendance`, `finalizeTrip`,
`reopenTrip`, `recordTransportVehicleMaintenance`.

---

## 6. Attendance rules and reporting denominators

- **Roster** = students with an **active enrollment in that section** whose
  `enrollmentDate` is on or before the requested date, and an active student
  record. Students without a valid enrollment are rejected server-side.
- **Idempotent saves**: re-saving a section/date patches the existing rows
  (unique per section+date+student); duplicates in one submission are rejected.
- **Future dates** are rejected (`VALIDATION`).
- **Finalization** requires `attendance.manage` and at least one record.
  Corrections on a finalized day require `attendance.manage` plus a correction
  reason of ≥ 5 characters (reason required by default; configurable in
  settings). Reopening requires a reason ≥ 5 characters and only works on a
  finalized session.
- **Statuses**: `present`, `absent`, `late`, `leave`; `late` and `leave` can be
  switched off in settings and then fail validation.
- **Report denominators**: for each student the denominator is the number of
  **distinct dates with at least one recorded session** inside the range.
  `attendanceBp = round((present + late) / recordedDays × 10000)`. Days with no
  recorded session are never counted as attended or absent; the response also
  returns `totals.recordedEntries` and a `truncated` flag (hard cap 2,000 rows).
- **Period-wise attendance**: disabled with the explicit notice quoted in §1
  until a timetable version is published. No fake periods are generated.
- **CSV export** (report page) uses `src/lib/csv.ts` with formula-injection
  sanitization.

---

## 7. Library circulation and fine policies

- **Catalogue ≠ copies**: `libraryBooks` is the bibliographic record; each
  physical copy is a `libraryCopies` row with its own accession number,
  condition and status. Creating a title with `initialCopies` generates unique
  accessions (`ACC-00001`…, or a custom prefix) skipping numbers already in
  use; a duplicate accession fails validation against `by_accession`.
- **Settings (per school, default)**: `loanDays: 14`, `maxLoans: 3`,
  `maxRenewals: 1`, `finePerDayMinor: 0`.
- **Issue**: requires `library.circulate`. The copy must be `available`, the
  title `active`, and the borrower must be an **active student of the school**
  or an **active staff membership covering the school**. The availability check
  and the `on_loan` patch happen inside one Convex transaction, so two
  concurrent issue attempts for the same copy cannot both succeed — the second
  sees `on_loan` and gets `CONFLICT`. The active-loan limit is enforced per
  borrower.
- **Renew**: only active loans, not overdue, below `maxRenewals`.
- **Return**: computes `daysOverdue = ceil((now − dueAt) / day)`; when
  `finePerDayMinor > 0` it writes one `libraryFines` row (`type: "overdue"`,
  `status: "open"`) — idempotently, never twice for the same non-waived fine —
  and returns `{ daysOverdue, fineAmountMinor }`. The copy returns to
  `available`; condition changes on return are recorded as inventory events.
- **Fines ledger**: `libraryFines` is standalone. `resolveLibraryFine`
  (`waived` | `settled`) requires `library.manage`; resolved fines cannot be
  resolved twice. **Library fines are never posted to school fee invoices and
  no payment is collected through finance** — a regression test asserts that
  zero invoices and zero payments exist after issue/return/fine flows.
- **Inventory history**: append-only `libraryInventoryEvents`
  (`acquired`, `issued`, `returned`, `condition_changed`, `status_changed`,
  `lost`, `adjusted`).
- **Lost items**: `markCopyLost` (requires `library.manage`, reason, optional
  replacement cost) writes to the same ledger.
- **Reservations / notifications**: not implemented (§11).

---

## 8. Transport assignment and capacity rules

- **Routes**: name/code/description, optional configured `capacity`,
  active/archived status.
- **Stops**: ordered by `sequence`, unique per route, optional pickup/drop
  times as minutes-from-midnight (0–1439). Stops with active student
  assignments cannot be deleted; only active routes accept stops.
- **Capacity ceiling** = min(route capacity, seats of the currently assigned
  active vehicle), reported with its source (`route` | `vehicle`). Assignments
  are blocked at the ceiling.
- **Vehicles**: unique `registrationNumber` per school; type bus/van/car/other;
  document expiries (insurance/fitness/permit) and service dates power the
  dashboard reminders (30-day window). Statuses `active`/`maintenance`/
  `retired`; a vehicle that is still assigned to a route cannot change status,
  and a non-active vehicle cannot be assigned.
- **Vehicle↔route**: at most one active vehicle per route and one active route
  per vehicle. Driver and attendant are **existing staff memberships**
  (no separate driver records with personal data), must cover the school, must
  be different people, and cannot be double-booked across active assignments.
- **Student assignments**: only active students of the school; direction
  `pickup`/`dropoff`/`both`; the stop must belong to the chosen route;
  overlapping directions on two routes are rejected; ending an assignment is
  non-destructive (`status: "ended"`, `endedAt`, `effectiveTo` — history kept).
- **Archiving** a route is blocked while it still has active students or an
  active vehicle.
- **Trips**: one session per route+date+direction. Attendance can only be
  recorded for today or earlier, only for students on that route eligible for
  the direction, and is idempotent (re-save patches the same rows).
  Finalizing locks the session; reopening needs a reason ≥ 5 characters.
- **No live tracking**: there is no GPS/telemetry integration and none is
  simulated; the reports page states this explicitly.

---

## 9. Security and audit coverage

Every function authenticates, resolves active organization + school
membership, checks its permission, and verifies ownership of each referenced
record (`requireRouteInSchool`, `requireVehicleInSchool`,
`requireBookInSchool`, `requireCopyInSchool`, `requireSectionInSchool`,
borrower/scope checks inside `schoolContext`). Cross-school identifiers return
`NOT_FOUND`; cross-tenant callers get `FORBIDDEN`; unauthenticated callers get
`UNAUTHENTICATED`. No client-supplied school/user/permission value is trusted.

Audit events (via the existing `auditSchool` service):

```
attendance.submitted   attendance.corrected   attendance.finalized   attendance.reopened
library.book_created   library.item_issued    library.item_returned  library.loan_renewed
library.fine_waived    library.fine_settled   (+ copy/status/lost events)
transport.route_created   transport.route_updated    transport.route_status_changed
transport.stop_created    transport.stop_updated     transport.stop_deleted
transport.vehicle_created transport.vehicle_updated  transport.vehicle_status_changed
transport.vehicle_assigned transport.vehicle_removed transport.maintenance_recorded
transport.student_assigned transport.assignment_ended
transport.trip_recorded   transport.trip_finalized    transport.trip_reopened
```

---

## 10. Tests and verification

### Commands actually run

```
bunx vitest run tests/phase7.test.ts   # 14/14 passed
bunx vitest run                        # 7 files, 140/140 passed
bun tsc -b --noEmit                    # passed (exit 0)
bun convex dev --once                  # "Convex functions ready" (push + typecheck)
bun run lint                           # 58 problems (28 errors, 30 warnings) — see below
```

Full suite breakdown: `phase7` 14, `workspaces` 13, `phase5` 21, `phase8` 30,
`phase9` 18, `school-admin` 16, `security` 28 → **140 passed, 0 failed**.

### Phase 7 test coverage (`tests/phase7.test.ts`, 14 tests)

- **Attendance (5)** — enrolled roster + idempotent save + report denominators
  (late counts as attended, absent = 0, one recorded day); invalid/future
  dates, duplicate marks, unenrolled students and empty submissions rejected;
  finalize → correction-with-reason → reopen lifecycle with audit assertions;
  entry-only teacher blocked until named class teacher (and still cannot
  finalize), auditor read-only, parent denied; unauthenticated and
  cross-school access denied.
- **Library (4)** — catalogue vs copies with unique accessions and copy counts;
  issue → double-issue blocked → borrowing limit → renewal limit → overdue
  renewal blocked → return with fine math (`fine = days × perDay`) →
  double-return blocked → inventory events; fine ledger resolution
  (waive, no double-resolve) with **zero** invoices/payments created;
  teacher/parent denied, auditor read-only, unauthenticated and cross-tenant
  denied.
- **Transport (5)** — routes/stops with unique sequences and cross-school stop
  rejection; vehicle/personnel conflicts (one vehicle per route, one route per
  vehicle, driver double-booking, maintenance vehicles blocked); student
  capacity, direction overlap, wrong-stop rejection, end-then-reassign,
  archive guards, and utilization math (1/5 seats = 2000 bp); trip roster →
  future/foreign marks rejected → idempotent save → finalize lock → reopen
  with reason → history; permissions (`teacher` denied, `auditor` read-only)
  and tenant isolation.

### Regressions found and fixed during Phase 7

1. `text()` misuse in `library.ts`/`transport.ts` — the third argument of
   `text(value, label, min, max)` is a **minimum**; seven call sites passed
   only a maximum, making every title/name/registration unusable. Fixed to
   explicit `min, max` pairs (caught by the new tests).
2. `portals.facultyResults` scoped sibling sections of an assigned class into
   a class teacher's results; now filtered through `sectionIsCovered`, so only
   sections the teacher actually holds appear (caught by the existing
   `workspaces` suite, which now passes again).
3. Lint errors introduced with the Phase 7 UI (`set-state-in-effect` in
   attendance/library/transport pages, unused imports, a dead test helper) were
   removed by switching the drafts to roster-keyed state and per-copy
   overrides.

### Lint status

`bun run lint` still exits non-zero with **28 errors in 14 files, none of them
Phase 7 files** — they predate this phase (e.g. `ui/carousel.tsx`,
`ui/sidebar.tsx`, `hooks/use-mobile.ts`, `convex/bootstrap.ts`,
`convex/platform.ts`, `convex/school.ts`, `convex/admissions.ts`,
`convex/timetable.ts` unused helpers, `AcademicYears.tsx`, `Staff.tsx`,
`enrollments/Enrollments.tsx`). All Phase 7 files lint clean
(`bunx eslint src/convex/{attendance,library,transport}.ts src/pages/app/school/{attendance,library,transport} tests/phase7.test.ts` → 0 errors).

### Browser QA

**Not run.** No browser session or seeded school credentials are available in
this environment, so no browser QA is claimed. Verification is limited to the
commands above.

### Secrets

`.env.example` contains only empty placeholders (`VITE_CONVEX_URL`,
`CONVEX_SITE_URL`, `CONVEX_DEPLOYMENT`). No API keys, tokens or real
credentials are committed; deployment selection stays in environment
variables, and dev seeding uses the existing `seedDevUsers`/bootstrap path.

---

## 11. Known limitations and deferred work

- **Period-wise attendance** stays disabled until Phase 6 publishes a real
  timetable version (the schema and dashboard gate are in place; no periods
  are fabricated).
- **Phase 6 itself remains incomplete**: `src/convex/timetable.ts` has helpers
  but no exported backend functions, and there is no timetable editor UI.
  Phase 6's own scope (planning, validation, publication lifecycle) is outside
  Phase 7 and is not claimed here.
- **Library reservations, hold queues and notification delivery** are not
  implemented (no transactional reservation model, no email/SMS integration).
- **Transport**: no GPS/live tracking, no automated pickup notifications, no
  online payments — by design.
- **Library fines never integrate with finance** unless a future, explicitly
  authorized integration is built.
- **CSV export** exists for attendance reports and transport utilization;
  library reports are on-screen only in this phase.
- **Lint**: the 28 pre-existing errors listed in §10 remain open; they are
  unrelated to Phase 7 and were not touched.
- `PHASE6.md` and `PHASE10.md` do not exist (those phases' documentation was
  not part of this task).
