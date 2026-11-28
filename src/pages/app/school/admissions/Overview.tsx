import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useQuery } from "convex/react";
import { useState } from "react";
import { Link } from "react-router";
import { formatDateTime, PageLoading, useSchoolContext } from "../shared";

function StatCard({
  label,
  value,
  note,
  to,
}: {
  label: string;
  value: number;
  note: string;
  to?: string;
}) {
  const body = (
    <>
      <span className="metric-label">{label}</span>
      <span className="metric-value">{value}</span>
      <span className="metric-note">{note}</span>
    </>
  );
  return to ? (
    <Link className="metric-card" to={to}>
      {body}
    </Link>
  ) : (
    <div className="metric-card">{body}</div>
  );
}

export default function AdmissionsOverview() {
  const { organizationId, schoolId, can, href } = useSchoolContext();
  const [yearChoice, setYearChoice] = useState("");

  const data = useQuery(
    api.admissions.dashboard,
    organizationId && schoolId
      ? {
          organizationId,
          schoolId,
          ...(yearChoice
            ? { academicYearId: yearChoice as Id<"academicYears"> }
            : {}),
        }
      : "skip",
  );

  if (data === undefined) {
    return <PageLoading label="Loading admissions…" />;
  }

  const selectedYearId = yearChoice || data.filters.selectedYearId || "";
  const year = data.filters.years.find((entry) => entry.id === selectedYearId);

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">Admissions</p>
          <h1 className="page-title">Admissions</h1>
          <p className="page-lead">
            Manage enquiries, review applications, and guide every student through
            admission.
          </p>
        </div>
        <div className="page-head-actions">
          <label className="range-select-label" htmlFor="admissions-year">
            Academic year
          </label>
          <select
            id="admissions-year"
            className="range-select"
            value={selectedYearId}
            onChange={(event) => setYearChoice(event.target.value)}
          >
            {data.filters.years.length === 0 ? (
              <option value="">No academic years yet</option>
            ) : null}
            {data.filters.years.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.name}
                {entry.isActive ? " (active)" : ""}
              </option>
            ))}
          </select>
        </div>
      </header>

      {data.filters.years.length === 0 ? (
        <div className="notice notice--accent">
          <strong>Set up an academic year first.</strong> Enquiries and
          applications belong to a year.{" "}
          <Link to={href("/app/school/academic-years")}>Open academic years</Link>.
        </div>
      ) : null}

      <div className="metric-grid">
        <StatCard
          label="New enquiries"
          value={data.metrics.newEnquiries}
          note={`${data.metrics.enquiriesInFollowUp} awaiting follow-up${
            year ? ` · ${year.name}` : ""
          }`}
          to={href("/app/school/admissions/enquiries?status=new")}
        />
        <StatCard
          label="Applications in progress"
          value={data.metrics.applicationsInProgress}
          note={`${data.metrics.awaitingReview} awaiting review`}
          to={href("/app/school/admissions/applications")}
        />
        <StatCard
          label="Awaiting review"
          value={data.metrics.awaitingReview}
          note="Submitted or under review"
          to={href("/app/school/admissions/applications?status=under_review")}
        />
        <StatCard
          label="Approved"
          value={data.metrics.approved}
          note="Ready to register as students"
          to={href("/app/school/admissions/applications?status=approved")}
        />
        <StatCard
          label="Waitlisted"
          value={data.metrics.waitlisted}
          note="Places pending availability"
          to={href("/app/school/admissions/applications?status=waitlisted")}
        />
        <StatCard
          label="Recently enrolled"
          value={data.metrics.recentlyEnrolled}
          note={`${data.metrics.totalStudents} active placements in this year`}
          to={href("/app/school/enrollments")}
        />
      </div>

      <div className="actions-row" style={{ marginTop: "1.5rem" }}>
        {data.can.createEnquiry ? (
          <Link
            className="btn btn--primary btn--sm"
            to={href("/app/school/admissions/enquiries?new=1")}
          >
            Register enquiry
          </Link>
        ) : null}
        <Link
          className="btn btn--secondary btn--sm"
          to={href("/app/school/admissions/applications")}
        >
          Review applications
        </Link>
        {data.can.registerStudent ? (
          <Link
            className="btn btn--secondary btn--sm"
            to={href("/app/school/students/new")}
          >
            Register student
          </Link>
        ) : null}
        {data.can.configure ? (
          <Link
            className="btn btn--text btn--sm"
            to={href("/app/school/admissions/settings")}
          >
            Admission settings
          </Link>
        ) : null}
      </div>

      <div className="overview-grid" style={{ marginTop: "1.75rem" }}>
        <section className="panel">
          <div className="panel-head">
            <div>
              <h2 className="panel-title">Applications requiring review</h2>
              <p className="panel-sub">
                Submitted and under-review files, oldest first.
              </p>
            </div>
            <Link className="panel-link" to={href("/app/school/admissions/applications")}>
              All applications
            </Link>
          </div>
          {data.reviewItems.length === 0 ? (
            <div className="empty-state empty-state--compact">
              <h2>Review queue is clear</h2>
              <p>New submissions will appear here as families apply.</p>
            </div>
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th scope="col">Applicant</th>
                    <th scope="col">Reference</th>
                    <th scope="col">Submitted</th>
                    <th scope="col">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {data.reviewItems.map((entry) => (
                    <tr key={entry.id}>
                      <td>
                        <Link
                          className="cell-name"
                          to={href(`/app/school/admissions/applications/${entry.id}`)}
                        >
                          {entry.studentName}
                        </Link>
                        <div className="cell-sub">Guardian: {entry.guardianName}</div>
                      </td>
                      <td>
                        <code className="ticket-ref">{entry.reference}</code>
                      </td>
                      <td className="cell-sub">
                        {formatDateTime(entry.submittedAt)}
                      </td>
                      <td>
                        <span className={`status-pill ${entry.status}`}>
                          {entry.status.replace(/_/g, " ")}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="panel">
          <div className="panel-head">
            <div>
              <h2 className="panel-title">Recent admissions activity</h2>
              <p className="panel-sub">
                Enquiry, application and conversion events in this school.
              </p>
            </div>
          </div>
          {data.activity.length === 0 ? (
            <p className="empty-table">
              No admissions activity yet. Register the first enquiry to begin.
            </p>
          ) : (
            <ul className="activity-list">
              {data.activity.map((event) => (
                <li className="activity-item" key={event.id}>
                  <span className="activity-icon" aria-hidden="true">
                    <svg
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.6"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5z" />
                      <path d="M8 8h8M8 12h5" />
                    </svg>
                  </span>
                  <div className="activity-copy">
                    <p className="activity-action">
                      {event.type.replace(/_/g, " ")}
                      {event.status ? ` · ${event.status.replace(/_/g, " ")}` : ""}
                    </p>
                    {event.note ? (
                      <p className="muted-small">{event.note}</p>
                    ) : null}
                    <p className="activity-meta">
                      {event.actorName} · {formatDateTime(event.createdAt)}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <section className="panel" style={{ marginTop: "1.5rem" }}>
        <div className="panel-head">
          <div>
            <h2 className="panel-title">Recently updated applications</h2>
            <p className="panel-sub">
              The latest files touched by the admissions team.
            </p>
          </div>
        </div>
        {data.recentApplications.length === 0 ? (
          <div className="empty-state empty-state--compact">
            <h2>No applications for this year</h2>
            <p>
              Convert a qualified enquiry or open an application to start the
              review workflow.
            </p>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">Applicant</th>
                  <th scope="col">Reference</th>
                  <th scope="col">Year</th>
                  <th scope="col">Requested class</th>
                  <th scope="col">Status</th>
                  <th scope="col">Updated</th>
                </tr>
              </thead>
              <tbody>
                {data.recentApplications.map((entry) => (
                  <tr key={entry.id}>
                    <td>
                      <Link
                        className="cell-name"
                        to={href(`/app/school/admissions/applications/${entry.id}`)}
                      >
                        {entry.studentName}
                      </Link>
                    </td>
                    <td>
                      <code className="ticket-ref">{entry.reference}</code>
                    </td>
                    <td className="cell-sub">{entry.yearName}</td>
                    <td className="cell-sub">{entry.className ?? "Not decided"}</td>
                    <td>
                      <span className={`status-pill ${entry.status}`}>
                        {entry.status.replace(/_/g, " ")}
                      </span>
                    </td>
                    <td className="cell-sub">{formatDateTime(entry.updatedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {!can("admissions.read") ? null : null}
    </>
  );
}
