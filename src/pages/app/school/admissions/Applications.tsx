import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useQuery } from "convex/react";
import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import {
  formatDateTime,
  PageLoading,
  PermissionNotice,
  useSchoolContext,
} from "../shared";
import { ApplicationForm } from "./shared";

const STATUS_LABELS: Record<string, string> = {
  draft: "Draft",
  submitted: "Submitted",
  under_review: "Under review",
  documents_required: "Documents required",
  approved: "Approved",
  waitlisted: "Waitlisted",
  rejected: "Rejected",
  withdrawn: "Withdrawn",
  converted: "Converted",
};

export default function Applications() {
  const { organizationId, schoolId, can, href } = useSchoolContext();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [formOpen, setFormOpen] = useState(false);
  const [term, setTerm] = useState("");
  const [status, setStatus] = useState(params.get("status") ?? "all");
  const [yearChoice, setYearChoice] = useState("");
  const [classChoice, setClassChoice] = useState("");
  const [sort, setSort] = useState("recent");
  const [page, setPage] = useState(1);

  const configuration = useQuery(
    api.admissions.admissionsConfiguration,
    organizationId && schoolId ? { organizationId, schoolId } : "skip",
  );
  const data = useQuery(
    api.admissions.applications,
    organizationId && schoolId
      ? {
          organizationId,
          schoolId,
          ...(yearChoice
            ? { academicYearId: yearChoice as Id<"academicYears"> }
            : {}),
          ...(classChoice ? { classId: classChoice as Id<"classes"> } : {}),
          status,
          search: term.trim() || undefined,
          sort,
          page,
          pageSize: 20,
        }
      : "skip",
  );

  if (!can("admissions.read")) {
    return (
      <>
        <header className="page-head">
          <div>
            <p className="page-eyebrow">Admissions</p>
            <h1 className="page-title">Applications.</h1>
          </div>
        </header>
        <PermissionNotice action="view admissions applications" />
      </>
    );
  }

  if (data === undefined || configuration === undefined) {
    return <PageLoading label="Loading applications…" />;
  }

  const selectedYearId = yearChoice || data.filters.years.find((y) => y.isActive)?.id || "";
  const classOptions = data.filters.classes.filter(
    (entry) => !selectedYearId || entry.academicYearId === selectedYearId,
  );

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">Admissions</p>
          <h1 className="page-title">Applications.</h1>
          <p className="page-lead">
            Every application keeps its own reference, document checklist, review
            trail and decision. Status changes are enforced on the server.
          </p>
        </div>
        <div className="page-head-actions">
          <Link
            className="btn btn--secondary btn--sm"
            to={href("/app/school/admissions")}
          >
            Admissions overview
          </Link>
          {data.can.create ? (
            <button
              type="button"
              className="btn btn--primary btn--sm"
              onClick={() => setFormOpen((current) => !current)}
              aria-expanded={formOpen}
            >
              {formOpen ? "Close form" : "New application"}
            </button>
          ) : null}
        </div>
      </header>

      {formOpen && data.can.create ? (
        <div style={{ marginBottom: "1.5rem" }}>
          <ApplicationForm
            years={configuration.years}
            classes={configuration.classes}
            defaultYearId={selectedYearId}
            onSaved={(applicationId) => {
              setFormOpen(false);
              navigate(
                href(`/app/school/admissions/applications/${applicationId}`),
              );
            }}
            onCancel={() => setFormOpen(false)}
          />
        </div>
      ) : null}

      <div className="table-tools table-tools--wrap">
        <input
          type="search"
          className="table-search"
          placeholder="Search reference, applicant or guardian…"
          aria-label="Search applications"
          value={term}
          onChange={(event) => {
            setTerm(event.target.value);
            setPage(1);
          }}
        />
        <select
          className="table-filter"
          aria-label="Filter by status"
          value={status}
          onChange={(event) => {
            setStatus(event.target.value);
            setPage(1);
          }}
        >
          <option value="all">All statuses</option>
          {data.filters.statuses.map((option) => (
            <option key={option} value={option}>
              {STATUS_LABELS[option] ?? option}
            </option>
          ))}
        </select>
        <select
          className="table-filter"
          aria-label="Filter by academic year"
          value={selectedYearId}
          onChange={(event) => {
            setYearChoice(event.target.value);
            setClassChoice("");
            setPage(1);
          }}
        >
          {data.filters.years.length === 0 ? (
            <option value="">No academic years</option>
          ) : (
            data.filters.years.map((year) => (
              <option key={year.id} value={year.id}>
                {year.name}
                {year.isActive ? " (active)" : ""}
              </option>
            ))
          )}
        </select>
        <select
          className="table-filter"
          aria-label="Filter by requested class"
          value={classChoice}
          onChange={(event) => {
            setClassChoice(event.target.value);
            setPage(1);
          }}
        >
          <option value="">All classes</option>
          {classOptions.map((entry) => (
            <option key={entry.id} value={entry.id}>
              {entry.name}
            </option>
          ))}
        </select>
        <select
          className="table-filter"
          aria-label="Sort applications"
          value={sort}
          onChange={(event) => setSort(event.target.value)}
        >
          <option value="recent">Recently updated</option>
          <option value="oldest">Oldest first</option>
        </select>
      </div>

      <div className="chip-row" style={{ marginBottom: "1rem" }}>
        <span className="chip">Total {data.counts.total}</span>
        <span className="chip chip--accent">
          Awaiting review{" "}
          {(data.counts.byStatus.submitted ?? 0) +
            (data.counts.byStatus.under_review ?? 0)}
        </span>
        <span className="chip">Approved {data.counts.byStatus.approved ?? 0}</span>
        <span className="chip">
          Waitlisted {data.counts.byStatus.waitlisted ?? 0}
        </span>
      </div>

      {data.items.length === 0 ? (
        <div className="empty-state">
          <h2>No applications match this view</h2>
          <p>
            {term || status !== "all"
              ? "Try a broader search or clear the filters."
              : "Convert a qualified enquiry or open an application to begin."}
          </p>
          {data.can.create ? (
            <div className="actions-row">
              <button
                type="button"
                className="btn btn--primary btn--sm"
                onClick={() => setFormOpen(true)}
              >
                New application
              </button>
            </div>
          ) : null}
        </div>
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">Reference</th>
                <th scope="col">Applicant</th>
                <th scope="col">Guardian</th>
                <th scope="col">Year / class</th>
                <th scope="col">Submitted</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((entry) => (
                <tr key={entry.id}>
                  <td>
                    <Link
                      className="cell-name"
                      to={href(
                        `/app/school/admissions/applications/${entry.id}`,
                      )}
                    >
                      {entry.reference}
                    </Link>
                    <div className="cell-sub">
                      Updated {formatDateTime(entry.updatedAt)}
                    </div>
                  </td>
                  <td>
                    <span className="cell-name">{entry.studentName}</span>
                  </td>
                  <td>
                    <span className="cell-name">{entry.guardianName}</span>
                    <div className="cell-sub">{entry.guardianPhone}</div>
                  </td>
                  <td className="cell-sub">
                    {entry.yearName}
                    <div>{entry.className ?? "Class not decided"}</div>
                  </td>
                  <td className="cell-sub">
                    {entry.submittedAt
                      ? formatDateTime(entry.submittedAt)
                      : "Not submitted"}
                  </td>
                  <td>
                    <span className={`status-pill ${entry.status}`}>
                      {STATUS_LABELS[entry.status] ?? entry.status}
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
            ? "No applications"
            : `Page ${data.page} of ${data.totalPages} · ${data.total} applications`}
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
