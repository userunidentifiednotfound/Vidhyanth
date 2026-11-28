import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useQuery } from "convex/react";
import { useState } from "react";
import { Link } from "react-router";
import {
  PageLoading,
  PermissionNotice,
  useSchoolContext,
} from "../shared";
import { percentText, useAcademicYears, useExamOptions } from "./exam-shared";
import ExamSelect from "./ExamSelect";

export default function ExaminationReports() {
  const { organizationId, schoolId, can, href } = useSchoolContext();
  const years = useAcademicYears(organizationId, schoolId);
  const [yearId, setYearId] = useState("");
  const effectiveYear =
    yearId || years?.years.find((row) => row.isActive)?.id || years?.years[0]?.id || "";
  const { exams, loading } = useExamOptions(organizationId, schoolId, effectiveYear);
  const [examId, setExamId] = useState("");
  const effectiveExam = examId || exams[0]?.id || "";

  const report = useQuery(
    api.examinations.examReports,
    organizationId && schoolId && effectiveExam
      ? {
          organizationId,
          schoolId,
          examId: effectiveExam as Id<"exams">,
        }
      : "skip",
  );

  if (!can("exam.report")) {
    return (
      <>
        <header className="page-head">
          <div>
            <p className="page-eyebrow">Examinations</p>
            <h1 className="page-title">Performance reports.</h1>
          </div>
        </header>
        <PermissionNotice action="view examination reports" />
      </>
    );
  }
  if (years === undefined || loading) {
    return <PageLoading label="Loading reports…" />;
  }

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">Examinations</p>
          <h1 className="page-title">Performance reports.</h1>
          <p className="page-lead">
            Calculated from computed results only. Pass rates use completed
            results; incomplete results are counted separately and excluded from
            averages so partial data never inflates performance.
          </p>
        </div>
        <Link className="btn btn--secondary btn--sm" to={href("/app/school/examinations/results")}>
          Results
        </Link>
      </header>

      <section className="panel" aria-label="Selection" style={{ marginBottom: "1.5rem" }}>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="perf-year">Academic year</label>
            <select
              id="perf-year"
              value={effectiveYear}
              onChange={(event) => {
                setYearId(event.target.value);
                setExamId("");
              }}
            >
              {years.years.map((row) => (
                <option key={row.id} value={row.id}>
                  {row.name}
                  {row.isActive ? " (active)" : ""}
                </option>
              ))}
            </select>
          </div>
          <ExamSelect exams={exams} value={effectiveExam} onChange={setExamId} />
        </div>
      </section>

      {exams.length === 0 ? (
        <div className="empty-state">
          <h2>No examinations</h2>
          <p>Performance reports appear after results are computed.</p>
        </div>
      ) : report === undefined ? (
        <PageLoading label="Loading report…" />
      ) : !report.computed ? (
        <div className="empty-state">
          <h2>No computed results</h2>
          <p>
            This examination has no results yet. Publish marks, then compute
            results before reading performance.
          </p>
        </div>
      ) : (
        <>
          <div className="kpi-grid">
            <div className="kpi-card">
              <div className="kpi-head">
                <span className="kpi-title">Students</span>
              </div>
              <p className="kpi-value">{report.summary.students}</p>
              <p className="kpi-sub">
                {report.summary.pass} pass · {report.summary.fail} fail ·{" "}
                {report.summary.incomplete} incomplete
              </p>
            </div>
            <div className="kpi-card">
              <div className="kpi-head">
                <span className="kpi-title">Pass rate</span>
              </div>
              <p className="kpi-value">{percentText(report.summary.passPercent)}</p>
              <p className="kpi-sub">Completed results only</p>
            </div>
            <div className="kpi-card">
              <div className="kpi-head">
                <span className="kpi-title">Average</span>
              </div>
              <p className="kpi-value">{percentText(report.summary.averagePercent)}</p>
              <p className="kpi-sub">
                Highest {percentText(report.summary.highestPercent)}
              </p>
            </div>
          </div>

          <div className="overview-grid">
            <section className="panel" aria-label="Subject performance">
              <h2 className="panel-title">By subject</h2>
              {report.bySubject.length === 0 ? (
                <p className="cell-sub">No subject results in the snapshot.</p>
              ) : (
                <div className="table-wrap">
                  <table className="data-table">
                    <caption className="sr-only">Subject performance</caption>
                    <thead>
                      <tr>
                        <th scope="col">Subject</th>
                        <th scope="col">Students</th>
                        <th scope="col">Average</th>
                        <th scope="col">Pass rate</th>
                      </tr>
                    </thead>
                    <tbody>
                      {report.bySubject.map((row) => (
                        <tr key={row.subjectName}>
                          <td>{row.subjectName}</td>
                          <td>{row.students}</td>
                          <td>{percentText(row.averagePercent)}</td>
                          <td>{percentText(row.passPercent)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <section className="panel" aria-label="Class performance">
              <h2 className="panel-title">By class</h2>
              {report.byClass.length === 0 ? (
                <p className="cell-sub">No class results in the snapshot.</p>
              ) : (
                <div className="table-wrap">
                  <table className="data-table">
                    <caption className="sr-only">Class performance</caption>
                    <thead>
                      <tr>
                        <th scope="col">Class</th>
                        <th scope="col">Students</th>
                        <th scope="col">Average</th>
                        <th scope="col">Pass rate</th>
                      </tr>
                    </thead>
                    <tbody>
                      {report.byClass.map((row) => (
                        <tr key={row.className}>
                          <td>{row.className}</td>
                          <td>{row.students}</td>
                          <td>{percentText(row.averagePercent)}</td>
                          <td>{percentText(row.passPercent)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>

          <div className="overview-grid" style={{ marginTop: "1.5rem" }}>
            <section className="panel" aria-label="Grade distribution">
              <h2 className="panel-title">Grade distribution</h2>
              <div className="table-wrap">
                <table className="data-table">
                  <caption className="sr-only">Grade distribution</caption>
                  <thead>
                    <tr>
                      <th scope="col">Grade</th>
                      <th scope="col">Students</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.gradeDistribution.map((row) => (
                      <tr key={row.grade}>
                        <td>{row.grade}</td>
                        <td>{row.count}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
            <section className="panel" aria-label="Toppers">
              <h2 className="panel-title">Top results</h2>
              {report.toppers.length === 0 ? (
                <p className="cell-sub">No completed results yet.</p>
              ) : (
                <div className="table-wrap">
                  <table className="data-table">
                    <caption className="sr-only">Top results</caption>
                    <thead>
                      <tr>
                        <th scope="col">Rank</th>
                        <th scope="col">Student</th>
                        <th scope="col">Class</th>
                        <th scope="col">Percentage</th>
                      </tr>
                    </thead>
                    <tbody>
                      {report.toppers.map((row, index) => (
                        <tr key={`${row.studentName}-${index}`}>
                          <td>{row.rank ?? index + 1}</td>
                          <td>{row.studentName}</td>
                          <td>{row.className}</td>
                          <td>{percentText(row.percentage)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
        </>
      )}
    </>
  );
}
