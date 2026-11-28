import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import {
  errorText,
  FieldError,
  PageLoading,
  PermissionNotice,
  StatusPill,
  useSchoolContext,
} from "../shared";
import {
  formatDate,
  formatTime,
  MARKS_STATUS_LABELS,
  parseDateInput,
  parseTimeInput,
  toDateInput,
  useAcademicYears,
  useExamOptions,
} from "./exam-shared";
import ExamSelect from "./ExamSelect";

export default function ExaminationSchedules() {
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
  const create = useMutation(api.examinations.createExamSubject);

  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({
    classId: "",
    sectionId: "",
    subjectId: "",
    date: "",
    start: "09:00",
    duration: "120",
    maxMarks: "100",
    passingMarks: "33",
    venue: "",
    instructions: "",
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [fields, setFields] = useState<Record<string, string>>({});

  if (!can("exam.read") || !can("exam.schedule.manage")) {
    return (
      <>
        <header className="page-head">
          <div>
            <p className="page-eyebrow">Examinations</p>
            <h1 className="page-title">Schedules.</h1>
          </div>
        </header>
        <PermissionNotice action="manage examination schedules" />
      </>
    );
  }
  if (years === undefined || loading) {
    return <PageLoading label="Loading schedules…" />;
  }

  const selectedClass = detail?.classes.find((row) => row.id === form.classId);

  async function submit() {
    if (!organizationId || !schoolId || !effectiveExam) return;
    const date = parseDateInput(form.date);
    if (date === null) {
      setError("Choose the examination date.");
      return;
    }
    if (!form.classId || !form.subjectId) {
      setError("Choose a class and subject.");
      return;
    }
    setBusy(true);
    setError(undefined);
    setFields({});
    try {
      await create({
        organizationId,
        schoolId,
        examId: effectiveExam as Id<"exams">,
        classId: form.classId as Id<"classes">,
        ...(form.sectionId ? { sectionId: form.sectionId as Id<"sections"> } : {}),
        subjectId: form.subjectId as Id<"subjects">,
        examDate: date,
        ...(form.start ? { startMinutes: parseTimeInput(form.start) } : {}),
        durationMinutes: Number(form.duration),
        maxMarks: Number(form.maxMarks),
        passingMarks: Number(form.passingMarks),
        ...(form.venue.trim() ? { venue: form.venue } : {}),
        ...(form.instructions.trim() ? { instructions: form.instructions } : {}),
      });
      toast.success("Paper scheduled.");
      setOpen(false);
    } catch (caught) {
      const next = (caught as { data?: { fields?: Record<string, string> } }).data?.fields;
      if (next) setFields(next);
      setError(errorText(caught, "The paper was not scheduled."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">Examinations</p>
          <h1 className="page-title">Schedules.</h1>
          <p className="page-lead">
            Subject-wise papers with dates, times and marks. Each paper starts
            with a Theory component that can be split into practical or internal
            assessments while marks are still a draft.
          </p>
        </div>
        <div className="actions-row">
          <Link className="btn btn--secondary btn--sm" to={href("/app/school/examinations")}>
            Examination dashboard
          </Link>
        </div>
      </header>

      <section className="panel" aria-label="Selection" style={{ marginBottom: "1.5rem" }}>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="schedule-year">Academic year</label>
            <select
              id="schedule-year"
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
          <h2>No examinations for this year</h2>
          <p>Create an examination before scheduling papers.</p>
          <Link className="btn btn--primary btn--sm" to={href("/app/school/examinations/exams")}>
            Create an examination
          </Link>
        </div>
      ) : detail === undefined ? (
        <PageLoading label="Loading examination…" />
      ) : (
        <>
          <div className="panel" aria-label="Examination summary" style={{ marginBottom: "1.5rem" }}>
            <div className="panel-head">
              <div>
                <h2 className="panel-title">
                  {detail.exam.name} <code>{detail.exam.code}</code>
                </h2>
                <p className="panel-sub">
                  {detail.exam.typeName} · {formatDate(detail.exam.startDate)} –{" "}
                  {formatDate(detail.exam.endDate)} ·{" "}
                  <StatusPill status={detail.exam.status} />
                </p>
              </div>
              <div className="actions-row">
                <Link
                  className="btn btn--secondary btn--sm"
                  to={href(`/app/school/examinations/schedules/${detail.exam.id}`)}
                >
                  Open schedule detail
                </Link>
                {detail.canManage && detail.exam.status === "draft" ? (
                  <button
                    type="button"
                    className="btn btn--primary btn--sm"
                    onClick={() => setOpen((value) => !value)}
                  >
                    {open ? "Cancel" : "Add paper"}
                  </button>
                ) : null}
              </div>
            </div>
            {detail.exam.status !== "draft" ? (
              <p className="cell-sub">
                The examination is {detail.exam.status}. Papers can only be added
                while it is a draft.
              </p>
            ) : null}
          </div>

          {open && detail.canManage && detail.exam.status === "draft" ? (
            <section className="panel" aria-label="New paper" style={{ marginBottom: "1.5rem" }}>
              <h2 className="panel-title">New paper</h2>
              <div className="form-grid">
                <div className="field">
                  <label htmlFor="paper-class">Class</label>
                  <select
                    id="paper-class"
                    value={form.classId}
                    onChange={(event) =>
                      setForm({ ...form, classId: event.target.value, sectionId: "", subjectId: "" })
                    }
                  >
                    <option value="">Select a class</option>
                    {detail.classes.map((row) => (
                      <option key={row.id} value={row.id}>
                        {row.name}
                      </option>
                    ))}
                  </select>
                  <FieldError message={fields.classId} />
                </div>
                <div className="field">
                  <label htmlFor="paper-section">Section (optional)</label>
                  <select
                    id="paper-section"
                    value={form.sectionId}
                    onChange={(event) => setForm({ ...form, sectionId: event.target.value })}
                    disabled={!selectedClass}
                  >
                    <option value="">Whole class</option>
                    {selectedClass?.sections.map((row) => (
                      <option key={row.id} value={row.id}>
                        {row.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="paper-subject">Subject</label>
                  <select
                    id="paper-subject"
                    value={form.subjectId}
                    onChange={(event) => setForm({ ...form, subjectId: event.target.value })}
                    disabled={!selectedClass}
                  >
                    <option value="">Select a subject</option>
                    {selectedClass?.subjects.map((row) => (
                      <option key={row.id} value={row.id}>
                        {row.name} ({row.code})
                      </option>
                    ))}
                  </select>
                  <FieldError message={fields.subjectId} />
                </div>
                <div className="field">
                  <label htmlFor="paper-date">Date</label>
                  <input
                    id="paper-date"
                    type="date"
                    value={form.date}
                    min={toDateInput(detail.exam.startDate)}
                    max={toDateInput(detail.exam.endDate)}
                    onChange={(event) => setForm({ ...form, date: event.target.value })}
                  />
                  <FieldError message={fields.examDate} />
                </div>
                <div className="field">
                  <label htmlFor="paper-start">Start time</label>
                  <input
                    id="paper-start"
                    type="time"
                    value={form.start}
                    onChange={(event) => setForm({ ...form, start: event.target.value })}
                  />
                  <FieldError message={fields.startMinutes} />
                </div>
                <div className="field">
                  <label htmlFor="paper-duration">Duration (minutes)</label>
                  <input
                    id="paper-duration"
                    type="number"
                    min={10}
                    max={600}
                    value={form.duration}
                    onChange={(event) => setForm({ ...form, duration: event.target.value })}
                  />
                </div>
                <div className="field">
                  <label htmlFor="paper-max">Maximum marks</label>
                  <input
                    id="paper-max"
                    type="number"
                    min={1}
                    value={form.maxMarks}
                    onChange={(event) => setForm({ ...form, maxMarks: event.target.value })}
                  />
                  <FieldError message={fields.maxMarks} />
                </div>
                <div className="field">
                  <label htmlFor="paper-pass">Passing marks</label>
                  <input
                    id="paper-pass"
                    type="number"
                    min={0}
                    value={form.passingMarks}
                    onChange={(event) =>
                      setForm({ ...form, passingMarks: event.target.value })
                    }
                  />
                  <FieldError message={fields.passingMarks} />
                </div>
                <div className="field">
                  <label htmlFor="paper-venue">Venue (optional)</label>
                  <input
                    id="paper-venue"
                    value={form.venue}
                    onChange={(event) => setForm({ ...form, venue: event.target.value })}
                    placeholder="Exam hall 1"
                  />
                </div>
                <div className="field field--full">
                  <label htmlFor="paper-instructions">Instructions</label>
                  <textarea
                    id="paper-instructions"
                    rows={2}
                    value={form.instructions}
                    onChange={(event) =>
                      setForm({ ...form, instructions: event.target.value })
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
                  onClick={submit}
                >
                  {busy ? "Saving…" : "Schedule paper"}
                </button>
              </div>
            </section>
          ) : null}

          <section className="panel" aria-label="Scheduled papers">
            {schedule === undefined ? (
              <PageLoading label="Loading papers…" />
            ) : schedule.items.length === 0 ? (
              <div className="empty-state">
                <h2>No papers scheduled</h2>
                <p>
                  Publish is blocked until every class in scope has at least one
                  subject paper.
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
                      <th scope="col">Marks status</th>
                      <th scope="col">Components</th>
                    </tr>
                  </thead>
                  <tbody>
                    {schedule.items.map((row) => (
                      <tr key={row.id}>
                        <td>
                          <Link
                            to={href(`/app/school/examinations/marks/${row.id}`)}
                            className="cell-name"
                          >
                            {row.subjectName}
                          </Link>
                          <div className="cell-sub">
                            <code>{row.subjectCode}</code>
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
                          {row.componentCount} · {row.enteredMarks}/
                          {row.expectedMarks} marks
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </>
  );
}
