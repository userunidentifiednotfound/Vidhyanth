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
  formatDay,
  formatDayRange,
  fromDateInput,
  PageLoading,
  PermissionNotice,
  StatusPill,
  toDateInput,
  useSchoolContext,
} from "./shared";

type YearsData = FunctionReturnType<typeof api.academics.academicYears>;
type YearRow = YearsData["years"][number];

const STRUCTURE_LABEL: Record<string, string> = {
  terms: "Term",
  semesters: "Semester",
  trimesters: "Trimester",
};

function suggestedYear() {
  const now = new Date();
  const startYear = now.getUTCMonth() >= 3 ? now.getUTCFullYear() : now.getUTCFullYear() - 1;
  return {
    name: `${startYear}–${startYear + 1}`,
    startDate: `${startYear}-04-01`,
    endDate: `${startYear + 1}-03-31`,
  };
}

export default function AcademicYears() {
  const { organizationId, schoolId, can, search } = useSchoolContext();
  const [createOpen, setCreateOpen] = useState(false);

  const data = useQuery(
    api.academics.academicYears,
    organizationId && schoolId ? { organizationId, schoolId } : "skip",
  );

  if (!can("academic.read")) {
    return (
      <>
        <header className="page-head">
          <div>
            <p className="page-eyebrow">Academic structure</p>
            <h1 className="page-title">Academic years.</h1>
          </div>
        </header>
        <PermissionNotice action="view academic configuration" />
      </>
    );
  }

  if (data === undefined) {
    return <PageLoading label="Loading academic years…" />;
  }

  const termLabel = STRUCTURE_LABEL[data.termStructure] ?? "Term";

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">Academic structure</p>
          <h1 className="page-title">Time, organised a year at a time.</h1>
          <p className="page-lead">
            Define the working academic year, then split it into{" "}
            {termLabel.toLowerCase()}s. Classes and sections always belong to one
            year, so history is never rewritten.
          </p>
        </div>
        {data.canManage ? (
          <div className="page-head-actions">
            <button
              type="button"
              className="btn btn--primary btn--sm"
              onClick={() => setCreateOpen((current) => !current)}
              aria-expanded={createOpen}
            >
              {createOpen ? "Close form" : "New academic year"}
            </button>
          </div>
        ) : null}
      </header>

      {createOpen && data.canManage ? (
        <CreateYearForm
          organizationId={organizationId!}
          schoolId={schoolId!}
          onDone={() => setCreateOpen(false)}
        />
      ) : null}

      {!data.canManage ? (
        <PermissionNotice action="configure academic years" />
      ) : null}

      {data.years.length === 0 ? (
        <div className="empty-state">
          <h2>No academic years yet</h2>
          <p>
            Start with the year your school is operating now. You can add past
            or future years later without affecting existing records.
          </p>
          {data.canManage ? (
            <div className="actions-row">
              <button
                type="button"
                className="btn btn--primary btn--sm"
                onClick={() => setCreateOpen(true)}
              >
                Create the first academic year
              </button>
            </div>
          ) : null}
        </div>
      ) : (
        <div className="stack">
          {data.years.map((year) => (
            <YearCard
              key={year.id}
              year={year}
              activeYearId={data.activeYearId}
              canManage={data.canManage}
              termLabel={termLabel}
              organizationId={organizationId!}
              schoolId={schoolId!}
            />
          ))}
        </div>
      )}

      <div className="notice" style={{ marginTop: "1.5rem" }}>
        <strong>Switching the active year never moves data.</strong> Classes,
        sections, subjects and calendar events stay attached to the year they
        were created in. The previous active year is marked closed and remains
        readable for audit and reporting.
      </div>

      <p className="muted-small">
        <Link to={`/app/school/settings${search}`}>Academic defaults</Link> such
        as term naming live in school settings.
      </p>
    </>
  );
}

function CreateYearForm({
  organizationId,
  schoolId,
  onDone,
}: {
  organizationId: Id<"organizations">;
  schoolId: Id<"schools">;
  onDone: () => void;
}) {
  const suggestion = suggestedYear();
  const createYear = useMutation(api.academics.createAcademicYear);
  const [name, setName] = useState(suggestion.name);
  const [startDate, setStartDate] = useState(suggestion.startDate);
  const [endDate, setEndDate] = useState(suggestion.endDate);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const start = fromDateInput(startDate);
    const end = fromDateInput(endDate);
    if (!start || !end) {
      setErrors({ startDate: "Choose both start and end dates." });
      return;
    }
    if (end <= start) {
      setErrors({ startDate: "The end date must be after the start date." });
      return;
    }

    setSaving(true);
    setErrors({});
    setFormError(null);
    try {
      await createYear({ organizationId, schoolId, name, startDate: start, endDate: end });
      toast.success("Academic year created. Activate it when you are ready.");
      onDone();
    } catch (error) {
      setErrors(fieldErrorsOf(error));
      setFormError(errorText(error, "The academic year could not be created."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="panel stack-form" onSubmit={handleSubmit} noValidate>
      <div className="panel-head">
        <div>
          <h2 className="panel-title">New academic year</h2>
          <p className="panel-sub">
            New years start as planned. Activating one is a separate, confirmed
            action.
          </p>
        </div>
      </div>

      {formError ? (
        <div className="notice notice--error" role="alert">
          {formError}
        </div>
      ) : null}

      <div className="form-grid">
        <div className="field">
          <label htmlFor="year-name">
            Name <span className="required">*</span>
          </label>
          <input
            id="year-name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="2026–2027"
            aria-invalid={Boolean(errors.name)}
          />
          <FieldError message={errors.name} />
        </div>
        <div className="field">
          <label htmlFor="year-start">
            Start date <span className="required">*</span>
          </label>
          <input
            id="year-start"
            type="date"
            value={startDate}
            onChange={(event) => setStartDate(event.target.value)}
            aria-invalid={Boolean(errors.startDate)}
          />
          <FieldError message={errors.startDate} />
        </div>
        <div className="field">
          <label htmlFor="year-end">
            End date <span className="required">*</span>
          </label>
          <input
            id="year-end"
            type="date"
            value={endDate}
            onChange={(event) => setEndDate(event.target.value)}
            aria-invalid={Boolean(errors.endDate)}
          />
          <FieldError message={errors.endDate} />
        </div>
      </div>

      <div className="form-actions">
        <button
          type="submit"
          className="btn btn--primary btn--sm"
          disabled={saving}
          aria-busy={saving}
        >
          {saving ? "Creating" : "Create academic year"}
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

function YearCard({
  year,
  activeYearId,
  canManage,
  termLabel,
  organizationId,
  schoolId,
}: {
  year: YearRow;
  activeYearId: Id<"academicYears"> | null;
  canManage: boolean;
  termLabel: string;
  organizationId: Id<"organizations">;
  schoolId: Id<"schools">;
}) {
  const activateYear = useMutation(api.academics.activateAcademicYear);
  const [editing, setEditing] = useState(false);
  const [confirmActivation, setConfirmActivation] = useState(false);
  const [busy, setBusy] = useState(false);
  const [termFormOpen, setTermFormOpen] = useState(false);
  const [editingTermId, setEditingTermId] = useState<string | null>(null);

  const closed = year.status === "closed";
  const anotherActive = activeYearId !== null && activeYearId !== year.id;

  async function handleActivate(confirm: boolean) {
    setBusy(true);
    try {
      await activateYear({
        organizationId,
        schoolId,
        academicYearId: year.id,
        confirm,
      });
      toast.success(`${year.name} is now the active academic year.`);
      setConfirmActivation(false);
    } catch (error) {
      const data = (error as { data?: { code?: string; message?: string } }).data;
      if (data?.code === "CONFIRM_REQUIRED") {
        setConfirmActivation(true);
        toast.info("Confirm switching the active year.");
      } else {
        toast.error(errorText(error, "The academic year was not activated."));
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      className={`panel year-card${year.isActive ? " is-active" : ""}`}
      aria-labelledby={`year-${year.id}`}
    >
      <div className="panel-head">
        <div>
          <div className="year-title-row">
            <h2 className="panel-title" id={`year-${year.id}`}>
              {year.name}
            </h2>
            <StatusPill status={year.status} />
            {year.isActive ? (
              <span className="chip chip--accent">Active year</span>
            ) : null}
          </div>
          <p className="panel-sub">
            {formatDayRange(year.startDate, year.endDate)} · {year.classCount}{" "}
            class{year.classCount === 1 ? "" : "es"} · {year.terms.length}{" "}
            {termLabel.toLowerCase()}
            {year.terms.length === 1 ? "" : "s"} · created{" "}
            {formatDay(year.createdAt)} · updated {formatDay(year.updatedAt)}
          </p>
        </div>
        {canManage && !closed ? (
          <div className="actions-row">
            {!year.isActive ? (
              <button
                type="button"
                className="btn btn--secondary btn--sm"
                disabled={busy}
                onClick={() => {
                  if (anotherActive) setConfirmActivation(true);
                  else void handleActivate(false);
                }}
              >
                Make active
              </button>
            ) : null}
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              onClick={() => setEditing((current) => !current)}
            >
              {editing ? "Close editor" : "Edit dates"}
            </button>
            {!year.isActive ? (
              <CloseYearAction
                organizationId={organizationId}
                schoolId={schoolId}
                academicYearId={year.id}
                name={year.name}
              />
            ) : null}
          </div>
        ) : null}
      </div>

      {confirmActivation ? (
        <div className="notice notice--accent" role="alert">
          <strong>Switch the active year?</strong> {year.name} will become active
          and the current year will be marked closed. Existing classes,
          sections, subjects and events stay in their original year — nothing is
          moved or deleted.
          <div className="actions-row" style={{ marginTop: "0.85rem" }}>
            <button
              type="button"
              className="btn btn--primary btn--sm"
              disabled={busy}
              onClick={() => void handleActivate(true)}
            >
              {busy ? "Switching" : "Confirm switch"}
            </button>
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              onClick={() => setConfirmActivation(false)}
              disabled={busy}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : null}

      {editing ? (
        <YearEditForm
          key={year.updatedAt}
          organizationId={organizationId}
          schoolId={schoolId}
          academicYearId={year.id}
          initial={{
            name: year.name,
            startDate: year.startDate,
            endDate: year.endDate,
          }}
          onDone={() => setEditing(false)}
        />
      ) : null}

      <div className="year-terms">
        <div className="year-terms-head">
          <h3>{termLabel}s</h3>
          {canManage && !closed ? (
            <button
              type="button"
              className="table-action"
              onClick={() => {
                setTermFormOpen((current) => !current);
                setEditingTermId(null);
              }}
            >
              {termFormOpen ? "Close" : `Add ${termLabel.toLowerCase()}`}
            </button>
          ) : null}
        </div>

        {year.terms.length === 0 ? (
          <p className="muted-small">
            No {termLabel.toLowerCase()}s configured for this year.
            {closed ? " This year is closed and read-only." : ""}
          </p>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <caption className="sr-only">
                {termLabel}s in {year.name}
              </caption>
              <thead>
                <tr>
                  <th scope="col">{termLabel}</th>
                  <th scope="col">Dates</th>
                  <th scope="col">Status</th>
                  {canManage && !closed ? (
                    <th scope="col">Actions</th>
                  ) : null}
                </tr>
              </thead>
              <tbody>
                {year.terms.map((term) => (
                  <tr key={term.id}>
                    <td className="cell-name">{term.name}</td>
                    <td className="cell-sub">
                      {formatDayRange(term.startDate, term.endDate)}
                    </td>
                    <td>
                      <StatusPill status={term.status} />
                    </td>
                    {canManage && !closed ? (
                      <td>
                        <TermActions
                          organizationId={organizationId}
                          schoolId={schoolId}
                          termId={term.id}
                          status={term.status}
                          onEdit={() => {
                            setEditingTermId(term.id);
                            setTermFormOpen(false);
                          }}
                        />
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {editingTermId ? (
          <TermForm
            key={editingTermId}
            mode="edit"
            organizationId={organizationId}
            schoolId={schoolId}
            academicYearId={year.id}
            term={
              year.terms.find((term) => term.id === editingTermId) ?? null
            }
            termLabel={termLabel}
            onDone={() => setEditingTermId(null)}
          />
        ) : null}

        {termFormOpen && canManage && !closed ? (
          <TermForm
            mode="create"
            organizationId={organizationId}
            schoolId={schoolId}
            academicYearId={year.id}
            term={null}
            termLabel={termLabel}
            onDone={() => setTermFormOpen(false)}
          />
        ) : null}
      </div>
    </section>
  );
}

function CloseYearAction({
  organizationId,
  schoolId,
  academicYearId,
  name,
}: {
  organizationId: Id<"organizations">;
  schoolId: Id<"schools">;
  academicYearId: Id<"academicYears">;
  name: string;
}) {
  const closeYear = useMutation(api.academics.closeAcademicYear);
  const [busy, setBusy] = useState(false);
  return (
    <ConfirmButton
      label="Close year"
      confirmLabel="Confirm close"
      description={`${name} becomes read-only. This cannot be undone.`}
      busy={busy}
      onConfirm={async () => {
        setBusy(true);
        try {
          await closeYear({ organizationId, schoolId, academicYearId });
          toast.success(`${name} closed.`);
        } catch (error) {
          toast.error(errorText(error, "The year was not closed."));
        } finally {
          setBusy(false);
        }
      }}
    />
  );
}

function YearEditForm({
  organizationId,
  schoolId,
  academicYearId,
  initial,
  onDone,
}: {
  organizationId: Id<"organizations">;
  schoolId: Id<"schools">;
  academicYearId: Id<"academicYears">;
  initial: { name: string; startDate: number; endDate: number };
  onDone: () => void;
}) {
  const updateYear = useMutation(api.academics.updateAcademicYear);
  const [name, setName] = useState(initial.name);
  const [startDate, setStartDate] = useState(toDateInput(initial.startDate));
  const [endDate, setEndDate] = useState(toDateInput(initial.endDate));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const start = fromDateInput(startDate);
    const end = fromDateInput(endDate);
    if (!start || !end || end <= start) {
      setErrors({ startDate: "Choose a valid range where the end follows the start." });
      return;
    }
    setSaving(true);
    setErrors({});
    try {
      await updateYear({
        organizationId,
        schoolId,
        academicYearId,
        name,
        startDate: start,
        endDate: end,
      });
      toast.success("Academic year updated.");
      onDone();
    } catch (error) {
      setErrors(fieldErrorsOf(error));
      toast.error(errorText(error, "The year was not updated."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="stack-form year-inline-form" onSubmit={handleSubmit} noValidate>
      <div className="form-grid">
        <div className="field">
          <label htmlFor="year-edit-name">Name</label>
          <input
            id="year-edit-name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            aria-invalid={Boolean(errors.name)}
          />
          <FieldError message={errors.name} />
        </div>
        <div className="field">
          <label htmlFor="year-edit-start">Start date</label>
          <input
            id="year-edit-start"
            type="date"
            value={startDate}
            onChange={(event) => setStartDate(event.target.value)}
            aria-invalid={Boolean(errors.startDate)}
          />
          <FieldError message={errors.startDate} />
        </div>
        <div className="field">
          <label htmlFor="year-edit-end">End date</label>
          <input
            id="year-edit-end"
            type="date"
            value={endDate}
            onChange={(event) => setEndDate(event.target.value)}
            aria-invalid={Boolean(errors.endDate)}
          />
          <FieldError message={errors.endDate} />
        </div>
      </div>
      <div className="form-actions">
        <button type="submit" className="btn btn--primary btn--sm" disabled={saving}>
          {saving ? "Saving" : "Save year"}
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

function TermActions({
  organizationId,
  schoolId,
  termId,
  status,
  onEdit,
}: {
  organizationId: Id<"organizations">;
  schoolId: Id<"schools">;
  termId: Id<"terms">;
  status: string;
  onEdit: () => void;
}) {
  const setTermStatus = useMutation(api.academics.setTermStatus);
  const [busy, setBusy] = useState(false);

  async function change(next: "active" | "completed") {
    setBusy(true);
    try {
      await setTermStatus({
        organizationId,
        schoolId,
        termId,
        status: next,
      });
      toast.success(next === "active" ? "Term activated." : "Term completed.");
    } catch (error) {
      toast.error(errorText(error, "The term status was not changed."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <span className="actions-row">
      {status === "planned" ? (
        <button
          type="button"
          className="table-action"
          disabled={busy}
          onClick={() => void change("active")}
        >
          Activate
        </button>
      ) : null}
      {status !== "completed" ? (
        <button
          type="button"
          className="table-action"
          disabled={busy}
          onClick={() => void change("completed")}
        >
          Complete
        </button>
      ) : null}
      {status !== "completed" ? (
        <button type="button" className="table-action" onClick={onEdit}>
          Edit
        </button>
      ) : (
        <span className="cell-sub">Read-only</span>
      )}
    </span>
  );
}

function TermForm({
  mode,
  organizationId,
  schoolId,
  academicYearId,
  term,
  termLabel,
  onDone,
}: {
  mode: "create" | "edit";
  organizationId: Id<"organizations">;
  schoolId: Id<"schools">;
  academicYearId: Id<"academicYears">;
  term: { id: Id<"terms">; name: string; startDate: number; endDate: number } | null;
  termLabel: string;
  onDone: () => void;
}) {
  const createTerm = useMutation(api.academics.createTerm);
  const updateTerm = useMutation(api.academics.updateTerm);
  const [name, setName] = useState(term?.name ?? "");
  const [startDate, setStartDate] = useState(toDateInput(term?.startDate));
  const [endDate, setEndDate] = useState(toDateInput(term?.endDate));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const start = fromDateInput(startDate);
    const end = fromDateInput(endDate);
    if (!start || !end || end <= start) {
      setErrors({ startDate: "Choose a valid range where the end follows the start." });
      return;
    }
    setSaving(true);
    setErrors({});
    try {
      if (mode === "create") {
        await createTerm({
          organizationId,
          schoolId,
          academicYearId,
          name,
          startDate: start,
          endDate: end,
        });
        toast.success(`${termLabel} added.`);
      } else if (term) {
        await updateTerm({
          organizationId,
          schoolId,
          termId: term.id,
          name,
          startDate: start,
          endDate: end,
        });
        toast.success(`${termLabel} updated.`);
      }
      onDone();
    } catch (error) {
      setErrors(fieldErrorsOf(error));
      toast.error(errorText(error, `The ${termLabel.toLowerCase()} was not saved.`));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="stack-form year-inline-form" onSubmit={handleSubmit} noValidate>
      <h3 className="form-subtitle">
        {mode === "create" ? `New ${termLabel.toLowerCase()}` : `Edit ${termLabel.toLowerCase()}`}
      </h3>
      <div className="form-grid">
        <div className="field">
          <label htmlFor="term-name">Name</label>
          <input
            id="term-name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder={`${termLabel} 1`}
            aria-invalid={Boolean(errors.name)}
          />
          <FieldError message={errors.name} />
        </div>
        <div className="field">
          <label htmlFor="term-start">Start date</label>
          <input
            id="term-start"
            type="date"
            value={startDate}
            onChange={(event) => setStartDate(event.target.value)}
            aria-invalid={Boolean(errors.startDate)}
          />
          <FieldError message={errors.startDate} />
        </div>
        <div className="field">
          <label htmlFor="term-end">End date</label>
          <input
            id="term-end"
            type="date"
            value={endDate}
            onChange={(event) => setEndDate(event.target.value)}
            aria-invalid={Boolean(errors.endDate)}
          />
          <FieldError message={errors.endDate} />
        </div>
      </div>
      <div className="form-actions">
        <button type="submit" className="btn btn--primary btn--sm" disabled={saving}>
          {saving ? "Saving" : `Save ${termLabel.toLowerCase()}`}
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
