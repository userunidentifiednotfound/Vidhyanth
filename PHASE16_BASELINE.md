# PHASE 16 — BASELINE: payments, billing, quotations, branding

Inventory taken before any Phase 16 code was written. Every claim below was
read from the source in this repository, not assumed.

## 1. What already exists and is reused

| Area | Existing implementation | Phase 16 relationship |
|---|---|---|
| Tenant model | `organizations`, `schools`, `branches`, `memberships` with scope level | Extended only; no new tenant tables |
| Authorization | `lib/authz.ts` (`requirePermission`, `loadAccess`, `membershipMatchesScope`), `lib/school.ts` (`schoolContext`, `assertTenantWritable`), `platform.ts` (`requirePlatform`) | Reused verbatim for every new financial and branding mutation |
| RBAC | `rbac.ts` — permission catalog + `ROLE_DEFINITIONS` (`super_admin`, `platform_finance`, `platform_support`, `school_owner`, `school_admin`, `auditor`, `parent`, `student`, …) | New permission keys added to the catalog and to the specific roles that may hold them |
| School finance | `finance.ts` — fee components/structures, `invoices` (student, school-scoped, `paidMinor`/`status`), `payments` (methods: cash, bank_transfer, cheque, card, upi, other; status `recorded`/`reversed`), `receipts`, `concessions`, `refundRequests`, `financeSettings`; private helpers `settleInvoice`, `uniqueReceiptNumber`, `financeSettingsFor` | Online payments write the **same** `payments`/`receipts` rows; helpers exported rather than duplicated. Manual recording untouched |
| SaaS billing | `billing.ts` — `plans`, `subscriptions` (+ `planSnapshot`, lifecycle transitions), `subscriptionInvoices` (number `VYT-YYYY-NNNNNN`, `paidMinor`, `status`), `subscriptionPayments` (`method: manual \| provider`, `provider`, `providerReference`, `externalEventId`), `paymentEvents` (idempotent provider-event intake) | Extended; provider payment path added alongside the existing manual one, same settle rules |
| Portal fee visibility | `portals.ts` — `parentChildFees` (`portal.parent.fees` + `requirePortalLink(guardian)`), `studentFees` (`portal.student.fees` + own student link) | These are the authorization rules the payer checkout reuses |
| Audit | `lib/audit.ts` `writeAudit` / `auditSchool`, secret-shaped keys auto-redacted | Every new sensitive action audited; no secret values passed in metadata |
| HTTP routes | `http.ts` — only `auth.addHttpRoutes(http)` | Webhook + logo routes added here |
| File storage | Convex `ctx.storage` — **not used anywhere yet** | New, school-scoped logo uploads with server-side validation |
| Email | `email.ts` via `VLY_INTEGRATION_KEY`, `SITE_URL` link base | Optional quotation/invoice notification path only |

## 2. What is missing (this phase)

1. **No payment provider integration at all.** Documented in `PHASE8.md`
   ("no gateway is integrated") and `PHASE12.md` ("no Razorpay/Stripe/PayU/
   Cashfree integration, no webhook route, no signature verification").
   `subscriptionPayments.method: "provider"` and `paymentEvents` exist as
   *slots* for one, but nothing writes them from a provider.
2. No place to store per-tenant gateway credentials; no encryption helper, no
   key management, no `crypto`-based module in the codebase.
3. No webhook HTTP routes, no signature verification, no replay protection
   beyond the `paymentEvents` unique-by-(provider, eventId) check.
4. No online-payment dashboard; `financeDashboard`/`financeReports` cover
   manual collections only.
5. No quotation workflow; SaaS invoices can only be generated from a plan
   snapshot by `billing.issueInvoice` / renewal processing.
6. No branding: `schools` carries `name`, `displayName`, address and contact
   fields (reused as the identity source) but no logo, colors, welcome message
   or favicon, and no public query the sign-in page could use.
7. No school-scoped public asset route (logos must load for signed-out users
   on a branded login screen).

## 3. Structural facts that constrain the design

- **Money is integer minor units** everywhere (`amountMinor`, `priceMinor`,
  `totalMinor`). No floats, no client-derived amounts.
- **Two ledgers, already separate**: school fee invoices (`invoices`, keyed
  school+student) vs SaaS invoices (`subscriptionInvoices`, keyed
  organization+subscription). Phase 16 adds gateway configuration, orders and
  webhook events as *separate* tables keyed by an explicit `scope`
  (`platform` | `school`) so the two domains can never share a record.
- `subscriptionInvoices.subscriptionId` is required, so a quotation can only be
  converted into an invoice for an organization that already has a
  subscription row (created on signup). Documented in
  `CUSTOM_QUOTATION_WORKFLOW.md`.
- `payments.method` already includes `card` and `upi`, so provider payments
  reuse it; `payments.reference` carries the gateway payment id.
- The platform runs on the Convex default runtime, which provides `fetch` and
  the Web Crypto API. Phase 16 therefore uses `crypto.subtle` (AES-256-GCM +
  HKDF) and `fetch` directly — no new dependency and no `"use node"` module
  (which `convex-test` cannot execute).

## 4. Infrastructure dependency (encryption key management)

Secret storage requires a 32-byte master key supplied as the Convex
deployment environment variable `PAYMENT_CREDENTIALS_MASTER_KEY` (base64).
**This key is not present in this environment and must be provisioned by the
operator** through the platform's Keys UI / `convex env set` before any
gateway credentials can be stored.

Phase 16 therefore implements the storage path but **fails closed**:
`paymentGatewayConfigs.saveCredentials` refuses with
`PAYMENT_CRYPTO_UNCONFIGURED` until the key exists, and every action that needs
a secret (order creation, verification, webhook) reports the same code. There
is no plaintext fallback and no key derived from a hardcoded value.

Credential values themselves (Razorpay key secret, webhook secret) are also
absent, so live payments cannot be activated from this environment. Test-mode
coverage uses mocked provider responses only.

## 5. Phase 16 deliverables

New tables: `paymentGatewayConfigs`, `paymentOrders`, `gatewayWebhookEvents`,
`quotationRequests`, `quotationVersions`, `schoolBranding`.
Additive columns: `payments.provider/providerOrderId/providerPaymentId/source`,
`receipts.provider?`, `subscriptionInvoices.quotationVersionId?/overdueAt?`,
`subscriptionPayments.providerOrderId?`.

New modules: `lib/paymentCrypto.ts`, `lib/razorpay.ts`, `payments.ts`
(gateway config, orders, verification, dashboard), `paymentWebhooks.ts`,
`quotations.ts`, `branding.ts`.

See `PHASE16.md` for the implementation record,
`PAYMENT_ARCHITECTURE.md` for the domain model, and
`PAYMENT_SECURITY_CHECKLIST.md` for the security review.
