## Overview

> **Release 1.0 — final acceptance status (October 31, 2026): CONDITIONAL GO
> for a supervised pilot · NO-GO for general commercial launch.**
> Evidence in [`RELEASE10_ACCEPTANCE_REPORT.md`](./RELEASE10_ACCEPTANCE_REPORT.md),
> blockers in [`RELEASE10_BLOCKERS.md`](./RELEASE10_BLOCKERS.md), pilot runbook
> in [`PILOT_SCHOOL_ONBOARDING.md`](./PILOT_SCHOOL_ONBOARDING.md), recovery in
> [`PLATFORM_OWNER_RECOVERY.md`](./PLATFORM_OWNER_RECOVERY.md), gates in
> [`PRODUCTION_GO_LIVE_CHECKLIST.md`](./PRODUCTION_GO_LIVE_CHECKLIST.md).
> Final regression: `bun run test` exit 0 (**189/189 passing across 12 files**),
> `bunx tsc -b --noEmit` exit 0, `bunx convex dev --once` exit 0,
> `bun run build` exit 0, `bun run lint` exit 1 (67 problems: 32 errors,
> 35 warnings — all pre-existing in files outside this release).
> Two acceptance defects were fixed: the new-tenant first-owner invitation
> dead end (`invitationActions.createFirstOwnerInvitation` + console form) and
> `.env` no longer tracked by git. Browser QA is **outstanding** (browser
> binaries could not be installed here); open blockers are the missing period
> structure/room and faculty-assignment APIs, production email base URL,
> monitoring and backups.
>
> **Release 1.0 Super Admin control center is implemented.** See
> [`SUPER_ADMIN.md`](./SUPER_ADMIN.md) for the operator guide,
> [`SUPER_ADMIN_ARCHITECTURE.md`](./SUPER_ADMIN_ARCHITECTURE.md) for the module
> map and data flow, [`SUPER_ADMIN_SECURITY.md`](./SUPER_ADMIN_SECURITY.md) for
> the authorization model and threat boundaries, and
> [`SUPER_ADMIN_TESTING.md`](./SUPER_ADMIN_TESTING.md) for the verification
> evidence. The console now reports subscription lifecycle counts and real SaaS
> revenue (invoiced, collected, outstanding, refunded — never school fee
> collection), six-month organisation/school growth and revenue trends, plan
> distribution and a platform-wide membership directory. Everything reuses the
> Phase 3 platform APIs and the Phase 12 billing engine; no duplicate billing,
> auth or RBAC system was added. Runtime checks: `bun run test` 189/189 passing,
> `bunx tsc -b --noEmit` exit 0, `bunx convex dev --once` exit 0, `bun run lint`
> exit 1 with 32 pre-existing errors in files outside this work.
>
> **Quizzes & Weekly Tests is implemented.** See [`QUIZZES.md`](./QUIZZES.md)
> for the full feature documentation. Teachers author short assessments
> (multiple choice single/multiple, true-false, fill-in-the-blank, short
> answer) for the classes and sections they actually teach, publish and
> schedule them in the school's timezone, grade written answers and release
> results; students attempt them from the Student Workspace with server-side
> deadlines, attempt limits and autosaved answers; parents see released
> results for verified linked children. Routes: `/app/faculty/quizzes`,
> `/app/faculty/question-bank`, `/app/student/quizzes`,
> `/app/parent/children/:id/quizzes`. Quizzes are fully separate from the
> Phase 9 examination engine — no scheduler, proctoring, auto-submit, LLM
> grading or notifications are claimed. Tests: `tests/quizzes.test.ts`
> (17) inside the 182-test suite.
>
> **Phase 12 (SaaS subscription billing and entitlement enforcement) is implemented.**
> See [`PHASE12.md`](./PHASE12.md) for the plan and subscription model, the
> entitlement policy and its enforcement points, usage definitions, the SaaS
> invoice and manual-payment lifecycle, trial/renewal behaviour (on demand — no
> scheduler is configured), RBAC and tenant isolation, schema and routes,
> actual test results and known limitations. **No payment provider is
> connected**: online payments, automatic renewals, tax compliance and
> notification delivery are explicitly not claimed. Platform billing lives at
> `/app/platform/subscriptions`; the tenant portal is `/app/billing`. School
> fee invoices and payroll remain separate financial domains.
>
> **Phase 10 and Phase 11 (role-based workspaces and HR/specialist operations)
> are implemented in code**: faculty, parent and student workspaces under
> `/app/faculty`, `/app/parent` and `/app/student`, plus the HR module
> (`src/convex/hr.ts`) covering staff employment, leave, staff attendance,
> payroll preparation, documents, substitutes and assets. Neither phase has a
> dedicated PHASE document yet.
>
> **Phase 7 (attendance, library and transport) is implemented.**
> See [`PHASE7.md`](./PHASE7.md) for the three modules' routes, schema and
> indexes, permissions, attendance denominators, library circulation/fine
> rules, transport capacity rules, audit events, test results and limitations.
> Period-wise attendance stays disabled until a timetable version is actually
> published; library fines live in their own ledger and never post to finance.
>
> **Phase 9 (examination management, marks and report cards) is implemented.**
> See [`PHASE9.md`](./PHASE9.md) for the examination routes, scheduling rules,
> marks review workflow, grading and rank calculation, report-card snapshots,
> permissions, audit events, test results and limitations. The Phase 6
> timetable now has a working backend and an editor at `/app/school/timetable`;
> period-wise attendance unlocks once a timetable version is published.
>
> **Phase 8 (school finance and fee collection) is implemented.**
> See [`PHASE8.md`](./PHASE8.md) for the finance routes, fee structures,
> invoice/payment lifecycle, money and numbering rules, permissions, audit
> events, test results and remaining work. It is separate from Vidhyanth's own
> SaaS subscription billing, and Phase 7 library fines deliberately stay out of
> the invoice/payment model. Finance integrates with the admissions, student,
> enrollment and academic models that actually exist.
>
> **Phase 5 (admissions, students and enrollment) is implemented.**
> See [`PHASE5.md`](./PHASE5.md) for the admissions and student routes, the
> workflow and transition rules, the identifier/enrollment/import/export
> design, test results and remaining work.
>
> **Phase 4 (school administration and academic configuration) is implemented.**
> See [`PHASE4.md`](./PHASE4.md) for routes, the authorization model, the new
> configuration entities, test results and remaining work.
>
> **Phase 2 (identity, multi-tenancy, RBAC, security) is the foundation.**
> See [`PHASE2.md`](./PHASE2.md) for the architecture, environment variables,
> migration/provisioning runbooks, the security model, test instructions and
> known limitations. Phase 3's platform control plane is documented in
> [`PHASE3.md`](./PHASE3.md).
>
> **Phase 13 (production readiness, security hardening and commercial launch prep)
> is partially implemented.** See [`PHASE13.md`](./PHASE13.md) for what was done,
> what was verified, and what remains outstanding. The main change in this phase
> is the removal of source-controlled default-password dev fixtures in
> `src/convex/seedDevUsers.ts` and `src/convex/bootstrap.ts`, plus the removal of
> the related `createWorkspaceTestAccounts` helper. The school Staff backend module
> (`src/convex/members.ts`) was also restored to a compilable shape, including a
> guard that prevents members from changing their own status or granting their own
> roles through the relevant backend operations. Browser QA, timetable dependency
> verification, end-to-end Phase 12 billing verification, and full test/lint
> re-runs after the final members change are **not** completed from this environment
> and remain launch blockers until verified elsewhere. Runtime checks after the
> members fix: `bunx convex dev --once` exit 0, `bunx tsc -b --noEmit` exit 0.
>
> **Launch documentation:** see [`DEPLOY.md`](./DEPLOY.md) for the
> step-by-step production deployment runbook, and also
> [`PRODUCTION_DEPLOYMENT.md`](./PRODUCTION_DEPLOYMENT.md),
> [`SECURITY_CHECKLIST.md`](./SECURITY_CHECKLIST.md), and
> [`BROWSER_QA_CHECKLIST.md`](./BROWSER_QA_CHECKLIST.md) for the current
> deployment, security, and browser QA status.
>
This project uses the following tech stack:
- Vite
- Typescript
- React Router v7 (all imports from `react-router` instead of `react-router-dom`)
- React 19 (for frontend components)
- Tailwind v4 (for styling)
- Shadcn UI (for UI components library)
- Lucide Icons (for icons)
- Convex (for backend & database)
- Convex Auth (for authentication)
- Framer Motion (for animations)
- Three js (for 3d models)

All relevant files live in the 'src' directory.

Use bun for the package manager.

## Setup

This project is set up already and running on a cloud environment, as well as a convex development in the sandbox.

## Environment Variables

The project is set up with project specific CONVEX_DEPLOYMENT and VITE_CONVEX_URL environment variables on the client side.

The convex server has a separate set of environment variables that are accessible by the convex backend.

Currently, these variables include auth-specific keys: JWKS, JWT_PRIVATE_KEY, and SITE_URL.


# Using Authentication (Important!)

You must follow these conventions when using authentication.

## Auth is already set up.

All convex authentication functions are already set up. The auth currently uses email OTP and anonymous users, but can support more.

The email OTP configuration is defined in `src/convex/auth/emailOtp.ts`. DO NOT MODIFY THIS FILE.

Also, DO NOT MODIFY THESE AUTH FILES: `src/convex/auth.config.ts` and `src/convex/auth.ts`.

## Using Convex Auth on the backend

On the `src/convex/users.ts` file, you can use the `getCurrentUser` function to get the current user's data.

## Using Convex Auth on the frontend

The `/auth` page is already set up to use auth. Navigate to `/auth` for all log in / sign up sequences.

You MUST use this hook to get user data. Never do this yourself without the hook:
```typescript
import { useAuth } from "@/hooks/use-auth";

const { isLoading, isAuthenticated, user, signIn, signOut } = useAuth();
```

## Protected Routes

The starter `/dashboard` route is protected with `RequireAuth`. Extend that page
for the product's authenticated experience, and reuse `RequireAuth` when adding
another protected route — do NOT hand-roll a redirect to `/auth`, since landing
on a bare sign-in form with no explanation of what was blocked is confusing.

`RequireAuth` states the block on the page the visitor asked for and sends them
to `/auth?returnTo=<current route>` when they choose to sign in, so they come
back to it. Pass `title` and `description` to say what the page is:

```tsx
<Route
  path="/dashboard"
  element={
    <RequireAuth
      title="Sign in to view your dashboard"
      description="Your projects and settings live here."
    >
      <Dashboard />
    </RequireAuth>
  }
/>
```

Pass `redirectImmediately` for a route where bouncing straight to `/auth` really
is better.

## Auth Page

The auth page is defined in `src/pages/Auth.tsx`. Send sign-in and sign-up actions
to `/auth`.

## Authorization

You can perform authorization checks on the frontend and backend.

On the frontend, you can use the `useAuth` hook to get the current user's data and authentication state.

You should also be protecting queries, mutations, and actions at the base level, checking for authorization securely.

## Adding a redirect after auth

The `/auth` route in `src/main.tsx` redirects to `/dashboard` by default. If the
product's main authenticated route is different, update `redirectAfterAuth` to
that route. A validated same-origin `returnTo` query parameter takes priority so
users can resume the protected page they originally requested. Never leave an
authenticated product redirecting back to the public landing page.

## Complete authenticated products

When the requested product implies accounts, a workspace, a dashboard, or other
signed-in functionality, the task is not complete with only a landing page and
auth form. Build the main authenticated experience, protect its route, and verify
that signing in reaches it.

# Frontend Conventions

You will be using the Vite frontend with React 19, Tailwind v4, and Shadcn UI.

Generally, pages should be in the `src/pages` folder, and components should be in the `src/components` folder.

Shadcn primitives are located in the `src/components/ui` folder and should be used by default.

## Page routing

Your page component should go under the `src/pages` folder.

When adding a page, update the react router configuration in `src/main.tsx` to include the new route you just added.

## Shad CN conventions

Follow these conventions when using Shad CN components, which you should use by default.
- Remember to use "cursor-pointer" to make the element clickable
- For title text, use the "tracking-tight font-bold" class to make the text more readable
- Always make apps MOBILE RESPONSIVE. This is important
- AVOID NESTED CARDS. Try and not to nest cards, borders, components, etc. Nested cards add clutter and make the app look messy.
- AVOID SHADOWS. Avoid adding any shadows to components. stick with a thin border without the shadow.
- Avoid skeletons; instead, use the loader2 component to show a spinning loading state when loading data.


## Landing Pages

You must always create good-looking designer-level styles to your application. 
- Make it well animated and fit a certain "theme", ie neo brutalist, retro, neumorphism, glass morphism, etc

Use known images and emojis from online.

If the user is logged in already, show the get started button to say "Dashboard" or "Profile" instead to take them there.

## Responsiveness and formatting

Make sure pages are wrapped in a container to prevent the width stretching out on wide screens. Always make sure they are centered aligned and not off-center.

Always make sure that your designs are mobile responsive. Verify the formatting to ensure it has correct max and min widths as well as mobile responsiveness.

- Always create sidebars for protected dashboard pages and navigate between pages
- Always create navbars for landing pages
- On these bars, the created logo should be clickable and redirect to the index page

## Animating with Framer Motion

You must add animations to components using Framer Motion. It is already installed and configured in the project.

To use it, import the `motion` component from `framer-motion` and use it to wrap the component you want to animate.


### Other Items to animate
- Fade in and Fade Out
- Slide in and Slide Out animations
- Rendering animations
- Button clicks and UI elements

Animate for all components, including on landing page and app pages.

## Three JS Graphics

Your app comes with three js by default. You can use it to create 3D graphics for landing pages, games, etc.


## Colors

You can override colors in: `src/index.css`

This uses the oklch color format for tailwind v4.

Always use these color variable names.

Make sure all ui components are set up to be mobile responsive and compatible with both light and dark mode.

Set theme using `dark` or `light` variables at the parent className.

## Styling and Theming

When changing the theme, always change the underlying theme of the shad cn components app-wide under `src/components/ui` and the colors in the index.css file.

Avoid hardcoding in colors unless necessary for a use case, and properly implement themes through the underlying shad cn ui components.

When styling, ensure buttons and clickable items have pointer-click on them (don't by default).

Always follow a set theme style and ensure it is tuned to the user's liking.

## Toasts

You should always use toasts to display results to the user, such as confirmations, results, errors, etc.

Use the shad cn Sonner component as the toaster. For example:

```
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
export function SonnerDemo() {
  return (
    <Button
      variant="outline"
      onClick={() =>
        toast("Event has been created", {
          description: "Sunday, December 03, 2023 at 9:00 AM",
          action: {
            label: "Undo",
            onClick: () => console.log("Undo"),
          },
        })
      }
    >
      Show Toast
    </Button>
  )
}
```

Remember to import { toast } from "sonner". Usage: `toast("Event has been created.")`

## Dialogs

Always ensure your larger dialogs have a scroll in its content to ensure that its content fits the screen size. Make sure that the content is not cut off from the screen.

Ideally, instead of using a new page, use a Dialog instead. 

# Using the Convex backend

You will be implementing the convex backend. Follow your knowledge of convex and the documentation to implement the backend.

## The Convex Schema

You must correctly follow the convex schema implementation.

The schema is defined in `src/convex/schema.ts`.

Do not include the `_id` and `_creationTime` fields in your queries (it is included by default for each table).
Do not index `_creationTime` as it is indexed for you. Never have duplicate indexes.


## Convex Actions: Using CRUD operations

When running anything that involves external connections, you must use a convex action with "use node" at the top of the file.

You cannot have queries or mutations in the same file as a "use node" action file. Thus, you must use pre-built queries and mutations in other files.

You can also use the pre-installed internal crud functions for the database:

```ts
// in convex/users.ts
import { crud } from "convex-helpers/server/crud";
import schema from "./schema.ts";

export const { create, read, update, destroy } = crud(schema, "users");

// in some file, in an action:
const user = await ctx.runQuery(internal.users.read, { id: userId });

await ctx.runMutation(internal.users.update, {
  id: userId,
  patch: {
    status: "inactive",
  },
});
```


## Common Convex Mistakes To Avoid

When using convex, make sure:
- Document IDs are referenced as `_id` field, not `id`.
- Document ID types are referenced as `Id<"TableName">`, not `string`.
- Document object types are referenced as `Doc<"TableName">`.
- Keep schemaValidation to false in the schema file.
- You must correctly type your code so that it passes the type checker.
- You must handle null / undefined cases of your convex queries for both frontend and backend, or else it will throw an error that your data could be null or undefined.
- Always use the `@/folder` path, with `@/convex/folder/file.ts` syntax for importing convex files.
- This includes importing generated files like `@/convex/_generated/server`, `@/convex/_generated/api`
- Remember to import functions like useQuery, useMutation, useAction, etc. from `convex/react`
- NEVER have return type validators.
