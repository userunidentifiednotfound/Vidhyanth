import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import {
  errorText,
  PageLoading,
  PermissionNotice,
  useSchoolContext,
} from "../shared";
import { percentText, useAcademicYears, useExamOptions } from "./exam-shared";
import ExamSelect from "./ExamSelect";

export default function ExaminationResults() {
  const { organizationId, schoolId, can, href } = useSchoolContext();
  const years = useAcademicYears(organizationId, schoolId);
  const [yearId, setYearId] = useState("");
  const effectiveYear =
    yearId || years?.years.find((row) => row.isActive)?.id || years?.years[0]?.id || "";
  const { exams, loading } = useExamOptions(organizationId, schoolId, effectiveYear);
  const [examId, setExamId] = useState("");
  const effectiveExam = examId || exams[0]?.id || "";
  const [classId, setClassId] = useState("");
  const [busy, setBusy] = useState(false);

  const detail = useQuery(
    api.examinations.examDetail,
    organizationId && schoolId && effectiveExam
      ? { organizationId, schoolId, examId: effectiveExam as Id<"exams"> }
      : "skip",
  );
  const results = useQuery(
    api.examinations.examResults,
    organizationId && schoolId && effectiveExam
      ? {
          organizationId,
          schoolId,
          examId: effectiveExam as Id<"exams">,
          ...(classId ? { classId: classId as Id<"classes"> } : {}),
        }
      : "skip",
  );
  const compute = useMutation(api.examinations.computeResults);

  if (!can("exam.read")) {
    return (
      <>
        <header className="page-head">
          <div>
            <p className="page-eyebrow">Examinations</p>
            <h1 className="page-title">Results.</h1>
          </div>
        </header>
        <PermissionNotice action="view examination results" />
      </>
    );
  }
  if (years === undefined || loading) {
    return <PageLoading label="Loading results…" />;
  }

  async function runCompute() {
    if (!organizationId || !schoolId || !effectiveExam) return;
    setBusy(true);
    try {
      const outcome = await compute({
        organizationId,
        schoolId,
        examId: effectiveExam as Id<"exams">,
        ...(classId ? { classId: classId as Id<"classes"> } : {}),
      });
      toast.success(
        `Computed ${outcome.computed} result${outcome.computed === 1 ? "" : "s"}${
          outcome.incomplete > 0 ? ` (${outcome.incomplete} incomplete)` : ""
        }.`,
      );
    } catch (caught) {
      toast.error(errorText(caught, "Results were not computed."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">Examinations</p>
          <h1 className="page-title">Results.</h1>
          <p className="page-lead">
            Results are derived from published marks only. Recomputing is safe
            and refreshes grades and ranks from the current default grade scale;
            completed report cards keep their issued snapshot.
          </p>
        </div>
        <div className="actions-row">
          <Link className="btn btn--secondary btn--sm" to={href("/app/school/examinations/report-cards")}>
            Report cards
          </Link>
          {results?.canCompute ? (
            <button
              type="button"
              className="btn btn--primary btn--sm"
              disabled={busy || !effectiveExam}
              onClick={runCompute}
            >
              {busy ? "Computing…" : "Compute results"}
            </button>
          ) : null}
        </div>
      </header>

      <section className="panel" aria-label="Selection" style={{ marginBottom: "1.5rem" }}>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="results-year">Academic year</label>
            <select
              id="results-year"
              value={effectiveYear}
              onChange={(event) => {
                setYearId(event.target.value);
                setExamId("");
                setClassId("");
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
          <ExamSelect exams={exams} value={effectiveExam} onChange={(value) => {
            setExamId(value);
            setClassId("");
          }} />
          <div className="field">
            <label htmlFor="results-class">Class</label>
            <select
              id="results-class"
              value={classId}
              onChange={(event) => setClassId(event.target.value)}
              disabled={!detail}
            >
              <option value="">All classes</option>
              {detail?.classes.map((row) => (
                <option key={row.id} value={row.id}>
                  {row.name}
                </option>
              ))}
            </select>
          </div>
        </div>
      </section>

      {exams.length === 0 ? (
        <div className="empty-state">
          <h2>No examinations</h2>
          <p>Results appear once an examination has published marks.</p>
        </div>
      ) : results === undefined ? (
        <PageLoading label="Loading results…" />
      ) : results.items.length === 0 ? (
        <div className="empty-state">
          <h2>No results computed</h2>
          <p>
            Once every scheduled paper has published marks, use “Compute
            results” to derive totals, grades and ranks. Nothing is estimated.
          </p>
        </div>
      ) : (
        <>
          <div className="kpi-grid">
            <div className="kpi-card">
              <div className="kpi-head">
                <span className="kpi-title">Students</span>
              </div>
              <p className="kpi-value">{results.summary.total}</p>
              <p className="kpi-sub">
                {results.summary.pass} pass · {results.summary.fail} fail ·{" "}
                {results.summary.incomplete} incomplete
              </p>
            </div>
            <div className="kpi-card">
              <div className="kpi-head">
                <span className="kpi-title">Pass rate</span>
              </div>
              <p className="kpi-value">{percentText(results.summary.passPercent)}</p>
              <p className="kpi-sub">Completed results only</p>
            </div>
            <div className="kpi-card">
              <div className="kpi-head">
                <span className="kpi-title">Average</span>
              </div>
              <p className="kpi-value">{percentText(results.summary.averagePercent)}</p>
              <p className="kpi-sub">Across completed results</p>
            </div>
          </div>

          <section className="panel" aria-label="Result rows">
            <div className="table-wrap">
              <table className="data-table">
                <caption className="sr-only">Examination results</caption>
                <thead>
                  <tr>
                    <th scope="col">Rank</th>
                    <th scope="col">Student</th>
                    <th scope="col">Class</th>
                    <th scope="col">Marks</th>
                    <th scope="col">Percentage</th>
                    <th scope="col">Grade</th>
                    <th scope="col">Result</th>
                  </tr>
                </thead>
                <tbody>
                  {results.items.map((row) => (
                    <tr key={row.id}>
                      <td>{row.rank ?? "—"}</td>
                      <td>
                        <div className="cell-name">{row.studentName}</div>
                        <div className="cell-sub">{row.admissionNumber}</div>
                      </td>
                      <td>
                        {row.className}
                        {row.sectionName ? ` · ${row.sectionName}` : ""}
                      </td>
                      <td>
                        {row.totalMarks}/{row.totalMax}
                      </td>
                      <td>{percentText(row.percentage)}</td>
                      <td>{row.grade}</td>
                      <td>{row.resultStatus}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </>
  );
}
