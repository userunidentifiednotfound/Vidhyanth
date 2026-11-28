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
import { useAcademicYears, useExamOptions } from "./exam-shared";
import ExamSelect from "./ExamSelect";

export default function ExaminationSubjects() {
  const { organizationId, schoolId, can, href } = useSchoolContext();
  const years = useAcademicYears(organizationId, schoolId);
  const [yearId, setYearId] = useState("");
  const effectiveYear =
    yearId || years?.years.find((row) => row.isActive)?.id || years?.years[0]?.id || "";
  const { exams, loading } = useExamOptions(organizationId, schoolId, effectiveYear);
  const [examId, setExamId] = useState("");
  const effectiveExam = examId || exams[0]?.id || "";

  const detail = useQuery(
    api.examinations.examDetail,
    organizationId && schoolId && effectiveExam
      ? {
          organizationId,
          schoolId,
          examId: effectiveExam as Id<"exams">,
        }
      : "skip",
  );

  if (!can("exam.read")) {
    return (
      <>
        <header className="page-head">
          <div>
            <p className="page-eyebrow">Examinations</p>
            <h1 className="page-title">Subject coverage.</h1>
          </div>
        </header>
        <PermissionNotice action="view examination subjects" />
      </>
    );
  }
  if (years === undefined || loading) {
    return <PageLoading label="Loading subject coverage…" />;
  }

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">Examinations</p>
          <h1 className="page-title">Subject coverage.</h1>
          <p className="page-lead">
            Which subjects are scheduled for each class, and how many papers are
            still missing. A dash means the subject is not assigned to that class
            in the Subjects module — fix that first.
          </p>
        </div>
        <Link className="btn btn--secondary btn--sm" to={href("/app/school/examinations/schedules")}>
          Schedule papers
        </Link>
      </header>

      <section className="panel" aria-label="Selection" style={{ marginBottom: "1.5rem" }}>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="coverage-year">Academic year</label>
            <select
              id="coverage-year"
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
          <h2>No examinations configured</h2>
          <p>Create an examination to see its subject coverage.</p>
        </div>
      ) : detail === undefined ? (
        <PageLoading label="Loading coverage…" />
      ) : detail.classes.length === 0 ? (
        <div className="empty-state">
          <h2>No classes in scope</h2>
          <p>Edit the examination to attach classes.</p>
        </div>
      ) : (
        <div className="overview-grid">
          {detail.classes.map((cls) => {
            const subjects = cls.subjects;
            return (
              <section key={cls.id} className="panel" aria-label={`${cls.name} coverage`}>
                <h2 className="panel-title">{cls.name}</h2>
                {subjects.length === 0 ? (
                  <p className="cell-sub">
                    No subjects are assigned to this class. Add them in Academics
                    → Subjects.
                  </p>
                ) : (
                  <div className="table-wrap">
                    <table className="data-table">
                      <caption className="sr-only">
                        Subjects for {cls.name}
                      </caption>
                      <thead>
                        <tr>
                          <th scope="col">Subject</th>
                          <th scope="col">Papers</th>
                          <th scope="col">Sections</th>
                        </tr>
                      </thead>
                      <tbody>
                        {subjects.map((subject) => {
                          const papers = detail.subjects.filter(
                            (row) =>
                              row.classId === cls.id && row.subjectId === subject.id,
                          );
                          return (
                            <tr key={subject.id}>
                              <td>
                                <div className="cell-name">{subject.name}</div>
                                <div className="cell-sub">
                                  <code>{subject.code}</code>
                                </div>
                              </td>
                              <td>{papers.length === 0 ? "Not scheduled" : papers.length}</td>
                              <td>
                                {papers.length === 0
                                  ? "—"
                                  : papers
                                      .map((row) => row.sectionName ?? "Whole class")
                                      .join(", ")}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}
    </>
  );
}
