import type { AppOutletContext } from "@/hooks/use-workspace";
import { useLocation, useOutletContext, Link } from "react-router";

export default function Overview() {
  const { access, workspace, buildHref } = useOutletContext<AppOutletContext>();
  const location = useLocation();

  const { context, user, roleLabels, permissions, membership } = access;
  const scopeDescription = context.school
    ? `School workspace within ${context.organization?.name ?? "your organization"}`
    : context.organization
      ? "Organization-wide workspace"
      : "Vidhyanth platform";

  // Guardians and students land on their portal workspace, not the
  // administration console. The backend still guards every request.
  const isPortalOnlyUser =
    (permissions.includes("portal.parent.read") ||
      permissions.includes("portal.student.read")) &&
    !permissions.includes("academic.read") &&
    !permissions.includes("student.read") &&
    !permissions.includes("finance.read") &&
    !permissions.includes("exam.read");
  const portalHome = permissions.includes("portal.library.read")
    ? "/app/portals/librarian"
    : permissions.includes("portal.driver.read")
      ? "/app/portals/driver"
      : permissions.includes("portal.parent.read")
        ? "/app/parent"
        : permissions.includes("portal.student.read")
          ? "/app/student"
          : null;

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">Overview</p>
          <h1 className="page-title">
            {user.name ? `Hello, ${user.name.split(" ")[0]}.` : "Your workspace."}
          </h1>
          <p className="page-lead">
            This is your authorized workspace. What you can see and do here is
            decided on the server from your active membership and roles — not
            from this page.
          </p>
        </div>
        <div className="page-head-actions">
          <Link
            className="btn btn--secondary btn--sm"
            to={{ pathname: "/app/account", search: location.search }}
          >
            Account &amp; Security
          </Link>
          {isPortalOnlyUser && portalHome ? (
            <Link
              className="btn btn--primary btn--sm"
              to={{ pathname: portalHome, search: location.search }}
            >
              Open my workspace{" "}
              <span className="arrow" aria-hidden="true">
                ↗
              </span>
            </Link>
          ) : (
            <Link
              className="btn btn--primary btn--sm"
              to={{ pathname: "/app/school/overview", search: location.search }}
            >
              School administration{" "}
              <span className="arrow" aria-hidden="true">
                ↗
              </span>
            </Link>
          )}
        </div>
      </header>

      <div className="stack">
        <section className="panel" aria-labelledby="identity-title">
          <div className="panel-head">
            <div>
              <h2 className="panel-title" id="identity-title">
                Signed in identity
              </h2>
              <p className="panel-sub">
                Your account is shared across every school you belong to.
                Memberships decide where it can be used.
              </p>
            </div>
            <span className="scope-badge">Session verified</span>
          </div>

          <dl className="meta-grid">
            <div className="meta-item">
              <dt>Name</dt>
              <dd>{user.name || "Not set"}</dd>
            </div>
            <div className="meta-item">
              <dt>Email</dt>
              <dd>{user.email || "Not available"}</dd>
            </div>
            <div className="meta-item">
              <dt>Current context</dt>
              <dd>{context.school?.name ?? context.organization?.name ?? "Platform"}</dd>
            </div>
            <div className="meta-item">
              <dt>Scope</dt>
              <dd className="meta-subtle">{scopeDescription}</dd>
            </div>
          </dl>
        </section>

        <div className="grid-2">
          <section className="panel" aria-labelledby="role-title">
            <div className="panel-head">
              <div>
                <h2 className="panel-title" id="role-title">
                  Your role here
                </h2>
                <p className="panel-sub">
                  Roles are assigned by an authorized administrator in this
                  organization. Changes apply on your next request.
                </p>
              </div>
            </div>

            {roleLabels.length > 0 ? (
              <div className="chip-row">
                {roleLabels.map((label) => (
                  <span className="chip chip--accent" key={label}>
                    {label}
                  </span>
                ))}
              </div>
            ) : (
              <div className="notice">
                This membership has no recognized role, so no workspace actions
                are available. Ask your administrator to review it.
              </div>
            )}

            <dl className="meta-grid" style={{ marginTop: "1.5rem" }}>
              <div className="meta-item">
                <dt>Membership</dt>
                <dd className="meta-subtle">
                  {membership.jobTitle || membership.scope}
                </dd>
              </div>
              <div className="meta-item">
                <dt>Workspace type</dt>
                <dd className="meta-subtle">
                  {workspace.scope === "platform"
                    ? "Platform staff"
                    : workspace.schoolName
                      ? "School"
                      : "Organization"}
                </dd>
              </div>
            </dl>
          </section>

          <section className="panel" aria-labelledby="permissions-title">
            <div className="panel-head">
              <div>
                <h2 className="panel-title" id="permissions-title">
                  Permissions in this context
                </h2>
                <p className="panel-sub">
                  The backend re-checks these permissions for every protected
                  function. Hiding a button is never the only control.
                </p>
              </div>
            </div>

            {permissions.length > 0 ? (
              <ul className="permission-list" aria-label="Granted permissions">
                {permissions.map((permission) => (
                  <li key={permission}>
                    <code>{permission}</code>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="notice">
                No tenant permissions are granted in this context.
              </div>
            )}

            <div className="actions-row">
              <Link
                className="btn btn--secondary btn--sm"
                to={`${buildHref(workspace)}`}
              >
                Reload workspace context
              </Link>
            </div>
          </section>
        </div>

        <section className="panel panel--flat" aria-labelledby="next-title">
          <div className="panel-head">
            <div>
              <h2 className="panel-title" id="next-title">
                What this foundation covers
              </h2>
              <p className="panel-sub">
                Phase 2 delivers identity, tenancy, authorization, audit history
                and this protected shell. Operational dashboards — students,
                admissions, attendance, fees and examinations — are deliberately
                not built yet, so you will not see invented numbers here.
              </p>
            </div>
          </div>
          <div className="chip-row">
            <span className="chip">Real authentication</span>
            <span className="chip">Multi-tenant memberships</span>
            <span className="chip">Server-side RBAC</span>
            <span className="chip">Audit trail</span>
            <span className="chip">Invitation flow</span>
            <span className="chip">Password reset</span>
          </div>
        </section>
      </div>
    </>
  );
}
