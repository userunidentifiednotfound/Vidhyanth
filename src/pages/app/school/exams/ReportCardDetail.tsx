import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { Link, useParams } from "react-router";
import { toast } from "sonner";
import {
  errorText,
  PageLoading,
  PermissionNotice,
  useSchoolContext,
} from "../shared";
import { formatDate, percentText } from "./exam-shared";

export default function ReportCardDetail() {
  const { id } = useParams();
  const { organizationId, schoolId, can, href } = useSchoolContext();
  const data = useQuery(
    api.examinations.reportCardDetail,
    organizationId && schoolId && id
      ? {
          organizationId,
          schoolId,
          reportCardId: id as Id<"reportCards">,
        }
      : "skip",
  );
  const update = useMutation(api.examinations.updateReportCardRemarks);
  const [remarks, setRemarks] = useState("");
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);

  if (!can("exam.read")) {
    return (
      <>
        <header className="page-head">
          <div>
            <p className="page-eyebrow">Examinations</p>
            <h1 className="page-title">Report card.</h1>
          </div>
        </header>
        <PermissionNotice action="view report cards" />
      </>
    );
  }
  if (data === undefined) return <PageLoading label="Loading report card…" />;

  const snapshot = data.snapshot;
  const cardId = data.id;

  async function saveRemarks() {
    if (!organizationId || !schoolId) return;
    setBusy(true);
    try {
      await update({
        organizationId,
        schoolId,
        reportCardId: cardId,
        remarks,
      });
      toast.success("Remarks saved.");
      setEditing(false);
    } catch (caught) {
      toast.error(errorText(caught, "Remarks were not saved."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">Examinations</p>
          <h1 className="page-title">Report card {data.number}.</h1>
          <p className="page-lead">
            {snapshot.examName} · {snapshot.academicYearName} · generated{" "}
            {formatDate(data.generatedAt)}
            {data.publishedAt ? ` · published ${formatDate(data.publishedAt)}` : ""}
          </p>
        </div>
        <div className="actions-row">
          <Link
            className="btn btn--secondary btn--sm"
            to={href("/app/school/examinations/report-cards")}
          >
            All report cards
          </Link>
          <button
            type="button"
            className="btn btn--secondary btn--sm"
            onClick={() => window.print()}
          >
            Print
          </button>
        </div>
      </header>

      <section className="panel" aria-label="Report card">
        <div className="panel-head">
          <div>
            <h2 className="panel-title">{snapshot.schoolName}</h2>
            <p className="panel-sub">
              {data.school.city ? `${data.school.city} · ` : ""}
              {data.school.email}
              {data.school.phone ? ` · ${data.school.phone}` : ""}
            </p>
          </div>
          <div className="panel-sub">
            <div>
              <strong>{snapshot.studentName}</strong>
            </div>
            <div>{snapshot.admissionNumber}</div>
            <div>
              {snapshot.className}
              {snapshot.sectionName ? ` · Section ${snapshot.sectionName}` : ""}
            </div>
          </div>
        </div>

        <div className="table-wrap">
          <table className="data-table">
            <caption className="sr-only">Subject results</caption>
            <thead>
              <tr>
                <th scope="col">Subject</th>
                <th scope="col">Marks</th>
                <th scope="col">Percentage</th>
                <th scope="col">Grade</th>
                <th scope="col">Result</th>
              </tr>
            </thead>
            <tbody>
              {snapshot.subjectResults.map((row) => (
                <tr key={row.subjectName}>
                  <td>{row.subjectName}</td>
                  <td>
                    {row.marks}/{row.maxMarks}
                  </td>
                  <td>{percentText(row.percentage)}</td>
                  <td>{row.grade}</td>
                  <td>{row.passed ? "Pass" : "Fail"}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row">Total</th>
                <td>
                  {snapshot.totalMarks}/{snapshot.totalMax}
                </td>
                <td>{percentText(snapshot.percentage)}</td>
                <td>{snapshot.grade}</td>
                <td>{snapshot.resultStatus}</td>
              </tr>
            </tfoot>
          </table>
        </div>

        <p className="cell-sub" style={{ marginTop: "0.75rem" }}>
          {snapshot.rank ? `Class rank ${snapshot.rank} · ` : ""}
          Result {snapshot.resultStatus}
          {snapshot.points !== undefined ? ` · Grade points ${snapshot.points}` : ""}
        </p>

        <div style={{ marginTop: "1rem" }}>
          <h3 className="panel-title">Remarks</h3>
          {editing ? (
            <>
              <textarea
                aria-label="Report card remarks"
                rows={3}
                value={remarks}
                onChange={(event) => setRemarks(event.target.value)}
                style={{ width: "100%" }}
              />
              <div className="actions-row">
                <button
                  type="button"
                  className="btn btn--primary btn--sm"
                  disabled={busy}
                  onClick={saveRemarks}
                >
                  Save remarks
                </button>
                <button
                  type="button"
                  className="btn btn--secondary btn--sm"
                  onClick={() => setEditing(false)}
                >
                  Cancel
                </button>
              </div>
            </>
          ) : (
            <>
              <p className="cell-sub">{data.remarks || "No remarks recorded."}</p>
              {data.canManage ? (
                <button
                  type="button"
                  className="btn btn--secondary btn--sm"
                  onClick={() => {
                    setRemarks(data.remarks);
                    setEditing(true);
                  }}
                >
                  Edit remarks
                </button>
              ) : null}
            </>
          )}
        </div>
      </section>
    </>
  );
}
