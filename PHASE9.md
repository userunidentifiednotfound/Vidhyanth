# Phase 9 — Examination Management, Marks & Report Cards

> **Status:** Implemented and tested against the repository's actual foundation:
> identity/tenancy/RBAC, school administration and academics (years, terms,
> classes, sections, subjects), admissions/students/enrollments and finance.
>
> **Dependency note:** Phase 7 (attendance, library, transport) is **not**
> implemented. Phase 6 timetable tables exist in `schema.ts`, but
> `src/convex/timetable.ts` exports no functions and no timetable UI or routes
> exist, so this module does **not** depend on timetable, rooms or invigilation.

---

## 1. Routes

All routes sit inside the existing `/app/school` workspace and are wrapped by
`RequireAuth`, `AppShell` and the school layout.

| Route | Screen |
| --- | --- |
| `/app/school/examinations` | Examination dashboard (`pages/app/school/Examinations.tsx`) |
| `/app/school/examinations/exams` | Examination definitions and lifecycle (`exams/Exams.tsx`) |
| `/app/school/examinations/types` | Examination types (`exams/Types.tsx`) |
| `/app/school/examinations/grade-scales` | Grade scales and bands (`exams/GradeScales.tsx`) |
| `/app/school/examinations/schedules` | Subject-wise paper scheduling (`exams/Schedules.tsx`) |
| `/app/school/examinations/schedules/:id` | Examination schedule detail + assessment components (`exams/ScheduleDetail.tsx`) |
| `/app/school/examinations/subjects` | Subject coverage per class (`exams/Subjects.tsx`) |
| `/app/school/examinations/marks` | Marks-entry index with completion (`exams/Marks.tsx`) |
| `/app/school/examinations/marks/:id` | Marks entry grid and workflow (`exams/MarksDetail.tsx`) |
| `/app/school/examinations/review` | Review queue: approve, return, publish (`exams/Review.tsx`) |
| `/app/school/examinations/results` | Result computation and result register (`exams/Results.tsx`) |
| `/app/school/examinations/report-cards` | Report card generation and list (`exams/ReportCards.tsx`) |
| `/app/school/examinations/report-cards/:id` | Printable report card + remarks (`exams/ReportCardDetail.tsx`) |
| `/app/school/examinations/reports` | Class/subject performance analytics (`exams/Reports.tsx`) |
| `/app/school/examinations/settings` | Pass percentage, default scale, numbering, rank (`exams/Settings.tsx`) |

`examinations/exams` is an extra route beyond the requested list: examination
definitions need a home, and the dashboard is reserved for live counts.

Navigation is declared in `src/pages/app/AppShell.tsx` under an Examinations
group. Sidebar visibility is never the authorization boundary — every query and
mutation checks permissions and school ownership server-side.

---

## 2. Backend module

`src/convex/examinations.ts`:

| Function | Kind | Permission |
| --- | --- | --- |
| `examSettings` / `updateExamSettings` | query / mutation | `exam.read` / `exam.settings.manage` |
| `gradeScales` / `createGradeScale` / `updateGradeScale` | query / mutations | `exam.read` / `exam.type.manage` |
| `examTypes` / `createExamType` / `updateExamType` | query / mutations | `exam.read` / `exam.type.manage` |
| `exams` / `examDetail` | query | `exam.read` |
| `createExam` / `updateExam` / `setExamStatus` | mutation | `exam.schedule.manage` |
| `examSchedule` | query | `exam.read` |
| `createExamSubject` / `updateExamSubject` / `setExamSubjectStatus` | mutation | `exam.schedule.manage` |
| `examComponents` / `createExamComponent` / `updateExamComponent` | query / mutations | `exam.read` / `exam.schedule.manage` |
| `marksSheet` | query | `exam.read` |
| `saveMarks` / `submitMarks` | mutation | `exam.marks.entry` |
| `reviewMarks` | mutation | `exam.marks.review` |
| `publishMarks` | mutation | `exam.publish` |
| `computeResults` | mutation | `exam.publish` |
| `examResults` | query | `exam.read` |
| `generateReportCards` / `updateReportCardRemarks` | mutation | `exam.report_card.manage` |
| `reportCards` / `reportCardDetail` | query | `exam.read` |
| `publishReportCards` | mutation | `exam.publish` |
| `examOverview` | query | `exam.read` |
| `examReports` | query | `exam.report` |

Every handler calls `schoolContext(ctx, organizationId, schoolId, permission)`
(authentication + active membership + permission for that exact organization and
school), and writes additionally call `assertTenantWritable`. Documents are
re-read and rejected with `NOT_FOUND` when their `schoolId` differs, so exam,
paper, marks and report-card ids cannot cross tenant boundaries.

---

## 3. Schema

New tables in `src/convex/schema.ts` (Phase 9 block):

| Table | Purpose | Indexes |
| --- | --- | --- |
| `examTypes` | School-defined exam types (unit test, midterm, annual, …) | `by_school`, `by_school_code` |
| `exams` | Exam definition: year, optional term, type, date window, classes, default marks, weight, status | `by_school`, `by_school_year`, `by_school_status`, `by_school_code` |
| `examSubjects` | Subject paper per class/section: date, time, duration, marks, venue, marks workflow | `by_school`, `by_exam`, `by_exam_date`, `by_exam_class_subject`, `by_exam_status` |
| `examComponents` | Theory/practical/internal/oral/project/assignment components with own max/pass | `by_school`, `by_exam_subject` |
| `examMarks` | One row per student × component; `null` is an explicit absence | `by_exam_subject`, `by_exam_student`, `by_student` |
| `gradeScales` | Named bands covering 0–100%, optional grade points, one default | `by_school` |
| `examResults` | Computed per-student snapshot: totals, percentage, grade, subject results, status, rank | `by_school`, `by_exam`, `by_exam_class`, `by_exam_student`, `by_student` |
| `reportCards` | Immutable report-card snapshot with number and publish state | `by_school`, `by_exam`, `by_exam_student`, `by_school_number`, `by_student` |
| `examSettings` | Pass percentage, default grade scale, card prefix, rank visibility | `by_school` |

Schema validation is disabled repository-wide (`schemaValidation: false`), so
these tables add structure and indexes without a data migration. No existing
tables were modified; only validators (`examStatusValidator`,
`marksStatusValidator`, `resultStatusValidator`) were added.

---

## 4. Examination configuration

- Types: name, unique code, description, active/inactive. Inactive types cannot
  be used for new examinations.
- Examinations: academic year, optional term (must belong to that year), type,
  name, unique code, start/end date (must sit inside the academic year), class
  scope (1–40 unique classes from that year), default max/pass marks, optional
  weight (basis points), instructions, status
  `draft → published → completed` or `cancelled`.
- Publishing requires at least one active paper for **every** class in scope.
  Completing requires every active paper's marks to be `published`.
- A published examination cannot be re-scoped (dates/classes) and new papers
  cannot be added; this preserves the schedule students were given.
- Completed examinations are part of the academic record and cannot be reopened
  through the UI/API.

## 5. Subject scheduling

- Each paper stores class, optional section, subject, date, optional start time,
  duration, max/pass marks, optional venue and instructions.
- Validation: class must be in the exam scope and same academic year; section
  must belong to the class; subject must be active and linked to the class
  through `subjectClasses`; date inside the exam window; duration 10–600
  minutes; start time plus duration cannot cross midnight; passing ≤ maximum.
- Duplicate protection: the same subject cannot be scheduled twice for the same
  class scope; a class-wide paper conflicts with section papers.
- Overlap protection: two papers for the same class (or the same section) cannot
  overlap on the same day when both have start times.
- Each paper is created with one Theory component matching the paper maximum, so
  marks entry can start immediately. Additional components can be added while
  marks are still a draft; their maximums cannot exceed the paper maximum and
  must total it before submission.
- **Not implemented:** room allocation and teacher invigilation. The repository
  has no usable room/invigilation backend, so no fake dependency was added.

## 6. Marks workflow

```
draft ──submit──▶ submitted ──approve──▶ approved ──publish──▶ published
  ▲                   │
  └─────return────────┘  (note required)
```

- Entry requires the examination to be `published` and the paper's marks to be
  `draft`.
- Only active enrollments in the paper's class (and section, when scoped) can
  receive marks. Marks are whole numbers `0..component.maxMarks`; `null` records
  an explicit absence. Duplicate component/student rows in one request are
  rejected.
- Rows are upserted, so retries are idempotent and do not duplicate marks.
- Submission requires every student × component row to exist and the component
  maximums to total the paper maximum.
- Editing is refused once submitted. Returning requires a note and reopens the
  draft while keeping the note on the paper.
- Publication requires approval. Published marks are immutable; corrections must
  be made before publication or through a new examination cycle.
- Every step is audited.

## 7. Grading and result computation

- Grade bands are validated to cover 0–100% contiguously (basis points) with
  unique grade labels. Bands are `[min, max)` except the final band, which
  includes 100%.
- Results are computed only from published marks, and only when **every** active
  paper in each class has published marks; otherwise the mutation refuses.
- Per subject: `marks = Σ component marks` (absent/null counts 0),
  `max = Σ component maximums`, percentage in basis points, grade from the
  default scale, `passed = marks ≥ subject.passingMarks`.
- Per student: overall percentage = `round(totalMarks × 10000 / totalMax)`.
  Overall result is `pass` when every subject passed **and** the overall
  percentage meets `examSettings.passPercent`; `fail` otherwise. If any expected
  mark row is missing, the result is `incomplete` and is excluded from averages
  and pass rates (never silently treated as zero-filled pass).
- Ranks are assigned per class from total marks; ties share a rank. Incomplete
  results are not ranked.
- Recomputing is idempotent: it updates the stored snapshot, grades and ranks.
  Issued report cards are unaffected.

## 8. Report cards

- Generation requires computed results and a published/completed examination.
  Incomplete results are skipped and counted, never graded.
- Each card gets a unique number `${prefix}-000001` from the concurrency-safe
  `idSequences` helper plus a uniqueness re-check on `by_school_number`.
- The card stores an immutable snapshot: school, exam, year, student, class,
  section, subject results, total, percentage, grade, points, result status,
  rank (when enabled) and remarks.
- Generation is idempotent per exam and student: re-running returns
  `created/skipped/incomplete` counts and never duplicates a card.
- Remarks can be added by authorized staff and are written to both the card and
  the snapshot.
- Publishing sets `publishedAt` for generated cards (optionally per class).
- Cards are printable via the browser; no PDF generation or email delivery is
  implemented.

## 9. Dashboard and reports

`examOverview` (academic-year scoped) returns only persisted counts:

- Exams by status, upcoming exams, scheduled papers.
- Marks workflow counts (`draft/submitted/approved/published`) and publication
  completion (null when there are no papers).
- Pending review, pending publication.
- Computed result counts by outcome; report card generated/published/pending.
- Classes with unpublished papers (exam + class + pending count).
- `empty: true` when the school has no examination in scope; the UI then shows
  an empty state with setup links instead of zeros dressed as progress.

`examReports` uses computed result snapshots only:

- Students, pass/fail/incomplete counts, pass rate over **completed** results,
  average and highest percentage.
- Subject-wise average and pass rate, class-wise average and pass rate, grade
  distribution, top five by rank (with student names), all derived from stored
  `subjectResults`.

---

## 10. Permissions

Added to the central RBAC registry (`src/convex/rbac.ts`) and granted to
`school_owner`, `school_admin`; `principal` receives read/review/publish/report
card/report; `academic_coordinator` receives configuration and the workflow
except settings; `teacher` receives `exam.read` + `exam.marks.entry`; `hod`
receives read/entry; observers and auditors receive read-only reporting access.

```
exam.read                 exam.marks.review
exam.type.manage          exam.publish
exam.schedule.manage      exam.report_card.manage
exam.marks.entry          exam.report
                          exam.settings.manage
```

Marks entry, moderation and publication are deliberately separate permissions so
a school can let teachers enter marks without letting them approve or publish
them. Tenant isolation is enforced on every request by `schoolContext` and by
re-checking document ownership.

---

## 11. Audit events

Written through the existing `auditSchool` service:

```
exam.type.created / updated
exam.grade_scale.created / updated
exam.created / updated / published / completed / cancelled / status_changed
exam.schedule.created / updated / cancelled / reactivated
exam.component.created / updated
exam.marks.saved / submitted / approved / returned / published
exam.results.computed
exam.report_card.generated / remarks_updated / published
exam.settings.updated
```

Metadata contains identifiers, counts, dates and reasons — never credentials or
student-sensitive free text beyond notes the school itself entered.

---

## 12. Tests

Commands run in this repository:

```bash
bun tsc -b --noEmit          # exit 0
bun convex dev --once        # Convex functions ready, schema pushed
npx vitest run               # 5 files, 113 tests, all passing
npx eslint ...               # no errors or warnings on the Phase 9 files
```

Vitest totals at the time of writing:

```
tests/phase9.test.ts        18 passed
tests/phase8.test.ts        30 passed
tests/phase5.test.ts        21 passed
tests/school-admin.test.ts  16 passed
tests/security.test.ts      28 passed
Tests  113 passed (113)
```

`tests/phase9.test.ts` covers:

- Type creation, unique codes, archiving, and refusal to use inactive types.
- Grade scale gap/overlap/duplicate validation and default scale wiring.
- Exam date/class/code validation, including cross-school classes.
- Paper scheduling: subject linked to class, duplicate scope, overlap detection,
  date window, default Theory component.
- Publication preconditions and post-publication immutability.
- Component totals: cannot exceed the paper maximum; exact total required at
  submission.
- Marks preconditions (published exam), enrollment enforcement, mark-range
  validation, absent (`null`) handling, idempotent upsert.
- Full workflow: submit before complete rejected, edit-after-submit rejected,
  return requires a note, resubmission, approval, publication, double-publish
  rejection.
- Result computation: percentages, grades, ranks, pass/fail, summary counts and
  refusal when any paper is unpublished.
- Report cards: pre-result rejection, idempotent generation, numbering,
  publication, snapshot contents, remarks, and historical grade preservation
  after a grade-scale edit.
- Dashboard empty state and real progress/result figures; performance reports
  (subject, class, grade distribution, toppers).
- Unauthenticated rejection, teacher/principal permission separation, and
  cross-school isolation for exams, schedules, report cards and overviews.
- Persisted audit events for the whole workflow.

Browser QA scripts (`qa-*.mjs`) still require a live browser session and QA
credentials; they were not run here and are unaffected by Phase 9.

---

## 13. Known limitations

- **No room allocation or teacher invigilation.** The repository has no working
  room/resource/faculty-assignment backend, so the schedule stores an optional
  venue *label* only and does not validate capacity or clashes.
- **No timetable integration.** Phase 6 tables exist but no functions or UI, so
  papers are scheduled independently, as required by the brief.
- **No marks import/export**, no bulk CSV upload, no OCR.
- **No moderation/scaling or grace marks workflow.** Only review, return and
  publication.
- **Exam weight is stored but not aggregated** into a cross-exam final grade or
  GPA; each examination computes its own result.
- **No per-teacher class scoping.** `exam.marks.entry` applies to the whole
  school; any teacher with the permission can open any paper in that school.
  Finer class/subject assignment would need a faculty-assignment backend.
- **No attendance eligibility check** for exams (attendance is not implemented).
- **No parent/student portal**, so published cards are visible only inside the
  school workspace.
- **No PDF generation, printing service, email or SMS delivery**; report cards
  use browser printing.
- **Completed exams cannot be reopened** through the API; corrections require a
  new assessment record.
- Rank is total-marks based within a class; no percentile or section-merit logic.

## 14. Integrations still required

- A PDF/report generation service (or server-side PDF renderer) for archival and
  printing at scale.
- Email/SMS delivery for published report cards and result notices.
- Optional object storage for scanned answer scripts or signed PDFs.
- A real room/resource and staff-availability backend if invigilation scheduling
  is required later.
