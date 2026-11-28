import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { fieldErrorsOf } from "@/lib/errors";
import { useState } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import {
  ConfirmButton,
  errorText,
  FieldError,
  PageLoading,
  PermissionNotice,
  StatusPill,
  useSchoolContext,
} from "./shared";

type SubjectsData = FunctionReturnType<typeof api.academics.subjects>;
type ClassOption = SubjectsData["classes"][number];
type SubjectRow = SubjectsData["items"][number];

function shortYear(name: string): string {
  const parts = name.split(/[–-]/);
  if (parts.length === 2) {
    return `${parts[0].slice(-2)}–${parts[1].slice(-2)}`;
  }
  return name;
}

const STATUS_OPTIONS = [
  { value: "all", label: "All statuses" },
  { value: "active", label: "Active" },
  { value: "inactive", label: "Inactive" },
];

export default function Subjects() {
  const { organizationId, schoolId, can, search } = useSchoolContext();
  const [term, setTerm] = useState("");
  const [status, setStatus] = useState("all");
  const [classChoice, setClassChoice] = useState("");
  const [page, setPage] = useState(1);
  const [formState, setFormState] = useState<
    { mode: "create" } | { mode: "edit"; id: Id<"subjects"> } | null
  >(null);

  const data = useQuery(
    api.academics.subjects,
    organizationId && schoolId
      ? {
          organizationId,
          schoolId,
          search: term.trim() || undefined,
          status,
          ...(classChoice ? { classId: classChoice as Id<"classes"> } : {}),
          page,
          pageSize: 20,
        }
      : "skip",
  );

  if (!can("academic.read")) {
    return (
      <>
        <header className="page-head">
          <div>
            <p className="page-eyebrow">Academic structure</p>
            <h1 className="page-title">Subjects.</h1>
          </div>
        </header>
        <PermissionNotice action="view the subject catalogue" />
      </>
    );
  }

  if (data === undefined) {
    return <PageLoading label="Loading subjects…" />;
  }

  const editing =
    formState?.mode === "edit"
      ? data.items.find((item) => item.id === formState.id) ?? null
      : null;

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">Academic structure</p>
          <h1 className="page-title">The subject catalogue.</h1>
          <p className="page-lead">
            Define what your school teaches and which classes study each
            subject. Teacher assignments, timetables and marks arrive in later
            phases.
          </p>
        </div>
        {data.canManage && data.classes.length > 0 ? (
          <div className="page-head-actions">
            <button
              type="button"
              className="btn btn--primary btn--sm"
              onClick={() =>
                setFormState((current) =>
                  current?.mode === "create" ? null : { mode: "create" },
                )
              }
              aria-expanded={formState?.mode === "create"}
            >
              {formState?.mode === "create" ? "Close form" : "Add subject"}
            </button>
          </div>
        ) : null}
      </header>

      {formState?.mode === "create" && data.canManage ? (
        <SubjectForm
          mode="create"
          organizationId={organizationId!}
          schoolId={schoolId!}
          classes={data.classes}
          initial={null}
          onDone={() => setFormState(null)}
        />
      ) : null}

      {formState?.mode === "edit" && editing && data.canManage ? (
        <SubjectForm
          key={editing.updatedAt}
          mode="edit"
          organizationId={organizationId!}
          schoolId={schoolId!}
          classes={data.classes}
          initial={editing}
          onDone={() => setFormState(null)}
        />
      ) : null}

      <div className="table-tools">
        <input
          type="search"
          className="table-search"
          placeholder="Search subjects or codes…"
          aria-label="Search subjects"
          value={term}
          onChange={(event) => {
            setTerm(event.target.value);
            setPage(1);
          }}
        />
        <select
          className="table-filter"
          aria-label="Filter by class"
          value={classChoice}
          onChange={(event) => {
            setClassChoice(event.target.value);
            setPage(1);
          }}
        >
          <option value="">All classes</option>
          {data.classes.map((entry) => (
            <option key={entry.id} value={entry.id}>
              {entry.name} · {entry.yearName}
            </option>
          ))}
        </select>
        <select
          className="table-filter"
          aria-label="Filter by status"
          value={status}
          onChange={(event) => {
            setStatus(event.target.value);
            setPage(1);
          }}
        >
          {STATUS_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </div>

      {data.total === 0 ? (
        <div className="empty-state">
          <h2>
            {term || classChoice || status !== "all"
              ? "No subjects match these filters"
              : "No subjects yet"}
          </h2>
          <p>
            {term || classChoice || status !== "all"
              ? "Clear the search or filters to see the full catalogue."
              : data.classes.length === 0
                ? "Create classes first, then map subjects to the classes that study them."
                : "Add the subjects your school teaches. Common subjects are suggestions, never mandatory."}
          </p>
          <div className="actions-row">
            {data.classes.length === 0 ? (
              <Link
                className="btn btn--primary btn--sm"
                to={`/app/school/classes${search}`}
              >
                Set up classes
              </Link>
            ) : data.canManage ? (
              <button
                type="button"
                className="btn btn--primary btn--sm"
                onClick={() => setFormState({ mode: "create" })}
              >
                Add the first subject
              </button>
            ) : null}
          </div>
        </div>
      ) : (
        <>
          <div className="table-wrap">
            <table className="data-table">
              <caption className="sr-only">Subject catalogue</caption>
              <thead>
                <tr>
                  <th scope="col">Subject</th>
                  <th scope="col">Curriculum</th>
                  <th scope="col">Classes</th>
                  <th scope="col">Status</th>
                  {data.canManage ? <th scope="col">Actions</th> : null}
                </tr>
              </thead>
              <tbody>
                {data.items.map((subject) => (
                  <tr key={subject.id}>
                    <td>
                      <div className="cell-name">{subject.name}</div>
                      <div className="cell-sub">
                        <code>{subject.code}</code>
                      </div>
                    </td>
                    <td className="cell-sub">{subject.curriculum || "—"}</td>
                    <td>
                      {subject.classRefs.length === 0 ? (
                        <span className="cell-sub">Not mapped</span>
                      ) : (
                        <div className="chip-row">
                          {subject.classRefs.map((entry) => (
                            <span className="chip" key={entry.id}>
                              {entry.name} · {shortYear(entry.yearName)}
                            </span>
                          ))}
                        </div>
                      )}
                    </td>
                    <td>
                      <StatusPill status={subject.status} />
                    </td>
                    {data.canManage ? (
                      <td>
                        <span className="actions-row">
                          <button
                            type="button"
                            className="table-action"
                            onClick={() =>
                              setFormState({ mode: "edit", id: subject.id })
                            }
                          >
                            Edit
                          </button>
                          <SubjectStatusAction
                            organizationId={organizationId!}
                            schoolId={schoolId!}
                            subjectId={subject.id}
                            status={subject.status}
                          />
                        </span>
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="pagination">
            <div className="pagination-info">
              Page {data.page} of {data.totalPages} · {data.total} subject
              {data.total === 1 ? "" : "s"} · {data.counts.active} active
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
      )}

      <p className="muted-small" style={{ marginTop: "1.5rem" }}>
        Subject definitions are standalone. Teacher assignments, timetable
        periods, examinations and marks are separate modules in later phases.
      </p>
    </>
  );
}

function SubjectStatusAction({
  organizationId,
  schoolId,
  subjectId,
  status,
}: {
  organizationId: Id<"organizations">;
  schoolId: Id<"schools">;
  subjectId: Id<"subjects">;
  status: "active" | "inactive";
}) {
  const setStatus = useMutation(api.academics.setSubjectStatus);
  const [busy, setBusy] = useState(false);
  const next = status === "active" ? "inactive" : "active";

  return (
    <ConfirmButton
      label={status === "active" ? "Deactivate" : "Reactivate"}
      confirmLabel="Confirm"
      busy={busy}
      onConfirm={async () => {
        setBusy(true);
        try {
          await setStatus({ organizationId, schoolId, subjectId, status: next });
          toast.success(`Subject marked ${next}.`);
        } catch (error) {
          toast.error(errorText(error, "The subject status was not changed."));
        } finally {
          setBusy(false);
        }
      }}
    />
  );
}

function SubjectForm({
  mode,
  organizationId,
  schoolId,
  classes,
  initial,
  onDone,
}: {
  mode: "create" | "edit";
  organizationId: Id<"organizations">;
  schoolId: Id<"schools">;
  classes: ClassOption[];
  initial: SubjectRow | null;
  onDone: () => void;
}) {
  const createSubject = useMutation(api.academics.createSubject);
  const updateSubject = useMutation(api.academics.updateSubject);
  const [form, setForm] = useState({
    name: initial?.name ?? "",
    code: initial?.code ?? "",
    curriculum: initial?.curriculum ?? "",
    description: initial?.description ?? "",
    classIds: initial?.classIds ?? [],
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  function toggleClass(id: Id<"classes">) {
    setForm((current) => ({
      ...current,
      classIds: current.classIds.includes(id)
        ? current.classIds.filter((entry) => entry !== id)
        : [...current.classIds, id],
    }));
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const clientErrors: Record<string, string> = {};
    if (form.name.trim().length < 2) clientErrors.name = "Enter a subject name.";
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,15}$/.test(form.code.trim())) {
      clientErrors.code = "Use letters, numbers, hyphens or underscores (max 16).";
    }
    if (Object.keys(clientErrors).length > 0) {
      setErrors(clientErrors);
      return;
    }

    setSaving(true);
    setErrors({});
    try {
      if (mode === "create") {
        await createSubject({
          organizationId,
          schoolId,
          ...form,
          classIds: form.classIds as Id<"classes">[],
        });
        toast.success("Subject added.");
      } else if (initial) {
        await updateSubject({
          organizationId,
          schoolId,
          subjectId: initial.id,
          ...form,
          classIds: form.classIds as Id<"classes">[],
        });
        toast.success("Subject updated.");
      }
      onDone();
    } catch (error) {
      setErrors(fieldErrorsOf(error));
      toast.error(errorText(error, "The subject was not saved."));
    } finally {
      setSaving(false);
    }
  }

  const grouped = classes.reduce<Map<string, ClassOption[]>>((map, entry) => {
    const list = map.get(entry.yearName) ?? [];
    list.push(entry);
    map.set(entry.yearName, list);
    return map;
  }, new Map());

  return (
    <form className="panel stack-form" onSubmit={handleSubmit} noValidate>
      <div className="panel-head">
        <div>
          <h2 className="panel-title">
            {mode === "create" ? "New subject" : "Edit subject"}
          </h2>
          <p className="panel-sub">
            Codes are unique within the school. A subject can be taught in more
            than one class.
          </p>
        </div>
      </div>

      <div className="form-grid">
        <div className="field">
          <label htmlFor="subject-name">
            Subject name <span className="required">*</span>
          </label>
          <input
            id="subject-name"
            value={form.name}
            onChange={(event) =>
              setForm((current) => ({ ...current, name: event.target.value }))
            }
            placeholder="Mathematics"
            aria-invalid={Boolean(errors.name)}
          />
          <FieldError message={errors.name} />
        </div>
        <div className="field">
          <label htmlFor="subject-code">
            Subject code <span className="required">*</span>
          </label>
          <input
            id="subject-code"
            value={form.code}
            onChange={(event) =>
              setForm((current) => ({ ...current, code: event.target.value }))
            }
            placeholder="MATH"
            aria-invalid={Boolean(errors.code)}
            autoCapitalize="characters"
          />
          <FieldError message={errors.code} />
        </div>
        <div className="field">
          <label htmlFor="subject-curriculum">Curriculum or board</label>
          <input
            id="subject-curriculum"
            value={form.curriculum}
            onChange={(event) =>
              setForm((current) => ({
                ...current,
                curriculum: event.target.value,
              }))
            }
            placeholder="Optional"
          />
        </div>
        <div className="field field--full">
          <label htmlFor="subject-description">Description</label>
          <textarea
            id="subject-description"
            rows={3}
            value={form.description}
            onChange={(event) =>
              setForm((current) => ({
                ...current,
                description: event.target.value,
              }))
            }
            placeholder="Optional notes for staff"
          />
        </div>
      </div>

      <fieldset className="form-section">
        <legend>Applicable classes</legend>
        {classes.length === 0 ? (
          <p className="muted-small">
            No classes exist yet. Save the subject now and map classes later.
          </p>
        ) : (
          <div className="class-picker">
            {Array.from(grouped.entries()).map(([yearName, options]) => (
              <div key={yearName} className="class-picker-group">
                <span className="class-picker-year">{yearName}</span>
                <div className="chip-row">
                  {options.map((entry) => {
                    const checked = form.classIds.includes(entry.id);
                    return (
                      <label
                        key={entry.id}
                        className={`chip${checked ? " chip--accent" : ""}`}
                        style={{ cursor: "pointer" }}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleClass(entry.id)}
                          style={{ marginRight: "0.35rem" }}
                        />
                        {entry.name}
                        {entry.status === "inactive" ? (
                          <span className="muted-small"> (inactive)</span>
                        ) : null}
                      </label>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
        <p className="field-hint">
          Mapping is optional. Subjects are not silently attached to every
          grade.
        </p>
      </fieldset>

      <div className="form-actions">
        <button
          type="submit"
          className="btn btn--primary btn--sm"
          disabled={saving}
          aria-busy={saving}
        >
          {saving ? "Saving" : mode === "create" ? "Add subject" : "Save subject"}
        </button>
        <button
          type="button"
          className="btn btn--secondary btn--sm"
          onClick={onDone}
          disabled={saving}
        >
          Cancel
        </button>
      </div>
    </form>
  );
}
