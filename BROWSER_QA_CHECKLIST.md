# Browser QA Checklist — Vidhyanth

This checklist is a role-based manual QA plan for the deployed Vidhyanth app. It was
not executed from this environment. It should be completed against a real deployment
with suitable test accounts and browser access before launch.

For each section, mark each item as **Pass**, **Fail**, or **Not tested**, and note
any failure detail.

## 0. Prerequisites

- [ ] A deployed frontend reachable in a browser.
- [ ] The deployed Convex backend attached to that frontend.
- [ ] Test accounts for each role you intend to verify.
- [ ] A way to reset or revoke test accounts after QA.
- [ ] No real customer data used for destructive actions during QA.

## 1. Public site and sign-in

### 1.1 Landing and navigation

- [ ] Public home page renders.
- [ ] Primary calls to action are reachable.
- [ ] No broken links on the public surface.

### 1.2 Sign-in

- [ ] Sign-in page loads.
- [ ] Correct credentials sign the user in.
- [ ] Incorrect credentials show a neutral failure message.
- [ ] After sign-in, the user lands in the expected place.
- [ ] Sign-out works and returns to a public state.

### 1.3 Account recovery

- [ ] Password reset request page exists.
- [ ] Password reset request returns a neutral response whether or not the account
      exists.
- [ ] Reset token flow can be exercised end to end where email delivery is available.

**Overall result:** Pass / Fail / Not tested

## 2. Platform Super Admin

### 2.1 Platform access

- [ ] Platform admin area is reachable only for platform-authorized accounts.
- [ ] Non-platform users cannot reach platform admin pages.

### 2.2 Organizations and schools

- [ ] Platform admin can view and manage organizations as applicable.
- [ ] Platform admin can view and manage schools as applicable.
- [ ] Changes are reflected consistently.

### 2.3 Users, roles, and invitations

- [ ] Platform admin can view users and roles where applicable.
- [ ] Platform admin can grant platform roles within the intended authority limits.
- [ ] Platform roles are not grantable from a school context.

### 2.4 Platform settings and audit logs

- [ ] Platform settings page loads where applicable.
- [ ] Settings changes save and reflect correctly.
- [ ] Audit logs are reachable where applicable.

**Overall result:** Pass / Fail / Not tested

## 3. School administrator

### 3.1 School workspace entry

- [ ] School workspace loads for a school member.
- [ ] School switcher shows only the workspaces the user may enter.

### 3.2 School profile and structure

- [ ] School profile is editable where applicable.
- [ ] Branches, if enabled, behave as expected.

### 3.3 Staff and invitations

- [ ] Staff list loads for authorized school admins.
- [ ] Invitations can be created.
- [ ] Invitations show expected status and expiry behavior.

### 3.4 Member status and role assignment

- [ ] An admin can change a member’s status where intended.
- [ ] A member cannot change their own membership status through the backend.
- [ ] An admin can assign/unassign roles where intended.
- [ ] A member cannot grant their own roles through the backend.
- [ ] Role assignment respects authority limits.

### 3.5 School settings

- [ ] School settings save and reflect correctly where applicable.

**Overall result:** Pass / Fail / Not tested

## 4. Faculty workspace

### 4.1 Scope

- [ ] Faculty pages show only data within the teacher’s authorized school, classes,
      sections, and subjects.
- [ ] Faculty cannot access another teacher’s scoped data by changing IDs.

### 4.2 Quiz-related pages, if enabled

- [ ] Quiz list loads for authorized faculty.
- [ ] Quiz create/edit flows validate input.
- [ ] Publish/schedule behavior matches the intended policy.

**Overall result:** Pass / Fail / Not tested

## 5. Student workspace

### 5.1 Eligible content

- [ ] Student sees only their own eligible content.
- [ ] Student cannot access another student’s private data.

### 5.2 Quiz-related pages, if enabled

- [ ] Available quizzes appear to eligible students.
- [ ] Attempt start/save/submit behavior is enforced by the backend.
- [ ] Submitted attempts are not editable by the student.

**Overall result:** Pass / Fail / Not tested

## 6. Parent workspace, if enabled

### 6.1 Linked-child views

- [ ] Parent sees only verified linked children’s permitted data.
- [ ] Parent cannot see another family’s children or private results.

**Overall result:** Pass / Fail / Not tested

## 7. Transactional modules, as applicable

For each enabled module, confirm:

- [ ] The module loads for authorized roles.
- [ ] Scoped data is tenant-appropriate.
- [ ] Creation and state changes are authorized and auditable where relevant.
- [ ] Empty and error states are handled gracefully.

### 7.1 Attendance
**Overall result:** Pass / Fail / Not tested

### 7.2 Library
**Overall result:** Pass / Fail / Not tested

### 7.3 Transport
**Overall result:** Pass / Fail / Not tested

### 7.4 Finance
**Overall result:** Pass / Fail / Not tested

### 7.5 Examinations and report cards
**Overall result:** Pass / Fail / Not tested

### 7.6 HR and payroll, if enabled
**Overall result:** Pass / Fail / Not tested

### 7.7 Subscriptions/billing admin, if enabled
**Overall result:** Pass / Fail / Not tested

## 8. Account and security

- [ ] Account page loads for signed-in users.
- [ ] Profile updates work where allowed.
- [ ] Password change and session revocation behave as expected.
- [ ] Security-sensitive settings do not expose secrets in the UI.

**Overall result:** Pass / Fail / Not tested

## 9. Cross-cutting checks

- [ ] Direct URL access to protected pages is rejected appropriately.
- [ ] Loading states appear and resolve.
- [ ] Empty states are meaningful.
- [ ] Error states do not leak sensitive internals.
- [ ] Forms reject invalid input.
- [ ] Important actions give clear feedback.
- [ ] Layout is acceptable on desktop and on a representative mobile viewport.

**Overall result:** Pass / Fail / Not tested

## 10. Sign-off

- Browser QA completed by: ______
- Environment tested: ______
- Test accounts used: ______
- Date: ______
- Result: Pass / Fail / Conditional / Not tested
- Outstanding issues: ______
