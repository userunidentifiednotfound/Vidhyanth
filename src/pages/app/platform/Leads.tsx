import { api } from "@/convex/_generated/api";
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { Link } from "react-router";
import { toast } from "sonner";

const LEAD_STATUSES = [
  { value: "", label: "All statuses" },
  { value: "new", label: "New" },
  { value: "contacted", label: "Contacted" },
  { value: "qualified", label: "Qualified" },
  { value: "demo_scheduled", label: "Demo scheduled" },
  { value: "proposal", label: "Proposal" },
  { value: "converted", label: "Converted" },
  { value: "closed", label: "Closed" },
];

export default function Leads() {
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({
    name: "",
    email: "",
    phone: "",
    organizationName: "",
    schoolName: "",
    notes: "",
  });
  const [saving, setSaving] = useState(false);

  const data = useQuery(api.platform.leads, {
    search: search.trim() || undefined,
    status: status || undefined,
    page,
    limit: 20,
  });
  const createLead = useMutation(api.platform.createLead);

  async function handleCreate() {
    setSaving(true);
    try {
      await createLead({
        name: form.name,
        email: form.email,
        phone: form.phone,
        organizationName: form.organizationName || undefined,
        schoolName: form.schoolName || undefined,
        notes: form.notes || undefined,
      });
      toast.success("Lead added to the pipeline");
      setForm({
        name: "",
        email: "",
        phone: "",
        organizationName: "",
        schoolName: "",
        notes: "",
      });
      setShowForm(false);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not add lead");
    } finally {
      setSaving(false);
    }
  }

  if (data === undefined) {
    return (
      <div className="page-loading">
        <div className="loading-spinner" aria-hidden="true" />
        <p>Loading leads…</p>
      </div>
    );
  }

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">Leads and Demo Requests</p>
          <h1 className="page-title">Sales pipeline</h1>
          <p className="page-lead">
            Enquiries from the public site and manually logged conversations.
            Status changes are validated server-side.
          </p>
        </div>
        <div className="page-head-actions">
          <button
            type="button"
            className="btn btn--primary btn--sm"
            onClick={() => setShowForm((open) => !open)}
          >
            {showForm ? "Cancel" : "New lead"}
          </button>
        </div>
      </header>

      {showForm ? (
        <section className="panel" style={{ marginBottom: "1.5rem" }}>
          <div className="panel-head">
            <div>
              <h2 className="panel-title">Add a lead</h2>
              <p className="panel-sub">
                Use this for enquiries that arrive by phone or email.
              </p>
            </div>
          </div>
          <div className="stack-form">
            <div className="form-row">
              <div className="field">
                <label htmlFor="lead-name">Contact name</label>
                <input
                  id="lead-name"
                  className="input"
                  value={form.name}
                  onChange={(event) =>
                    setForm({ ...form, name: event.target.value })
                  }
                />
              </div>
              <div className="field">
                <label htmlFor="lead-email">Email</label>
                <input
                  id="lead-email"
                  type="email"
                  className="input"
                  value={form.email}
                  onChange={(event) =>
                    setForm({ ...form, email: event.target.value })
                  }
                />
              </div>
            </div>
            <div className="form-row">
              <div className="field">
                <label htmlFor="lead-phone">Phone</label>
                <input
                  id="lead-phone"
                  className="input"
                  value={form.phone}
                  onChange={(event) =>
                    setForm({ ...form, phone: event.target.value })
                  }
                />
              </div>
              <div className="field">
                <label htmlFor="lead-org">Organization</label>
                <input
                  id="lead-org"
                  className="input"
                  value={form.organizationName}
                  onChange={(event) =>
                    setForm({ ...form, organizationName: event.target.value })
                  }
                />
              </div>
            </div>
            <div className="field">
              <label htmlFor="lead-school">School</label>
              <input
                id="lead-school"
                className="input"
                value={form.schoolName}
                onChange={(event) =>
                  setForm({ ...form, schoolName: event.target.value })
                }
              />
            </div>
            <div className="field">
              <label htmlFor="lead-notes">Notes</label>
              <textarea
                id="lead-notes"
                className="input"
                rows={3}
                value={form.notes}
                onChange={(event) =>
                  setForm({ ...form, notes: event.target.value })
                }
              />
            </div>
            <div className="form-actions">
              <button
                type="button"
                className="btn btn--primary"
                onClick={handleCreate}
                disabled={
                  saving || !form.name || !form.email || !form.phone
                }
              >
                {saving ? "Saving…" : "Add lead"}
              </button>
            </div>
          </div>
        </section>
      ) : null}

      <div className="pipeline-overview">
        <div className="pipeline-stages">
          {LEAD_STATUSES.filter((option) => option.value).map((option) => (
            <button
              key={option.value}
              type="button"
              className={`pipeline-stage-card${status === option.value ? " is-active" : ""}`}
              onClick={() => {
                setStatus(status === option.value ? "" : option.value);
                setPage(1);
              }}
            >
              <span className="stage-label">{option.label}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="table-tools">
        <input
          type="search"
          className="table-search"
          placeholder="Search by name, email or organization…"
          value={search}
          onChange={(event) => {
            setSearch(event.target.value);
            setPage(1);
          }}
          aria-label="Search leads"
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
          {LEAD_STATUSES.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </div>

      {data.items.length === 0 ? (
        <div className="empty-state">
          <h2>No leads found</h2>
          <p>
            {search || status
              ? "No leads match this search or filter."
              : "Demo requests from the public site will appear here."}
          </p>
        </div>
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">Contact</th>
                <th scope="col">Organization</th>
                <th scope="col">Status</th>
                <th scope="col">Follow-up</th>
                <th scope="col">Received</th>
                <th scope="col">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((lead) => (
                <tr key={lead.id}>
                  <td>
                    <div className="cell-name">{lead.name}</div>
                    <div className="cell-sub">{lead.email}</div>
                    <div className="cell-sub">{lead.phone}</div>
                  </td>
                  <td className="cell-sub">
                    {lead.organizationName ?? "—"}
                    {lead.schoolName ? (
                      <div className="cell-sub">{lead.schoolName}</div>
                    ) : null}
                  </td>
                  <td>
                    <span className={`status-pill ${lead.status}`}>
                      {lead.status.replace("_", " ")}
                    </span>
                  </td>
                  <td className="cell-sub">
                    {lead.nextFollowUpAt
                      ? new Date(lead.nextFollowUpAt).toLocaleDateString()
                      : "—"}
                  </td>
                  <td className="cell-sub">
                    {new Date(lead.createdAt).toLocaleDateString()}
                  </td>
                  <td>
                    <Link
                      to={`/app/platform/leads/${lead.id}`}
                      className="table-action"
                    >
                      Open
                    </Link>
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
            ? "No leads"
            : `Page ${data.page} of ${data.totalPages} · ${data.total} leads`}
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
