# Phase 5 — Admissions, Student Registration and Student Lifecycle Management

Phase 5 adds the school-scoped admissions workspace and the student lifecycle
foundation on top of the Phase 2 identity/tenancy/RBAC/audit model and the
Phase 4 academic structure. Phase 1–4 routes, tables and behaviour are
preserved; nothing here touches the public landing page, the platform control
plane, or the authentication system.

> Everything below reflects code that is deployed to the development Convex
> deployment and verified by the commands listed in **Verification**.

---

## 1. Routes

All new routes live inside the existing authenticated `/app/school` layout and
carry the workspace query (`?org=…&school=…`) through the existing `href()`
helper. Phase 1–4 routes are unchanged.

| Route | Purpose |
| --- | --- |
| `/app/school/admissions` | Admissions dashboard (metrics, review queue, activity) |
| `/app/school/admissions/enquiries` | Enquiry directory with search/filter/sort/pagination |
| `/app/school/admissions/enquiries/:enquiryId` | Enquiry detail, status workflow, notes, conversion |
| `/app/school/admissions/applications` | Application directory |
| `/app/school/admissions/applications/:applicationId` | Review page, document checklist, decisions |
| `/app/school/admissions/settings` | Identifier configuration and document requirements |
| `/app/school/students` | Student directory (search/filter/sort/pagination) |
| `/app/school/students/new` | Student registration (optionally converting an application) |
| `/app/school/students/:studentId` | Student profile with tabs |
| `/app/school/students/:studentId/edit` | Edit permitted fields |
| `/app/school/students/import` | Bulk CSV import (template, preview, commit, report) |
| `/app/school/students/export` | Permission-controlled CSV export |
| `/app/school/enrollments` | Enrollment ledger and placement actions |

Sidebar entries (Admissions, Students, Enrollments) are permission-filtered;
the server re-checks every permission on every call.

## 2. Authorization model

Every Phase 5 API goes through `schoolContext` (`src/convex/lib/school.ts`),
the same pipeline Phase 4 uses: signed-in user → active account → **active
membership covering the exact organization + school** → permission grant from
that membership's roles → resource ownership check (every enquiry, application,
student, guardian, enrollment, import job and export is resolved through the
authorized school; a forged id from another tenant fails with `FORBIDDEN` or
`NOT_FOUND`). Platform memberships never satisfy a tenant scope.

### New permission keys (`src/convex/rbac.ts`)

- `admissions.read`, `admissions.create`, `admissions.update`,
  `admissions.review`, `admissions.approve`, `admissions.reject`
- `student.read`, `student.create`, `student.update`, `student.archive`,
  `student.import`, `student.export`
- `enrollment.read`, `enrollment.create`, `enrollment.update`

Granted centrally, not hardcoded per screen:

- **School Owner / School Admin** — all fifteen.
- **Principal** — admissions read/review/approve/reject, student read/update,
  enrollment read/create/update.
- **Academic Coordinator** — admissions read, student read/update,
  enrollment read/create/update.
- **Admissions Officer** — admissions read/create/update/review, student
  read/create, enrollment read.
- **Auditor** — read-only across admissions/students/enrollments.
- Teacher-facing roles and `parent`/`student` receive none of the write keys.

## 3. Admissions workflow

### Enquiry statuses and transitions

`new → contacted | follow_up | closed`; `contacted → follow_up |
application_started | closed`; `follow_up → contacted | application_started |
closed`; `application_started → converted | closed`; `converted` and `closed`
are terminal. Transitions are validated server-side in `setEnquiryStatus`
against `ENQUIRY_TRANSITIONS` (`src/convex/lib/students.ts`); an invalid edge
returns a `VALIDATION` error naming the allowed targets.

Enquiry fields: reference (`ENQ-NNNNNN`, unique per school), prospective
student name, desired academic year and class, guardian name/phone/email,
preferred contact method (`phone|email|whatsapp|sms`), source
(`website|phone|referral|walk_in|event|social|other`), notes, assigned staff
member, next-contact date, status, timestamps. Sources, contact methods and
staff assignment are configurable per record — nothing assumes one school's
process.

### Application statuses and transitions

```
draft              → submitted | withdrawn
submitted          → under_review | documents_required | withdrawn
under_review       → documents_required | approved | waitlisted | rejected | withdrawn
documents_required → under_review | rejected | withdrawn
approved           → converted | withdrawn
waitlisted         → under_review | approved | rejected | withdrawn
rejected           → (terminal)
withdrawn          → (terminal)
converted          → (terminal)
```

Enforced in `transitionApplication`:

- Only the listed edges are accepted; anything else is rejected server-side.
- `admissions.review` is required to start review; `admissions.approve` and
  `admissions.reject` gate the corresponding decisions.
- Rejecting or withdrawing requires a recorded reason (≥ 3 characters).
- `converted` is written only by the registration flow, never by a direct
  status change, and a rejected/withdrawn/already-converted application cannot
  be converted again.

### Conversion idempotency

`convertEnquiry` runs in one transaction: it re-reads the enquiry, refuses
`converted`/`closed`, creates **one** application, stores
`enquiry.convertedApplicationId`, and appends an `admissionEvents` row. A
second call returns the existing application instead of creating a duplicate,
and no second enquiry is ever created from a conversion. Registration from an
approved application sets `application.convertedStudentId` and
`students.applicationId`; a second registration against the same application
fails with `CONFLICT`.

Every status change appends to `admissionEvents` (append-only), which powers
the review history and the dashboard activity feed.

## 4. Data model (`src/convex/schema.ts`)

New tables, all carrying explicit `organizationId` + `schoolId` ownership and
`createdAt`/`updatedAt`, with indexes on school, status, reference, year and
foreign keys:

- `admissionEnquiries` — as above, plus `convertedApplicationId`,
  `convertedStudentId`.
- `admissionApplications` — reference (`APP-NNNNNN`), optional `enquiryId`,
  prospective student/guardian details, year/class, `submittedAt`, status,
  `reviewerMembershipId`, `reviewNotes`, `decisionAt`, `decisionReason`,
  `convertedStudentId`.
- `admissionEvents` — append-only history (enquiry/application id, type,
  from/to status, note, actor).
- `documentRequirements` — school-configured checklist items (name,
  description, required flag, display order, active/archived).
- `applicationDocuments` — one row per requirement per application with status
  `pending|received|verified|waived` (metadata only; see §8).
- `admissionsSettings` — one row per school: `prefix`, `studentIdPrefix`,
  `includeAcademicYear`, `sequenceLength`, `separator`,
  `resetPolicy` (`never|academic_year`), optional `minimumAgeYears`,
  `requireGuardian`.
- `students` — stable record (never duplicated per year): identifiers,
  legal/preferred names, optional DOB/gender/language/contact/address,
  emergency contact, `status` (`active|inactive|graduated|transferred|
  archived`), optional `applicationId`, `clientRequestId` idempotency key,
  `archivedAt`/`archivedReason`. Unique indexes:
  `by_school_admission_number`, `by_school_student_number`.
- `studentGuardians` — many per student (any family structure): name,
  relationship, phone, optional email/address, independent
  `isPrimary`/`isEmergency`/`isAuthorizedPickup` flags.
- `enrollments` — student × academic year × class × section with
  `enrollmentDate`, `status` (`active|completed|withdrawn|transferred`),
  `enrollmentType` (`new|promotion|transfer|repeating|other`),
  `previousEnrollmentId` for a future promotion workflow, indexes
  `by_student`, `by_section`, `by_school_year`, `by_student_year`.
- `idSequences` — concurrency-safe counters keyed by
  `(schoolId, key)` (see §6).
- `importJobs` / `importRows` — import audit trail with per-row status
  (`ready|error|created|skipped`), message, and the parsed payload re-validated
  at commit time.

Migrations are declarative (Convex schema push); no Phase 1–4 table was
modified beyond additive optional fields, and no existing data is deleted.

## 5. Backend API surface

### `src/convex/admissions.ts`

`dashboard`, `enquiries`, `enquiry`, `createEnquiry`, `updateEnquiry`,
`setEnquiryStatus`, `addEnquiryNote`, `convertEnquiry`, `applications`,
`application`, `createApplication`, `updateApplication`,
`transitionApplication`, `setApplicationDocument`, `admissionsConfiguration`,
`updateAdmissionsSettings`, `createDocumentRequirement`,
`updateDocumentRequirement`, `setDocumentRequirementStatus`.

### `src/convex/students.ts`

`students`, `student`, `studentOptions`, `registerStudent`, `updateStudent`,
`setStudentStatus`, `studentExport`, `recordExport`, `validateImport`,
`commitImport`, `importHistory`, `studentStatuses`.

### `src/convex/enrollments.ts`

`enrollments`, `enrollmentOptions`, `createEnrollment`, `updateEnrollment`,
`setEnrollmentStatus`.

## 6. Registration, validation and identifiers

Registration (`registerStudent`) validates on the server (the form repeats the
same rules for feedback):

- Names accept any script and reject digits/markup; no restrictive character
  whitelist. Phones are normalized to a consistent international form, emails
  are lower-cased and format-checked; both are optional where the school does
  not need them.
- Date of birth must be a plausible past date and satisfy the school's
  configured minimum age.
- At least one guardian is required when `requireGuardian` is set; guardian
  relationships are free text (no assumed family structure).
- `clientRequestId` makes retries idempotent: resubmitting the same form
  returns the already-created student instead of a duplicate.
- `enrollment` (optional, at registration time) requires `enrollment.create`
  and must use the year/class approved on the linked application.

### Admission numbers and student IDs

Three distinct identifiers exist: the Convex document id (stable forever), the
**admission number** (`prefix[/year]/sequence`, e.g. `RPS/2026/0001`) and the
**student number** (`studentIdPrefix` + same scheme). Format is per-school
configuration (prefixes, separator, sequence length 1–8, optional academic-year
component, reset policy `never|academic_year`); the example format is not
mandatory.

Allocation is never computed in the browser or by counting rows:

- `idSequences` holds one counter per `(school, key)`; the counter update and
  the student insert happen in the same Convex transaction, and Convex's
  optimistic-concurrency control serializes conflicting transactions, so two
  simultaneous registrations cannot receive the same number. A uniqueness
  collision additionally retries up to five times with the next value.
- Database unique indexes (`by_school_admission_number`,
  `by_school_student_number`) are the final backstop.
- Numbers are never reused after archival; the year component comes from the
  placement year when enrolling, otherwise the converted application's year,
  otherwise the calendar year.
- Every assignment is audited (`student.admission_number.assigned`).

## 7. Enrollment and capacity

`createEnrollment`/`updateEnrollment` validate that the student belongs to the
school, the academic year belongs to the school, the class belongs to that year
and school, the section belongs to the class and is active, and the user holds
`enrollment.create`. A student cannot hold two active enrollments in the same
year (`by_student_year` + explicit check).

Capacity is enforced inside the enrollment transaction: the active-occupancy
count for the section is computed against the same database state the insert
modifies, and conflicting writes are serialized by Convex's transaction
conflict handling — two simultaneous enrollments into the last free seat
cannot both succeed. A full section returns a clear field error
("`<section>` is full (N places). Choose another section.") and the UI offers
the remaining choices (full sections are shown disabled with occupancy
counts).

Historical rows are preserved: changing class in a later year creates a new
enrollment instead of mutating the old one, and `previousEnrollmentId` links
the chain. Bulk promotion/transfer is deliberately not implemented in this
phase.

## 8. Document checklist (metadata only — no file storage)

Schools configure requirements (`documentRequirements`) such as birth
certificate, previous school records, transfer certificate, address proof or
any school-defined item; requirements are per-school, not hardcoded, and none
is assumed mandatory. Each application gets one `applicationDocuments` row per
requirement with `pending → received → verified | waived` status and an audit
trail (`admissions.document.updated`).

**Honest limitation:** Phase 5 stores document *metadata and status only*. No
file contents are uploaded, stored or served — there is no secure file storage
integration in the existing project to reuse, and pretending otherwise would
expose student documents. The integration that must be added before real
uploads: a private object-storage bucket (no public ACLs, no permanent
public URLs); a server-side upload endpoint that authenticates, checks
`admissions.update`, enforces a size limit and validates the *content* type
(magic-byte sniffing — never the browser-supplied MIME alone), writes a
non-guessable storage key under the school scope, and runs a malware-scanning
hook before a row is marked `received`; downloads only through a server-side
authorization check issuing short-lived signed URLs; and an audit event for
every sensitive document access.

## 9. Bulk import (CSV)

`/app/school/students/import`, backed by `validateImport` + `commitImport`:

1. Download a documented CSV template (15 columns: names, DOB, gender,
   language, guardian fields, address, optional admission number).
2. Upload a `.csv` file — CSV only in this environment (no Excel parser is
   installed); the UI says so and asks for Excel sheets to be exported as CSV.
3. Preview rows with per-row status and messages.
4. Validation covers: required columns, name/date/phone/email rules, duplicate
   rows inside the file, conflicts with existing students (admission number or
   name+DOB), identifier conflicts, and — in enroll mode — year/class/section
   ownership and section capacity.
5. Modes: `validate_only`, `create_students`, `create_and_enroll` (the last
   requires `enrollment.create` plus a year/class/section).
6. Commit re-validates every stored row inside one transaction per job; rows
   are processed from the stored `importRows` payload, so nothing in the file
   can grant roles, change tenant scope or bypass registration validation.
7. The job and its rows (`importJobs`, `importRows`) are the downloadable
   result report and are kept as history (`importHistory`). Job ids make
   retries safe: already-created rows are skipped rather than duplicated.
8. Batch limit: **100 rows per job** (`MAX_IMPORT_ROWS`) — there is no
   background-job infrastructure in this architecture, and the limit and the
   reason are stated in the interface.

Uploaded file contents are not persisted server-side beyond the parsed, validated rows.

## 10. Student export

`studentExport` requires `student.export`, re-validates the school scope
server-side, and filters by academic year, class, section and status. Defaults
are deliberately minimal: guardian name/phone/email columns are **omitted
entirely** unless the caller explicitly ticks "Include primary guardian", so a
casual export never leaks family contact data. Additional safeguards:

- Hard cap of 2,000 rows with an explicit `truncated` flag in the UI.
- CSV cells are sanitized against spreadsheet formula injection
  (`src/lib/csv.ts` prefixes/neutralizes leading `=`, `+`, `-`, `@`, tab and
  CR), so opening the file in Excel cannot execute cell contents.
- Every export writes an audit event (`student.exported`) with the filter
  metadata, not the data itself.
- Exports are produced on demand through the authenticated API; there is no
  public or shareable export URL.

## 11. Audit, privacy and security

Audited events (via the existing redacting `writeAudit`): enquiry
created/updated/status_changed/note_added/converted, application
created/updated/status_changed/converted, document requirement and document
status changes, admission settings updates, `student.registered`,
`student.updated`, `student.status_changed`, `student.archived`,
`student.restored`, `student.admission_number.assigned`,
`enrollment.created/updated/status_changed`, `student.import.validated`,
`student.import.completed`, `student.exported`.

- No passwords, tokens or full guardian payloads are logged; audit metadata is
  redacted and length-capped by the Phase 2 service.
- Student and guardian data stay out of URLs (ids only), analytics and logs;
  internal `reviewNotes` are returned only to users with `admissions.read` in
  that school and are never exposed to parents or the public site.
- There are no public admissions endpoints; a future public enquiry form would
  need server-side validation, spam protection and rate limiting first.
- Parent/student portal access is explicitly out of scope for Phase 5.

## 12. Verification (commands actually executed)

```bash
bun tsc -b --noEmit                                  # clean (exit 0)
bunx vitest run                                      # 65/65: phase5 (21),
                                                     #   school-admin (16),
                                                     #   security (28)
node qa-phase2.mjs                                   # 25/25 browser checks (Phases 1–2)
QA_PLATFORM_EMAIL=… QA_PLATFORM_PASSWORD=… \
  node qa-platform.mjs                               # 19/19 browser checks (Phase 3)
node qa-school.mjs                                   # 23/23 browser checks (Phase 4)
node qa-admissions.mjs                               # 28/28 browser checks (Phase 5)
```

`tests/phase5.test.ts` covers enquiry creation/update and reference
uniqueness, invalid and valid application transitions, authorized
approve/reject, duplicate-conversion prevention, school scoping and
cross-tenant denial, registration validation (names, dates, minimum age,
guardians), idempotent resubmission, admission-number uniqueness and
concurrent allocation, enrollment validation, duplicate-active-enrollment
prevention, section capacity (including concurrent attempts), historical
enrollment preservation, import validation with row-level errors, duplicate
detection, CSV formula-injection protection, export permission/scope checks
and cross-tenant export denial.

The Phase 3 browser suite requires a platform Super Admin; the dev deployment
account `qa.platform@vidhyanth.test` was (re)created for regression runs with
the documented `bootstrap:createPlatformAdmin` operator action — rotate or
remove it after use. Credentials are never committed.

## 13. Known limitations / remaining work

- **No document file storage** (§8): the checklist is metadata and status only.
- **CSV only for import** — no Excel (.xlsx) parser is installed; export the
  sheet as CSV. Add a maintained XLSX parser if Excel-native import is needed.
- **No background jobs**: imports are capped at 100 rows per transactional
  batch; larger files are split by the operator.
- **No bulk promotion/transfer workflow** — the data model
  (`previousEnrollmentId`, historical rows) is prepared for a dedicated
  Phase 6+ feature.
- **No parent/student portal**, attendance, fees, examinations or timetable
  integration; the student profile shows explicit "not enabled yet" empty
  states instead of fabricated data.
- Audit storage retains the Phase 2 caveat: append-only by convention, not
  cryptographically tamper-evident.
- Enquiry/application workflows use fixed per-school status vocabularies;
  fully user-defined pipelines are future work.
