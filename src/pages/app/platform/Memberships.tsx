import { api } from "@/convex/_generated/api";
import { useQuery } from "convex/react";
import { useState } from "react";
import { Link } from "react-router";
import { formatDay, PageLoading } from "../school/shared";

/**
 * Platform-wide membership directory.
 *
 * Read-only by design: role and status changes stay on the organization,
 * school and platform-staff screens where the actor's authority over that
 * specific membership can be re-checked server-side.
 */
export default function PlatformMemberships() {
  const [search, setSearch] = useState("");
  const [scope, setScope] = useState("");
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);

  const data = useQuery(api.platform.platformMemberships, {
    search: search.trim() || undefined,
    scope: scope || undefined,
    status: status || undefined,
    page,
    limit: 20,
  });

  if (data === undefined) {
    return <PageLoading label="Loading memberships…" />;
  }

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">People and access</p>
          <h1 className="page-title">Memberships</h1>
          <p className="page-lead">
            Every active, suspended, invited and revoked membership across the
            platform. This view is read-only: changes are made where the server
            can verify your authority over that specific tenant.
          </p>
        </div>
      </header>

      <div className="table-tools table-tools--wrap">
        <input
          type="search"
          className="table-search"
          placeholder="Search by person, email, organization or school…"
          value={search}
          onChange={(event) => {
            setSearch(event.target.value);
            setPage(1);
          }}
          aria-label="Search memberships"
        />
        <select
          className="table-filter"
          value={scope}
          onChange={(event) => {
            setScope(event.target.value);
            setPage(1);
          }}
          aria-label="Filter by membership scope"
        >
          <option value="">All scopes</option>
          <option value="platform">Platform</option>
          <option value="organization">Organization</option>
          <option value="school">School</option>
          <option value="branch">Branch</option>
        </select>
        <select
          className="table-filter"
          value={status}
          onChange={(event) => {
            setStatus(event.target.value);
            setPage(1);
          }}
          aria-label="Filter by membership status"
        >
          <option value="">All statuses</option>
          <option value="active">Active</option>
          <option value="invited">Invited</option>
          <option value="suspended">Suspended</option>
          <option value="revoked">Revoked</option>
        </select>
      </div>

      {data.items.length === 0 ? (
        <div className="empty-state">
          <h2>No memberships found</h2>
          <p>
            {search || scope || status
              ? "No membership matches these filters."
              : "Memberships appear here as organizations invite their people."}
          </p>
        </div>
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">Person</th>
                <th scope="col">Scope</th>
                <th scope="col">Tenant</th>
                <th scope="col">Roles</th>
                <th scope="col">Status</th>
                <th scope="col">Since</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((row) => (
                <tr key={row.membershipId}>
                  <td>
                    <div className="cell-name">{row.name}</div>
                    <div className="cell-sub">{row.email}</div>
                  </td>
                  <td>
                    <span
                      className={`chip${row.hasPlatformAuthority ? " chip--accent" : ""}`}
                    >
                      {row.scope}
                    </span>
                  </td>
                  <td className="cell-sub">
                    {row.organizationId ? (
                      <Link to={`/app/platform/organizations/${row.organizationId}`}>
                        {row.organizationName}
                      </Link>
                    ) : (
                      "Platform"
                    )}
                    {row.schoolName ? (
                      <div className="cell-sub">{row.schoolName}</div>
                    ) : null}
                  </td>
                  <td>
                    {row.roleLabels.length === 0 ? (
                      <span className="cell-sub">No role</span>
                    ) : (
                      <div className="chip-row">
                        {row.roleLabels.map((label) => (
                          <span className="chip" key={label}>
                            {label}
                          </span>
                        ))}
                      </div>
                    )}
                  </td>
                  <td>
                    <span className={`status-pill ${row.status}`}>
                      {row.status}
                    </span>
                    {row.accountStatus !== "active" ? (
                      <div className="cell-sub">account {row.accountStatus}</div>
                    ) : null}
                  </td>
                  <td className="cell-sub">{formatDay(row.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="pagination">
        <div className="pagination-info">
          {data.total === 0
            ? "No memberships"
            : `Page ${data.page} of ${data.totalPages} · ${data.total} memberships`}
        </div>
        <div className="pagination-btns">
          <button
            type="button"
            className="pagination-btn"
            disabled={data.page <= 1}
            onClick={() => setPage((current) => Math.max(1, current - 1))}
          >
            Previous
          </button>
          <button
            type="button"
            className="pagination-btn"
            disabled={data.page >= data.totalPages}
            onClick={() => setPage((current) => current + 1)}
          >
            Next
          </button>
        </div>
      </div>
    </>
  );
}
