# Phase 8 — School Finance & Fee Collection

> **Status:** Implemented and tested against the repository's current Phase 1–5
> foundation (identity, tenancy/RBAC, school administration and academics,
> admissions/students/enrollments).
>
> Phase 6 (attendance) and Phase 7 (library/transport) are **not** implemented in
> this repository, so finance integrates only with the entities that actually
> exist: organizations, schools, branches, academic years, terms, classes,
> sections, students and enrollments.

Phase 8 adds school fee billing to Vidhyanth. It is **separate from Vidhyanth's
own SaaS subscription billing** and does not touch platform-level billing.

---

## 1. Routes

All routes live under the existing school workspace (`/app/school/...`) and are
rendered by `src/main.tsx` inside the `RequireAuth` + workspace shell.

| Route | Screen |
| --- | --- |
| `/app/school/finance` | Finance dashboard (`src/pages/app/school/Finance.tsx`) |
| `/app/school/finance/fee-structures` | Fee components + fee structures + invoice generation (`finance/FeeStructures.tsx`) |
| `/app/school/finance/invoices` | Invoice register, detail sheet, issue/cancel, payment entry (`finance/Invoices.tsx`) |
| `/app/school/finance/payments` | Payments and receipt numbers (`finance/Payments.tsx`) |
| `/app/school/finance/concessions` | Concession requests and approvals (`finance/Concessions.tsx`) |
| `/app/school/finance/refunds` | Refund requests and approvals (`finance/Refunds.tsx`) |
| `/app/school/finance/reports` | Collection, receivables, component/class reports, CSV export (`finance/Reports.tsx`) |
| `/app/school/finance/settings` | Currency, invoice/receipt prefixes, late-fee policy (`finance/Settings.tsx`) |

Sidebar navigation is declared in `src/pages/app/AppShell.tsx` and every entry is
gated on `finance.read`. Hiding a link is never the authorization boundary: every
query and mutation re-checks the permission server-side.

There is no `/app/school/finance/invoices/:id` page; invoice detail is a rows
selection inside the invoice register that calls `finance.invoiceDetail`, which
keeps the register and detail in a single authorized query surface.

---

## 2. Backend module

All finance functions live in `src/convex/finance.ts`:

| Function | Kind | Permission |
| --- | --- | --- |
| `financeSettings` | query | `finance.read` |
| `updateFinanceSettings` | mutation | `finance.settings.manage` |
| `feeComponents` | query | `finance.read` |
| `createFeeComponent` / `updateFeeComponent` | mutation | `finance.fee_structure.manage` |
| `feeStructures` | query | `finance.read` |
| `createFeeStructure` / `updateFeeStructure` | mutation | `finance.fee_structure.manage` |
| `generateInvoices` | mutation | `finance.invoice.create` |
| `invoices` / `invoiceDetail` | query | `finance.read` |
| `issueInvoice` / `cancelInvoice` | mutation | `finance.invoice.issue` |
| `recordPayment` | mutation | `finance.payment.record` |
| `payments` | query | `finance.read` |
| `receiptDetail` | query | `finance.receipt.read` |
| `concessions` | query | `finance.read` |
| `createConcession` | mutation | `finance.concession.manage` |
| `decideConcession` | mutation | `finance.concession.approve` |
| `refunds` | query | `finance.read` |
| `requestRefund` | mutation | `finance.refund.request` |
| `decideRefund` | mutation | `finance.refund.approve` |
| `applyLateFees` | mutation | `finance.late_fee.apply` |
| `financeDashboard` | query | `finance.read` |
| `financeReports` | query | `finance.report` |
| `studentStatement` | query | `finance.read` |

Every handler calls `schoolContext(ctx, organizationId, schoolId, permission)`,
which resolves the authenticated user, the active membership and the permission
for that exact organization **and** school, then `assertTenantWritable` for
writes. Documents are always re-fetched and rejected with `NOT_FOUND` when their
`schoolId` does not match the caller's school, so an invoice/payment/refund id
from another tenant cannot be used.

---

## 3. Schema

New tables in `src/convex/schema.ts` (Phase 8 block):

| Table | Purpose | Key indexes |
| --- | --- | --- |
| `feeComponents` | Billable components (tuition, exam, transport, …) | `by_school`, `by_school_code` |
| `feeStructures` | Component amounts for a year/term/class scope, with a snapshot of component names/codes | `by_school`, `by_school_year`, `by_year_class` |
| `feeAssignments` | Records which structure a student has been billed under | `by_school`, `by_student_year`, `by_structure`, `by_school_student_structure` |
| `invoices` | Invoice header, line snapshots, concession snapshot, balances, status, numbering | `by_school`, `by_school_number`, `by_school_status`, `by_student`, `by_school_due`, `by_school_billing_key` |
| `payments` | Recorded payments against one invoice | `by_school`, `by_invoice`, `by_student` |
| `receipts` | Receipt issued for a recorded payment | `by_school`, `by_school_number`, `by_invoice`, `by_payment` |
| `concessions` | Requested/approved discounts and scholarships | `by_school`, `by_school_status`, `by_student` |
| `refundRequests` | Refund workflow against a payment | `by_school`, `by_school_status`, `by_payment` |
| `financeSettings` | Per-school currency, numbering prefixes, late-fee policy | `by_school` |

`invoices.appliedConcessions` is an optional immutable snapshot of the approved
concessions that were applied when the invoice was generated.

The repository is schema-driven (Convex); there are no SQL migrations. Pushing
the schema adds the new tables and indexes. Existing Phase 1–5 tables are
unchanged.

---

## 4. Money handling

- All amounts are **integer minor units** (paise/cents). No floating point
  arithmetic is used for balances.
- Inputs must be whole numbers; `amountMinor` rejects non-integers, zero
  (unless explicitly allowed), negatives and values above 10 crore minor units.
- Rounding: percentage concessions use `floor(gross × basisPoints / 10,000)`;
  the remainder always stays charged to the student.
- Balances are always derived server-side:
  `outstanding = totalMinor − paidMinor`, and `paidMinor` is recomputed from
  recorded payments after every payment (`settleInvoice`). The browser cannot
  submit a balance or status.
- `totalMinor = grossMinor − concessionMinor + lateFeeMinor`.

Invoice and receipt numbers use `allocateSequence` (the existing concurrency-safe
school sequence helper) and a uniqueness re-check against
`by_school_number`, producing `INV-000001` / `RCP-000001` style numbers. Numbers
are never derived by counting rows in the frontend.

---

## 5. Fee components and structures

- Components store name, code, description, category, frequency
  (`one_time | annual | termly | monthly`), optional default amount and an
  `active | inactive` status. Codes are unique per school.
- A structure stores an immutable snapshot of each component's name/code/amount,
  its academic year, optional term and optional class, an optional due date and
  `active | inactive` status.
- Validation rejects: an empty component list, more than 30 components, duplicate
  components, zero/negative amounts, structures referencing another school's
  year/class/term, and duplicate structure names in the same year+term+class
  scope.
- Editing a structure never rewrites invoices that already exist: invoices carry
  their own line snapshot. Issued terms are preserved, and corrections must be an
  explicit cancellation/refund/adjustment workflow.

---

## 6. Invoice generation and lifecycle

`generateInvoices` accepts a structure, an academic year and an optional
student/class/section scope:

1. Scope is resolved from **active enrollments** in that academic year
   (`enrollments.status === "active"`). A student without an active enrollment is
   rejected; a scope with no eligible enrollments is rejected rather than
   producing an empty success.
2. Batches larger than 500 invoices are refused.
3. `preview: true` returns the gross amount, due date and how many invoices would
   be created/skipped without writing anything.
4. Each candidate gets a deterministic `billingKey`
   (`student:structure:term|year:academicYear`). An existing invoice with the same
   key is skipped, so retries and concurrent duplicate submissions cannot double
   bill. The `by_school_billing_key` index backs this check.
5. Approved concessions for that student and academic year are applied once and
   snapshotted into the invoice. Fixed amounts are applied first-come; percentage
   concessions use basis points of the gross amount; the total discount is capped
   at the gross amount.
6. A `feeAssignments` row records the student/structure pairing.

Lifecycle:

```
draft ──issue──▶ issued ──payment──▶ partially_paid ──payment──▶ paid
   │                │
   └────cancel──────┴────cancel (only while paidMinor = 0)────▶ cancelled
```

- Draft → issued: allowed once; re-issuing an issued invoice is a `CONFLICT`.
- Cancelling is only allowed while no payment is recorded; a paid or part-paid
  invoice must be reversed/refunded first. Cancelling an already-cancelled invoice
  is idempotent.
- Cancelled invoices are excluded from all totals. Invoices are never deleted.
- "Overdue" is derived (not a stored transaction): a non-draft, non-paid,
  non-cancelled invoice whose `dueDate` has passed.

---

## 7. Payments and receipts

- Payment methods: `cash`, `bank_transfer`, `cheque`, `card`, `upi`, `other`.
- `recordPayment` requires an **issued or part-paid** invoice, a positive integer
  amount, a valid method and a payment date. Amounts above the outstanding balance
  are rejected — overpayments are not supported.
- Each payment updates `paidMinor`/`status` from all recorded payments inside the
  same transaction, so concurrent payments cannot corrupt the balance.
- A receipt is created for every recorded payment with a unique
  `RCP-000001`-style number. `receiptDetail` renders school, student, invoice
  reference, amount, method, reference, remaining balance and date.
- This is **manual payment recording**. A submitted form is not proof that a bank
  transfer/card/UPI payment settled; no gateway is integrated.

---

## 8. Concessions

- Modes: `fixed` (minor units) or `percent` (basis points, max 10,000 = 100%).
- Types: `merit`, `need_based`, `sibling`, `staff_child`, `other`.
- Workflow: `createConcession` (`pending`) → `decideConcession`
  (`approved` | `rejected`). A decided concession cannot be decided again.
- Approved concessions are applied at invoice **generation** and snapshotted;
  changing or approving a concession later never rewrites an issued invoice.
  Corrections go through refund/adjustment workflows.
- The dashboard reports approved fixed concessions as committed concessions;
  percentage concessions are realized on each invoice, not predicted.

---

## 9. Refunds and reversals

- A refund must reference a **recorded** payment and cannot exceed
  `payment.amountMinor − already approved refunds`.
- Identical pending requests (same payment, same amount) return the existing
  request instead of creating a duplicate (`duplicate: true`).
- `decideRefund` re-validates the refundable amount at approval time so
  concurrent approvals cannot exceed the payment.
- Refunds are recorded as a workflow state; they do **not** silently mutate the
  invoice's `paidMinor`, and receipts are never deleted. There is no automatic
  money movement: the school records the refund outside the system unless a
  gateway is integrated.
- There is no credit-note entity; invoice corrections use cancellation plus a new
  invoice, or a refund against the payment.

---

## 10. Late fees

- Configured per school in Finance Settings: `lateFeeEnabled`,
  `lateFeeGraceDays`, `lateFeeFlatMinor`.
- `applyLateFees(asOfMonth)` charges the flat fee to every issued/part-paid
  invoice whose due date is past the grace period.
- Each month (`YYYY-MM`) is recorded in `lateFeeMonths`, so retries and repeated
  runs are idempotent — the same month is never charged twice.
- Paid and cancelled invoices are skipped. Late fees are stored separately from
  principal charges (`lateFeeMinor` vs `grossMinor`).
- Percentage late fees are not implemented; only the flat policy exists.

---

## 11. Dashboard and reports

Dashboard (`financeDashboard`) is computed from persisted rows and returns an
explicit `empty` flag when the school has no invoices:

- Invoiced (sum of `totalMinor`, cancelled excluded)
- Collected (sum of invoice `paidMinor`)
- Outstanding = invoiced − collected
- Overdue amount and count (derived from due date)
- Partially paid count, unpaid (`issued`) count, cancelled count
- Approved fixed concessions, pending concessions, pending refunds, approved refund amount
- Recent payments (latest 8, with invoice numbers)

Reports (`financeReports`):

- Totals: invoiced, collected, refunded — **cancelled invoices excluded, refunds
  reported separately and never silently netted against collections**.
- Collection by payment method, by class (from the invoice class snapshot), by fee
  component (payment amounts attributed proportionally across invoice lines; the
  last line absorbs rounding).
- Daily collection for the selected window (defaults to the last 30 days).
- Outstanding receivables (max 200 rows, earliest due first) with days overdue and
  late fees.
- Student statement (`studentStatement`): invoices, payments and concessions for
  one student inside the school.

CSV export on the reports page exports the receivables table already authorized by
`finance.report`, capped at 500 rows, using `csvCell`/`toCsv`, which prefix
`=`, `+`, `-`, `@`, tab and carriage returns with an apostrophe to prevent
spreadsheet formula injection and quote cells containing separators.

---

## 12. Permissions

Added to the central RBAC registry (`src/convex/rbac.ts`) and granted to
`school_owner` and `school_admin`; `principal` has `finance.read` +
`finance.report` only:

```
finance.read                    finance.receipt.read
finance.fee_structure.manage    finance.concession.manage
finance.invoice.create          finance.concession.approve
finance.invoice.issue           finance.refund.request
finance.payment.record          finance.refund.approve
finance.late_fee.apply          finance.report
finance.settings.manage
```

Sensitive actions are additionally separated so a school can grant booking without
granting approval: refund requests vs approvals, concession requests vs approvals.
There is no separate `finance.export` permission; exports reuse `finance.report`,
which already gates the data being exported. Tenant isolation is enforced by
`schoolContext` and by re-reading every document through the caller's school.

---

## 13. Audit events

Recorded through the existing `auditSchool` service (actor, school, action,
resource, timestamp, safe metadata):

```
finance.fee_component.created / updated
finance.fee_structure.created / updated
finance.invoice.generated / issued / cancelled
finance.invoice.late_fee_applied
finance.late_fee.batch
finance.payment.recorded
finance.concession.requested / approved / rejected
finance.refund.requested / approved / rejected
```

No card numbers, PINs or banking credentials exist in this module, so none can be
logged. Audit metadata contains identifiers, amounts and reasons only.

---

## 14. Tests

Commands run in this repository:

```bash
bun tsc -b --noEmit          # exit 0, no diagnostics
bun convex dev --once        # Convex functions ready (schema pushed)
npx vitest run               # 4 files, 95 tests, all passing
```

`npx vitest run` result at the time of writing:

```
tests/phase8.test.ts        30 passed
tests/phase5.test.ts        21 passed
tests/school-admin.test.ts  16 passed
tests/security.test.ts      28 passed
Tests  95 passed (95)
```

`tests/phase8.test.ts` covers:

- Component creation, unique codes, invalid amounts, archiving.
- Structure totals, empty/zero/duplicate component lists, duplicate names,
  cross-school year/class references.
- Preview vs. real generation, one invoice per active enrollment, unique numbers,
  duplicate-generation protection, unenrolled students, empty scopes.
- Issued-term preservation after a structure edit.
- Approved/pending concessions, fixed + percentage math and capping.
- Draft → issued → cancelled lifecycle, idempotent cancel, blocking cancel after
  payment or on paid invoices.
- Full and partial payments, exact outstanding balances, receipt creation and
  detail, overpayment/invalid amount/invalid method/draft-invoice rejection,
  post-settlement payment rejection.
- Refund limits, duplicate-pending idempotency, approval-once rule, refunds not
  rewriting invoice balances, cross-tenant refund rejection.
- Concession percentage cap and single-decision rule.
- Late fee disabled rejection, flat fee application, per-month idempotency,
  paid-invoice skipping.
- Dashboard empty state and real figures, report totals, class/method breakdowns,
  receivables, student statement.
- CSV formula-injection neutralization.
- Unauthenticated rejection, principal read-only enforcement, cross-school
  invoice/receipt/organization isolation, persisted audit events.

Browser QA scripts (`qa-phase2.mjs`, `qa-platform.mjs`, `qa-school.mjs`,
`qa-admissions.mjs`) require a running browser session plus QA credentials and
were not executed in this environment; they are unchanged by Phase 8.

---

## 15. Known limitations

- **No payment gateway.** Payments are recorded manually by authorized staff.
  Nothing in the UI claims an online payment succeeded.
- **No refund money movement.** Refund approval is a recorded decision; actual
  disbursement happens outside the system.
- **No credit notes / partial invoice adjustments.** Corrections use cancellation
  and re-issue, or a refund against a payment.
- **No double-entry ledger.** The module tracks invoices, payments, receipts,
  concessions and refund requests; it does not claim accounting-ledger compliance.
- **Late fees are flat-only** and applied by an explicit, idempotent batch action —
  there is no scheduler in the repository.
- **No tax/VAT configuration** on components.
- **No notifications.** No email/SMS provider is configured, so no reminders or
  receipts are sent; receipts are printable views only.
- **Exports are client-side** from an authorized query (500-row cap) rather than a
  server-generated signed file.
- **No parent/student portal**, no payroll, no platform billing changes.
- Fees are billed from fee structures; there is no per-student custom fee override
  beyond approved concessions.

## 16. Integrations still required

- A payment gateway (e.g. Razorpay/Stripe) with server-side order creation,
  signature verification, idempotent webhooks and reconciliation, to accept online
  payments and to record gateway refunds.
- An email/SMS provider for receipts and overdue reminders.
- Optionally, a scheduled job runner for automatic late-fee batches and overdue
  notices. None is configured in this repository.
