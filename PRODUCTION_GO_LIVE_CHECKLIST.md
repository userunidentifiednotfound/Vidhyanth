# Production Go-Live Checklist

Release 1.0 · October 31, 2026
Legend: **[x] verified in this release** · **[ ] outstanding** · **[!] open
blocker** (see `RELEASE10_BLOCKERS.md`)

Every box is marked from evidence, not intent. Nothing unverified is ticked.

---

## 1. Build and code quality gates

- [x] `bun run test` → exit 0 · 12 files · **189/189 passed** · 0 skipped
- [x] `bunx tsc -b --noEmit` → exit 0
- [x] `bunx convex dev --once` → exit 0 (schema validated, codegen current)
- [x] `bun run build` (`tsc -b && vite build`) → exit 0, `dist/` produced
- [!] `bun run lint` → **exit 1**: 67 problems (32 errors, 35 warnings), all
      pre-existing in files untouched by Release 1.0 (B-10)
- [x] No test skipped, disabled or weakened

## 2. Security and tenancy

- [x] No source-controlled default password (`seedDevUsers.ts` is a comment
      placeholder; `createWorkspaceTestAccounts` throws `NOT_IMPLEMENTED`)
- [x] `.env` / `.env.*` gitignored (**fixed this release**, B-04)
- [x] Cross-organization, cross-school, forged-ID negative tests pass
- [x] Self role/status escalation refused on server
- [x] Billing, audit and lifecycle permissions separated per platform role
- [x] Student/parent/faculty scoping enforced server-side
- [x] Answer keys hidden until release
- [x] Audit metadata strips credential-like keys
- [x] Platform console access gated server-side; UI redirect is convenience only
- [ ] Security review of the two React hook lint errors (unused-effect
      warnings) — no runtime failure observed, but not formally waived
- [ ] Decide accepted risk: Convex Auth refresh token in browser storage (B-11)

## 3. Onboarding readiness

- [x] First-owner invitation path implemented and tested (fixed this release)
- [x] Organization → school → owner → year → class → section → subject →
      student → parent link → subscription verified end to end
      (`tests/onboarding.test.ts`)
- [!] Period structures / rooms / resources cannot be created (B-01)
- [!] Faculty assignment cannot be created (B-02)
- [ ] Every pilot step rehearsed in the **UI** on a real deployment
      (backend contract only in this environment)

## 4. Finance and billing

- [x] School finance isolated from SaaS billing (asserted)
- [x] Invoice issuance idempotent per period
- [x] Payments idempotent on provider reference
- [x] Money handled in integer minor units throughout
- [x] Entitlement and usage limits enforced under concurrency
- [x] `paymentProvider === "manual"` asserted — no online payment claimed
- [x] Renewals are operator-invoked (`billing.processRenewals`) — no
      automatic renewal claimed
- [ ] Trial run of one real invoice → payment → receipt on the pilot tenant

## 5. Production environment

- [ ] Production Convex deployment provisioned (only the development
      deployment was contacted; deploying was not authorized)
- [ ] `VITE_CONVEX_URL` set for production frontend build
- [ ] `SITE_URL` set to the canonical HTTPS origin — **required** or
      invitation/reset links fall back to `http://localhost:5173` (B-06)
- [ ] `CONVEX_SITE_URL` correct for the auth issuer
- [ ] `VLY_CONVEX_AUTH_ISSUER` set only if the federated provider is intended
      for production; otherwise disable that provider
- [ ] `VLY_INTEGRATION_KEY` set **and a test invitation email delivered**
- [ ] `JWT_PRIVATE_KEY` present (health page shows it configured)
- [ ] Domain registered, HTTPS certificate valid, custom domain bound
- [ ] Trusted origins / allowed redirect URIs reviewed in Convex dashboard
- [ ] No secret present anywhere in tracked source (verified in this release);
      any previously committed secret would be rotated out of band

## 6. Data protection and operations

- [ ] Backup/retention plan confirmed for the production deployment (B-08)
- [ ] Restore drill performed once (B-08)
- [ ] Rollback rehearsed: revert commit → `bunx convex dev --once` → redeploy
      frontend (Convex schema changes in this release are additive only)
- [ ] Error tracking / uptime monitoring / alerting configured (B-07)
- [ ] Convex function logs reviewed after first production traffic
- [ ] Incident owner named; recovery runbook handed over
      (`PLATFORM_OWNER_RECOVERY.md`)
- [ ] Two independent Platform Owners with distinct credentials

## 7. Application configuration

- [ ] Maintenance/disable path agreed (no lockout risk currently, none exists)
- [ ] Platform settings reviewed: grace days, tax rate, invoice numbering
- [ ] Platform health page checked on production: reports real checks and
      `Not configured` for absent integrations
- [ ] Subscription lifecycle conventions documented for support
      (operator-invoked renewals)

## 8. Pilot-school content readiness

- [ ] Period structure configured once B-01 ships (or seeded by an operator
      with a documented, audited procedure)
- [ ] Faculty assignments in place once B-02 ships (or class-teacher workaround
      accepted for the pilot)
- [ ] Academic year active, classes/sections/subjects created
- [ ] Fee structures and one invoice tested
- [ ] Admissions settings (prefixes, minimum age) reviewed
- [ ] Library/transport/hr modules switched on only if the pilot uses them

## 9. Browser and responsive QA  (all OUTSTANDING)

Browser tooling could not be installed in this environment; **none of these
were performed**:

- [ ] Desktop (1440px) pass over every registered route
- [ ] Mobile (390px) pass over landing, auth, school workspace, platform
      console
- [ ] Landing → auth → dashboard journey with real accounts
- [ ] Tables, filters, pagination, dialogs, toasts
- [ ] Loading, empty, error and permission-denied states
- [ ] Keyboard navigation and visible focus (forms, dialogs, sidebar)
- [ ] Session expiry: expired session returns to `/login?returnTo=…` and lands
      back on the intended route
- [ ] Direct deep-link access to `/app/platform/...` as a non-platform user →
      `/app/access-denied`
- [ ] Screenshots captured as evidence

Follow `BROWSER_QA_CHECKLIST.md` on a real deployment with test accounts
created through the operator bootstrap.

## 10. Release management

- [ ] Working tree committed (git is not accessible from this environment; the
      changed-file list is in `RELEASE10_ACCEPTANCE_REPORT.md` §1.1)
- [ ] Tag/release created from a reviewed commit
- [ ] `README.md` release status matches reality
- [ ] Blockers accepted or fixed: **B-01 and B-02 must be fixed before general
      commercial launch**
- [ ] Pilot scope agreed: 1 supervised school, manual timetable seeding,
      manual payment recording, operator-invoked renewals

---

## Current verdict

| Scope | Decision | Conditions |
| --- | --- | --- |
| Controlled pilot | **CONDITIONAL GO** | Complete sections 5–9 for the pilot environment; accept B-01/B-02 workarounds explicitly and record them |
| General commercial launch | **NO-GO** | Must clear B-01, B-02, B-12 (browser QA), B-06, B-07, B-08 |

Do not tick a box that has not been executed on the production deployment.
