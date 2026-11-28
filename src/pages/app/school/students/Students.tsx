import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useQuery } from "convex/react";
import { useState } from "react";
import { Link } from "react-router";
import {
  formatDay,
  PageLoading,
  PermissionNotice,
  StatusPill,
  useSchoolContext,
} from "../shared";

export default function Students() {
  const { organizationId, schoolId, can, href } = useSchoolContext();
  const [term, setTerm] = useState("");
  const [status, setStatus] = useState("all");
  const [yearChoice, setYearChoice] = useState("");
  const [classChoice, setClassChoice] = useState("");
  const [sectionChoice, setSectionChoice] = useState("");
  const [sort, setSort] = useState("name");
  const [page, setPage] = useState(1);

  const data = useQuery(
    api.students.students,
    organizationId && schoolId
      ? {
          organizationId,
          schoolId,
          ...(yearChoice
            ? { academicYearId: yearChoice as Id<"academicYears"> }
            : {}),
          ...(classChoice ? { classId: classChoice as Id<"classes"> } : {}),
          ...(sectionChoice ? { sectionId: sectionChoice as Id<"sections"> } : {}),
          status,
          search: term.trim() || undefined,
          sort,
          page,
          pageSize: 20,
        }
      : "skip",
  );

  if (!can("student.read")) {
    return (
      <>
        <header className="page-head">
          <div>
            <p className="page-eyebrow">Students</p>
            <h1 className="page-title">Student directory.</h1>
          </div>
        </header>
        <PermissionNotice action="view student records" />
      </>
    );
  }

  if (data === undefined) {
    return <PageLoading label="Loading students…" />;
  }

  const selectedYearId = yearChoice || data.filters.years.find((y) => y.isActive)?.id || "";
  const classOptions = data.filters.classes.filter(
    (entry) => !selectedYearId || entry.academicYearId === selectedYearId,
  );
  const sectionOptions = data.filters.sections.filter(
    (entry) =>
      (!selectedYearId || entry.academicYearId === selectedYearId) &&
      (!classChoice || entry.classId === classChoice),
  );

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">Students</p>
          <h1 className="page-title">Student directory.</h1>
          <p className="page-lead">
            One stable record per student, linked to a new enrollment each academic
            year. Guardian contact details stay out of the directory.
          </p>
        </div>
        <div className="page-head-actions">
          <Link
            className="btn btn--secondary btn--sm"
            to={href("/app/school/students/id-cards")}
          >
            ID cards
          </Link>
          {data.can.export ? (
            <Link
              className="btn btn--secondary btn--sm"
              to={href("/app/school/students/export")}
            >
              Export
            </Link>
          ) : null}
          {data.can.import ? (
            <Link
              className="btn btn--secondary btn--sm"
              to={href("/app/school/students/import")}
            >
              Import CSV
            </Link>
          ) : null}
          {data.can.create ? (
            <Link
              className="btn btn--primary btn--sm"
              to={href("/app/school/students/new")}
            >
              Register student
            </Link>
          ) : null}
        </div>
      </header>

      <div className="metric-grid metric-grid--compact">
        <div className="metric-card">
          <span className="metric-label">Students</span>
          <span className="metric-value">{data.counts.total}</span>
          <span className="metric-note">Stable records in this school</span>
        </div>
        <div className="metric-card">
          <span className="metric-label">Active</span>
          <span className="metric-value">{data.counts.active}</span>
          <span className="metric-note">Currently on roll</span>
        </div>
        <div className="metric-card">
          <span className="metric-label">Not placed</span>
          <span className="metric-value">{data.counts.unenrolled}</span>
          <span className="metric-note">No active placement this year</span>
        </div>
        <div className="metric-card">
          <span className="metric-label">Archived</span>
          <span className="metric-value">{data.counts.archived}</span>
          <span className="metric-note">Soft-archived, history retained</span>
        </div>
      </div>

      <div className="table-tools table-tools--wrap">
        <input
          type="search"
          className="table-search"
          placeholder="Search admission number or student name…"
          aria-label="Search students"
          value={term}
          onChange={(event) => {
            setTerm(event.target.value);
            setPage(1);
          }}
        />
        <select
          className="table-filter"
          aria-label="Filter by academic year"
          value={selectedYearId}
          onChange={(event) => {
            setYearChoice(event.target.value);
            setClassChoice("");
            setSectionChoice("");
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
            setSectionChoice("");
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
          aria-label="Filter by section"
          value={sectionChoice}
          onChange={(event) => {
            setSectionChoice(event.target.value);
            setPage(1);
          }}
        >
          <option value="">All sections</option>
          {sectionOptions.map((entry) => (
            <option key={entry.id} value={entry.id}>
              {entry.name}
            </option>
          ))}
        </select>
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
          <option value="active">Active</option>
          <option value="inactive">Inactive</option>
          <option value="graduated">Graduated</option>
          <option value="transferred">Transferred</option>
          <option value="archived">Archived</option>
        </select>
        <select
          className="table-filter"
          aria-label="Sort students"
          value={sort}
          onChange={(event) => setSort(event.target.value)}
        >
          <option value="name">Name</option>
          <option value="admission">Admission number</option>
          <option value="newest">Newest registration</option>
        </select>
      </div>

      {data.items.length === 0 ? (
        <div className="empty-state">
          <h2>No students match this view</h2>
          <p>
            {term || status !== "all"
              ? "Try a broader search or clear the filters."
              : "Register a student or convert an approved application."}
          </p>
          {data.can.create ? (
            <div className="actions-row">
              <Link
                className="btn btn--primary btn--sm"
                to={href("/app/school/students/new")}
              >
                Register student
              </Link>
            </div>
          ) : null}
        </div>
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">Admission number</th>
                <th scope="col">Student</th>
                <th scope="col">Year</th>
                <th scope="col">Class / section</th>
                <th scope="col">Status</th>
                <th scope="col">Registered</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((entry) => (
                <tr key={entry.id}>
                  <td>
                    <Link
                      className="cell-name"
                      to={href(`/app/school/students/${entry.id}`)}
                    >
                      {entry.admissionNumber}
                    </Link>
                    <div className="cell-sub">{entry.studentNumber}</div>
                  </td>
                  <td>
                    <span className="cell-name">{entry.name}</span>
                  </td>
                  <td className="cell-sub">{entry.yearName ?? "Not placed"}</td>
                  <td className="cell-sub">
                    {entry.className ?? "—"}
                    {entry.sectionName ? ` · ${entry.sectionName}` : ""}
                  </td>
                  <td>
                    <StatusPill status={entry.status} />
                  </td>
                  <td className="cell-sub">{formatDay(entry.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="pagination">
        <div className="pagination-info">
          {data.total === 0
            ? "No students"
            : `Page ${data.page} of ${data.totalPages} · ${data.total} students`}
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
