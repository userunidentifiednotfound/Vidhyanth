# Phase 15 — Academic Configuration Completion & Faculty Assignment Management

Date: October 31, 2026
In scope: Release 1.0 blockers B-01 and B-02.

## Two blockers, stated against the actual schema

**B-01 — missing period structure / room / resource management APIs and UI.**
The tables already exist:

- `periodStructures` — `schoolId`, `academicYearId?`, `startsOnMonday`, `workingDays: number[]`, `schoolStartMinutes`, `schoolEndMinutes`, `periods: { number, label, startMinutes, endMinutes }[]`, `breaks: { label, startMinutes, endMinutes }[]`, `status`.
- `rooms` — `organizationId`, `schoolId`, `branchId?`, `name`, `code?`, `resourceType: string[]`, `capacity?`, `notes?`, `status`.
- `resources` — same shape as `rooms`.

Both are indexed on `by_school` and `by_school_code` (rooms). The timetable editor
in `src/convex/timetable.ts` already reads them (`timetableConfig`), requires an
active structure for drafts, and validates period numbers against `ps.periods`. The
validators, indexes and `resourceType` shape are real. **What does not exist** is a
management surface: create/list/update/activate-deactivate for period structures,
rooms and resources, with overlap/capacity/duplicate validation and audit. There is
also no controlled enum for `resourceType` — the schema uses `v.array(v.string())`,
so the app currently has no single source of truth for the allowed types.

Why the acceptance test asserted these tables were empty after full onboarding: the
onboarding flow creates org → school → year → class → section → subject → student →
parent link → subscription, but never creates period structures, rooms or resources,
and no mutation existed to create them. So the empty-state assertion is correct code
reasoning, not a defect — it demonstrates that the feature was genuinely absent.

**B-02 — missing faculty assignment APIs and UI.**
The table already exists:

- `facultyAssignments` — `organizationId`, `schoolId`, `academicYearId`, `termId`,
  `classId`, `sectionId?`, `subjectId`, `facultyMembershipId`, `periodsPerWeek`,
  `status`, timestamps. Indexed on `by_school`, `by_school_faculty`,
  `by_year_term_class`, `by_year_term_subject`.

This table is indexed for exactly the queries a faculty-assignment manager needs.
It is also referenced by `timetable.ts` `requireMembership` indirectly (the editor
picks faculty from active memberships) and is totally separate from the employment
records in `staffEmployment`. **What does not exist** is any mutation to create,
update, deactivate or list faculty assignments, and no frontend to do it. The table
is dead storage right now.

**Why `portal.faculty.read` showed nothing useful for teachers:** that permission
exists in the RBAC catalogue, but nothing queries `facultyAssignments` to derive the
teacher's assigned classes/sections/subjects, so the faculty workspace has no
verified teaching scope to present and no place to check quiz authorship against.

## Existing dependencies used (no second model invented)

- **School context / authorization:** `src/convex/lib/school.ts` `schoolContext`,
  `assertTenantWritable`, `auditSchool`, `paginate`, `overlaps`, `text`, `code`,
  `oneOf`, `containsRange`.
- **RBAC catalogue:** `src/convex/rbac.ts` already declares `academic.period_structure.manage`,
  `academic.resource.manage`, `academic.faculty_assignment.manage` and the three RBAC
  roles that carry them (`school_owner`, `school_admin`, `academic_coordinator`). It
  also has `canGrantRole` (stricter-than rank, `membership.assign_role`), the `hod`
  role at rank 35, and the `teacher`/`academic_coordinator` roles.
- **Timetable editor:** `src/convex/timetable.ts` — `createTimetableVersion`,
  `saveTimetableEntry`, `removeTimetableEntry`, `validateTimetable`,
  `publishTimetable`, `publishedTimetable`, `timetableVersionHistory`. It already
  validates period numbers against the period structure, faculty/resource/section
  overlap, faculty availability, and moves assignments to a new published version on
  publication. **We do not rebuild this.** We make the editor's inputs real.
- **Academy primitives:** `src/convex/academics.ts` — years, terms, classes, sections,
  subjects, subjectClasses. Used as the scope an assignment validates against.
- **Staff/membership:** `src/convex/members.ts` / `src/convex/school.ts` `staff` query —
  the source of truth for who is in the school.

## Decisions made in this phase

1. Period structures, rooms and resources are school-scoped (they already are in the
   schema). A period structure optionally belongs to an academic year; rooms/resources
   optionally belong to a branch.
2. `resourceType` is not rewritten into an enum inside the schema to avoid a migration
   that could conflict with live data. Instead we add a shared TypeScript enum
   `RESOURCE_TYPES` and validate against it server-side using `oneOf`. The schema's
   `v.array(v.string())` stays as-is.
3. Faculty assignment is a separate concept from employment and from role grants.
   Creating an assignment does **not** grant the `hod` role; the roles UI still does
   that through `membership.assign_role` and `canGrantRole`. We just add the missing
   assignment CRUD.
4. Timetable snapshots stay immutable: publication copies assignments into a new
   `timetableVersion` as it already does; our management APIs only touch the
   configuration tables and `facultyAssignments`.
5. No new tables. No new indexes added to existing tables beyond what exists.

## Files changed in this phase

- `src/convex/academicPeriods.ts` — period structure CRUD (new)
- `src/convex/rooms.ts` — room/resource CRUD (new)
- `src/convex/facultyAssignments.ts` — faculty assignment CRUD + faculty scope query (new)
- `src/lib/resourceTypes.ts` — shared RESOURCE_TYPES + helpers (new)
- `src/pages/app/school/academic/` — new frontend folder with Periods, Resources,
  FacultyAssignments, index layout
- `src/pages/app/school/shared.tsx` — small shared additions if needed
- `src/convex/lib/school.ts` — optional small shared helper for overlap checks (reuse existing)
- `src/convex/_generated/` — regenerated by `bun convex dev --once`
- Tests: `tests/phase15-academic.test.ts`
- Docs: `PHASE15_BASELINE.md` (this file), `PHASE15.md`, `ACADEMIC_CONFIGURATION.md`
- Updates: `README.md`, `RELEASE10_BLOCKERS.md`, `BROWSER_QA_CHECKLIST.md`

No existing module is rewritten. The timetable editor, HR, members, portals, quizzes
and exams are untouched.
