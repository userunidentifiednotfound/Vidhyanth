import { api } from "@/convex/_generated/api";
import { ROLE_DEFINITIONS, type RoleDefinition } from "@/convex/rbac";
import { useQuery } from "convex/react";
import { Link } from "react-router";
import { PageLoading, PermissionNotice, useSchoolContext } from "./shared";

const SCHOOL_ROLES = (Object.values(ROLE_DEFINITIONS) as RoleDefinition[])
  .filter((role) => role.scope !== "platform")
  .sort((a, b) => b.rank - a.rank);

export default function Roles() {
  const { organizationId, schoolId, can, search, access } = useSchoolContext();
  const data = useQuery(
    api.school.staff,
    organizationId && schoolId && can("membership.read")
      ? { organizationId, schoolId }
      : "skip",
  );

  if (!can("membership.read")) {
    return (
      <>
        <header className="page-head">
          <div>
            <p className="page-eyebrow">People and access</p>
            <h1 className="page-title">Roles and authority.</h1>
          </div>
        </header>
        <PermissionNotice action="view roles and memberships" />
      </>
    );
  }

  if (data === undefined) {
    return <PageLoading label="Loading roles…" />;
  }

  const holders = new Map<string, number>();
  for (const member of data.members) {
    if (member.membershipStatus !== "active") continue;
    for (const key of member.roleKeys) {
      holders.set(key, (holders.get(key) ?? 0) + 1);
    }
  }

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">People and access</p>
          <h1 className="page-title">Roles decide what is possible.</h1>
          <p className="page-lead">
            Vidhyanth uses one central role catalogue. A school grant can never
            include platform administration, and no one can assign a role at or
            above their own authority.
          </p>
        </div>
        <div className="page-head-actions">
          <Link
            className="btn btn--secondary btn--sm"
            to={`/app/school/staff${search}`}
          >
            Assign roles to staff
          </Link>
        </div>
      </header>

      <section
        className="panel authority-panel"
        aria-labelledby="authority-title"
      >
        <div className="authority-copy">
          <h2 className="panel-title" id="authority-title">
            Your authority here
          </h2>
          <p className="panel-sub">
            Resolved from your active membership for this school on the server.
          </p>
          <p className="muted-small">
            Your role grants {access.permissions.length} permission
            {access.permissions.length === 1 ? "" : "s"} in this context.
            {data.canAssignRoles
              ? " You can assign roles that rank strictly below your own."
              : " You cannot assign roles in this context."}
          </p>
        </div>
        <div className="authority-roles">
          <span className="meta-label">Your role</span>
          <div className="chip-row">
            {access.roleLabels.length === 0 ? (
              <span className="chip chip--muted">No recognized role</span>
            ) : (
              access.roleLabels.map((label) => (
                <span className="chip chip--accent" key={label}>
                  {label}
                </span>
              ))
            )}
          </div>
        </div>
      </section>

      <div className="role-grid">
        {SCHOOL_ROLES.map((role) => {
          const count = holders.get(role.key) ?? 0;
          const isMine = access.roleKeys.includes(role.key);
          return (
            <article
              key={role.key}
              className={`panel role-card${isMine ? " is-mine" : ""}`}
              aria-labelledby={`role-${role.key}`}
            >
              <div className="role-card-head">
                <div className="role-card-title">
                  <h2 className="panel-title" id={`role-${role.key}`}>
                    {role.name}
                  </h2>
                  <span className="chip chip--muted">
                    {role.scope === "organization"
                      ? "Organization"
                      : "School"}
                  </span>
                </div>
                <p className="panel-sub">{role.description}</p>
              </div>

              <dl className="meta-grid">
                <div className="meta-item">
                  <dt>Scope</dt>
                  <dd className="meta-subtle">
                    {role.scope === "organization"
                      ? "Organization-wide"
                      : "School"}
                  </dd>
                </div>
                <div className="meta-item">
                  <dt>Rank</dt>
                  <dd className="meta-subtle">{role.rank}</dd>
                </div>
                <div className="meta-item">
                  <dt>Permissions</dt>
                  <dd className="meta-subtle">{role.permissions.length}</dd>
                </div>
                <div className="meta-item">
                  <dt>Active holders</dt>
                  <dd>{count}</dd>
                </div>
              </dl>

              {isMine ? (
                <p className="muted-small">Your membership holds this role.</p>
              ) : null}
            </article>
          );
        })}
      </div>

      <section className="panel" aria-labelledby="rules-title">
        <div className="panel-head">
          <div>
            <h2 className="panel-title" id="rules-title">
              How grants are checked
            </h2>
          </div>
        </div>
        <ul className="rule-list">
          <li>
            Platform roles (Super Admin, Platform Operations, Customer Success,
            Finance and Support) are never available inside a school.
          </li>
          <li>
            An organization-wide membership covers every school in that
            organization. A school membership covers only its own school.
          </li>
          <li>
            Suspending a membership removes access on the next request without
            deleting history.
          </li>
          <li>
            Role changes are audited with the actor, the membership and the new
            role set.
          </li>
        </ul>
      </section>
    </>
  );
}
