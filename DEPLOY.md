# Deploying Vidhyanth to Production

Step-by-step runbook for a production release. Run everything from the
repository root. Commands use **bun** (the project's package manager).

Last verified in this environment: **November 1, 2026** — all gates in
section 3 were green (189/189 tests, typecheck exit 0, lint exit 0,
production build exit 0).

---

## 1. What gets deployed

| Piece | Technology | Where it runs |
|---|---|---|
| Backend + database + auth | Convex (functions in `src/convex/`, schema in `src/convex/schema.ts`) | Convex cloud deployment |
| Frontend app | Vite + React SPA (`src/`, React Router v7 `BrowserRouter`) | Any static host (Netlify, Vercel, Cloudflare Pages, S3 + CDN, …) |
| Client one-pager | `public/vidhyanth.html` | Served by the static host at `/vidhyanth.html` |

There is no server to run for the frontend: `bun run build` produces a fully
static `dist/` folder. The backend is deployed separately with the Convex CLI.

## 2. Prerequisites

- **bun** installed (`curl -fsSL https://bun.sh/install | bash`).
- A **Convex account**; CLI authenticated once with `bunx convex login`.
- A **static host** with HTTPS and SPA fallback (see section 6).
- Optional but recommended: a **transactional email gateway key**
  (`VLY_INTEGRATION_KEY`) — without it, invitations and password resets still
  work but the links are shown in-app to share manually, and email OTP codes
  cannot be sent. Password sign-in works either way.

Never commit secrets. `.env` / `.env.*` are gitignored; server secrets live in
the Convex deployment (`bunx convex env set`) or the platform Keys UI, never in
source.

## 3. Verification gates — run before every release

| Command | Expected result |
|---|---|
| `bun install` | Lockfile installs cleanly |
| `bunx convex dev --once` | Exit 0 — schema validated, codegen current |
| `bunx tsc -b --noEmit` | Exit 0 — no type errors |
| `bun run test` | **189/189 tests pass** across 12 files (vitest) |
| `bun run lint` | Exit 0 (0 errors; 35 known non-blocking warnings) |
| `bun run build` | Exit 0 (`tsc -b && vite build`), `dist/` produced |

If any gate fails, fix it before deploying — do not skip or weaken a check.

Unit tests do not replace browser QA: perform the manual passes in
[`BROWSER_QA_CHECKLIST.md`](./BROWSER_QA_CHECKLIST.md) on the deployed app.

## 4. Step 1 — Deploy the Convex backend

```bash
bunx convex login            # once per machine, if not already authenticated
bunx convex deploy           # typecheck → codegen → bundle → push to production
```

`bunx convex deploy` targets the project's **production** deployment (your
local `CONVEX_DEPLOYMENT` dev deployment is not touched) and prints the
deployment URLs when finished. It re-runs the Convex typecheck itself; if it
fails, fix the errors and re-run.

To confirm which deployment you are on: `bunx convex deployment` (or the
Convex dashboard).

## 5. Step 2 — Environment variables

### 5.1 Frontend (build time)

| Variable | Purpose | Required |
|---|---|---|
| `VITE_CONVEX_URL` | Production Convex client URL (`https://….convex.cloud`), printed by `bunx convex deploy` | Yes, at build time |

Anything prefixed `VITE_` is baked into the browser bundle — never put a
secret in it.

### 5.2 Convex deployment (server-side, never shipped to the browser)

Set with `bunx convex env set NAME value`; read back with
`bunx convex env get NAME`.

| Variable | Purpose | Required |
|---|---|---|
| `SITE_URL` | Canonical HTTPS origin for invitation/reset links. **Must be set** — otherwise links fall back to `http://localhost:5173` (blocker B-06) | Yes |
| `CONVEX_SITE_URL` | Convex Auth issuer / HTTP routes. Set automatically by the CLI — verify it | Yes |
| `JWT_PRIVATE_KEY`, `JWKS` | Convex Auth signing keys. Check `bunx convex env get JWT_PRIVATE_KEY`; on a **fresh** deployment provision them once per the [Convex Auth manual setup](https://labs.convex.dev/auth/setup/manual) | Yes (sign-in) |
| `VLY_INTEGRATION_KEY` | Transactional email gateway key (invitations, password resets, OTP codes) | Recommended |
| `VLY_INTEGRATION_BASE_URL` | Email gateway base URL (defaults to `https://integrations.vly.ai`) | Optional |
| `VLY_CONVEX_AUTH_ISSUER` | Federated issuer (defaults to `https://freebuff.com`). Set only if federated sign-in is intended for production; otherwise disable that provider | Optional |

Example:

```bash
bunx convex env set SITE_URL "https://app.example.com"
bunx convex env get CONVEX_SITE_URL
bunx convex env get JWT_PRIVATE_KEY
```

The platform health page (`/app/platform/…` → Configuration) reports whether
`JWT_PRIVATE_KEY` and `VLY_INTEGRATION_KEY` are configured; secrets themselves
are never readable from the browser.

## 6. Step 3 — Build the frontend

```bash
VITE_CONVEX_URL="https://<your-deployment>.convex.cloud" bun run build
```

This runs `tsc -b && vite build` and writes the static site to `dist/`
(`index.html`, hashed `assets/`, `vidhyanth.html`, `manifest.webmanifest`,
`logo.svg`).

## 7. Step 4 — Publish `dist/` to the static host

1. Upload **the contents of `dist/`** (not the folder itself) to the site.
2. **SPA fallback is mandatory** — React Router serves client-side routes such
   as `/app/faculty/quizzes`; any unknown path must return `index.html`
   (deep links and refresh must not 404):
   - **Netlify / Cloudflare Pages** — add a `_redirects` file:
     `/*    /index.html   200`
   - **Vercel** — `vercel.json`:
     `{"rewrites": [{"source": "/(.*)", "destination": "/index.html"}]}`
   - **S3 + CloudFront** — set the error document to `index.html`.
3. Bind the custom domain and enable HTTPS.
4. Sanity-check the published files:
   - `/` loads the landing page,
   - `/vidhyanth.html` loads the standalone client one-pager,
   - `/auth` loads and a hard refresh on a deep route works.

## 8. Step 5 — Bootstrap the first platform owner

A fresh deployment has no accounts. Create the first platform owner **once**,
from a trusted terminal, with real credentials (this internal action is not
callable from any browser):

```bash
bunx convex run bootstrap:createFirstOwner '{
  "email": "owner@example.com",
  "password": "a-long-unique-password",
  "name": "Full Name",
  "organizationName": "Organization Name",
  "schoolName": "School Name",
  "branchName": "Main Campus"
}' --prod
```

Note the `--prod` flag — without it the command runs against your **dev**
deployment. Afterwards, all other staff accounts are created through
invitations inside the app (see [`PHASE2.md`](./PHASE2.md) §6). The
self-serve alternative is sign-up → `/app/select-school` → create a school
workspace.

## 9. Step 6 — Post-deploy smoke checks

Sign in with the freshly created owner account and confirm:

- Landing → `/auth` → sign-in lands in the authenticated workspace (not back
  on `/`).
- Platform console opens; organizations, schools and users are reachable.
- A school workspace loads; a member status change and a role assignment work
  through the school Staff UI.
- Deep link to `/app/platform/...` as a non-platform user → access denied.
- Invitation or password reset: link contains the production `SITE_URL`
  (or is shown in-app when no email key is set).
- Platform health page reports real checks and `Not configured` for absent
  integrations.
- Convex function logs (`bunx convex logs`) are clean after first traffic.

The full gate list — including open launch blockers — is in
[`PRODUCTION_GO_LIVE_CHECKLIST.md`](./PRODUCTION_GO_LIVE_CHECKLIST.md).
Nothing in that checklist should be ticked until it has actually been executed
on the production deployment.

## 10. Rollback

- **Frontend:** rebuild from the last known-good commit
  (`VITE_CONVEX_URL=… bun run build`) and re-upload `dist/`.
- **Backend:** revert the offending commit, then `bunx convex deploy` again.
  Schema changes in this project are additive (declarative
  `src/convex/schema.ts`), so rolling back code does not require dropping
  data.
- **Backups:** run `bunx convex export` to snapshot the database to a ZIP
  before risky operations. A scheduled backup/retention plan is still an open
  launch blocker (B-08) — set one up with your Convex plan before go-live.

## 11. Related documentation

| Document | Contents |
|---|---|
| [`PRODUCTION_GO_LIVE_CHECKLIST.md`](./PRODUCTION_GO_LIVE_CHECKLIST.md) | Every go-live gate with verified/outstanding status and current blockers |
| [`PRODUCTION_DEPLOYMENT.md`](./PRODUCTION_DEPLOYMENT.md) | Operational prerequisites, ownership and rollback considerations |
| [`PHASE2.md`](./PHASE2.md) | Environment-variable reference, auth model, bootstrap/provisioning runbooks |
| [`SECURITY_CHECKLIST.md`](./SECURITY_CHECKLIST.md) | Security posture and secret handling |
| [`BROWSER_QA_CHECKLIST.md`](./BROWSER_QA_CHECKLIST.md) | Manual browser/responsive QA to run on the deployed app |
| [`PILOT_SCHOOL_ONBOARDING.md`](./PILOT_SCHOOL_ONBOARDING.md) | First-school pilot runbook |
| [`PLATFORM_OWNER_RECOVERY.md`](./PLATFORM_OWNER_RECOVERY.md) | Account/owner recovery procedures |
