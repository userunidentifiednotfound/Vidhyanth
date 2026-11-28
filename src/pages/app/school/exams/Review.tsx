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
  StatusPill,
  useSchoolContext,
} from "../shared";
import { formatDate, useAcademicYears, useExamOptions } from "./exam-shared";
import ExamSelect from "./ExamSelect";

export default function MarksReview() {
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
  const review = useMutation(api.examinations.reviewMarks);
  const publish = useMutation(api.examinations.publishMarks);

  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);

  if (!can("exam.read")) {
    return (
      <>
        <header className="page-head">
          <div>
            <p className="page-eyebrow">Examinations</p>
            <h1 className="page-title">Review queue.</h1>
          </div>
        </header>
        <PermissionNotice action="review examination marks" />
      </>
    );
  }
  if (years === undefined || loading) {
    return <PageLoading label="Loading review queue…" />;
  }

  const pending =
    schedule?.items.filter(
      (row) => row.marksStatus === "submitted" || row.marksStatus === "approved",
    ) ?? [];

  async function act(
    paperId: Id<"examSubjects">,
    action: "approved" | "returned" | "publish",
  ) {
    if (!organizationId || !schoolId) return;
    setBusyId(paperId);
    try {
      if (action === "publish") {
        await publish({ organizationId, schoolId, examSubjectId: paperId });
        toast.success("Marks published.");
      } else {
        const note = notes[paperId]?.trim() ?? "";
        if (action === "returned" && !note) {
          toast.error("Add a note explaining what needs correcting.");
          setBusyId(null);
          return;
        }
        await review({
          organizationId,
          schoolId,
          examSubjectId: paperId,
          decision: action,
          ...(note ? { note } : {}),
        });
        toast.success(action === "approved" ? "Marks approved." : "Marks returned.");
        setNotes((current) => ({ ...current, [paperId]: "" }));
      }
    } catch (caught) {
      toast.error(errorText(caught, "The review action did not complete."));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">Examinations</p>
          <h1 className="page-title">Review queue.</h1>
          <p className="page-lead">
            Submitted marks need a second pair of eyes before publication.
            Returning a paper reopens entry and keeps the note on the record.
          </p>
        </div>
        <Link className="btn btn--secondary btn--sm" to={href("/app/school/examinations/marks")}>
          Marks entry
        </Link>
      </header>

      <section className="panel" aria-label="Selection" style={{ marginBottom: "1.5rem" }}>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="review-year">Academic year</label>
            <select
              id="review-year"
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
          <p>Nothing is waiting for review.</p>
        </div>
      ) : schedule === undefined ? (
        <PageLoading label="Loading papers…" />
      ) : pending.length === 0 ? (
        <div className="empty-state">
          <h2>Review queue is empty</h2>
          <p>
            No submitted or approved papers for this examination. Enter and
            submit marks first.
          </p>
        </div>
      ) : (
        <section className="panel" aria-label="Pending papers">
          <div className="table-wrap">
            <table className="data-table">
              <caption className="sr-only">Papers awaiting review</caption>
              <thead>
                <tr>
                  <th scope="col">Paper</th>
                  <th scope="col">Class</th>
                  <th scope="col">Date</th>
                  <th scope="col">Status</th>
                  <th scope="col">Review note</th>
                  <th scope="col">Actions</th>
                </tr>
              </thead>
              <tbody>
                {pending.map((row) => (
                  <tr key={row.id}>
                    <td>{row.subjectName}</td>
                    <td>
                      {row.className}
                      {row.sectionName ? ` · ${row.sectionName}` : ""}
                    </td>
                    <td>{formatDate(row.examDate)}</td>
                    <td>
                      <StatusPill status={row.marksStatus} />
                    </td>
                    <td>
                      <input
                        aria-label={`Review note for ${row.subjectName}`}
                        value={notes[row.id] ?? ""}
                        onChange={(event) =>
                          setNotes((current) => ({
                            ...current,
                            [row.id]: event.target.value,
                          }))
                        }
                        placeholder="Optional for approval"
                        disabled={busyId === row.id}
                        style={{ minWidth: "12rem" }}
                      />
                    </td>
                    <td>
                      <div className="actions-row">
                        {row.marksStatus === "submitted" ? (
                          <>
                            <button
                              type="button"
                              className="btn btn--primary btn--sm"
                              disabled={busyId === row.id}
                              onClick={() => act(row.id, "approved")}
                            >
                              Approve
                            </button>
                            <button
                              type="button"
                              className="btn btn--secondary btn--sm"
                              disabled={busyId === row.id}
                              onClick={() => act(row.id, "returned")}
                            >
                              Return
                            </button>
                          </>
                        ) : null}
                        {row.marksStatus === "approved" ? (
                          <button
                            type="button"
                            className="btn btn--primary btn--sm"
                            disabled={busyId === row.id}
                            onClick={() => act(row.id, "publish")}
                          >
                            Publish
                          </button>
                        ) : null}
                        <Link
                          className="btn btn--secondary btn--sm"
                          to={href(`/app/school/examinations/marks/${row.id}`)}
                        >
                          Open
                        </Link>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {!can("exam.marks.review") && !can("exam.publish") ? (
        <p className="cell-sub" style={{ marginTop: "1rem" }}>
          You have read-only access to the review queue.
        </p>
      ) : null}
    </>
  );
}
