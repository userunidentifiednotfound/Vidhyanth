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
import {
  formatDate,
  percentText,
  useAcademicYears,
  useExamOptions,
} from "./exam-shared";
import ExamSelect from "./ExamSelect";

export default function ReportCards() {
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
  const cards = useQuery(
    api.examinations.reportCards,
    organizationId && schoolId && effectiveExam
      ? {
          organizationId,
          schoolId,
          examId: effectiveExam as Id<"exams">,
          ...(classId ? { classId: classId as Id<"classes"> } : {}),
          pageSize: 100,
        }
      : "skip",
  );
  const generate = useMutation(api.examinations.generateReportCards);
  const publish = useMutation(api.examinations.publishReportCards);

  if (!can("exam.read")) {
    return (
      <>
        <header className="page-head">
          <div>
            <p className="page-eyebrow">Examinations</p>
            <h1 className="page-title">Report cards.</h1>
          </div>
        </header>
        <PermissionNotice action="view report cards" />
      </>
    );
  }
  if (years === undefined || loading) {
    return <PageLoading label="Loading report cards…" />;
  }

  async function runGenerate() {
    if (!organizationId || !schoolId || !effectiveExam) return;
    setBusy(true);
    try {
      const outcome = await generate({
        organizationId,
        schoolId,
        examId: effectiveExam as Id<"exams">,
        ...(classId ? { classId: classId as Id<"classes"> } : {}),
      });
      toast.success(
        `${outcome.created} report card${outcome.created === 1 ? "" : "s"} generated` +
          (outcome.skipped > 0 ? `, ${outcome.skipped} already existed` : "") +
          (outcome.incomplete > 0 ? `, ${outcome.incomplete} incomplete skipped` : "") +
          ".",
      );
    } catch (caught) {
      toast.error(errorText(caught, "Report cards were not generated."));
    } finally {
      setBusy(false);
    }
  }

  async function runPublish() {
    if (!organizationId || !schoolId || !effectiveExam) return;
    setBusy(true);
    try {
      const outcome = await publish({
        organizationId,
        schoolId,
        examId: effectiveExam as Id<"exams">,
        ...(classId ? { classId: classId as Id<"classes"> } : {}),
      });
      toast.success(
        `${outcome.published} report card${outcome.published === 1 ? "" : "s"} published.`,
      );
    } catch (caught) {
      toast.error(errorText(caught, "Report cards were not published."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">Examinations</p>
          <h1 className="page-title">Report cards.</h1>
          <p className="page-lead">
            A report card is an immutable snapshot of a computed result at the
            moment it was generated. Regenerating never duplicates a card, and
            later grade-scale changes do not rewrite issued documents.
          </p>
        </div>
        <div className="actions-row">
          {cards?.canGenerate ? (
            <button
              type="button"
              className="btn btn--primary btn--sm"
              disabled={busy || !effectiveExam}
              onClick={runGenerate}
            >
              {busy ? "Working…" : "Generate cards"}
            </button>
          ) : null}
          {cards?.canPublish ? (
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              disabled={busy || !effectiveExam}
              onClick={runPublish}
            >
              Publish all
            </button>
          ) : null}
        </div>
      </header>

      <section className="panel" aria-label="Selection" style={{ marginBottom: "1.5rem" }}>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="cards-year">Academic year</label>
            <select
              id="cards-year"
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
          <ExamSelect
            exams={exams}
            value={effectiveExam}
            onChange={(value) => {
              setExamId(value);
              setClassId("");
            }}
          />
          <div className="field">
            <label htmlFor="cards-class">Class</label>
            <select
              id="cards-class"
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
          <p>Report cards are generated from computed examination results.</p>
        </div>
      ) : cards === undefined ? (
        <PageLoading label="Loading cards…" />
      ) : cards.items.length === 0 ? (
        <div className="empty-state">
          <h2>No report cards yet</h2>
          <p>
            Compute results for this examination first, then generate cards.
            Incomplete results are reported, never silently graded.
          </p>
        </div>
      ) : (
        <section className="panel" aria-label="Report cards">
          <div className="table-wrap">
            <table className="data-table">
              <caption className="sr-only">Generated report cards</caption>
              <thead>
                <tr>
                  <th scope="col">Card</th>
                  <th scope="col">Student</th>
                  <th scope="col">Class</th>
                  <th scope="col">Result</th>
                  <th scope="col">Grade</th>
                  <th scope="col">Rank</th>
                  <th scope="col">Generated</th>
                  <th scope="col">Status</th>
                </tr>
              </thead>
              <tbody>
                {cards.items.map((row) => (
                  <tr key={row.id}>
                    <td>
                      <Link
                        to={href(`/app/school/examinations/report-cards/${row.id}`)}
                        className="cell-name"
                      >
                        <code>{row.number}</code>
                      </Link>
                    </td>
                    <td>
                      <div className="cell-name">{row.studentName}</div>
                      <div className="cell-sub">{row.admissionNumber}</div>
                    </td>
                    <td>
                      {row.className}
                      {row.sectionName ? ` · ${row.sectionName}` : ""}
                    </td>
                    <td>
                      {percentText(row.percentage)} · {row.resultStatus}
                    </td>
                    <td>{row.grade}</td>
                    <td>{row.rank ?? "—"}</td>
                    <td>{formatDate(row.generatedAt)}</td>
                    <td>{row.publishedAt ? "Published" : "Generated"}</td>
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
