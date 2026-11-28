import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { downloadTextFile } from "@/lib/csv";
import { useMutation, useQuery } from "convex/react";
import { Link, useParams } from "react-router";
import { toast } from "sonner";
import {
  PageLoading,
  PermissionNotice,
  errorText,
  useSchoolContext,
} from "../../school/shared";
import { PortalEmpty, PortalHead, formatPercent } from "../shared";
import { QUIZ_STATUS_LABELS, formatQuizWhen, quizStatusClass } from "../quizShared";

function rateText(count: number, denominator: number): string {
  if (denominator === 0) return "—";
  return `${Math.round((count / denominator) * 100)}%`;
}

export default function FacultyQuizReport() {
  const params = useParams<{ id: string }>();
  const { organizationId, schoolId, href, can } = useSchoolContext();
  const quizId = params.id as Id<"quizzes"> | undefined;
  const exportCsv = useMutation(api.quizzes.quizReportCsv);

  const options = useQuery(
    api.quizzes.quizOptions,
    organizationId && schoolId ? { organizationId, schoolId } : "skip",
  );
  const data = useQuery(
    api.quizzes.quizReport,
    organizationId && schoolId && quizId
      ? { organizationId, schoolId, quizId }
      : "skip",
  );

  if (!can("quiz.report")) {
    return (
      <>
        <PortalHead eyebrow="Faculty workspace" title="Quiz report" />
        <PermissionNotice action="view quiz reports" />
      </>
    );
  }
  if (!quizId || data === undefined || options === undefined) {
    return <PageLoading label="Loading report…" />;
  }

  const timezone = options.timezone ?? "UTC";
  const den = data.denominators;

  async function download() {
    try {
      const result = await exportCsv({
        organizationId: organizationId!,
        schoolId: schoolId!,
        quizId: quizId!,
      });
      downloadTextFile(result.filename, result.csv);
      toast.success(
        result.truncated
          ? `Exported ${result.rowCount} rows (row limit reached).`
          : `Exported ${result.rowCount} rows.`,
      );
    } catch (err) {
      toast.error(errorText(err, "Export failed."));
    }
  }

  return (
    <>
      <div className="page-head">
        <div>
          <p className="page-eyebrow">
            <Link className="breadcrumb-link" to={href("/app/faculty/quizzes")}>
              Quizzes
            </Link>{" "}
            · Report
          </p>
          <h1 className="page-title">{data.quiz.title}</h1>
          <p className="page-lead">
            {formatQuizWhen(data.quiz.startsAt, timezone)} →{" "}
            {formatQuizWhen(data.quiz.endsAt, timezone)} ·{" "}
            <span className={quizStatusClass(data.quiz.status)}>
              {QUIZ_STATUS_LABELS[data.quiz.status] ?? data.quiz.status}
            </span>
          </p>
        </div>
        <div className="page-head-actions">
          <button type="button" className="btn btn--primary btn--sm" onClick={() => void download()}>
            Export CSV
          </button>
        </div>
      </div>

      <p className="muted-small" style={{ marginBottom: "1rem" }}>
        Participation denominators: <strong>{den.eligible}</strong> eligible
        enrolled students, <strong>{den.started}</strong> started,{" "}
        <strong>{den.submitted}</strong> submitted,{" "}
        <strong>{den.graded}</strong> fully graded,{" "}
        <strong>{den.missing}</strong> never started. Missing attempts are not
        counted as zeros anywhere in this report.
      </p>

      <div className="kpi-grid" style={{ marginBottom: "1.5rem" }}>
        <div className="kpi-card">
          <p className="kpi-title">Participation</p>
          <p className="kpi-value">{rateText(den.started, den.eligible)}</p>
          <p className="kpi-sub">
            {den.started} of {den.eligible} eligible
          </p>
        </div>
        <div className="kpi-card">
          <p className="kpi-title">Completion</p>
          <p className="kpi-value">{rateText(den.submitted, den.started)}</p>
          <p className="kpi-sub">
            {den.submitted} submitted of {den.started} started
          </p>
        </div>
        <div className="kpi-card">
          <p className="kpi-title">Average</p>
          <p className="kpi-value">
            {data.scores.average !== null ? `${data.scores.average}` : "—"}
          </p>
          <p className="kpi-sub">
            of {data.quiz.totalMarks} · over {data.scores.scoredCount} graded
          </p>
        </div>
        <div className="kpi-card">
          <p className="kpi-title">Range</p>
          <p className="kpi-value">
            {data.scores.lowest !== null && data.scores.highest !== null
              ? `${data.scores.lowest}–${data.scores.highest}`
              : "—"}
          </p>
          <p className="kpi-sub">
            {den.pendingGrading > 0
              ? `${den.pendingGrading} awaiting grading`
              : "all graded"}
          </p>
        </div>
      </div>

      <div className="panel" style={{ marginBottom: "1.5rem" }}>
        <div className="panel-head">
          <div>
            <p className="page-eyebrow">Question performance</p>
            <h2 className="panel-title">Item analysis</h2>
          </div>
          <p className="panel-sub">
            Correct rates use the number of students who answered each question
            as the denominator.
          </p>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th scope="col">#</th>
                <th scope="col">Question</th>
                <th scope="col">Marks</th>
                <th scope="col">Answered</th>
                <th scope="col">Correct</th>
                <th scope="col">Correct rate</th>
              </tr>
            </thead>
            <tbody>
              {data.questionStats.map((question, index) => (
                <tr key={question.questionId}>
                  <td>{index + 1}</td>
                  <td>
                    {question.text}
                    <div className="muted-small">{question.type.replace(/_/g, " ")}</div>
                  </td>
                  <td>{question.marks}</td>
                  <td>{question.answered}</td>
                  <td>
                    {question.type === "short_answer"
                      ? `${question.manualGradedCount} graded`
                      : question.correct}
                  </td>
                  <td>
                    {question.type === "short_answer"
                      ? question.manualAverage !== null
                        ? `avg ${question.manualAverage}`
                        : "—"
                      : formatPercent(question.correctRateBps)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="panel">
        <div className="panel-head">
          <div>
            <p className="page-eyebrow">Student outcomes</p>
            <h2 className="panel-title">
              {data.rows.length} enrolled student{data.rows.length === 1 ? "" : "s"}
            </h2>
          </div>
        </div>
        {data.rows.length === 0 ? (
          <PortalEmpty title="No enrolled students" body="No active enrollments for this section." />
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th scope="col">Student</th>
                  <th scope="col">State</th>
                  <th scope="col">Attempts</th>
                  <th scope="col">Best score</th>
                </tr>
              </thead>
              <tbody>
                {data.rows.map((row) => (
                  <tr key={row.studentId}>
                    <td>{row.studentName}</td>
                    <td>
                      <span className={quizStatusClass(row.attemptState)}>
                        {quizStatusClass(row.attemptState).includes("awaiting")
                          ? "Grading"
                          : row.attemptState.replace(/_/g, " ")}
                      </span>
                    </td>
                    <td>{row.attemptCount}</td>
                    <td>
                      {row.awarded !== null
                        ? `${row.awarded} / ${data.quiz.totalMarks} (${
                            data.quiz.totalMarks > 0
                              ? Math.round((row.awarded / data.quiz.totalMarks) * 100)
                              : 0
                          }%)`
                        : row.attemptState === "not_started"
                          ? "—"
                          : "pending"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {data.rowsTruncated ? (
          <p className="muted-small">
            Showing the first {data.rows.length} rows on screen; the CSV export
            carries up to the row limit.
          </p>
        ) : null}
      </div>
    </>
  );
}
