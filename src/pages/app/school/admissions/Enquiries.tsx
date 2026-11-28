import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useQuery } from "convex/react";
import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import {
  formatDay,
  formatDateTime,
  PageLoading,
  PermissionNotice,
  useSchoolContext,
} from "../shared";
import { EnquiryForm } from "./shared";

export default function Enquiries() {
  const { organizationId, schoolId, can, href } = useSchoolContext();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [formOpen, setFormOpen] = useState(params.get("new") === "1");
  const [term, setTerm] = useState("");
  const [status, setStatus] = useState(params.get("status") ?? "all");
  const [source, setSource] = useState("all");
  const [yearChoice, setYearChoice] = useState("");
  const [classChoice, setClassChoice] = useState("");
  const [assignee, setAssignee] = useState("");
  const [sort, setSort] = useState("recent");
  const [page, setPage] = useState(1);

  const configuration = useQuery(
    api.admissions.admissionsConfiguration,
    organizationId && schoolId ? { organizationId, schoolId } : "skip",
  );
  const data = useQuery(
    api.admissions.enquiries,
    organizationId && schoolId
      ? {
          organizationId,
          schoolId,
          ...(yearChoice
            ? { academicYearId: yearChoice as Id<"academicYears"> }
            : {}),
          ...(classChoice ? { classId: classChoice as Id<"classes"> } : {}),
          ...(assignee
            ? { assignedMembershipId: assignee as Id<"memberships"> }
            : {}),
          status,
          source,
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
            <h1 className="page-title">Enquiries.</h1>
          </div>
        </header>
        <PermissionNotice action="view admissions enquiries" />
      </>
    );
  }

  if (data === undefined || configuration === undefined) {
    return <PageLoading label="Loading enquiries…" />;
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
          <h1 className="page-title">Enquiries.</h1>
          <p className="page-lead">
            Capture every prospective family, track follow-ups and convert a
            qualified enquiry into an application without re-entering details.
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
              {formOpen ? "Close form" : "Register enquiry"}
            </button>
          ) : null}
        </div>
      </header>

      {formOpen && data.can.create ? (
        <div style={{ marginBottom: "1.5rem" }}>
          <EnquiryForm
            years={configuration.years}
            classes={configuration.classes}
            staff={configuration.staff}
            defaultYearId={selectedYearId}
            onSaved={(enquiryId) => {
              setFormOpen(false);
              navigate(
                `${href(`/app/school/admissions/enquiries/${enquiryId}`)}`,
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
          placeholder="Search reference, student or guardian…"
          aria-label="Search enquiries"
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
              {option.replace(/_/g, " ")}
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
          aria-label="Filter by class"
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
          aria-label="Filter by source"
          value={source}
          onChange={(event) => {
            setSource(event.target.value);
            setPage(1);
          }}
        >
          <option value="all">All sources</option>
          {data.filters.sources.map((option) => (
            <option key={option} value={option}>
              {option.replace(/_/g, " ")}
            </option>
          ))}
        </select>
        <select
          className="table-filter"
          aria-label="Filter by assigned staff"
          value={assignee}
          onChange={(event) => {
            setAssignee(event.target.value);
            setPage(1);
          }}
        >
          <option value="">All staff</option>
          {data.filters.staff.map((member) => (
            <option key={member.id} value={member.id}>
              {member.name}
            </option>
          ))}
        </select>
        <select
          className="table-filter"
          aria-label="Sort enquiries"
          value={sort}
          onChange={(event) => setSort(event.target.value)}
        >
          <option value="recent">Recently updated</option>
          <option value="oldest">Oldest first</option>
          <option value="follow_up">Next contact date</option>
        </select>
      </div>

      <div className="chip-row" style={{ marginBottom: "1rem" }}>
        <span className="chip">Total {data.counts.total}</span>
        <span className="chip chip--accent">
          New {data.counts.byStatus.new ?? 0}
        </span>
        <span className="chip">
          Follow-up {data.counts.byStatus.follow_up ?? 0}
        </span>
        <span className="chip">
          Converted {data.counts.byStatus.converted ?? 0}
        </span>
      </div>

      {data.items.length === 0 ? (
        <div className="empty-state">
          <h2>No enquiries match this view</h2>
          <p>
            {term || status !== "all"
              ? "Try a broader search or clear the filters."
              : "Register the first enquiry to start the admissions pipeline."}
          </p>
          {data.can.create ? (
            <div className="actions-row">
              <button
                type="button"
                className="btn btn--primary btn--sm"
                onClick={() => setFormOpen(true)}
              >
                Register enquiry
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
                <th scope="col">Student</th>
                <th scope="col">Guardian</th>
                <th scope="col">Desired</th>
                <th scope="col">Source</th>
                <th scope="col">Assigned</th>
                <th scope="col">Status</th>
                <th scope="col">Next contact</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((entry) => (
                <tr key={entry.id}>
                  <td>
                    <Link
                      className="cell-name"
                      to={href(`/app/school/admissions/enquiries/${entry.id}`)}
                    >
                      {entry.reference}
                    </Link>
                    <div className="cell-sub">{formatDateTime(entry.updatedAt)}</div>
                  </td>
                  <td>
                    <span className="cell-name">{entry.studentName}</span>
                  </td>
                  <td>
                    <span className="cell-name">{entry.guardianName}</span>
                    <div className="cell-sub">{entry.phone}</div>
                  </td>
                  <td className="cell-sub">
                    {entry.yearName}
                    <div>{entry.className ?? "Class not decided"}</div>
                  </td>
                  <td className="cell-sub">{entry.source.replace(/_/g, " ")}</td>
                  <td className="cell-sub">{entry.assignedName ?? "Unassigned"}</td>
                  <td>
                    <span className={`status-pill ${entry.status}`}>
                      {entry.status.replace(/_/g, " ")}
                    </span>
                    {entry.convertedApplicationId ? (
                      <div className="cell-sub">Application linked</div>
                    ) : null}
                  </td>
                  <td className="cell-sub">{formatDay(entry.nextContactAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="pagination">
        <div className="pagination-info">
          {data.total === 0
            ? "No enquiries"
            : `Page ${data.page} of ${data.totalPages} · ${data.total} enquiries`}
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
