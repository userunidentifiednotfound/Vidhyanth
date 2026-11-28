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
  parseDateInput,
  useAcademicYears,
  useSchoolClasses,
} from "./exam-shared";

export default function ExaminationsList() {
  const { organizationId, schoolId, can, href } = useSchoolContext();
  const years = useAcademicYears(organizationId, schoolId);
  const [yearId, setYearId] = useState("");
  const effectiveYear =
    yearId || years?.years.find((row) => row.isActive)?.id || years?.years[0]?.id || "";

  const data = useQuery(
    api.examinations.exams,
    organizationId && schoolId
      ? {
          organizationId,
          schoolId,
          ...(effectiveYear ? { academicYearId: effectiveYear as Id<"academicYears"> } : {}),
          pageSize: 100,
        }
      : "skip",
  );
  const types = useQuery(
    api.examinations.examTypes,
    organizationId && schoolId
      ? { organizationId, schoolId, status: "active" }
      : "skip",
  );
  const classes = useSchoolClasses(organizationId, schoolId, effectiveYear);
  const create = useMutation(api.examinations.createExam);
  const setStatus = useMutation(api.examinations.setExamStatus);

  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({
    name: "",
    code: "",
    typeId: "",
    termId: "",
    startDate: "",
    endDate: "",
    maxMarks: "100",
    passingMarks: "33",
    weight: "",
    instructions: "",
  });
  const [classIds, setClassIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [fields, setFields] = useState<Record<string, string>>({});

  if (!can("exam.read")) {
    return (
      <>
        <header className="page-head">
          <div>
            <p className="page-eyebrow">Examinations</p>
            <h1 className="page-title">Examinations.</h1>
          </div>
        </header>
        <PermissionNotice action="view examinations" />
      </>
    );
  }
  if (years === undefined || data === undefined || types === undefined) {
    return <PageLoading label="Loading examinations…" />;
  }

  const selectedYear = years.years.find((row) => row.id === effectiveYear);
  const terms = selectedYear?.terms ?? [];

  async function submit() {
    if (!organizationId || !schoolId || !effectiveYear) return;
    const start = parseDateInput(form.startDate);
    const end = parseDateInput(form.endDate);
    if (start === null || end === null) {
      setError("Choose a start and end date.");
      return;
    }
    if (!form.typeId) {
      setError("Choose an examination type.");
      return;
    }
    setBusy(true);
    setError(undefined);
    setFields({});
    try {
      await create({
        organizationId,
        schoolId,
        academicYearId: effectiveYear as Id<"academicYears">,
        ...(form.termId ? { termId: form.termId as Id<"terms"> } : {}),
        examTypeId: form.typeId as Id<"examTypes">,
        name: form.name,
        code: form.code,
        startDate: start,
        endDate: end,
        classIds: classIds as Id<"classes">[],
        defaultMaxMarks: Number(form.maxMarks),
        defaultPassingMarks: Number(form.passingMarks),
        ...(form.weight.trim() ? { weightPercent: Math.round(Number(form.weight) * 100) } : {}),
        ...(form.instructions.trim() ? { instructions: form.instructions } : {}),
      });
      toast.success("Examination created as a draft.");
      setOpen(false);
      setForm({
        name: "",
        code: "",
        typeId: "",
        termId: "",
        startDate: "",
        endDate: "",
        maxMarks: "100",
        passingMarks: "33",
        weight: "",
        instructions: "",
      });
      setClassIds([]);
    } catch (caught) {
      const next = (caught as { data?: { fields?: Record<string, string> } }).data?.fields;
      if (next) setFields(next);
      setError(errorText(caught, "The examination was not created."));
    } finally {
      setBusy(false);
    }
  }

  async function changeStatus(examId: Id<"exams">, status: string) {
    if (!organizationId || !schoolId) return;
    try {
      await setStatus({ organizationId, schoolId, examId, status });
      toast.success(`Examination marked ${status}.`);
    } catch (caught) {
      toast.error(errorText(caught, "The examination status was not changed."));
    }
  }

  function toggleClass(id: string) {
    setClassIds((current) =>
      current.includes(id) ? current.filter((row) => row !== id) : [...current, id],
    );
  }

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">Examinations</p>
          <h1 className="page-title">Examinations.</h1>
          <p className="page-lead">
            One examination per assessment window, scoped to classes in a single
            academic year. Publishing requires at least one scheduled paper per
            class; completing requires every paper's marks to be published.
          </p>
        </div>
        <div className="actions-row">
          <Link className="btn btn--secondary btn--sm" to={href("/app/school/examinations/types")}>
            Types
          </Link>
          {data.canManage ? (
            <button
              type="button"
              className="btn btn--primary btn--sm"
              onClick={() => setOpen((value) => !value)}
            >
              {open ? "Cancel" : "New examination"}
            </button>
          ) : null}
        </div>
      </header>

      <section className="panel" aria-label="Filters" style={{ marginBottom: "1.5rem" }}>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="exam-list-year">Academic year</label>
            <select
              id="exam-list-year"
              value={effectiveYear}
              onChange={(event) => setYearId(event.target.value)}
            >
              {years.years.map((row) => (
                <option key={row.id} value={row.id}>
                  {row.name}
                  {row.isActive ? " (active)" : ""}
                </option>
              ))}
            </select>
          </div>
        </div>
      </section>

      {open && data.canManage ? (
        <section className="panel" aria-label="New examination" style={{ marginBottom: "1.5rem" }}>
          <h2 className="panel-title">New examination</h2>
          {types.items.length === 0 ? (
            <p className="cell-sub">
              Add an examination type first, then create the examination.
            </p>
          ) : (
            <>
              <div className="form-grid">
                <div className="field">
                  <label htmlFor="exam-name">Name</label>
                  <input
                    id="exam-name"
                    value={form.name}
                    onChange={(event) => setForm({ ...form, name: event.target.value })}
                    placeholder="Midterm Examination"
                  />
                  <FieldError message={fields.name} />
                </div>
                <div className="field">
                  <label htmlFor="exam-code">Code</label>
                  <input
                    id="exam-code"
                    value={form.code}
                    onChange={(event) => setForm({ ...form, code: event.target.value })}
                    placeholder="MID-2026"
                  />
                  <FieldError message={fields.code} />
                </div>
                <div className="field">
                  <label htmlFor="exam-type">Type</label>
                  <select
                    id="exam-type"
                    value={form.typeId}
                    onChange={(event) => setForm({ ...form, typeId: event.target.value })}
                  >
                    <option value="">Select a type</option>
                    {types.items.map((row) => (
                      <option key={row.id} value={row.id}>
                        {row.name}
                      </option>
                    ))}
                  </select>
                  <FieldError message={fields.examTypeId} />
                </div>
                <div className="field">
                  <label htmlFor="exam-term">Term (optional)</label>
                  <select
                    id="exam-term"
                    value={form.termId}
                    onChange={(event) => setForm({ ...form, termId: event.target.value })}
                  >
                    <option value="">Whole academic year</option>
                    {terms.map((term) => (
                      <option key={term.id} value={term.id}>
                        {term.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="exam-start">Start date</label>
                  <input
                    id="exam-start"
                    type="date"
                    value={form.startDate}
                    onChange={(event) => setForm({ ...form, startDate: event.target.value })}
                  />
                  <FieldError message={fields.startDate} />
                </div>
                <div className="field">
                  <label htmlFor="exam-end">End date</label>
                  <input
                    id="exam-end"
                    type="date"
                    value={form.endDate}
                    onChange={(event) => setForm({ ...form, endDate: event.target.value })}
                  />
                  <FieldError message={fields.endDate} />
                </div>
                <div className="field">
                  <label htmlFor="exam-max">Default maximum marks</label>
                  <input
                    id="exam-max"
                    type="number"
                    min={1}
                    value={form.maxMarks}
                    onChange={(event) => setForm({ ...form, maxMarks: event.target.value })}
                  />
                  <FieldError message={fields.defaultMaxMarks} />
                </div>
                <div className="field">
                  <label htmlFor="exam-pass">Default passing marks</label>
                  <input
                    id="exam-pass"
                    type="number"
                    min={0}
                    value={form.passingMarks}
                    onChange={(event) => setForm({ ...form, passingMarks: event.target.value })}
                  />
                  <FieldError message={fields.defaultPassingMarks} />
                </div>
                <div className="field">
                  <label htmlFor="exam-weight">Weight in final grade (%)</label>
                  <input
                    id="exam-weight"
                    type="number"
                    min={0}
                    max={100}
                    value={form.weight}
                    onChange={(event) => setForm({ ...form, weight: event.target.value })}
                    placeholder="Optional"
                  />
                </div>
                <div className="field field--full">
                  <label htmlFor="exam-instructions">Instructions</label>
                  <textarea
                    id="exam-instructions"
                    rows={2}
                    value={form.instructions}
                    onChange={(event) =>
                      setForm({ ...form, instructions: event.target.value })
                    }
                    placeholder="Optional notes shown with the schedule"
                  />
                </div>
              </div>

              <fieldset className="form-section">
                <legend>Classes in scope</legend>
                {classes === undefined ? (
                  <p className="muted-small">Loading classes…</p>
                ) : classes.items.length === 0 ? (
                  <p className="muted-small">
                    No classes exist for this academic year yet.
                  </p>
                ) : (
                  <div className="chip-row">
                    {classes.items.map((row) => {
                      const checked = classIds.includes(row.id);
                      return (
                        <label
                          key={row.id}
                          className={`chip${checked ? " chip--accent" : ""}`}
                          style={{ cursor: "pointer" }}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleClass(row.id)}
                          />{" "}
                          {row.name}
                        </label>
                      );
                    })}
                  </div>
                )}
                <FieldError message={fields.classIds} />
              </fieldset>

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
                  {busy ? "Saving…" : "Create examination"}
                </button>
              </div>
            </>
          )}
        </section>
      ) : null}

      <section className="panel" aria-label="Examinations">
        {data.items.length === 0 ? (
          <div className="empty-state">
            <h2>No examinations for this year</h2>
            <p>Create a draft examination to start scheduling subject papers.</p>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <caption className="sr-only">Examinations</caption>
              <thead>
                <tr>
                  <th scope="col">Examination</th>
                  <th scope="col">Type</th>
                  <th scope="col">Window</th>
                  <th scope="col">Classes</th>
                  <th scope="col">Papers</th>
                  <th scope="col">Status</th>
                  <th scope="col">Actions</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((row) => (
                  <tr key={row.id}>
                    <td>
                      <div className="cell-name">
                        <Link to={href(`/app/school/examinations/schedules/${row.id}`)}>
                          {row.name}
                        </Link>
                      </div>
                      <div className="cell-sub">
                        <code>{row.code}</code> · {row.yearName}
                      </div>
                    </td>
                    <td>{row.typeName}</td>
                    <td>
                      {formatDate(row.startDate)} – {formatDate(row.endDate)}
                    </td>
                    <td>{row.classNames.join(", ") || "—"}</td>
                    <td>
                      {row.publishedCount}/{row.subjectCount} published
                    </td>
                    <td>
                      <StatusPill status={row.status} />
                    </td>
                    <td>
                      {data.canManage ? (
                        <div className="actions-row">
                          {row.status === "draft" ? (
                            <button
                              type="button"
                              className="btn btn--secondary btn--sm"
                              onClick={() => changeStatus(row.id, "published")}
                            >
                              Publish
                            </button>
                          ) : null}
                          {row.status === "published" ? (
                            <button
                              type="button"
                              className="btn btn--secondary btn--sm"
                              onClick={() => changeStatus(row.id, "completed")}
                            >
                              Complete
                            </button>
                          ) : null}
                          {row.status === "draft" || row.status === "published" ? (
                            <button
                              type="button"
                              className="btn btn--secondary btn--sm"
                              onClick={() => changeStatus(row.id, "cancelled")}
                            >
                              Cancel
                            </button>
                          ) : null}
                        </div>
                      ) : (
                        <Link to={href(`/app/school/examinations/schedules/${row.id}`)}>
                          View
                        </Link>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
