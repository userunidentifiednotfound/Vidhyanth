import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import { fieldErrorsOf } from "@/lib/errors";
import {
  errorText,
  FieldError,
  PageLoading,
  PermissionNotice,
  useSchoolContext,
} from "../shared";

interface RequirementRow {
  id: Id<"documentRequirements">;
  name: string;
  description: string | null;
  required: boolean;
  displayOrder: number;
  status: string;
}

function RequirementForm({
  initial,
  onSaved,
  onCancel,
}: {
  initial?: RequirementRow;
  onSaved: () => void;
  onCancel?: () => void;
}) {
  const { organizationId, schoolId } = useSchoolContext();
  const create = useMutation(api.admissions.createDocumentRequirement);
  const update = useMutation(api.admissions.updateDocumentRequirement);
  const [name, setName] = useState(initial?.name ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [required, setRequired] = useState(initial?.required ?? true);
  const [displayOrder, setDisplayOrder] = useState(
    String(initial?.displayOrder ?? 10),
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (busy || !organizationId || !schoolId) return;
    setBusy(true);
    setErrors({});
    try {
      const payload = {
        organizationId,
        schoolId,
        name,
        description,
        required,
        displayOrder: Number(displayOrder) || 0,
      };
      if (initial) {
        await update({ ...payload, requirementId: initial.id });
      } else {
        await create(payload);
      }
      toast.success(initial ? "Requirement updated" : "Requirement added");
      onSaved();
    } catch (error) {
      const fields = fieldErrorsOf(error);
      setErrors(fields);
      toast.error(
        Object.keys(fields).length > 0
          ? "Please review the highlighted fields."
          : errorText(error, "Could not save the requirement."),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="panel stack-form" onSubmit={handleSubmit} noValidate>
      <div className="form-grid">
        <label className="field">
          <span>Document name</span>
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Birth certificate"
            required
            aria-invalid={Boolean(errors.name)}
          />
          <FieldError message={errors.name} />
        </label>
        <label className="field">
          <span>Display order</span>
          <input
            type="number"
            min={0}
            max={99}
            value={displayOrder}
            onChange={(event) => setDisplayOrder(event.target.value)}
            aria-invalid={Boolean(errors.displayOrder)}
          />
          <FieldError message={errors.displayOrder} />
        </label>
        <label className="field field--full">
          <span>Description (optional)</span>
          <input
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder="A clear copy issued by the municipal authority."
          />
        </label>
        <label className="check-inline field--full">
          <input
            type="checkbox"
            checked={required}
            onChange={(event) => setRequired(event.target.checked)}
          />
          <span>Required for a complete application</span>
        </label>
      </div>
      <div className="form-actions">
        <button type="submit" className="btn btn--primary btn--sm" disabled={busy}>
          {busy ? "Saving…" : initial ? "Save requirement" : "Add requirement"}
        </button>
        {onCancel ? (
          <button
            type="button"
            className="btn btn--secondary btn--sm"
            onClick={onCancel}
            disabled={busy}
          >
            Cancel
          </button>
        ) : null}
      </div>
    </form>
  );
}

function IdentifierSettings({
  settings,
  preview,
  canManage,
}: {
  settings: {
    prefix: string;
    studentIdPrefix: string;
    includeAcademicYear: boolean;
    sequenceLength: number;
    separator: string;
    resetPolicy: "never" | "academic_year";
    minimumAgeYears?: number;
    requireGuardian: boolean;
  };
  preview: { admissionNumber: string; studentNumber: string };
  canManage: boolean;
}) {
  const { organizationId, schoolId } = useSchoolContext();
  const save = useMutation(api.admissions.updateAdmissionsSettings);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [draft, setDraft] = useState(() => ({
    prefix: settings.prefix,
    studentIdPrefix: settings.studentIdPrefix,
    includeAcademicYear: settings.includeAcademicYear,
    sequenceLength: String(settings.sequenceLength),
    separator: settings.separator,
    resetPolicy: settings.resetPolicy,
    minimumAgeYears:
      settings.minimumAgeYears !== undefined
        ? String(settings.minimumAgeYears)
        : "",
    requireGuardian: settings.requireGuardian,
  }));

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (busy || !organizationId || !schoolId) return;
    setBusy(true);
    setErrors({});
    try {
      await save({
        organizationId,
        schoolId,
        prefix: draft.prefix,
        studentIdPrefix: draft.studentIdPrefix,
        includeAcademicYear: draft.includeAcademicYear,
        sequenceLength: Number(draft.sequenceLength) || 4,
        separator: draft.separator,
        resetPolicy: draft.resetPolicy as "never" | "academic_year",
        minimumAgeYears: draft.minimumAgeYears
          ? Number(draft.minimumAgeYears)
          : null,
        requireGuardian: draft.requireGuardian,
      });
      toast.success("Admission identifier settings saved");
    } catch (error) {
      const fields = fieldErrorsOf(error);
      setErrors(fields);
      toast.error(
        Object.keys(fields).length > 0
          ? "Please review the highlighted fields."
          : errorText(error, "Could not save identifier settings."),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel">
      <div className="panel-head">
        <div>
          <h2 className="panel-title">Admission numbers and student IDs</h2>
          <p className="panel-sub">
            Identifiers are allocated on the server from a concurrency-safe
            sequence. The internal database id never changes, even if the display
            format is edited later.
          </p>
        </div>
      </div>

      <div className="notice">
        <strong>Preview:</strong> admission{" "}
        <code className="ticket-ref">{preview.admissionNumber}</code> ·
        student ID <code className="ticket-ref">{preview.studentNumber}</code>
      </div>

      <form className="stack-form" onSubmit={handleSubmit} noValidate>
        <div className="form-grid">
          <label className="field">
            <span>Admission prefix</span>
            <input
              value={draft.prefix}
              onChange={(event) =>
                setDraft((current) => ({ ...current, prefix: event.target.value }))
              }
              aria-invalid={Boolean(errors.prefix)}
            />
            <FieldError message={errors.prefix} />
          </label>
          <label className="field">
            <span>Student ID prefix</span>
            <input
              value={draft.studentIdPrefix}
              onChange={(event) =>
                setDraft((current) => ({
                  ...current,
                  studentIdPrefix: event.target.value,
                }))
              }
              aria-invalid={Boolean(errors.studentIdPrefix)}
            />
            <FieldError message={errors.studentIdPrefix} />
          </label>
          <label className="field">
            <span>Sequence length</span>
            <input
              type="number"
              min={1}
              max={8}
              value={draft.sequenceLength}
              onChange={(event) =>
                setDraft((current) => ({
                  ...current,
                  sequenceLength: event.target.value,
                }))
              }
              aria-invalid={Boolean(errors.sequenceLength)}
            />
            <FieldError message={errors.sequenceLength} />
          </label>
          <label className="field">
            <span>Separator</span>
            <select
              value={draft.separator}
              onChange={(event) =>
                setDraft((current) => ({
                  ...current,
                  separator: event.target.value,
                }))
              }
            >
              <option value="/">Slash ( / )</option>
              <option value="-">Hyphen ( - )</option>
              <option value="_">Underscore ( _ )</option>
              <option value=".">Dot ( . )</option>
              <option value="">None</option>
            </select>
          </label>
          <label className="field">
            <span>Sequence reset</span>
            <select
              value={draft.resetPolicy}
              onChange={(event) =>
                setDraft((current) => ({
                  ...current,
                  resetPolicy: event.target.value as "never" | "academic_year",
                }))
              }
            >
              <option value="academic_year">Restart each academic year</option>
              <option value="never">Never restart</option>
            </select>
          </label>
          <label className="field">
            <span>Minimum age (optional)</span>
            <input
              type="number"
              min={2}
              max={25}
              value={draft.minimumAgeYears}
              onChange={(event) =>
                setDraft((current) => ({
                  ...current,
                  minimumAgeYears: event.target.value,
                }))
              }
              placeholder="No minimum"
              aria-invalid={Boolean(errors.minimumAgeYears)}
            />
            <FieldError message={errors.minimumAgeYears} />
          </label>
          <label className="check-inline field--full">
            <input
              type="checkbox"
              checked={draft.includeAcademicYear}
              onChange={(event) =>
                setDraft((current) => ({
                  ...current,
                  includeAcademicYear: event.target.checked,
                }))
              }
            />
            <span>Include the academic year in each identifier</span>
          </label>
          <label className="check-inline field--full">
            <input
              type="checkbox"
              checked={draft.requireGuardian}
              onChange={(event) =>
                setDraft((current) => ({
                  ...current,
                  requireGuardian: event.target.checked,
                }))
              }
            />
            <span>Require at least one guardian when registering a student</span>
          </label>
        </div>
        <p className="muted-small">
          Changing these rules never rewrites identifiers already issued. Existing
          students keep their admission number and student ID permanently.
        </p>
        <div className="form-actions">
          <button
            type="submit"
            className="btn btn--primary btn--sm"
            disabled={busy || !canManage}
          >
            {busy ? "Saving…" : "Save identifier settings"}
          </button>
        </div>
      </form>
    </section>
  );
}

export default function AdmissionsSettings() {
  const { organizationId, schoolId, can, href } = useSchoolContext();
  const data = useQuery(
    api.admissions.admissionsConfiguration,
    organizationId && schoolId ? { organizationId, schoolId } : "skip",
  );
  const setStatus = useMutation(api.admissions.setDocumentRequirementStatus);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  if (!can("admissions.read")) {
    return <PermissionNotice action="view admissions settings" />;
  }
  if (data === undefined) {
    return <PageLoading label="Loading admissions settings…" />;
  }

  async function toggleRequirement(row: RequirementRow) {
    if (!organizationId || !schoolId || busyId) return;
    setBusyId(row.id);
    try {
      await setStatus({
        organizationId,
        schoolId,
        requirementId: row.id,
        status: row.status === "active" ? "inactive" : "active",
      });
      toast.success(
        row.status === "active" ? "Requirement deactivated" : "Requirement reactivated",
      );
    } catch (error) {
      toast.error(errorText(error, "Could not update the requirement."));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">Admissions</p>
          <h1 className="page-title">Admission settings.</h1>
          <p className="page-lead">
            Configure how admission numbers are issued and which documents a
            complete application requires. These settings are specific to this
            school.
          </p>
        </div>
        <div className="page-head-actions">
          <Link
            className="btn btn--secondary btn--sm"
            to={href("/app/school/admissions")}
          >
            Admissions overview
          </Link>
        </div>
      </header>

      {!data.canManage ? (
        <div className="notice" role="status">
          <strong>Read-only.</strong> Changing identifier rules and document
          requirements needs the settings-management permission.
        </div>
      ) : null}

      <IdentifierSettings
        settings={data.settings}
        preview={data.preview}
        canManage={data.canManage}
      />

      <section className="panel" style={{ marginTop: "1.5rem" }}>
        <div className="panel-head">
          <div>
            <h2 className="panel-title">Document requirements</h2>
            <p className="panel-sub">
              New applications copy the active requirements into their own
              checklist. Existing applications keep the checklist they were created
              with.
            </p>
          </div>
          {data.canManage ? (
            <button
              type="button"
              className="btn btn--primary btn--sm"
              onClick={() => {
                setAdding((current) => !current);
                setEditing(null);
              }}
              aria-expanded={adding}
            >
              {adding ? "Close form" : "Add requirement"}
            </button>
          ) : null}
        </div>

        {adding && data.canManage ? (
          <div style={{ marginBottom: "1rem" }}>
            <RequirementForm
              onSaved={() => setAdding(false)}
              onCancel={() => setAdding(false)}
            />
          </div>
        ) : null}

        {data.requirements.length === 0 ? (
          <div className="empty-state empty-state--compact">
            <h2>No document requirements yet</h2>
            <p>
              Add the documents this school actually needs. Avoid collecting
              personal data that is not required for admission.
            </p>
          </div>
        ) : (
          <ul className="check-list">
            {data.requirements.map((row) => (
              <li key={row.id} className="check-item check-item--stack">
                {editing === row.id ? (
                  <RequirementForm
                    initial={row}
                    onSaved={() => setEditing(null)}
                    onCancel={() => setEditing(null)}
                  />
                ) : (
                  <>
                    <div>
                      <span className="cell-name">
                        {row.name}{" "}
                        {row.required ? (
                          <span className="chip chip--accent">Required</span>
                        ) : (
                          <span className="chip">Optional</span>
                        )}
                      </span>
                      <div className="cell-sub">
                        {row.description ?? "No description"} · order{" "}
                        {row.displayOrder}
                      </div>
                    </div>
                    <div className="actions-row">
                      <span className={`status-pill ${row.status}`}>
                        {row.status}
                      </span>
                      {data.canManage ? (
                        <>
                          <button
                            type="button"
                            className="table-action"
                            onClick={() => setEditing(row.id)}
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            className="table-action"
                            onClick={() => toggleRequirement(row)}
                            disabled={busyId === row.id}
                          >
                            {row.status === "active" ? "Deactivate" : "Reactivate"}
                          </button>
                        </>
                      ) : null}
                    </div>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
        <p className="muted-small" style={{ marginTop: "0.75rem" }}>
          Secure file upload is not configured in this environment. Checklists
          record requirement status only; connect private object storage before
          accepting document files.
        </p>
      </section>
    </>
  );
}
