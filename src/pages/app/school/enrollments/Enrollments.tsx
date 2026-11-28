import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import { toast } from "sonner";
import { fieldErrorsOf } from "@/lib/errors";
import {
  errorText,
  FieldError,
  formatDay,
  formatDateTime,
  fromDateInput,
  PageLoading,
  PermissionNotice,
  StatusPill,
  toDateInput,
  useSchoolContext,
} from "../shared";

type EnrollmentRow =
  FunctionReturnType<typeof api.enrollments.enrollments>["items"][number];

// Submit-time fallback for a blank date field. Kept at module scope so the
// component body stays pure (react-hooks/purity).
function currentTimestamp(): number {
  return Date.now();
}

export default function Enrollments() {
  const { organizationId, schoolId, can, href } = useSchoolContext();
  const [params] = useSearchParams();
  const preselectedStudent = params.get("student") ?? "";
  const [term, setTerm] = useState("");
  const [status, setStatus] = useState("all");
  const [yearChoice, setYearChoice] = useState("");
  const [classChoice, setClassChoice] = useState("");
  const [sectionChoice, setSectionChoice] = useState("");
  const [page, setPage] = useState(1);
  const [formOpen, setFormOpen] = useState(Boolean(preselectedStudent));
  const [editingId, setEditingId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});

  const [form, setForm] = useState({
    studentId: preselectedStudent,
    academicYearId: "",
    classId: "",
    sectionId: "",
    enrollmentDate: "",
    enrollmentType: "new",
    note: "",
  });
  const [editForm, setEditForm] = useState({
    classId: "",
    sectionId: "",
    enrollmentDate: "",
    enrollmentType: "new",
    note: "",
  });

  const data = useQuery(
    api.enrollments.enrollments,
    organizationId && schoolId
      ? {
          organizationId,
          schoolId,
          ...(yearChoice
            ? { academicYearId: yearChoice as Id<"academicYears"> }
            : {}),
          ...(classChoice ? { classId: classChoice as Id<"classes"> } : {}),
          ...(sectionChoice
            ? { sectionId: sectionChoice as Id<"sections"> }
            : {}),
          status,
          search: term.trim() || undefined,
          page,
          pageSize: 20,
        }
      : "skip",
  );
  const options = useQuery(
    api.enrollments.enrollmentOptions,
    organizationId && schoolId ? { organizationId, schoolId } : "skip",
  );
  const studentOptions = useQuery(
    api.students.studentOptions,
    organizationId && schoolId && formOpen
      ? {
          organizationId,
          schoolId,
          ...(form.academicYearId
            ? { academicYearId: form.academicYearId as Id<"academicYears"> }
            : {}),
        }
      : "skip",
  );
  const create = useMutation(api.enrollments.createEnrollment);
  const update = useMutation(api.enrollments.updateEnrollment);
  const setEnrollmentStatus = useMutation(api.enrollments.setEnrollmentStatus);

  if (!can("enrollment.read")) {
    return (
      <>
        <header className="page-head">
          <div>
            <p className="page-eyebrow">Students</p>
            <h1 className="page-title">Enrollments.</h1>
          </div>
        </header>
        <PermissionNotice action="view enrollments" />
      </>
    );
  }
  if (data === undefined || options === undefined) {
    return <PageLoading label="Loading enrollments…" />;
  }

  const selectedYearId =
    yearChoice || data.filters.years.find((y) => y.isActive)?.id || "";
  const filterClasses = data.filters.classes.filter(
    (entry) => !selectedYearId || entry.academicYearId === selectedYearId,
  );
  const filterSections = data.filters.sections.filter(
    (entry) =>
      (!selectedYearId || entry.academicYearId === selectedYearId) &&
      (!classChoice || entry.classId === classChoice),
  );

  const formClasses = options.classes.filter(
    (entry) => entry.academicYearId === form.academicYearId,
  );
  const formSections = options.sections.filter(
    (entry) => entry.classId === form.classId,
  );

  const editing = data.items.find((entry) => entry.id === editingId) ?? null;
  const editClasses = options.classes.filter(
    (entry) => editing && entry.academicYearId === editing.academicYearId,
  );
  const editSections = options.sections.filter(
    (entry) => entry.classId === editForm.classId,
  );

  async function handleCreate(event: React.FormEvent) {
    event.preventDefault();
    if (!organizationId || !schoolId || busy) return;
    setBusy(true);
    setErrors({});
    try {
      const result = await create({
        organizationId,
        schoolId,
        studentId: form.studentId as Id<"students">,
        academicYearId: form.academicYearId as Id<"academicYears">,
        classId: form.classId as Id<"classes">,
        sectionId: form.sectionId as Id<"sections">,
        enrollmentDate: form.enrollmentDate
          ? fromDateInput(form.enrollmentDate)
          : null,
        enrollmentType: form.enrollmentType,
        note: form.note,
      });
      toast.success("Student enrolled");
      setFormOpen(false);
      setForm({
        studentId: "",
        academicYearId: "",
        classId: "",
        sectionId: "",
        enrollmentDate: "",
        enrollmentType: "new",
        note: "",
      });
      setEditingId(result.enrollmentId);
    } catch (error) {
      const fields = fieldErrorsOf(error);
      setErrors(fields);
      toast.error(
        Object.keys(fields).length > 0
          ? Object.values(fields)[0]
          : errorText(error, "Could not enroll the student."),
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleStatusChange(enrollmentId: string, next: string) {
    if (!organizationId || !schoolId) return;
    try {
      await setEnrollmentStatus({
        organizationId,
        schoolId,
        enrollmentId: enrollmentId as Id<"enrollments">,
        status: next,
      });
      toast.success("Enrollment updated");
    } catch (error) {
      toast.error(errorText(error, "Could not update the enrollment."));
    }
  }

  function startEditing(entry: EnrollmentRow) {
    setEditingId(entry.id);
    setEditForm({
      classId: entry.classId,
      sectionId: entry.sectionId,
      enrollmentDate: toDateInput(entry.enrollmentDate),
      enrollmentType: entry.enrollmentType,
      note: "",
    });
  }

  async function handleUpdate(event: React.FormEvent) {
    event.preventDefault();
    if (!organizationId || !schoolId || !editing || busy) return;
    setBusy(true);
    setErrors({});
    try {
      await update({
        organizationId,
        schoolId,
        enrollmentId: editing.id as Id<"enrollments">,
        classId: editForm.classId as Id<"classes">,
        sectionId: editForm.sectionId as Id<"sections">,
        enrollmentDate: fromDateInput(editForm.enrollmentDate) ?? currentTimestamp(),
        enrollmentType: editForm.enrollmentType,
        note: editForm.note,
      });
      toast.success("Placement updated");
      setEditingId(null);
    } catch (error) {
      const fields = fieldErrorsOf(error);
      setErrors(fields);
      toast.error(
        Object.keys(fields).length > 0
          ? Object.values(fields)[0]
          : errorText(error, "Could not update the placement."),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">Students</p>
          <h1 className="page-title">Enrollments.</h1>
          <p className="page-lead">
            Place a student into a class and section for one academic year. Capacity
            is enforced inside the database transaction, and historical placements
            are preserved.
          </p>
        </div>
        <div className="page-head-actions">
          <Link className="btn btn--secondary btn--sm" to={href("/app/school/students")}>
            Student directory
          </Link>
          {data.can.create ? (
            <button
              type="button"
              className="btn btn--primary btn--sm"
              onClick={() => setFormOpen((current) => !current)}
              aria-expanded={formOpen}
            >
              {formOpen ? "Close form" : "Enroll a student"}
            </button>
          ) : null}
        </div>
      </header>

      {formOpen && data.can.create ? (
        <form
          className="panel stack-form"
          onSubmit={handleCreate}
          style={{ marginBottom: "1.5rem" }}
          noValidate
        >
          <div className="panel-head">
            <div>
              <h2 className="panel-title">New enrollment</h2>
              <p className="panel-sub">
                The student must be active and must not already have an active
                enrollment for the chosen year.
              </p>
            </div>
          </div>
          <div className="form-grid">
            <label className="field field--full">
              <span>Student</span>
              <select
                value={form.studentId}
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    studentId: event.target.value,
                  }))
                }
                required
                aria-invalid={Boolean(errors.studentId)}
              >
                <option value="">Choose a student</option>
                {(studentOptions ?? []).map((entry) => (
                  <option
                    key={entry.id}
                    value={entry.id}
                    disabled={entry.alreadyEnrolled}
                  >
                    {entry.name} · {entry.admissionNumber}
                    {entry.alreadyEnrolled ? " · already enrolled" : ""}
                  </option>
                ))}
              </select>
              <FieldError message={errors.studentId} />
            </label>
            <label className="field">
              <span>Academic year</span>
              <select
                value={form.academicYearId}
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    academicYearId: event.target.value,
                    classId: "",
                    sectionId: "",
                  }))
                }
                aria-invalid={Boolean(errors.academicYearId)}
              >
                <option value="">Choose a year</option>
                {options.years.map((year) => (
                  <option key={year.id} value={year.id}>
                    {year.name}
                    {year.isActive ? " (active)" : ""}
                  </option>
                ))}
              </select>
              <FieldError message={errors.academicYearId} />
            </label>
            <label className="field">
              <span>Class</span>
              <select
                value={form.classId}
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    classId: event.target.value,
                    sectionId: "",
                  }))
                }
                aria-invalid={Boolean(errors.classId)}
              >
                <option value="">Choose a class</option>
                {formClasses.map((entry) => (
                  <option key={entry.id} value={entry.id}>
                    {entry.name}
                  </option>
                ))}
              </select>
              <FieldError message={errors.classId} />
            </label>
            <label className="field">
              <span>Section</span>
              <select
                value={form.sectionId}
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    sectionId: event.target.value,
                  }))
                }
                aria-invalid={Boolean(errors.sectionId)}
              >
                <option value="">Choose a section</option>
                {formSections.map((entry) => (
                  <option
                    key={entry.id}
                    value={entry.id}
                    disabled={
                      entry.capacity !== null && entry.occupied >= entry.capacity
                    }
                  >
                    {entry.name}
                    {entry.capacity !== null
                      ? ` · ${entry.occupied}/${entry.capacity}`
                      : ""}
                    {entry.capacity !== null && entry.occupied >= entry.capacity
                      ? " (full)"
                      : ""}
                  </option>
                ))}
              </select>
              <FieldError message={errors.sectionId} />
            </label>
            <label className="field">
              <span>Enrollment date</span>
              <input
                type="date"
                value={form.enrollmentDate}
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    enrollmentDate: event.target.value,
                  }))
                }
              />
            </label>
            <label className="field">
              <span>Enrollment type</span>
              <select
                value={form.enrollmentType}
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    enrollmentType: event.target.value,
                  }))
                }
              >
                <option value="new">New admission</option>
                <option value="promotion">Promotion</option>
                <option value="transfer">Transfer</option>
                <option value="repeating">Repeating</option>
                <option value="other">Other</option>
              </select>
            </label>
            <label className="field field--full">
              <span>Note (optional)</span>
              <input
                value={form.note}
                onChange={(event) =>
                  setForm((current) => ({ ...current, note: event.target.value }))
                }
              />
            </label>
          </div>
          <div className="form-actions">
            <button type="submit" className="btn btn--primary btn--sm" disabled={busy}>
              {busy ? "Enrolling…" : "Create enrollment"}
            </button>
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              onClick={() => setFormOpen(false)}
              disabled={busy}
            >
              Cancel
            </button>
          </div>
        </form>
      ) : null}

      <div className="metric-grid metric-grid--compact">
        <div className="metric-card">
          <span className="metric-label">Enrollments</span>
          <span className="metric-value">{data.counts.total}</span>
          <span className="metric-note">All records for the filter</span>
        </div>
        <div className="metric-card">
          <span className="metric-label">Active</span>
          <span className="metric-value">{data.counts.active}</span>
          <span className="metric-note">Current placements</span>
        </div>
        <div className="metric-card">
          <span className="metric-label">Completed</span>
          <span className="metric-value">{data.counts.completed}</span>
          <span className="metric-note">Historical, preserved</span>
        </div>
        <div className="metric-card">
          <span className="metric-label">Withdrawn</span>
          <span className="metric-value">{data.counts.withdrawn}</span>
          <span className="metric-note">Left before completion</span>
        </div>
      </div>

      <div className="table-tools table-tools--wrap">
        <input
          type="search"
          className="table-search"
          placeholder="Search student or admission number…"
          aria-label="Search enrollments"
          value={term}
          onChange={(event) => {
            setTerm(event.target.value);
            setPage(1);
          }}
        />
        <select
          className="table-filter"
          aria-label="Filter by academic year"
          value={selectedYearId}
          onChange={(event) => {
            setYearChoice(event.target.value);
            setClassChoice("");
            setSectionChoice("");
            setPage(1);
          }}
        >
          {data.filters.years.length === 0 ? (
            <option value="">No academic years</option>
          ) : (
            data.filters.years.map((year) => (
              <option key={year.id} value={year.id}>
                {year.name}
                {year.isActive ? " (active)" : ""}
              </option>
            ))
          )}
        </select>
        <select
          className="table-filter"
          aria-label="Filter by class"
          value={classChoice}
          onChange={(event) => {
            setClassChoice(event.target.value);
            setSectionChoice("");
            setPage(1);
          }}
        >
          <option value="">All classes</option>
          {filterClasses.map((entry) => (
            <option key={entry.id} value={entry.id}>
              {entry.name}
            </option>
          ))}
        </select>
        <select
          className="table-filter"
          aria-label="Filter by section"
          value={sectionChoice}
          onChange={(event) => {
            setSectionChoice(event.target.value);
            setPage(1);
          }}
        >
          <option value="">All sections</option>
          {filterSections.map((entry) => (
            <option key={entry.id} value={entry.id}>
              {entry.name}
            </option>
          ))}
        </select>
        <select
          className="table-filter"
          aria-label="Filter by enrollment status"
          value={status}
          onChange={(event) => {
            setStatus(event.target.value);
            setPage(1);
          }}
        >
          <option value="all">All statuses</option>
          <option value="active">Active</option>
          <option value="completed">Completed</option>
          <option value="withdrawn">Withdrawn</option>
          <option value="transferred">Transferred</option>
        </select>
      </div>

      {editing ? (
        <form
          className="panel stack-form"
          onSubmit={handleUpdate}
          style={{ marginBottom: "1.25rem" }}
          noValidate
        >
          <div className="panel-head">
            <div>
              <h2 className="panel-title">
                Edit placement · {editing.studentName}
              </h2>
              <p className="panel-sub">
                Only an active placement can be corrected. Changing the section
                rechecks capacity.
              </p>
            </div>
          </div>
          <div className="form-grid">
            <label className="field">
              <span>Class</span>
              <select
                value={editForm.classId}
                onChange={(event) =>
                  setEditForm((current) => ({
                    ...current,
                    classId: event.target.value,
                    sectionId: "",
                  }))
                }
              >
                {editClasses.map((entry) => (
                  <option key={entry.id} value={entry.id}>
                    {entry.name}
                  </option>
                ))}
              </select>
              <FieldError message={errors.classId} />
            </label>
            <label className="field">
              <span>Section</span>
              <select
                value={editForm.sectionId}
                onChange={(event) =>
                  setEditForm((current) => ({
                    ...current,
                    sectionId: event.target.value,
                  }))
                }
              >
                <option value="">Choose a section</option>
                {editSections.map((entry) => (
                  <option key={entry.id} value={entry.id}>
                    {entry.name}
                    {entry.capacity !== null
                      ? ` · ${entry.occupied}/${entry.capacity}`
                      : ""}
                  </option>
                ))}
              </select>
              <FieldError message={errors.sectionId} />
            </label>
            <label className="field">
              <span>Enrollment date</span>
              <input
                type="date"
                value={editForm.enrollmentDate}
                onChange={(event) =>
                  setEditForm((current) => ({
                    ...current,
                    enrollmentDate: event.target.value,
                  }))
                }
              />
            </label>
            <label className="field">
              <span>Type</span>
              <select
                value={editForm.enrollmentType}
                onChange={(event) =>
                  setEditForm((current) => ({
                    ...current,
                    enrollmentType: event.target.value,
                  }))
                }
              >
                <option value="new">New admission</option>
                <option value="promotion">Promotion</option>
                <option value="transfer">Transfer</option>
                <option value="repeating">Repeating</option>
                <option value="other">Other</option>
              </select>
            </label>
          </div>
          <div className="form-actions">
            <button type="submit" className="btn btn--primary btn--sm" disabled={busy}>
              {busy ? "Saving…" : "Save placement"}
            </button>
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              onClick={() => setEditingId(null)}
              disabled={busy}
            >
              Cancel
            </button>
          </div>
        </form>
      ) : null}

      {data.items.length === 0 ? (
        <div className="empty-state">
          <h2>No enrollments match this view</h2>
          <p>
            Enroll an active student into a valid class and section to create the
            first placement.
          </p>
        </div>
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">Student</th>
                <th scope="col">Academic year</th>
                <th scope="col">Class / section</th>
                <th scope="col">Enrolled</th>
                <th scope="col">Capacity</th>
                <th scope="col">Status</th>
                <th scope="col">Actions</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((entry) => (
                <tr key={entry.id}>
                  <td>
                    <Link
                      className="cell-name"
                      to={href(`/app/school/students/${entry.studentId}`)}
                    >
                      {entry.studentName}
                    </Link>
                    <div className="cell-sub">{entry.admissionNumber}</div>
                  </td>
                  <td className="cell-sub">{entry.yearName}</td>
                  <td className="cell-sub">
                    {entry.className}
                    <div>{entry.sectionName}</div>
                  </td>
                  <td className="cell-sub">
                    {formatDay(entry.enrollmentDate)}
                    <div>{entry.enrollmentType.replace(/_/g, " ")}</div>
                  </td>
                  <td className="cell-sub">
                    {entry.capacity === null
                      ? "No limit"
                      : `${entry.occupied}/${entry.capacity}`}
                  </td>
                  <td>
                    <StatusPill status={entry.status} />
                    <div className="cell-sub">
                      Updated {formatDateTime(entry.createdAt)}
                    </div>
                  </td>
                  <td>
                    {data.can.update ? (
                      <div className="row-actions">
                        {entry.status === "active" ? (
                          <>
                            <button
                              type="button"
                              className="table-action"
                              onClick={() => startEditing(entry)}
                            >
                              Edit
                            </button>
                            <select
                              className="table-filter table-filter--inline"
                              aria-label={`Change status for ${entry.studentName}`}
                              value={entry.status}
                              onChange={(event) =>
                                handleStatusChange(entry.id, event.target.value)
                              }
                            >
                              <option value="active">Active</option>
                              <option value="completed">Complete</option>
                              <option value="withdrawn">Withdraw</option>
                              <option value="transferred">Transfer</option>
                            </select>
                          </>
                        ) : (
                          <span className="muted-small">History preserved</span>
                        )}
                      </div>
                    ) : (
                      <span className="muted-small">Read-only</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="pagination">
        <div className="pagination-info">
          {data.total === 0
            ? "No enrollments"
            : `Page ${data.page} of ${data.totalPages} · ${data.total} records`}
        </div>
        <div className="pagination-btns">
          <button
            type="button"
            className="pagination-btn"
            disabled={data.page <= 1}
            onClick={() => setPage((current) => Math.max(1, current - 1))}
          >
            Previous
          </button>
          <button
            type="button"
            className="pagination-btn"
            disabled={data.page >= data.totalPages}
            onClick={() => setPage((current) => current + 1)}
          >
            Next
          </button>
        </div>
      </div>
    </>
  );
}
