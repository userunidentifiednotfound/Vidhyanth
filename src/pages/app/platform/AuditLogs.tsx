import { api } from "@/convex/_generated/api";
import { useQuery } from "convex/react";
import { useState } from "react";

const OUTCOMES = [
  { value: "", label: "All outcomes" },
  { value: "success", label: "Success" },
  { value: "failure", label: "Failure" },
  { value: "denied", label: "Denied" },
];

function formatTimestamp(value: number) {
  return new Date(value).toLocaleString("en-IN", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function AuditLogs() {
  const [search, setSearch] = useState("");
  const [outcome, setOutcome] = useState("");
  const [page, setPage] = useState(1);

  const data = useQuery(api.platform.auditLogs, {
    search: search.trim() || undefined,
    outcome: outcome || undefined,
    page,
    limit: 25,
  });

  if (data === undefined) {
    return (
      <div className="page-loading">
        <div className="loading-spinner" aria-hidden="true" />
        <p>Loading audit logs…</p>
      </div>
    );
  }

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">Audit Logs</p>
          <h1 className="page-title">Security audit trail</h1>
          <p className="page-lead">
            Privileged actions, membership changes, invitations and
            authentication events. Read-only: no application endpoint can modify
            or delete these records.
          </p>
        </div>
      </header>

      <div className="table-tools">
        <input
          type="search"
          className="table-search"
          placeholder="Search actions, actors, resources…"
          value={search}
          onChange={(event) => {
            setSearch(event.target.value);
            setPage(1);
          }}
          aria-label="Search audit logs"
        />
        <select
          className="table-filter"
          value={outcome}
          onChange={(event) => {
            setOutcome(event.target.value);
            setPage(1);
          }}
          aria-label="Filter by outcome"
        >
          {OUTCOMES.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </div>

      {data.items.length === 0 ? (
        <div className="empty-state">
          <h2>No audit entries found</h2>
          <p>
            {search || outcome
              ? "No entries match this search or filter."
              : "Audit events will appear here as actions are recorded."}
          </p>
        </div>
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">Timestamp</th>
                <th scope="col">Actor</th>
                <th scope="col">Action</th>
                <th scope="col">Resource</th>
                <th scope="col">Organization</th>
                <th scope="col">Outcome</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((entry) => (
                <tr key={entry.id}>
                  <td className="cell-sub">{formatTimestamp(entry.createdAt)}</td>
                  <td>
                    <div className="cell-name">
                      {entry.actorName ?? "System / public"}
                    </div>
                    {entry.actorEmail ? (
                      <div className="cell-sub">{entry.actorEmail}</div>
                    ) : null}
                  </td>
                  <td>
                    <code className="ticket-ref">{entry.action}</code>
                  </td>
                  <td className="cell-sub">
                    {entry.resourceType}
                    {entry.resourceId ? (
                      <>
                        {" · "}
                        <code>{entry.resourceId.slice(0, 10)}…</code>
                      </>
                    ) : null}
                  </td>
                  <td className="cell-sub">
                    {entry.organizationName ?? "—"}
                  </td>
                  <td>
                    <span className={`status-pill ${entry.outcome}`}>
                      {entry.outcome}
                    </span>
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
            ? "No entries"
            : `Page ${data.page} of ${data.totalPages} · ${data.total} entries`}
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

      <div className="notice" style={{ marginTop: "1.5rem" }}>
        <strong>Storage note:</strong> audit records are append-only by
        application convention — no API updates or deletes them — but they are
        not cryptographically tamper-evident. Use the Convex dashboard for
        forensic inspection.
      </div>
    </>
  );
}
