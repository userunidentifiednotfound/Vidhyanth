import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { toast } from "sonner";

export default function PlatformUsers() {
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState(false);

  const data = useQuery(api.platform.platformUsers, {
    search: search.trim() || undefined,
    status: status || undefined,
    page,
    limit: 20,
  });
  const updateUserStatus = useMutation(api.platform.updateUserStatus);

  async function handleStatus(
    userId: Id<"users">,
    next: "active" | "suspended" | "deactivated",
    email: string,
  ) {
    const reason =
      next === "active"
        ? undefined
        : window.prompt(`Reason for this change to ${email}?`) ?? undefined;
    if (next !== "active" && !reason?.trim()) return;

    setBusy(true);
    try {
      await updateUserStatus({ userId, status: next, reason });
      toast.success(`${email} is now ${next}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Update failed");
    } finally {
      setBusy(false);
    }
  }

  if (data === undefined) {
    return (
      <div className="page-loading">
        <div className="loading-spinner" aria-hidden="true" />
        <p>Loading users…</p>
      </div>
    );
  }

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">Platform Users</p>
          <h1 className="page-title">Accounts</h1>
          <p className="page-lead">
            Every account on Vidhyanth. Suspending an account blocks sign-in
            immediately; memberships are preserved. Passwords and sessions are
            never exposed here.
          </p>
        </div>
      </header>

      <div className="table-tools">
        <input
          type="search"
          className="table-search"
          placeholder="Search by name or email…"
          value={search}
          onChange={(event) => {
            setSearch(event.target.value);
            setPage(1);
          }}
          aria-label="Search accounts"
        />
        <select
          className="table-filter"
          value={status}
          onChange={(event) => {
            setStatus(event.target.value);
            setPage(1);
          }}
          aria-label="Filter by account status"
        >
          <option value="">All statuses</option>
          <option value="active">Active</option>
          <option value="invited">Invited</option>
          <option value="suspended">Suspended</option>
          <option value="deactivated">Deactivated</option>
        </select>
      </div>

      {data.items.length === 0 ? (
        <div className="empty-state">
          <h2>No accounts found</h2>
          <p>
            {search || status
              ? "No accounts match this search or filter."
              : "Accounts appear here after sign-up or invitation."}
          </p>
        </div>
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">Account</th>
                <th scope="col">Platform role</th>
                <th scope="col">Memberships</th>
                <th scope="col">Status</th>
                <th scope="col">Last sign-in</th>
                <th scope="col">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((user) => (
                <tr key={user.id}>
                  <td>
                    <div className="cell-name">{user.name}</div>
                    <div className="cell-sub">{user.email}</div>
                  </td>
                  <td>
                    {user.platformRoleLabels.length > 0 ? (
                      <div className="role-chips">
                        {user.platformRoleLabels.map((label) => (
                          <span key={label} className="chip chip--accent">
                            {label}
                          </span>
                        ))}
                      </div>
                    ) : (
                      <span className="cell-sub">Tenant only</span>
                    )}
                  </td>
                  <td>{user.membershipCount}</td>
                  <td>
                    <span className={`status-pill ${user.status}`}>
                      {user.status}
                    </span>
                  </td>
                  <td className="cell-sub">
                    {user.lastLoginAt
                      ? new Date(user.lastLoginAt).toLocaleString()
                      : "Never"}
                  </td>
                  <td>
                    <div style={{ display: "flex", gap: "0.4rem", flexWrap: "wrap" }}>
                      {user.status === "active" ? (
                        <button
                          type="button"
                          className="table-action"
                          disabled={busy}
                          onClick={() =>
                            handleStatus(user.id, "suspended", user.email)
                          }
                        >
                          Suspend
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="table-action"
                          disabled={busy}
                          onClick={() =>
                            handleStatus(user.id, "active", user.email)
                          }
                        >
                          Reactivate
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="pagination">
        <div className="pagination-info">
          {data.total === 0
            ? "No accounts"
            : `Page ${data.page} of ${data.totalPages} · ${data.total} accounts`}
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
