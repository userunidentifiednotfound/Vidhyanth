# QUIZZES — Weekly Tests & Class Tests

Feature documentation for the Quiz & Weekly Tests module: teacher-authored short
assessments delivered through the Faculty, Student and Parent workspaces.

This module is **separate from the Phase 9 examination engine**. Quiz questions,
attempts, grades and results live in their own tables and never feed exams,
exam marks, grade scales or report cards. No integration between the two
exists, by design.

---

## 1. Repository gap analysis (as found before implementation)

| Area | Finding |
| --- | --- |
| Phase 10 workspaces | Implemented: `src/convex/portals.ts` (2,200 lines), faculty/student/parent routes under `/app/faculty`, `/app/student`, `/app/parent`, `portalLinks` account linking, `PORTAL_NAV` in `AppShell.tsx`. |
| Phase 6 timetable | Implemented: `src/convex/timetable.ts` (1,500 lines) with draft/published versions; period-wise attendance gated on publication. Quizzes deliberately use **explicit start/end times only** and do not read timetable periods. |
| Phase 9 exams | Implemented: `exams`, `examSubjects`, `examMarks`, `examResults`, `reportCards`. Reused only for *scope patterns*, never for data. |
| Quiz entities | **None.** No quiz tables, permissions, routes, pages or tests existed anywhere. |
| Test infrastructure | Vitest + `convex-test` (`vitest.config.ts`, `tests/*.test.ts`), 165 tests passing before this feature. |
| CSV exports | Client helper `src/lib/csv.ts` (`toCsv`, formula-injection guard) and a server-generated CSV pattern in `billing.ts`. Quizzes follow the server-generated pattern. |

---

## 2. Data model (`src/convex/schema.ts`)

Four tables, all tenant-scoped by `organizationId` + `schoolId`:

| Table | Purpose | Indexes |
| --- | --- | --- |
| `quizzes` | Quiz definition, lifecycle, schedule, rules, release policy | `by_school`, `by_school_status`, `by_scope (school, class, section, year)`, `by_membership` |
| `quizQuestions` | **Immutable per-quiz question snapshot** (including answer keys), written when questions are set on a draft, frozen at publish | `by_quiz` |
| `quizAttempts` | One row per attempt: answers, deadlines, auto score, manual grades, release state | `by_quiz`, `by_quiz_student`, `by_quiz_status`, `by_student`, `by_school` |
| `quizBankQuestions` | Reusable school-scoped question bank | `by_school`, `by_school_subject`, `by_school_status` |

No other schema was touched. School fee, payroll, exam and attendance tables
are untouched.

**Copy-on-use:** a bank question selected for a quiz is copied into
`quizQuestions` with `sourceBankQuestionId` retained for lineage. Later bank
edits (or archive) can never change a published quiz or its historical grading
(tested).

---

## 3. Permissions and roles (`src/convex/rbac.ts`)

Seven new permission keys, following the existing `resource.action` convention,
seeded idempotently by `ensureRbacSeeded` (authorization itself always reads the
code catalogue):

`quiz.read` · `quiz.manage` · `quiz.publish` · `quiz.attempt` · `quiz.grade` ·
`quiz.results` · `quiz.report`

| Role | Granted |
| --- | --- |
| `teacher`, `hod` | read, manage, publish, grade, results, report |
| `school_owner`, `school_admin`, `principal` | read, manage, publish, grade, results, report |
| `academic_coordinator` | read, manage, publish, results, report |
| `auditor`, `principal_observer` | read, report (read-only) |
| `student` | attempt |
| `parent` | results (read-only, and only for verified linked children — the portal-link check is the real boundary) |

**Teaching scope is separate from permissions.** Holding `quiz.manage` only
grants the *capability*; for each quiz the server additionally verifies the
caller really teaches it (`assertTeachingScope`):

1. the caller holds `academic.manage` (school leadership/administration), or
2. they are the class teacher of the quiz's section, or
3. they hold an active `facultyAssignments` row for the same academic year
   (and term, when the quiz is term-scoped), class and subject covering the
   section.

List queries apply the identical rules through a shared `TeachingScope`
predicate, so what a teacher sees and what a teacher can open never diverge.

---

## 4. Quiz configuration and lifecycle

- Fields: title, description, instructions, category (`weekly_test`,
  `practice`, `chapter_test`, `class_test`), class/section/subject, academic
  year (+ optional term), schedule, duration, attempt limit (1–5), grace
  period (0–30 min), question/option shuffling, review toggle
  (`reviewAllowed`), release mode (`immediate` | `after_review`).
- **Scheduling is school-timezone-first.** The client submits wall-clock
  `startDate/startTime/endDate/endTime`; the server converts them to epoch ms
  with the school's `timezone` (`schools.timezone`, default `Asia/Kolkata`)
  using a two-pass `localToUtc`. The browser timezone never affects the
  attempt window. Display helpers render in the same zone.
- **States:** `draft → published → closed`, plus `cancelled` from
  draft/published. `windowState` (`upcoming` / `open` / `ended`) is derived
  from the clock. There is no state transition back to draft.
- **Published quizzes are frozen**: `setQuizQuestions` and structural
  `updateQuiz` fields (schedule, duration, attempts, grace, shuffles, review)
  are rejected with `CONFLICT`. Corrections are made by cancelling and
  recreating, which preserves existing attempts and results. Only title,
  description, instructions and release mode may change after publication.
- Publishing requires ≥ 1 validated question, recomputes `totalMarks` from the
  persisted snapshot and refuses quizzes whose window has already ended.

### Question types and scoring

| Type | Grading | Notes |
| --- | --- | --- |
| `single` | automatic | exactly one correct option required |
| `multiple` | automatic, **all-or-nothing** | submitted set must equal the correct set exactly (documented policy; partial selections score 0) |
| `true_false` | automatic | canonical `true`/`false` options |
| `fill_blank` | automatic | accepted answers normalized as **trim → collapse whitespace → lowercase**, exact match after normalization. No fuzzy/partial matching |
| `short_answer` | **manual only** | server never auto-scores it; graded from the grading queue |

Validation: every question needs text (2–4,000 chars), integer marks (1–100),
2–8 uniquely-identified options for objective types, a correct answer that
actually exists for auto-graded types, and ≥ 1 accepted answer for
`fill_blank`. Question reordering is supported on drafts.

**Answer keys never reach students.** `studentQuizDetail` returns questions
only while an attempt is actually running (and only metadata before the first
attempt), strips `correctOptionIds`/`acceptedAnswers`/`explanation` unless the
result has been released *and* `reviewAllowed` is set, and students have no
query path to the question bank at all (it requires `quiz.read`).

---

## 5. Attempt lifecycle and submission security

All rules are enforced on the server from the database clock:

1. Quiz must be `published` and the current time inside `[startsAt, endsAt]`.
2. The student must have an **active enrollment** for exactly this school,
   class, section and academic year (resolved from the verified portal link —
   a client-supplied student id is never accepted).
3. Attempt limit: `attempts.length >= maxAttempts` → `CONFLICT`. **Expired
   attempts still consume their slot**, so waiting out the clock cannot grant
   unlimited retries.
4. Starting is idempotent: a duplicate start resumes the existing live attempt
   (verified with 4 concurrent starts → exactly 1 attempt row).
5. Per-attempt deadline: `expiresAt = min(now + duration, endsAt + grace)`.
   Saves/submissions after `expiresAt` are rejected and the attempt is marked
   `expired` (lazily, on the next server operation).
6. Saved answers are upserted per question with server-side validation of the
   answer shape and option ids. Submitted/expired attempts reject all answer
   writes (`CONFLICT`).
7. Submission is idempotent: repeated submits return the original outcome with
   `duplicate: true` and never re-grade.
8. The server stores the authoritative `submittedAt`.

**No scheduler exists in this deployment.** There is no background auto-submit
at the deadline: expiry is enforced on subsequent server operations, and the
student-facing countdown is explicitly display-only (a "Time is up" state
disables inputs; the server still decides whether a late submission is
accepted). See limitations.

---

## 6. Grading and result release

- On submission the server evaluates every objective question from the
  immutable snapshot and stores `autoScore`. Manual questions are stored as
  `manualGrades[]` with `awarded: null` and `gradingStatus: "pending"`.
- **Pending is not zero:** `totalAwarded` stays unset while any manual grade is
  missing; students see "grading" and reports show `pendingGrading`. A final
  total appears only when grading is complete.
- `gradeAttempt` (permission `quiz.grade` + teaching scope) accepts only
  manual-type questions and integer marks within `0..max`; objective attempts
  are rejected. Every save writes an audit event.
- Release policies:
  - `immediate` — a result becomes visible as soon as `gradingStatus` is
    `complete`.
  - `after_review` — visible only after `releaseResults`, which refuses while
    any submission is still pending (`CONFLICT`), then stamps
    `resultsPublishedAt` and audits `quiz.results.release`.
- The released student view includes marks, percentage, correct/wrong counts,
  pending count, teacher feedback, and per-question review (own answer,
  awarded marks, correct answers and explanations **only** when
  `reviewAllowed`).
- Parents receive released outcomes only, only for a verified guardian link,
  only with title/subject/date/marks/feedback — no answers, no keys, no
  drafts, no other student's data, no class comparisons.

---

## 7. Reports and CSV export

`quizReport` returns **explicit denominators**:

- `eligible` — active enrollments for the quiz's section/year whose enrollment
  date is within the window.
- `started` — distinct students with at least one non-expired attempt.
- `submitted`, `graded`, `pendingGrading`, `inProgress`, `expired`.
- `missing = eligible − started`.

A missing attempt is reported as `not_started` and is **never scored as
zero** — the report has no policy that treats it that way. Score statistics
(average/highest/lowest) are computed only over fully graded submissions and
state `scoredCount`. Question-level stats use *answered* as the denominator
for objective correct-rates and report manual averages separately.

CSV export (`quizReportCsv`) requires `quiz.report` + teaching scope, is
row-limited (2,000 students) and escapes every cell with a
spreadsheet-formula-injection guard (`=`, `+`, `-`, `@`, tab, CR prefixed with
`'`). The export writes an audit event with the row count.

---

## 8. Routes, workspace UI and navigation

| Route | Page | Workspace |
| --- | --- | --- |
| `/app/faculty/quizzes` | Dashboard (KPIs, list, create form) | Faculty |
| `/app/faculty/quizzes/:id` | Detail: question editor, schedule/rules, publish/close/cancel, submissions | Faculty |
| `/app/faculty/quizzes/:id/grade` | Grading queue + manual grading form | Faculty |
| `/app/faculty/quizzes/:id/report` | Participation, item analysis, outcomes, CSV | Faculty |
| `/app/faculty/question-bank` | Bank list/search/create/edit/archive | Faculty |
| `/app/student/quizzes` | Quiz list with status, attempts, results | Student |
| `/app/student/quizzes/:id` | Start screen, attempt runner (one question at a time, navigation dots, answered indicators, countdown, autosave, confirm-to-submit), released result review | Student |
| `/app/parent/children/:studentId/quizzes` | Read-only released results | Parent |

Navigation: `PORTAL_NAV` in `AppShell.tsx` gained "Quizzes" + "Question Bank"
(faculty) and "Quizzes" (student); the parent child tabs gained "Quizzes". All
pages use the existing design system (`#FFFCF4` background, `#FF6115` accent,
existing panels/tables/status pills, no new dependencies, no images).
Loading, empty, error, validation, autosave and confirmation states are
implemented. Quiz pages render in the school timezone.

---

## 9. Audit events

`quiz.create`, `quiz.update`, `quiz.questions.set`, `quiz.publish`,
`quiz.close`, `quiz.cancel`, `quiz.grade`, `quiz.results.release`,
`quiz.bank.create`, `quiz.bank.update`, `quiz.bank.archive`,
`quiz.bank.restore`, `quiz.export`, `quiz.attempt.start`,
`quiz.attempt.submit`. Per-answer autosaves are deliberately **not** audited
(one event per keystroke-batch would drown the log); starts and submissions
are.

---

## 10. Tests and verification

`tests/quizzes.test.ts` — 17 tests:

1. Draft creation, server-side timezone conversion (UTC vs `Asia/Kolkata`),
   totals from the question sum, eligible count, teacher answer-key view,
   publication.
2. Invalid questions rejected (multi-correct single choice, unknown correct
   option, blank fill-in) and empty publication refused.
3. Authoring scope: class teacher allowed; section without assignment
   `FORBIDDEN`; teacher with no assignments `FORBIDDEN`; cross-scope
   references rejected.
4. Published freeze: questions and schedule immutable, metadata editable.
5. Bank edit cannot change a published snapshot; staff-only bank access.
6. Attempt happy path: metadata-only before start, idempotent duplicate start,
   key stripping while running, answer persistence, forged option rejected,
   idempotent submit, submitted answers frozen, `autoScore` correct, manual
   pending ≠ zero.
7. Eligibility/window/limits/deadlines: not-open-yet, wrong section,
   attempt-limit after submit, expired attempt still consuming its slot,
   expiry persisted on the next start, closed quiz refusal.
8. Concurrent starts (4 raced) collapse to exactly one attempt.
9. Server-side grading: all-or-nothing multiple choice, fill-blank
   normalization, out-of-range and objective grading rejections, full grade =
   11, grading audit written.
10. Cross-student attempt access (`NOT_FOUND`), students lack
    grade/report/faculty permissions (`FORBIDDEN`).
11. Release policy: blocked while pending, released view with counts/feedback/
    keys only after release, release audit.
12. Immediate mode auto-release; `reviewAllowed=false` hides keys.
13. Parent: released-only visibility, key-free payload, other child
    `FORBIDDEN`, anonymous `UNAUTHENTICATED`.
14. Anonymous + cross-tenant rejection across queries/mutations.
15. Teacher list/detail/report scope isolation, auditor read-only scope, honest
    empty scope.
16. Report denominators (eligible/started/graded/missing), scores,
    question-level rates, `not_started` row never scored, CSV row count +
    export audit.

Commands run for this feature (actual results):

| Command | Exit | Result |
| --- | --- | --- |
| `bunx vitest run tests/quizzes.test.ts` | 0 | 17/17 passed |
| `bun run test` | 0 | **182/182 passed** (10 files; 165 pre-existing + 17 new) |
| `bun tsc -b --noEmit` | 0 | clean |
| `bun convex dev --once` | 0 | schema validated + functions deployed |
| `bun run lint` | 1 | pre-existing failures only (see below) |

---

## 11. Known limitations

- **Browser QA not performed** (no browser/credentials in this environment):
  the seven quiz pages are typecheck- and test-verified only; a click-through
  remains outstanding.
- **No scheduler/background jobs**: there is no automatic submit-at-deadline,
  no automatic quiz closing at `endsAt` (window state is derived at read time
  and the server rejects late saves/submissions anyway), and no reminder
  notifications. Nothing here emails or messages anyone.
- **No proctoring or cheating prevention** of any kind is claimed.
- **No LLM or automated grading of free text**: short answers are manual only.
- **No timetable conflict checking**: quizzes schedule by explicit start/end
  times only; the published timetable is not consulted.
- **No Phase 9 integration**: quiz results never appear in exams, grade scales
  or report cards.
- **Subscription entitlement**: authoring (create/edit/questions/bank) is
  gated by the existing `examinations` entitlement, so a tenant without that
  entitlement cannot author quizzes; student attempts on already-published
  quizzes are intentionally not gated, so students are never stranded
  mid-assessment.
- Pre-existing lint errors in untouched files remain open (tracked in
  `PHASE12.md` §12); the quiz files add none.
