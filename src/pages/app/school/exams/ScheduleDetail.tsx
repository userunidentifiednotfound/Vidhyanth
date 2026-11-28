import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { Link, useParams } from "react-router";
import { toast } from "sonner";
import {
  errorText,
  FieldError,
  PageLoading,
  PermissionNotice,
  StatusPill,
  useSchoolContext,
} from "../shared";
import { formatDate, formatTime, MARKS_STATUS_LABELS } from "./exam-shared";

export default function ScheduleDetail() {
  const { id } = useParams();
  const { organizationId, schoolId, can, href } = useSchoolContext();
  const detail = useQuery(
    api.examinations.examDetail,
    organizationId && schoolId && id
      ? {
          organizationId,
          schoolId,
          examId: id as Id<"exams">,
        }
      : "skip",
  );

  const [paperId, setPaperId] = useState("");
  const components = useQuery(
    api.examinations.examComponents,
    organizationId && schoolId && paperId
      ? {
          organizationId,
          schoolId,
          examSubjectId: paperId as Id<"examSubjects">,
        }
      : "skip",
  );
  const createComponent = useMutation(api.examinations.createExamComponent);
  const updateComponent = useMutation(api.examinations.updateExamComponent);

  const [form, setForm] = useState({
    name: "",
    kind: "practical",
    maxMarks: "",
    passingMarks: "",
  });
  const [editing, setEditing] = useState<{
    id: string;
    name: string;
    maxMarks: string;
    passingMarks: string;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [fields, setFields] = useState<Record<string, string>>({});

  if (!can("exam.read")) {
    return (
      <>
        <header className="page-head">
          <div>
            <p className="page-eyebrow">Examinations</p>
            <h1 className="page-title">Schedule detail.</h1>
          </div>
        </header>
        <PermissionNotice action="view examination schedules" />
      </>
    );
  }
  if (detail === undefined) return <PageLoading label="Loading schedule…" />;

  const selectedPaper = detail.subjects.find((row) => row.id === paperId);

  async function addComponent() {
    if (!organizationId || !schoolId || !paperId) return;
    setBusy(true);
    setError(undefined);
    setFields({});
    try {
      await createComponent({
        organizationId,
        schoolId,
        examSubjectId: paperId as Id<"examSubjects">,
        name: form.name,
        kind: form.kind,
        maxMarks: Number(form.maxMarks),
        passingMarks: Number(form.passingMarks),
      });
      toast.success("Assessment component added.");
      setForm({ name: "", kind: "practical", maxMarks: "", passingMarks: "" });
    } catch (caught) {
      const next = (caught as { data?: { fields?: Record<string, string> } }).data?.fields;
      if (next) setFields(next);
      setError(errorText(caught, "The component was not added."));
    } finally {
      setBusy(false);
    }
  }

  async function saveComponent() {
    if (!organizationId || !schoolId || !editing) return;
    setBusy(true);
    setError(undefined);
    setFields({});
    try {
      await updateComponent({
        organizationId,
        schoolId,
        componentId: editing.id as Id<"examComponents">,
        name: editing.name,
        maxMarks: Number(editing.maxMarks),
        passingMarks: Number(editing.passingMarks),
      });
      toast.success("Component updated.");
      setEditing(null);
    } catch (caught) {
      const next = (caught as { data?: { fields?: Record<string, string> } }).data?.fields;
      if (next) setFields(next);
      setError(errorText(caught, "The component was not updated."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">Examinations</p>
          <h1 className="page-title">{detail.exam.name}.</h1>
          <p className="page-lead">
            {detail.exam.typeName} · {detail.exam.yearName}
            {detail.exam.termName ? ` · ${detail.exam.termName}` : ""} ·{" "}
            {formatDate(detail.exam.startDate)} – {formatDate(detail.exam.endDate)}
          </p>
        </div>
        <div className="actions-row">
          <StatusPill status={detail.exam.status} />
          <Link
            className="btn btn--secondary btn--sm"
            to={href("/app/school/examinations/schedules")}
          >
            All schedules
          </Link>
        </div>
      </header>

      {detail.exam.instructions ? (
        <div className="notice" role="note">
          {detail.exam.instructions}
        </div>
      ) : null}

      <div className="overview-grid" style={{ marginBottom: "1.5rem" }}>
        <section className="panel" aria-label="Classes in scope">
          <h2 className="panel-title">Classes in scope</h2>
          {detail.classes.length === 0 ? (
            <p className="cell-sub">No classes are attached to this examination.</p>
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <caption className="sr-only">Classes in scope</caption>
                <thead>
                  <tr>
                    <th scope="col">Class</th>
                    <th scope="col">Sections</th>
                    <th scope="col">Subjects</th>
                  </tr>
                </thead>
                <tbody>
                  {detail.classes.map((row) => (
                    <tr key={row.id}>
                      <td>{row.name}</td>
                      <td>{row.sections.map((entry) => entry.name).join(", ") || "—"}</td>
                      <td>{row.subjects.map((entry) => entry.name).join(", ") || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
        <section className="panel" aria-label="Configuration">
          <h2 className="panel-title">Configuration</h2>
          <p className="cell-sub">
            Default paper maximum: {detail.exam.defaultMaxMarks} · default pass:{" "}
            {detail.exam.defaultPassingMarks}
            {detail.exam.weightPercent !== null
              ? ` · weight ${(detail.exam.weightPercent / 100).toFixed(1)}%`
              : ""}
          </p>
          <p className="cell-sub">
            Results pass mark: {(detail.settings.passPercent / 100).toFixed(1)}% ·
            report card prefix <code>{detail.settings.reportCardPrefix}</code> ·
            rank {detail.settings.includeRank ? "shown" : "hidden"}
          </p>
          <p className="cell-sub">
            {detail.exam.resultComputedAt
              ? `Results last computed ${formatDate(detail.exam.resultComputedAt)}.`
              : "Results have not been computed for this examination yet."}
          </p>
        </section>
      </div>

      <section className="panel" aria-label="Papers">
        <h2 className="panel-title">Papers</h2>
        {detail.subjects.length === 0 ? (
          <div className="empty-state">
            <h2>No papers scheduled</h2>
            <p>
              Add the first paper from the schedules workspace; this examination
              cannot be published without one.
            </p>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <caption className="sr-only">Scheduled papers</caption>
              <thead>
                <tr>
                  <th scope="col">Subject</th>
                  <th scope="col">Class</th>
                  <th scope="col">Date</th>
                  <th scope="col">Time</th>
                  <th scope="col">Marks</th>
                  <th scope="col">Workflow</th>
                  <th scope="col">Actions</th>
                </tr>
              </thead>
              <tbody>
                {detail.subjects.map((row) => (
                  <tr key={row.id}>
                    <td>
                      <div className="cell-name">{row.subjectName}</div>
                      <div className="cell-sub">
                        {row.componentCount} component
                        {row.componentCount === 1 ? "" : "s"}
                        {row.venue ? ` · ${row.venue}` : ""}
                      </div>
                    </td>
                    <td>
                      {row.className}
                      {row.sectionName ? ` · ${row.sectionName}` : ""}
                    </td>
                    <td>{formatDate(row.examDate)}</td>
                    <td>
                      {formatTime(row.startMinutes)} · {row.durationMinutes}m
                    </td>
                    <td>
                      {row.maxMarks} / pass {row.passingMarks}
                    </td>
                    <td>
                      <StatusPill status={row.marksStatus} />
                      <div className="cell-sub">
                        {MARKS_STATUS_LABELS[row.marksStatus] ?? row.marksStatus}
                      </div>
                    </td>
                    <td>
                      <div className="actions-row">
                        <button
                          type="button"
                          className="btn btn--secondary btn--sm"
                          onClick={() =>
                            setPaperId((current) => (current === row.id ? "" : row.id))
                          }
                        >
                          {paperId === row.id ? "Hide components" : "Components"}
                        </button>
                        <Link
                          className="btn btn--secondary btn--sm"
                          to={href(`/app/school/examinations/marks/${row.id}`)}
                        >
                          Marks
                        </Link>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {selectedPaper ? (
        <section className="panel" aria-label="Assessment components" style={{ marginTop: "1.5rem" }}>
          <div className="panel-head">
            <div>
              <h2 className="panel-title">
                {selectedPaper.subjectName} · {selectedPaper.className}
              </h2>
              <p className="panel-sub">
                Component maximums cannot exceed {selectedPaper.maxMarks} and must
                total exactly {selectedPaper.maxMarks} before marks can be submitted.
              </p>
            </div>
          </div>
          {components === undefined ? (
            <PageLoading label="Loading components…" />
          ) : (
            <>
              <div className="table-wrap">
                <table className="data-table">
                  <caption className="sr-only">Assessment components</caption>
                  <thead>
                    <tr>
                      <th scope="col">Component</th>
                      <th scope="col">Type</th>
                      <th scope="col">Maximum</th>
                      <th scope="col">Pass</th>
                      <th scope="col">Entered</th>
                      <th scope="col">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {components.items.map((row) => (
                      <tr key={row.id}>
                        <td>{row.name}</td>
                        <td>{row.kind}</td>
                        <td>{row.maxMarks}</td>
                        <td>{row.passingMarks}</td>
                        <td>{row.enteredCount}</td>
                        <td>
                          {components.canManage ? (
                            <button
                              type="button"
                              className="btn btn--secondary btn--sm"
                              onClick={() =>
                                setEditing({
                                  id: row.id,
                                  name: row.name,
                                  maxMarks: String(row.maxMarks),
                                  passingMarks: String(row.passingMarks),
                                })
                              }
                            >
                              Edit
                            </button>
                          ) : (
                            "—"
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="cell-sub">
                Components total {components.totalMaxMarks} of{" "}
                {components.subjectMaxMarks} marks.
              </p>

              {editing ? (
                <div className="form-grid" style={{ marginTop: "1rem" }}>
                  <div className="field">
                    <label htmlFor="component-name">Component name</label>
                    <input
                      id="component-name"
                      value={editing.name}
                      onChange={(event) =>
                        setEditing({ ...editing, name: event.target.value })
                      }
                    />
                    <FieldError message={fields.name} />
                  </div>
                  <div className="field">
                    <label htmlFor="component-max">Maximum marks</label>
                    <input
                      id="component-max"
                      type="number"
                      min={1}
                      value={editing.maxMarks}
                      onChange={(event) =>
                        setEditing({ ...editing, maxMarks: event.target.value })
                      }
                    />
                    <FieldError message={fields.maxMarks} />
                  </div>
                  <div className="field">
                    <label htmlFor="component-pass">Passing marks</label>
                    <input
                      id="component-pass"
                      type="number"
                      min={0}
                      value={editing.passingMarks}
                      onChange={(event) =>
                        setEditing({ ...editing, passingMarks: event.target.value })
                      }
                    />
                  </div>
                  <div className="field field--full">
                    <div className="actions-row">
                      <button
                        type="button"
                        className="btn btn--primary btn--sm"
                        disabled={busy}
                        onClick={saveComponent}
                      >
                        Save component
                      </button>
                      <button
                        type="button"
                        className="btn btn--secondary btn--sm"
                        onClick={() => setEditing(null)}
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                </div>
              ) : null}

              {components.canManage ? (
                <>
                  <h3 className="panel-title" style={{ marginTop: "1.25rem" }}>
                    Add component
                  </h3>
                  <div className="form-grid">
                    <div className="field">
                      <label htmlFor="new-component-name">Name</label>
                      <input
                        id="new-component-name"
                        value={form.name}
                        onChange={(event) => setForm({ ...form, name: event.target.value })}
                        placeholder="Practical"
                      />
                      <FieldError message={fields.name} />
                    </div>
                    <div className="field">
                      <label htmlFor="new-component-kind">Assessment type</label>
                      <select
                        id="new-component-kind"
                        value={form.kind}
                        onChange={(event) => setForm({ ...form, kind: event.target.value })}
                      >
                        {[
                          "theory",
                          "practical",
                          "internal",
                          "oral",
                          "project",
                          "assignment",
                          "other",
                        ].map((kind) => (
                          <option key={kind} value={kind}>
                            {kind}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="field">
                      <label htmlFor="new-component-max">Maximum marks</label>
                      <input
                        id="new-component-max"
                        type="number"
                        min={1}
                        value={form.maxMarks}
                        onChange={(event) =>
                          setForm({ ...form, maxMarks: event.target.value })
                        }
                      />
                      <FieldError message={fields.maxMarks} />
                    </div>
                    <div className="field">
                      <label htmlFor="new-component-pass">Passing marks</label>
                      <input
                        id="new-component-pass"
                        type="number"
                        min={0}
                        value={form.passingMarks}
                        onChange={(event) =>
                          setForm({ ...form, passingMarks: event.target.value })
                        }
                      />
                    </div>
                  </div>
                  {error ? (
                    <p className="field-error" role="alert">
                      {error}
                    </p>
                  ) : null}
                  <div className="actions-row">
                    <button
                      type="button"
                      className="btn btn--primary btn--sm"
                      disabled={busy}
                      onClick={addComponent}
                    >
                      {busy ? "Saving…" : "Add component"}
                    </button>
                  </div>
                </>
              ) : null}
            </>
          )}
        </section>
      ) : null}
    </>
  );
}
