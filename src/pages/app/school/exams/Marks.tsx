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
} from "../shared";
import {
  formatDate,
  MARKS_STATUS_LABELS,
  useAcademicYears,
  useExamOptions,
} from "./exam-shared";
import ExamSelect from "./ExamSelect";

export default function MarksIndex() {
  const { organizationId, schoolId, can, href } = useSchoolContext();
  const years = useAcademicYears(organizationId, schoolId);
  const [yearId, setYearId] = useState("");
  const effectiveYear =
    yearId || years?.years.find((row) => row.isActive)?.id || years?.years[0]?.id || "";
  const { exams, loading } = useExamOptions(organizationId, schoolId, effectiveYear);
  const [examId, setExamId] = useState("");
  const effectiveExam = examId || exams[0]?.id || "";

  const schedule = useQuery(
    api.examinations.examSchedule,
    organizationId && schoolId && effectiveExam
      ? {
          organizationId,
          schoolId,
          examId: effectiveExam as Id<"exams">,
          pageSize: 100,
        }
      : "skip",
  );

  if (!can("exam.read")) {
    return (
      <>
        <header className="page-head">
          <div>
            <p className="page-eyebrow">Examinations</p>
            <h1 className="page-title">Marks entry.</h1>
          </div>
        </header>
        <PermissionNotice action="view marks" />
      </>
    );
  }
  if (years === undefined || loading) {
    return <PageLoading label="Loading marks…" />;
  }

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">Examinations</p>
          <h1 className="page-title">Marks entry.</h1>
          <p className="page-lead">
            Enter marks per paper, then submit for moderation. Submitted and
            published marks are locked; corrections go back through review.
          </p>
        </div>
        <Link className="btn btn--secondary btn--sm" to={href("/app/school/examinations/review")}>
          Review queue
        </Link>
      </header>

      <section className="panel" aria-label="Selection" style={{ marginBottom: "1.5rem" }}>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="marks-year">Academic year</label>
            <select
              id="marks-year"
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
          <h2>No examinations yet</h2>
          <p>Marks entry starts once an examination has scheduled papers.</p>
        </div>
      ) : schedule === undefined ? (
        <PageLoading label="Loading papers…" />
      ) : schedule.items.length === 0 ? (
        <div className="empty-state">
          <h2>No papers scheduled</h2>
          <p>Schedule subject papers before entering marks.</p>
        </div>
      ) : (
        <section className="panel" aria-label="Papers">
          <div className="table-wrap">
            <table className="data-table">
              <caption className="sr-only">Papers and marks completion</caption>
              <thead>
                <tr>
                  <th scope="col">Paper</th>
                  <th scope="col">Class</th>
                  <th scope="col">Date</th>
                  <th scope="col">Students</th>
                  <th scope="col">Entered</th>
                  <th scope="col">Status</th>
                  <th scope="col">Action</th>
                </tr>
              </thead>
              <tbody>
                {schedule.items.map((row) => (
                  <tr key={row.id}>
                    <td>
                      <div className="cell-name">{row.subjectName}</div>
                      <div className="cell-sub">
                        {row.maxMarks} marks · {row.componentCount} component
                        {row.componentCount === 1 ? "" : "s"}
                      </div>
                    </td>
                    <td>
                      {row.className}
                      {row.sectionName ? ` · ${row.sectionName}` : ""}
                    </td>
                    <td>{formatDate(row.examDate)}</td>
                    <td>{row.rosterCount}</td>
                    <td>
                      {row.enteredMarks}/{row.expectedMarks}
                      {row.complete ? " · complete" : ""}
                    </td>
                    <td>
                      <StatusPill status={row.marksStatus} />
                      <div className="cell-sub">
                        {MARKS_STATUS_LABELS[row.marksStatus] ?? row.marksStatus}
                      </div>
                    </td>
                    <td>
                      <Link
                        className="btn btn--secondary btn--sm"
                        to={href(`/app/school/examinations/marks/${row.id}`)}
                      >
                        {row.marksStatus === "draft"
                          ? schedule.canEnterMarks
                            ? "Enter marks"
                            : "View"
                          : "View marks"}
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </>
  );
}
