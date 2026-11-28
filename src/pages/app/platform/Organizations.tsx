import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { Link } from "react-router";
import { toast } from "sonner";

const STATUS_OPTIONS = [
  { value: "", label: "All statuses" },
  { value: "active", label: "Active" },
  { value: "suspended", label: "Suspended" },
  { value: "archived", label: "Archived" },
];

export default function Organizations() {
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({
    organizationName: "",
    schoolName: "",
    branchName: "",
  });
  const [busy, setBusy] = useState(false);

  const data = useQuery(api.platform.organizations, {
    search: search.trim() || undefined,
    status: status || undefined,
    page,
    limit: 15,
  });
  const createOrganization = useMutation(api.platform.createOrganization);
  const updateStatus = useMutation(api.platform.updateOrganizationStatus);

  async function handleCreate() {
    setBusy(true);
    try {
      await createOrganization({
        organizationName: form.organizationName,
        schoolName: form.schoolName,
        branchName: form.branchName || undefined,
      });
      toast.success("Organization created. Invite the school owner next.");
      setForm({ organizationName: "", schoolName: "", branchName: "" });
      setShowForm(false);
      setPage(1);
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Could not create organization",
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleStatus(
    organizationId: Id<"organizations">,
    next: "active" | "suspended" | "archived",
    name: string,
  ) {
    const reason =
      next === "active"
        ? undefined
        : window.prompt(
            `Reason for marking ${name} ${next}? This is written to the audit log.`,
          ) ?? undefined;
    if (next !== "active" && !reason?.trim()) return;

    setBusy(true);
    try {
      await updateStatus({ organizationId, status: next, reason });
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
        <p>Loading organizations…</p>
      </div>
    );
  }

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">Organizations</p>
          <h1 className="page-title">Customer organizations</h1>
          <p className="page-lead">
            Every school group on Vidhyanth. Suspending an organization keeps its
            records but blocks sign-in to its workspaces.
          </p>
        </div>
        <div className="page-head-actions">
          <button
            type="button"
            className="btn btn--primary btn--sm"
            onClick={() => setShowForm((open) => !open)}
          >
            {showForm ? "Cancel" : "New organization"}
          </button>
        </div>
      </header>

      {showForm ? (
        <section className="panel" style={{ marginBottom: "1.5rem" }}>
          <div className="panel-head">
            <div>
              <h2 className="panel-title">Create an organization</h2>
              <p className="panel-sub">
                Creates the tenant and its first school. No accounts are created
                here — invite the owner from the organization page.
              </p>
            </div>
          </div>
          <div className="stack-form">
            <div className="form-row">
              <div className="field">
                <label htmlFor="new-org">Organization name</label>
                <input
                  id="new-org"
                  className="input"
                  value={form.organizationName}
                  onChange={(event) =>
                    setForm({ ...form, organizationName: event.target.value })
                  }
                />
              </div>
              <div className="field">
                <label htmlFor="new-school">First school</label>
                <input
                  id="new-school"
                  className="input"
                  value={form.schoolName}
                  onChange={(event) =>
                    setForm({ ...form, schoolName: event.target.value })
                  }
                />
              </div>
            </div>
            <div className="field">
              <label htmlFor="new-branch">Main branch (optional)</label>
              <input
                id="new-branch"
                className="input"
                value={form.branchName}
                onChange={(event) =>
                  setForm({ ...form, branchName: event.target.value })
                }
              />
            </div>
            <div className="form-actions">
              <button
                type="button"
                className="btn btn--primary"
                onClick={handleCreate}
                disabled={
                  busy || !form.organizationName.trim() || !form.schoolName.trim()
                }
              >
                {busy ? "Creating…" : "Create organization"}
              </button>
            </div>
          </div>
        </section>
      ) : null}

      <div className="table-tools">
        <input
          type="search"
          className="table-search"
          placeholder="Search by name or slug…"
          value={search}
          onChange={(event) => {
            setSearch(event.target.value);
            setPage(1);
          }}
          aria-label="Search organizations"
        />
        <select
          className="table-filter"
          value={status}
          onChange={(event) => {
            setStatus(event.target.value);
            setPage(1);
          }}
          aria-label="Filter by status"
        >
          {STATUS_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </div>

      {data.items.length === 0 ? (
        <div className="empty-state">
          <h2>No organizations found</h2>
          <p>
            {search || status
              ? "No organizations match this search or filter."
              : "Organizations you create will appear here."}
          </p>
        </div>
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">Organization</th>
                <th scope="col">Schools</th>
                <th scope="col">Members</th>
                <th scope="col">Onboarding</th>
                <th scope="col">Status</th>
                <th scope="col">Created</th>
                <th scope="col">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((organization) => (
                <tr key={organization.id}>
                  <td>
                    <Link
                      to={`/app/platform/organizations/${organization.id}`}
                      className="cell-name"
                      style={{ textDecoration: "none" }}
                    >
                      {organization.name}
                    </Link>
                    <div className="cell-sub">
                      <code>{organization.slug}</code>
                    </div>
                  </td>
                  <td>
                    {organization.schoolCount}
                    <div className="cell-sub">
                      {organization.activeSchoolCount} active
                    </div>
                  </td>
                  <td>{organization.memberCount}</td>
                  <td>
                    <span
                      className={`status-pill ${organization.onboarding}`}
                    >
                      {organization.onboarding === "awaiting"
                        ? "Awaiting owner"
                        : "Configured"}
                    </span>
                  </td>
                  <td>
                    <span className={`status-pill ${organization.status}`}>
                      {organization.status}
                    </span>
                  </td>
                  <td className="cell-sub">
                    {new Date(organization.createdAt).toLocaleDateString()}
                  </td>
                  <td>
                    <div style={{ display: "flex", gap: "0.4rem", flexWrap: "wrap" }}>
                      {organization.status === "active" ? (
                        <button
                          type="button"
                          className="table-action"
                          disabled={busy}
                          onClick={() =>
                            handleStatus(
                              organization.id,
                              "suspended",
                              organization.name,
                            )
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
                            handleStatus(
                              organization.id,
                              "active",
                              organization.name,
                            )
                          }
                        >
                          Activate
                        </button>
                      )}
                      <Link
                        to={`/app/platform/organizations/${organization.id}`}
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
            ? "No organizations"
            : `Page ${data.page} of ${data.totalPages} · ${data.total} organizations`}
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
