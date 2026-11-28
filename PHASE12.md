# PHASE 12 — SaaS Monetization, Subscription Billing & Entitlement Enforcement

Platform-level subscription billing for Vidhyanth's own customers. This is
**separate from school fee collection (`finance.ts`) and HR payroll (`hr.ts`)** —
different tables, permissions and UI, and the two are never mixed.

## Status at a glance

| Area | State |
| --- | --- |
| Subscription plans (configurable, versioned) | Implemented |
| Organization subscription lifecycle | Implemented (server-enforced transitions) |
| Entitlement service + module enforcement | Implemented (7 wired check points) |
| Usage limits (students / staff / branches) | Implemented, counted live |
| SaaS invoices (idempotent, immutable) | Implemented |
| Manual payments + provider-event abstraction | Implemented (no provider connected) |
| Trials, renewals, grace/dunning | Implemented **on demand only** — no scheduler exists |
| Platform billing dashboard | Implemented (`/app/platform/subscriptions`) |
| Organization billing portal | Implemented (`/app/billing`) |
| Tests | 16 new tests, full suite 165/165 green |
| Online payment provider | **Not connected** — manual workflow only |
| Automatic renewals / notifications | **Not claimed** — no scheduler, no email/SMS |
| Browser QA | **Not performed** — outstanding |

## 1. Plan and subscription model

**`plans`** — commercial catalogue rows, not code constants:

- `code` (normalized uppercase, unique, `by_code`), `name`, `description`,
  `status` `active | archived`.
- `billingInterval` `monthly | yearly`; `priceMinor` in **integer minor units**
  (0–100,000,000); `currency` three-letter uppercase ISO code; `trialDays` 0–90.
- `entitlements`: `maxActiveStudents?`, `maxActiveStaff?`, `maxBranches?`
  (each 1–1,000,000 or omitted for unlimited) plus feature flags `library`,
  `transport`, `examinations`, `hrPayroll`, `exports`, `advancedReports`.
- `version` is bumped on every commercial edit so subscribers keep the terms
  they agreed to; editing a plan never rewrites an issued invoice or an
  existing `planSnapshot`.

**`subscriptions`** — exactly one row per organization (`by_organization`):

- `status` `trial | active | paused | past_due | canceled | suspended | expired`.
- Lifecycle dates: `startDate`, `trialEndsAt`, `currentPeriodStart/End`,
  `renewalDate`, `cancelAtPeriodEnd`, `canceledAt`, `endsAt`, `graceUntil`.
- `planSnapshot` — frozen `planCode/planName/priceMinor/currency/
  billingInterval/trialDays/entitlements` copied at assignment/plan change.
- **Transitions** are constrained by an explicit `ALLOWED_TRANSITIONS` table
  checked by `assertTransition` on the server; invalid jumps (e.g.
  `canceled → paused`) return `VALIDATION`. Every transition appends a row to
  **`subscriptionEvents`** and an `auditLogs` entry.

Assignment happens through `billing.assignPlan` (platform only): creates or
updates the subscription, snapshots the plan, optionally starts the trial, and
issues the first invoice for paid non-trial plans.

## 2. Entitlement architecture

`src/convex/lib/subscription.ts` is the single entitlement service. RBAC still
decides *who* may act (`schoolContext` / `requirePermission` /
`requirePlatform`); entitlements decide whether the *organization's subscription*
permits the capability. Each gated operation performs **exactly one** entitlement
check after its existing permission check — no module re-implements subscription
logic, and no module reads `subscriptions` directly.

Documented policy (enforced in `resolveSubscription`):

1. **No subscription row (migration behaviour)** — the `legacy` policy: every
   feature enabled, no usage limits. Existing tenants are never locked out and
   no fake plan row is invented. Assigning a plan opts the tenant into
   enforcement.
2. **Trial** — full access until `trialEndsAt`; afterwards treated as expired
   until someone with `billing.manage` assigns a plan. A missing deadline means
   no expiry.
3. **Active** — full access.
4. **Past due** — access continues for the explicit grace window
   (`graceUntil`, else renewal date + `billing.grace_days`, default 7 days);
   when it lapses, gated writes are refused. An expired subscription is never
   treated as active indefinitely.
5. **Paused / suspended / expired** — gated writes refused immediately.
6. **Canceled** — access continues until `endsAt` when cancellation was
   scheduled; immediate cancellation sets `endsAt = now`.

Refusals block **writes and paid read capabilities (exports), not ordinary
reads**: a blocked tenant can still see its data and reach `/app/billing` to
fix the problem. Platform control-plane functions use `requirePlatform` and
never consult subscriptions, so a tenant billing issue can never lock platform
administrators out of the control plane. Errors surface as
`ConvexError { code: "SUBSCRIPTION" }` with an actionable message
("Your plan does not include … Change plans in Billing …").

## 3. Usage definitions

`usageOf(ctx, organizationId)` counts from authoritative records on every call —
there are **no cached counters that could drift**:

| Usage key | Definition |
| --- | --- |
| `students` | `students` rows in any school of the organization with `archivedAt === undefined` |
| `staff` | `staffEmployment` rows with `employmentStatus` ∈ `active`, `onboarding`, `on_leave` |
| `branches` | `branches` rows of the organization with `status === "active"` |

`requireUsageCapacity` evaluates `current + increment > limit` **inside the
caller's transaction**. Convex serializes conflicting transactions, so
concurrent creations cannot race past a hard limit (covered by a concurrent
test).

## 4. Wired enforcement points

| Module | Function | Check |
| --- | --- | --- |
| Library | `createLibraryBook` | feature `library` |
| Transport | `createTransportRoute` | feature `transport` |
| Examinations | `createExam` | feature `examinations` |
| HR | `createStaffEmployment` | feature `hrPayroll` + usage `staff` |
| Students | `registerStudent` | usage `students` |
| School admin | `createBranch` | usage `branches` |
| Students | `studentExport` | feature `exports` (paid read) |

Each check runs directly after the existing `schoolContext` +
`assertTenantWritable` authorization, so permission failures are still reported
before entitlement failures.

## 5. Billing and invoice lifecycle

`subscriptionInvoices` is **never** joined with the school-fee `invoices` table.

- **Idempotency**: `idempotencyKey = subscriptionId:periodStart:periodEnd`
  (unique, `by_idempotency`). Re-issuing the same period returns the existing
  row (`created: false`) — duplicates are impossible.
- **Numbering**: concurrency-safe sequence in `platformSettings`
  (`billing.invoice_counter`).
- **Snapshot**: `planCode/planName/billingInterval/currency` and the line item
  amount are copied from the subscription's `planSnapshot`; changing the plan
  afterwards never mutates an issued invoice.
- **Money**: integer minor units throughout. `taxRateBp` is read from the
  `billing.tax_rate_bp` platform setting (**absent ⇒ no tax is applied**; no
  tax rate is assumed); `taxMinor = round(subtotal × bp / 10000)`,
  `totalMinor = subtotalMinor + taxMinor`.
- **Status**: `draft → issued → paid`, plus `void`. Due date is
  `periodStart + dueInDays` (default 14). Partial payments keep the invoice
  `issued`; the payment that covers the total flips it to `paid`.
- **Corrections**: an invoice with `paidMinor > 0` can never be voided; the
  supported path is void (with reason, audited) + reissue. Issued terms are
  otherwise immutable.
- **Export**: bounded CSV (`exportInvoices`, ≤500 rows) for platform billing
  only.

`subscriptionPayments` rows are written by `recordPayment` with
`method: "manual"`, `provider: "manual"`, `status: "succeeded"`; amounts must be
positive whole minor units; an optional `externalEventId` makes recording
idempotent per invoice (replays return `duplicate: true`, nothing double-posts).
Settling an invoice in full automatically restores a `past_due`/`suspended`
subscription to `active` (transition validated + event + audit).

## 6. Payment-provider integration status

**No payment provider is configured.** Repository inspection found no
Razorpay/Stripe/PayU/Cashfree integration, no webhook route, no signature
documentation and no payment secrets — only an unused `@vly-ai/integrations`
SDK. Therefore:

- The product ships a clearly marked **manual-payment workflow** (operator
  records a verified bank transfer etc.). The UI says so on both the platform
  and tenant pages and never claims online payment capability.
- `billing.recordPaymentEvent` is the **provider abstraction** a future
  webhook will call: events are keyed `(provider, externalEventId)` via the
  `by_provider_event` index, so duplicate and out-of-order deliveries are
  acknowledged with the original outcome (`duplicate: true`) and never
  reprocessed. `signatureValidated: false` is stored as a `failed` event with
  its error and can never become a payment — a replayed failed event stays
  failed. Every intake writes an audit row (`success`/`failure` outcome).
- When a provider is added, its HTTP route must verify the signature
  server-side (secrets from Convex environment variables, never hard-coded)
  and then call this mutation. No route is exposed today because no provider
  credentials exist to authenticate.
- No card details or credentials are ever stored; a client-side redirect is
  never treated as proof of payment (payments only exist when the server
  records them).

## 7. Trials, renewals and dunning

**This deployment has no scheduler or background-job service, so nothing
happens automatically and the product does not claim it does.** All lifecycle
maintenance runs on demand through `billing.processRenewals`
(platform `billing.manage`), exposed as the "Run renewals now" button on the
platform dashboard; each run is audited with its summary:

1. Trial expiry: `trial` past `trialEndsAt` → `expired` (+ event).
2. Grace expiry: `past_due` past `graceUntil` → `suspended` (+ event).
3. Scheduled cancellation: `active` + `cancelAtPeriodEnd` + `endsAt` reached →
   `canceled` (+ event).
4. Renewal: `active` with `currentPeriodEnd` reached — if that period's invoice
   is unpaid the subscription becomes `past_due` with a fresh
   `graceUntil` (renewal is never silently granted); if paid (or the plan is
   free) the period rolls forward and the next invoice is issued
   (idempotency-keyed).

`resolveSubscription` independently enforces trial/grace/cancellation deadlines
on every read and write, so missed runs cannot make an expired subscription
behave as active. Cancellation: tenants may cancel their own subscription
immediately or at period end (`cancelMySubscription`); immediate cancellation
by an operator uses `cancelSubscription`. Reactivation is a platform status
override back to `active` (validated + audited). No email or SMS is sent —
delivery is not implemented and not claimed.

## 8. RBAC, tenant isolation and audit

- **Platform**: `requirePlatform(ctx, "billing.read" | "billing.manage")` —
  held by `super_admin` and `platform_finance`; `customer_success` and other
  platform roles are refused (tested).
- **Tenant**: `organizationContext(ctx, organizationId, permission)` requires an
  **active membership in that organization** granting `billing.read` /
  `billing.manage` (e.g. `school_owner`). Platform memberships do not satisfy
  tenant checks and tenant memberships do not satisfy platform checks — the two
  administration planes stay separate.
- Cross-tenant references return `FORBIDDEN` (scope is proven by membership,
  not by possessing an id); anonymous callers get `UNAUTHENTICATED`. Tenants
  cannot override their own status, run renewals, list platform-wide invoices
  or export billing data (all tested).
- **Audit events**: `billing.plan.created/updated/archived`,
  `billing.subscription.created/plan_changed/override/canceled`,
  `billing.invoice.issued/voided`, `billing.payment.recorded`,
  `billing.payment_event.received`, `billing.renewals.processed`,
  `billing.plan_change.requested` — each with the acting user and redacted
  metadata (money amounts, currency, status changes, reasons).
- `subscriptionEvents` is the append-only subscription history shown on both
  the platform dashboard and the tenant portal.

## 9. Schema changes

New tables (all in `src/convex/schema.ts`):

| Table | Indexes |
| --- | --- |
| `plans` | `by_code`, `by_status` |
| `subscriptions` | `by_organization`, `by_status`, `by_renewal` |
| `subscriptionEvents` | `by_organization`, `by_subscription`, `by_effective` |
| `subscriptionInvoices` | `by_organization`, `by_subscription`, `by_idempotency`, `by_number`, `by_status` |
| `subscriptionPayments` | `by_invoice`, `by_organization`, `by_status` |
| `paymentEvents` | `by_provider_event`, `by_organization` |

Platform settings keys: `billing.invoice_counter`, `billing.tax_rate_bp`,
`billing.grace_days`. No school-fee, payroll, identity or RBAC tables were
changed.

## 10. Routes and UI

| Route | Audience | Permission |
| --- | --- | --- |
| `/app/platform/subscriptions` | Platform billing admins | `billing.read` (+`billing.manage` for actions) |
| `/app/billing` | Organization administrators | `billing.read` (+`billing.manage` to cancel/request) |

- **Platform page** (rewritten from the Phase 3 placeholder): selectable
  reporting period; money KPIs (lifetime invoiced / collected / outstanding /
  refunded plus in-period invoiced and collected — labelled distinctly so
  invoiced is never shown as collected revenue); subscription status strip and
  plan distribution; upcoming renewals (next 30 days); entitlement violations
  (over-limit usage or blocked access, measured live); failed payment events;
  plan create/edit-version/archive; assign plan (with optional trial); manual
  invoice issuance; subscription table with per-row status override and
  cancellation (reason required); invoice table with record-payment and void
  actions; bounded CSV export; payments; "Run renewals now"; subscription audit
  history. It is wired to the existing Subscriptions nav entry.
- **Tenant portal** (`/app/billing`, linked in the app sidebar under "Your
  account" when an organization context exists): current plan, price, status
  pill, renewal/period/trial dates and cancellation notice; features & limits
  with live usage against each limit; paginated invoices and payments;
  subscription history; plan-change request form; cancel-at-period-end with
  confirmation. Teachers, parents and students hold neither `billing.read` nor
  `billing.manage` and never see the link; the server rejects the queries
  regardless.
- Both pages render **only persisted data** — no mock plans, fabricated
  revenue or fake payment statuses — with loading, empty, error, confirmation
  and success states in the existing Vidhyanth design system.

## 11. Migration policy for existing tenants

Organizations created before Phase 12 have **no subscription row** and run
under the `legacy` policy: all features enabled, no usage limits, nothing
grandfathered by an invented plan. Every existing module keeps working the day
this deploys; assigning a plan is the explicit opt-in to enforcement. The
tenant portal shows this state honestly ("No plan is assigned yet", policy
`legacy`) and supports requesting a plan change even without a subscription.

## 12. Test results (actual commands)

| Command | Exit | Result |
| --- | --- | --- |
| `bun run test` (vitest) | **0** | `Test Files 9 passed (9)`, `Tests 165 passed (165)` — 149 pre-existing + 16 new |
| `bun tsc -b --noEmit` | **0** | 0 errors |
| `bun convex dev --once` | **0** | `✔ Convex functions ready!` |
| `bun run lint` (eslint) | **1** | 65 problems (35 errors, 30 warnings) — **all remaining errors are in files/lines this phase did not create** (e.g. `timetable.ts`, `Staff.tsx`, `seedDevUsers.ts`, `ui/carousel.tsx`, Phase 11 leftovers in `hr.ts`/`school.ts` such as unused `Doc`, `appFieldErrors`, `requireSalaryStructure`). Phase 12 files lint clean: the two unused imports/type I introduced in `billing.ts` and `platform/Subscriptions.tsx` were fixed and re-verified (`eslint` on all Phase 12 files exits 0). |

New tests in `tests/phase12.test.ts` (16):

1. Plan creation, validation (price, currency, trial, duplicate code), version
   bump on edit, archive (+ double-archive/edit refusal).
2. Platform permissions: anonymous `UNAUTHENTICATED`, tenant owner `FORBIDDEN`,
   `customer_success` `FORBIDDEN`, super admin allowed.
3. Subscription assignment, snapshot contents, admin list, valid transition,
   invalid transition refused, immediate cancellation, reactivation.
4. Trial start → expiry on demand → gated write blocked (`SUBSCRIPTION`) while
   reads keep working → `processRenewals` marks `expired` + event.
5. Feature entitlements: library/transport writes refused on a plan without
   them; entitlements visible in the tenant portal; platform unaffected.
6. Usage limit under **concurrent** branch creation (4 raced, exactly 1
   allowed, limit held) + student limit refusal with no record written.
7. Legacy (never-subscribed) organization: full access, no invented rows.
8. Idempotent invoice issuance per period; explicit tax from
   `billing.tax_rate_bp` with exact integer arithmetic; free plans never
   invoiced.
9. Invoice snapshot immutability after a plan price change; void workflow.
10. Manual payments: amount validation, past-due restoration, replay
    idempotency, partial payment, paid-invoice void refusal.
11. Provider events: processed + duplicate replay returning the original
    outcome, unverified signature stored as failed (and staying failed), audit
    outcomes.
12. Revenue definitions: invoiced vs collected vs outstanding vs refunded from
    mixed payment statuses; outstanding and plan distribution from real rows.
13. Cancellation at period end completed on demand; immediate cancellation;
    invoice history preserved.
14. Grace expiry → suspended; unpaid renewal → past-due (not silent renewal);
    settlement → restoration → paid renewal rolls the period and issues the
    next invoice.
15. Tenant billing isolation (cross-tenant reads/writes `FORBIDDEN`,
    platform endpoints `FORBIDDEN`, anonymous rejected) + working tenant portal
    operations.
16. Audit coverage: eight billing actions written with the acting user and
    money metadata.

Regression: the full suite (school admin, admissions, finance, examinations,
attendance, library, transport, timetable, HR, workspaces, security) passes
unmodified — no existing test was weakened.

**Browser QA: not performed.** No test credentials or browser access were
available in this environment; UI correctness is verified by typecheck and
backend tests only. End-to-end click-through of the two billing pages remains
outstanding.

## 13. Known limitations and deferred work

- **Payment provider**: none connected. Deferred: provider selection, account
  setup, webhook HTTP route with server-side signature verification, real
  payment sessions and reconciliation runs. `recordPaymentEvent` is ready for
  the integration; secrets would live in Convex environment variables via the
  platform's key management, never in code.
- **Scheduler**: renewals, trial expiry, grace expiry and dunning retries run
  only when an operator triggers them. Deferred: a Convex scheduled functions
  or cron setup.
- **Notifications**: no email/SMS for renewals, expiries or dunning.
- **Tax**: only an explicitly configured `billing.tax_rate_bp`; no tax is
  applied by default and **no tax compliance is claimed**. Rates need legal
  verification per jurisdiction.
- **Plan-change requests** are recorded tenant events + audit rows; approval is
  performed by platform billing assigning the plan — there is no dedicated
  approval queue UI.
- **Credit notes / adjustments**: corrections are void + reissue; a structured
  credit/adjustment workflow is not implemented.
- **Revenue reporting definitions** (lifetime invoiced/collected/outstanding/
  refunded and in-period figures) should be signed off by finance before
  external use.
- `entitlementViolations` on the dashboard is computed on read across
  subscriptions — acceptable at current scale, not indexed for large fleets.
- Pre-existing lint errors (see §12) remain open; they predate Phase 12.
