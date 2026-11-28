// DEPRECATED — removed in Phase 13.
//
// The development-only `DEV_USERS`, `DEV_PASSWORD`, and `seedDevUsers` helper
// were hardcoded test-account fixtures. Production deployments must never
// surface these accounts or this password.
//
// Any browser-automation needs an operator-only, per-deployment bootstrap path
// (e.g. `createSchoolMember` / `createPlatformUser` in `src/convex/bootstrap.ts`)
// driven from the terminal with real credentials, not a source-controlled
// default password.
//
// File retained as a placeholder only so the project history and any later
// migration notes can reference the removal. Do not reintroduce secrets here.
