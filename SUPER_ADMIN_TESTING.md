# Vidhyanth — Super Admin Testing

Release 1.0 · October 31, 2026

## 1. How the suite runs

```
bun run test            # vitest run, tests/**/*.test.ts
bunx tsc -b --noEmit    # TypeScript project build
bunx convex dev --once  # schema + function validation and codegen
bun run lint            # eslint .
```

Convex tests use `convex-test` with the real schema and the real module graph
(`import.meta.glob`). No database mocks and no fabricated permissions.

## 2. Results recorded for this release

| Command | Result |
| --- | --- |
| `bun run test` | **Exit 0 — 11 files, 187 tests passed, 0 failed** |
| `bunx tsc -b --noEmit` | **Exit 0** |
| `bunx convex dev --once` | **Exit 0 — functions ready** |
| `bun run lint` | **Exit 1 — 67 problems (32 errors, 35 warnings)** |

Lint errors are pre-existing and confined to files this release did not change
(timetable, HR, shared UI components, older imports). The Super Admin files
introduced or modified here — `src/convex/members.ts`, the new platform query in
`src/convex/platform.ts`, `src/pages/app/platform/Overview.tsx`,
`src/pages/app/platform/Memberships.tsx`, `src/pages/app/PlatformShell.tsx`,
`src/main.tsx`, and `tests/super-admin.test.ts` — do not contribute lint errors.

Earlier in the release the membership module was non-compiling and the security
suite contained a duplicate declaration. Both were repaired before the final
run: the module now uses the shared `loadAccess` / `requirePermission` helpers,
and the stale duplicate test block was removed.

## 3. Super Admin test coverage

`tests/super-admin.test.ts` (5 tests):

1. **Unauthenticated and tenant-scoped access is rejected** — platform overview
   and membership directory throw `UNAUTHENTICATED` without a session and
   `FORBIDDEN` for a school owner.
2. **Real SaaS revenue, school fees excluded** — seeds one subscription, one
   issued invoice (100000 minor), one succeeded payment (40000) and one refunded
   payment (5000), plus a paid school fee invoice of 9000000. Asserts invoiced
   100000, collected 40000, outstanding 60000, refunded 5000, invoice count 1,
   currency INR, six trend months and a 100000 trend total. The school fee
   invoice is provably not counted.
3. **Platform-wide membership directory** — returns both platform and tenant
   memberships, preserves role keys, and filters correctly by scope and by
   tenant/organization text search.
4. **Platform Support boundaries** — support can read organization metadata but
   is denied memberships, audit logs, billing and organization suspension, and
   cannot grant platform roles.
5. **Suspension requires a reason and preserves data** — a reasonless suspension
   fails with `VALIDATION`; a reasoned suspension flips only the organization
   status, keeps the school and membership rows, and writes
   `organization.suspended` to the audit log.

`tests/security.test.ts` (28 tests) additionally covers:

- platform control-plane authentication and school-owner refusal;
- platform membership never satisfying a tenant scope;
- suspension immediately blocking tenant workspaces and being audited;
- support role separation (no audit read, no lifecycle mutation);
- idempotent lead conversion;
- self account/role change refusal for platform operators;
- refusal to grant a role at or above the actor's rank.

`tests/school-admin.test.ts` (16 tests) covers tenant membership administration:

- role replacement and suspension through `api.members.assignRoles` and
  `api.members.setMembershipStatus`;
- `membership.roles.updated` and `membership.suspended` audit entries;
- refusal to grant a platform role to a school membership (`VALIDATION`).

## 4. Manual verification checklist

Run against a real deployment with a real platform account:

- sign in as `super_admin`, confirm the console loads and the sidebar shows all
  permitted groups;
- open each console page and confirm no blank state, no console errors;
- create an organization, confirm the first school and optional branch exist;
- suspend without a reason (must be refused) and with a reason (must succeed);
- confirm the suspended tenant owner loses workspace access;
- record a manual payment on an invoice and confirm collected revenue changes;
- confirm an account with only `platform_support` sees no billing or audit data;
- sign in as a school owner and confirm `/app/platform/overview` is denied;
- verify the audit log contains the actions performed above.

Browser QA was **not** executed from this environment. It remains outstanding
and should be completed before a commercial launch; see
`BROWSER_QA_CHECKLIST.md`.

## 5. What is intentionally not tested

- No external payment provider (none configured).
- No scheduler (lifecycle processing is operator-invoked).
- No email delivery (no provider configured; invitation links are shown as a
  fallback).
- No student personal data is exercised by the Super Admin suite because the
  control plane does not read it.
