import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useQuery } from "convex/react";
import { useState } from "react";
import { Link } from "react-router";
import {
  PageLoading,
  PermissionNotice,
  StatusPill,
  useSchoolContext,
} from "./shared";
import { formatDate, percentText } from "./exams/exam-shared";

export default function Examinations() {
  const { organizationId, schoolId, can, href } = useSchoolContext();
  const [yearId, setYearId] = useState("");

  const overview = useQuery(
    api.examinations.examOverview,
    organizationId && schoolId
      ? {
          organizationId,
          schoolId,
          ...(yearId ? { academicYearId: yearId as Id<"academicYears"> } : {}),
        }
      : "skip",
  );

  if (!can("exam.read")) {
    return (
      <>
        <header className="page-head">
          <div>
            <p className="page-eyebrow">Examinations</p>
            <h1 className="page-title">Examinations.</h1>
          </div>
        </header>
        <PermissionNotice action="view examinations" />
      </>
    );
  }

  if (overview === undefined) {
    return <PageLoading label="Loading examinations…" />;
  }

  const effectiveYear = yearId || overview.filters.selectedYearId || "";

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">Examinations</p>
          <h1 className="page-title">Examination control room.</h1>
          <p className="page-lead">
            Schedules, marks entry, moderation, results and report cards.
            Every figure here is counted from saved records — empty states mean
            nothing has been configured yet.
          </p>
        </div>
      </header>

      <section className="panel" aria-label="Academic year filter" style={{ marginBottom: "1.5rem" }}>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="exam-overview-year">Academic year</label>
            <select
              id="exam-overview-year"
              value={effectiveYear}
              onChange={(event) => setYearId(event.target.value)}
            >
              {overview.filters.years.map((year) => (
                <option key={year.id} value={year.id}>
                  {year.name}
                  {year.isActive ? " (active)" : ""}
                </option>
              ))}
            </select>
          </div>
        </div>
      </section>

      {overview.empty ? (
        <div className="empty-state">
          <h2>No examinations configured</h2>
          <p>
            Create examination types, define an examination for this academic
            year, then schedule subject papers. Nothing is estimated: this
            dashboard stays empty until real records exist.
          </p>
          {overview.canManage ? (
            <div className="actions-row">
              <Link className="btn btn--primary btn--sm" to={href("/app/school/examinations/types")}>
                Add examination types
              </Link>
              <Link className="btn btn--secondary btn--sm" to={href("/app/school/examinations/exams")}>
                Create an examination
              </Link>
            </div>
          ) : null}
        </div>
      ) : (
        <>
          <div className="kpi-grid">
            <div className="kpi-card">
              <div className="kpi-head">
                <span className="kpi-title">Examinations</span>
              </div>
              <p className="kpi-value">{overview.exams.total}</p>
              <p className="kpi-sub">
                {overview.exams.draft} draft · {overview.exams.published} open ·{" "}
                {overview.exams.completed} completed
              </p>
            </div>
            <div className="kpi-card">
              <div className="kpi-head">
                <span className="kpi-title">Scheduled papers</span>
              </div>
              <p className="kpi-value">{overview.schedule.subjects}</p>
              <p className="kpi-sub">
                {overview.schedule.published} published · {overview.pendingReview}{" "}
                awaiting review
              </p>
            </div>
            <div className="kpi-card">
              <div className="kpi-head">
                <span className="kpi-title">Marks published</span>
              </div>
              <p className="kpi-value">
                {percentText(overview.schedule.completionPercent)}
              </p>
              <p className="kpi-sub">
                {overview.schedule.draft} pending · {overview.schedule.submitted}{" "}
                submitted · {overview.schedule.approved} approved
              </p>
            </div>
            <div className="kpi-card">
              <div className="kpi-head">
                <span className="kpi-title">Results computed</span>
              </div>
              <p className="kpi-value">{overview.results.total}</p>
              <p className="kpi-sub">
                {overview.results.pass} pass · {overview.results.fail} fail ·{" "}
                {overview.results.incomplete} incomplete
              </p>
            </div>
            <div className="kpi-card">
              <div className="kpi-head">
                <span className="kpi-title">Report cards</span>
              </div>
              <p className="kpi-value">{overview.reportCards.generated}</p>
              <p className="kpi-sub">
                {overview.reportCards.published} published ·{" "}
                {overview.reportCards.pending} generated
              </p>
            </div>
          </div>

          <div className="overview-grid">
            <section className="panel" aria-label="Upcoming examinations">
              <h2 className="panel-title">Upcoming examinations</h2>
              {overview.upcoming.length === 0 ? (
                <p className="cell-sub">No examination starts today or later.</p>
              ) : (
                <div className="table-wrap">
                  <table className="data-table">
                    <caption className="sr-only">Upcoming examinations</caption>
                    <thead>
                      <tr>
                        <th scope="col">Examination</th>
                        <th scope="col">Starts</th>
                        <th scope="col">Ends</th>
                        <th scope="col">Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {overview.upcoming.map((exam) => (
                        <tr key={exam.id}>
                          <td>
                            <Link to={href(`/app/school/examinations/schedules/${exam.id}`)}>
                              {exam.name}
                            </Link>
                          </td>
                          <td>{formatDate(exam.startDate)}</td>
                          <td>{formatDate(exam.endDate)}</td>
                          <td>
                            <StatusPill status={exam.status} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <section className="panel" aria-label="Classes with unpublished marks">
              <h2 className="panel-title">Marks still open</h2>
              {overview.incompleteClasses.length === 0 ? (
                <p className="cell-sub">
                  Every scheduled paper has published marks.
                </p>
              ) : (
                <div className="table-wrap">
                  <table className="data-table">
                    <caption className="sr-only">
                      Classes with unpublished marks
                    </caption>
                    <thead>
                      <tr>
                        <th scope="col">Examination</th>
                        <th scope="col">Class</th>
                        <th scope="col">Papers open</th>
                      </tr>
                    </thead>
                    <tbody>
                      {overview.incompleteClasses.map((row) => (
                        <tr key={`${row.examId}-${row.className}`}>
                          <td>{row.examName}</td>
                          <td>{row.className}</td>
                          <td>{row.pendingSubjects}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>

          <section className="panel" aria-label="Examination shortcuts" style={{ marginTop: "1.5rem" }}>
            <h2 className="panel-title">Workspaces</h2>
            <div className="actions-row">
              <Link className="btn btn--secondary btn--sm" to={href("/app/school/examinations/types")}>
                Types & grade scales
              </Link>
              <Link className="btn btn--secondary btn--sm" to={href("/app/school/examinations/exams")}>
                Examinations
              </Link>
              <Link className="btn btn--secondary btn--sm" to={href("/app/school/examinations/schedules")}>
                Schedules
              </Link>
              <Link className="btn btn--secondary btn--sm" to={href("/app/school/examinations/subjects")}>
                Subject coverage
              </Link>
              <Link className="btn btn--secondary btn--sm" to={href("/app/school/examinations/marks")}>
                Marks entry
              </Link>
              <Link className="btn btn--secondary btn--sm" to={href("/app/school/examinations/review")}>
                Review & publish
              </Link>
              <Link className="btn btn--secondary btn--sm" to={href("/app/school/examinations/results")}>
                Results
              </Link>
              <Link className="btn btn--secondary btn--sm" to={href("/app/school/examinations/report-cards")}>
                Report cards
              </Link>
              <Link className="btn btn--secondary btn--sm" to={href("/app/school/examinations/reports")}>
                Performance reports
              </Link>
              <Link className="btn btn--secondary btn--sm" to={href("/app/school/examinations/settings")}>
                Settings
              </Link>
            </div>
          </section>
        </>
      )}
    </>
  );
}
