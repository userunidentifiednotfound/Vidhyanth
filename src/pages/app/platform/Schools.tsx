import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { Link } from "react-router";
import { toast } from "sonner";

export default function Schools() {
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [organizationId, setOrganizationId] = useState("");
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState(false);

  const organizations = useQuery(api.platform.organizationsForPicker);
  const data = useQuery(api.platform.schools, {
    search: search.trim() || undefined,
    status: status || undefined,
    organizationId: organizationId
      ? (organizationId as Id<"organizations">)
      : undefined,
    page,
    limit: 20,
  });
  const updateStatus = useMutation(api.platform.updateSchoolStatus);

  async function handleStatus(
    schoolId: Id<"schools">,
    next: "active" | "suspended" | "archived",
    name: string,
  ) {
    const reason =
      next === "active"
        ? undefined
        : window.prompt(
            `Reason for marking ${name} ${next}? This is audited.`,
          ) ?? undefined;
    if (next !== "active" && !reason?.trim()) return;

    setBusy(true);
    try {
      await updateStatus({ schoolId, status: next, reason });
      toast.success(`${name} is now ${next}`);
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
        <p>Loading schools…</p>
      </div>
    );
  }

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">Schools and Branches</p>
          <h1 className="page-title">Schools</h1>
          <p className="page-lead">
            Schools across every organization. Platform staff see configuration
            metadata only — never student or family records.
          </p>
        </div>
      </header>

      <div className="table-tools">
        <input
          type="search"
          className="table-search"
          placeholder="Search by school name…"
          value={search}
          onChange={(event) => {
            setSearch(event.target.value);
            setPage(1);
          }}
          aria-label="Search schools"
        />
        <select
          className="table-filter"
          value={organizationId}
          onChange={(event) => {
            setOrganizationId(event.target.value);
            setPage(1);
          }}
          aria-label="Filter by organization"
        >
          <option value="">All organizations</option>
          {(organizations ?? []).map((organization) => (
            <option key={organization.id} value={organization.id}>
              {organization.name}
            </option>
          ))}
        </select>
        <select
          className="table-filter"
          value={status}
          onChange={(event) => {
            setStatus(event.target.value);
            setPage(1);
          }}
          aria-label="Filter by status"
        >
          <option value="">All statuses</option>
          <option value="active">Active</option>
          <option value="suspended">Suspended</option>
          <option value="archived">Archived</option>
        </select>
      </div>

      {data.items.length === 0 ? (
        <div className="empty-state">
          <h2>No schools found</h2>
          <p>
            {search || status || organizationId
              ? "No schools match these filters."
              : "Schools appear here when an organization is created."}
          </p>
        </div>
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">School</th>
                <th scope="col">Organization</th>
                <th scope="col">Branches</th>
                <th scope="col">Status</th>
                <th scope="col">Created</th>
                <th scope="col">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((school) => (
                <tr key={school.id}>
                  <td>
                    <div className="cell-name">{school.name}</div>
                    <div className="cell-sub">
                      <code>{school.slug}</code>
                    </div>
                  </td>
                  <td className="cell-sub">
                    <Link to={`/app/platform/organizations/${school.organizationId}`}>
                      {school.organizationName}
                    </Link>
                  </td>
                  <td>{school.branchCount}</td>
                  <td>
                    <span className={`status-pill ${school.status}`}>
                      {school.status}
                    </span>
                  </td>
                  <td className="cell-sub">
                    {new Date(school.createdAt).toLocaleDateString()}
                  </td>
                  <td>
                    <div style={{ display: "flex", gap: "0.4rem", flexWrap: "wrap" }}>
                      {school.status === "active" ? (
                        <button
                          type="button"
                          className="table-action"
                          disabled={busy}
                          onClick={() =>
                            handleStatus(school.id, "suspended", school.name)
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
                            handleStatus(school.id, "active", school.name)
                          }
                        >
                          Activate
                        </button>
                      )}
                      <Link
                        to={`/app/platform/schools/${school.id}`}
                        className="table-action"
                      >
                        Open
                      </Link>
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
            ? "No schools"
            : `Page ${data.page} of ${data.totalPages} · ${data.total} schools`}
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
