import { api } from "@/convex/_generated/api";
import { useQuery } from "convex/react";
import { useState } from "react";
import {
  formatDateTime,
  fromDateInput,
  PageLoading,
  PermissionNotice,
  StatusPill,
  useSchoolContext,
} from "./shared";

export default function SchoolAuditLogs() {
  const { organizationId, schoolId, can } = useSchoolContext();
  const [term, setTerm] = useState("");
  const [category, setCategory] = useState("all");
  const [outcome, setOutcome] = useState("all");
  const [fromInput, setFromInput] = useState("");
  const [toInput, setToInput] = useState("");
  const [page, setPage] = useState(1);

  const from = fromDateInput(fromInput);
  const toDay = fromDateInput(toInput);

  const data = useQuery(
    api.school.auditLogs,
    organizationId && schoolId && can("audit.read")
      ? {
          organizationId,
          schoolId,
          search: term.trim() || undefined,
          category,
          outcome,
          ...(from !== null ? { from } : {}),
          ...(toDay !== null ? { to: toDay + 86_399_999 } : {}),
          page,
          limit: 25,
        }
      : "skip",
  );

  if (!can("audit.read")) {
    return (
      <>
        <header className="page-head">
          <div>
            <p className="page-eyebrow">Audit activity</p>
            <h1 className="page-title">Administrative history.</h1>
          </div>
        </header>
        <PermissionNotice action="read the school audit trail" />
      </>
    );
  }

  if (data === undefined) {
    return <PageLoading label="Loading audit activity…" />;
  }

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">Audit activity</p>
          <h1 className="page-title">Every administrative change, on record.</h1>
          <p className="page-lead">
            Profile, branch, academic, subject, staff and settings changes for
            this school. Records are append-only; no workspace endpoint can edit
            or delete them.
          </p>
        </div>
      </header>

      <div className="table-tools table-tools--wrap">
        <input
          type="search"
          className="table-search"
          placeholder="Search actions, actors or resources…"
          aria-label="Search audit records"
          value={term}
          onChange={(event) => {
            setTerm(event.target.value);
            setPage(1);
          }}
        />
        <select
          className="table-filter"
          aria-label="Filter by area"
          value={category}
          onChange={(event) => {
            setCategory(event.target.value);
            setPage(1);
          }}
        >
          <option value="all">All areas</option>
          {data.categories.map((entry) => (
            <option key={entry} value={entry}>
              {entry.replace(/_/g, " ")}
            </option>
          ))}
        </select>
        <select
          className="table-filter"
          aria-label="Filter by outcome"
          value={outcome}
          onChange={(event) => {
            setOutcome(event.target.value);
            setPage(1);
          }}
        >
          <option value="all">All outcomes</option>
          <option value="success">Success</option>
          <option value="failure">Failure</option>
          <option value="denied">Denied</option>
        </select>
        <label className="date-filter">
          <span>From</span>
          <input
            type="date"
            aria-label="From date"
            value={fromInput}
            onChange={(event) => {
              setFromInput(event.target.value);
              setPage(1);
            }}
          />
        </label>
        <label className="date-filter">
          <span>To</span>
          <input
            type="date"
            aria-label="To date"
            value={toInput}
            onChange={(event) => {
              setToInput(event.target.value);
              setPage(1);
            }}
          />
        </label>
      </div>

      {data.items.length === 0 ? (
        <div className="empty-state">
          <h2>No audit entries found</h2>
          <p>
            {term || category !== "all" || outcome !== "all" || fromInput || toInput
              ? "No records match this combination of filters."
              : "Administrative actions will appear here as they happen."}
          </p>
        </div>
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <caption className="sr-only">Audit records for this school</caption>
            <thead>
              <tr>
                <th scope="col">When</th>
                <th scope="col">Actor</th>
                <th scope="col">Action</th>
                <th scope="col">Resource</th>
                <th scope="col">Details</th>
                <th scope="col">Outcome</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((entry) => (
                <tr key={entry.id}>
                  <td className="cell-sub">
                    {formatDateTime(entry.createdAt)}
                  </td>
                  <td>
                    <div className="cell-name">
                      {entry.actorName ?? "System"}
                    </div>
                    {entry.actorEmail ? (
                      <div className="cell-sub">{entry.actorEmail}</div>
                    ) : null}
                  </td>
                  <td>
                    <code className="audit-action-code">{entry.action}</code>
                  </td>
                  <td className="cell-sub">
                    {entry.resourceType}
                    {entry.resourceId ? (
                      <div className="cell-sub">
                        <code>{entry.resourceId.slice(-8)}</code>
                      </div>
                    ) : null}
                  </td>
                  <td className="cell-sub">
                    {entry.metadata
                      ? Object.entries(entry.metadata)
                          .slice(0, 4)
                          .map(([key, value]) => (
                            <div key={key}>
                              {key}: {String(value)}
                            </div>
                          ))
                      : "—"}
                  </td>
                  <td>
                    <StatusPill status={entry.outcome} />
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
            : `Page ${data.page} of ${data.totalPages} · ${data.total} entries in this window`}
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
        <strong>Scope and limits.</strong> Only events recorded against this
        school are shown — never another school's or organization-wide activity.
        The view reads the most recent 400 stored records before filtering; older
        entries remain available through the Convex dashboard for forensic
        review.
        {data.truncated
          ? " This window is full, so narrow the date range to see older activity."
          : ""}
      </div>
    </>
  );
}
