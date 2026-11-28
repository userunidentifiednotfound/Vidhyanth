import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useState } from "react";
import { Link, useParams } from "react-router";
import { toast } from "sonner";
import {
  errorText,
  PageLoading,
  PermissionNotice,
  StatusPill,
  useSchoolContext,
} from "../shared";
import { formatDate, formatTime, MARKS_STATUS_LABELS } from "./exam-shared";

type Sheet = FunctionReturnType<typeof api.examinations.marksSheet>;

export default function MarksDetail() {
  const { id } = useParams();
  const { organizationId, schoolId, can, href } = useSchoolContext();
  const data = useQuery(
    api.examinations.marksSheet,
    organizationId && schoolId && id
      ? {
          organizationId,
          schoolId,
          examSubjectId: id as Id<"examSubjects">,
        }
      : "skip",
  );

  if (!can("exam.read")) {
    return (
      <>
        <header className="page-head">
          <div>
            <p className="page-eyebrow">Examinations</p>
            <h1 className="page-title">Marks.</h1>
          </div>
        </header>
        <PermissionNotice action="view marks" />
      </>
    );
  }
  if (data === undefined) return <PageLoading label="Loading marks sheet…" />;

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">Examinations</p>
          <h1 className="page-title">
            {data.examSubject.subjectName} · {data.examSubject.className}
            {data.examSubject.sectionName ? ` · ${data.examSubject.sectionName}` : ""}.
          </h1>
          <p className="page-lead">
            {data.examSubject.examName} · {formatDate(data.examSubject.examDate)} ·{" "}
            {formatTime(data.examSubject.startMinutes)} · out of{" "}
            {data.examSubject.maxMarks} (pass {data.examSubject.passingMarks})
          </p>
        </div>
        <div className="actions-row">
          <StatusPill status={data.examSubject.marksStatus} />
          <Link
            className="btn btn--secondary btn--sm"
            to={href(`/app/school/examinations/schedules/${data.examSubject.examId}`)}
          >
            Schedule detail
          </Link>
        </div>
      </header>

      {data.examSubject.reviewNote ? (
        <div className="notice" role="note">
          <strong>Review note:</strong> {data.examSubject.reviewNote}
        </div>
      ) : null}

      <p className="cell-sub" style={{ marginBottom: "1rem" }}>
        {MARKS_STATUS_LABELS[data.examSubject.marksStatus] ??
          data.examSubject.marksStatus}{" "}
        · {data.enteredMarks} of {data.expectedMarks} marks saved ·{" "}
        {data.examSubject.status === "inactive" ? "paper cancelled" : "paper active"}
      </p>

      <MarksGrid
        key={`${data.examSubject.id}-${data.examSubject.marksStatus}`}
        sheet={data}
        organizationId={organizationId!}
        schoolId={schoolId!}
      />
    </>
  );
}

function MarksGrid({
  sheet,
  organizationId,
  schoolId,
}: {
  sheet: Sheet;
  organizationId: Id<"organizations">;
  schoolId: Id<"schools">;
}) {
  const save = useMutation(api.examinations.saveMarks);
  const submit = useMutation(api.examinations.submitMarks);
  const review = useMutation(api.examinations.reviewMarks);
  const publish = useMutation(api.examinations.publishMarks);

  const components = sheet.components;
  const [values, setValues] = useState<Record<string, string>>(() => {
    const initial: Record<string, string> = {};
    for (const student of sheet.students) {
      for (const component of components) {
        const value = student.marks[component.id];
        if (value !== null && value !== undefined) {
          initial[`${student.studentId}:${component.id}`] = String(value);
        }
      }
    }
    return initial;
  });
  const [absent, setAbsent] = useState<Record<string, boolean>>(() => {
    const initial: Record<string, boolean> = {};
    for (const student of sheet.students) {
      const allNull = components.every(
        (component) =>
          student.marks[component.id] === null ||
          student.marks[component.id] === undefined,
      );
      if (student.entered > 0 && allNull) initial[student.studentId] = true;
    }
    return initial;
  });
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();

  const locked =
    sheet.examSubject.marksStatus !== "draft" ||
    sheet.examSubject.examStatus !== "published";

  function setValue(studentId: string, componentId: string, value: string) {
    setValues((current) => ({ ...current, [`${studentId}:${componentId}`]: value }));
  }

  async function onSave() {
    setBusy(true);
    setError(undefined);
    try {
      const entries: {
        studentId: Id<"students">;
        componentId: Id<"examComponents">;
        marks: number | null;
      }[] = [];
      for (const student of sheet.students) {
        if (absent[student.studentId]) {
          for (const component of components) {
            entries.push({
              studentId: student.studentId,
              componentId: component.id,
              marks: null,
            });
          }
          continue;
        }
        for (const component of components) {
          const raw = values[`${student.studentId}:${component.id}`]?.trim();
          if (!raw) continue;
          const value = Number(raw);
          if (!Number.isInteger(value) || value < 0 || value > component.maxMarks) {
            setError(
              `${student.name}: ${component.name} must be a whole number from 0 to ${component.maxMarks}.`,
            );
            setBusy(false);
            return;
          }
          entries.push({
            studentId: student.studentId,
            componentId: component.id,
            marks: value,
          });
        }
      }
      if (entries.length === 0) {
        setError("Enter at least one mark before saving.");
        setBusy(false);
        return;
      }
      await save({ organizationId, schoolId, examSubjectId: sheet.examSubject.id, entries });
      toast.success("Marks saved.");
    } catch (caught) {
      setError(errorText(caught, "Marks were not saved."));
    } finally {
      setBusy(false);
    }
  }

  async function onAction(action: "submit" | "approve" | "return" | "publish") {
    setBusy(true);
    setError(undefined);
    try {
      if (action === "submit") {
        await submit({ organizationId, schoolId, examSubjectId: sheet.examSubject.id });
        toast.success("Marks submitted for review.");
      } else if (action === "publish") {
        await publish({ organizationId, schoolId, examSubjectId: sheet.examSubject.id });
        toast.success("Marks published.");
      } else {
        await review({
          organizationId,
          schoolId,
          examSubjectId: sheet.examSubject.id,
          decision: action === "approve" ? "approved" : "returned",
          ...(note.trim() ? { note } : {}),
        });
        toast.success(action === "approve" ? "Marks approved." : "Marks returned.");
        setNote("");
      }
    } catch (caught) {
      setError(errorText(caught, "The action was not completed."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel" aria-label="Marks sheet">
      <div className="table-wrap">
        <table className="data-table">
          <caption className="sr-only">Marks sheet</caption>
          <thead>
            <tr>
              <th scope="col">Student</th>
              {components.map((component) => (
                <th key={component.id} scope="col">
                  {component.name} (/{component.maxMarks})
                </th>
              ))}
              <th scope="col">Total</th>
              <th scope="col">Absent</th>
            </tr>
          </thead>
          <tbody>
            {sheet.students.map((student) => {
              let total = 0;
              for (const component of components) {
                const raw = values[`${student.studentId}:${component.id}`];
                if (raw && raw.trim()) total += Number(raw) || 0;
              }
              return (
                <tr key={student.studentId}>
                  <td>
                    <div className="cell-name">{student.name}</div>
                    <div className="cell-sub">{student.admissionNumber}</div>
                  </td>
                  {components.map((component) => (
                    <td key={component.id}>
                      <input
                        aria-label={`${student.name} ${component.name}`}
                        type="number"
                        min={0}
                        max={component.maxMarks}
                        value={
                          absent[student.studentId]
                            ? ""
                            : (values[`${student.studentId}:${component.id}`] ?? "")
                        }
                        onChange={(event) =>
                          setValue(student.studentId, component.id, event.target.value)
                        }
                        disabled={locked || !sheet.canEnter || absent[student.studentId]}
                        style={{ maxWidth: "6rem" }}
                      />
                    </td>
                  ))}
                  <td>{absent[student.studentId] ? "Absent" : total}</td>
                  <td>
                    <input
                      type="checkbox"
                      aria-label={`${student.name} absent`}
                      checked={Boolean(absent[student.studentId])}
                      onChange={(event) =>
                        setAbsent((current) => ({
                          ...current,
                          [student.studentId]: event.target.checked,
                        }))
                      }
                      disabled={locked || !sheet.canEnter}
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {sheet.students.length === 0 ? (
        <p className="cell-sub">
          No active students are enrolled in this class and section.
        </p>
      ) : null}

      {error ? (
        <p className="field-error" role="alert">
          {error}
        </p>
      ) : null}

      <div className="actions-row" style={{ marginTop: "1rem" }}>
        {sheet.canEnter ? (
          <button
            type="button"
            className="btn btn--primary btn--sm"
            disabled={busy}
            onClick={onSave}
          >
            {busy ? "Saving…" : "Save marks"}
          </button>
        ) : null}
        {sheet.canEnter ? (
          <button
            type="button"
            className="btn btn--secondary btn--sm"
            disabled={busy || !sheet.complete}
            onClick={() => onAction("submit")}
          >
            Submit for review
          </button>
        ) : null}
        {sheet.canPublish ? (
          <button
            type="button"
            className="btn btn--primary btn--sm"
            disabled={busy}
            onClick={() => onAction("publish")}
          >
            Publish marks
          </button>
        ) : null}
      </div>

      {sheet.canReview ? (
        <div className="form-grid" style={{ marginTop: "1rem" }}>
          <div className="field field--full">
            <label htmlFor="review-note">Review note (required when returning)</label>
            <input
              id="review-note"
              value={note}
              onChange={(event) => setNote(event.target.value)}
              placeholder="Explain what needs correcting"
            />
          </div>
          <div className="field field--full">
            <div className="actions-row">
              <button
                type="button"
                className="btn btn--primary btn--sm"
                disabled={busy}
                onClick={() => onAction("approve")}
              >
                Approve marks
              </button>
              <button
                type="button"
                className="btn btn--secondary btn--sm"
                disabled={busy}
                onClick={() => onAction("return")}
              >
                Return for correction
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {locked ? (
        <p className="cell-sub">
          {sheet.examSubject.examStatus !== "published"
            ? "Marks entry opens once the examination is published."
            : "Marks are locked at this stage. Only a reviewer can return them."}
        </p>
      ) : null}
    </section>
  );
}
