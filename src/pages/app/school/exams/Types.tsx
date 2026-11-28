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

export default function ExaminationTypes() {
  const { organizationId, schoolId, can, href } = useSchoolContext();
  const data = useQuery(
    api.examinations.examTypes,
    organizationId && schoolId ? { organizationId, schoolId } : "skip",
  );
  const create = useMutation(api.examinations.createExamType);
  const update = useMutation(api.examinations.updateExamType);

  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [fields, setFields] = useState<Record<string, string>>({});

  if (!can("exam.read")) {
    return (
      <>
        <header className="page-head">
          <div>
            <p className="page-eyebrow">Examinations</p>
            <h1 className="page-title">Examination types.</h1>
          </div>
        </header>
        <PermissionNotice action="view examination types" />
      </>
    );
  }
  if (data === undefined) return <PageLoading label="Loading examination types…" />;

  async function submit() {
    if (!organizationId || !schoolId) return;
    setBusy(true);
    setError(undefined);
    setFields({});
    try {
      await create({ organizationId, schoolId, name, code, description });
      toast.success("Examination type added.");
      setOpen(false);
      setName("");
      setCode("");
      setDescription("");
    } catch (caught) {
      const next = (caught as { data?: { fields?: Record<string, string> } }).data
        ?.fields;
      if (next) setFields(next);
      setError(errorText(caught, "The examination type was not saved."));
    } finally {
      setBusy(false);
    }
  }

  async function toggle(id: string, status: "active" | "inactive") {
    if (!organizationId || !schoolId) return;
    try {
      await update({
        organizationId,
        schoolId,
        typeId: id as Id<"examTypes">,
        status,
      });
      toast.success(status === "active" ? "Type reactivated." : "Type archived.");
    } catch (caught) {
      toast.error(errorText(caught, "The type was not updated."));
    }
  }

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">Examinations</p>
          <h1 className="page-title">Examination types.</h1>
          <p className="page-lead">
            School-defined assessment types such as unit tests, midterms and
            annual examinations. Types are configuration only — results come
            from scheduled papers and entered marks.
          </p>
        </div>
        <div className="actions-row">
          <Link className="btn btn--secondary btn--sm" to={href("/app/school/examinations/grade-scales")}>
            Grade scales
          </Link>
          {data.canManage ? (
            <button
              type="button"
              className="btn btn--primary btn--sm"
              onClick={() => setOpen((value) => !value)}
            >
              {open ? "Cancel" : "New type"}
            </button>
          ) : null}
        </div>
      </header>

      {open && data.canManage ? (
        <section className="panel" aria-label="New examination type" style={{ marginBottom: "1.5rem" }}>
          <h2 className="panel-title">New examination type</h2>
          <div className="form-grid">
            <div className="field">
              <label htmlFor="type-name">
                Name <span className="required">*</span>
              </label>
              <input
                id="type-name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="Midterm Examination"
                aria-invalid={Boolean(fields.name)}
              />
              <FieldError message={fields.name} />
            </div>
            <div className="field">
              <label htmlFor="type-code">
                Code <span className="required">*</span>
              </label>
              <input
                id="type-code"
                value={code}
                onChange={(event) => setCode(event.target.value)}
                placeholder="MIDTERM"
                aria-invalid={Boolean(fields.code)}
              />
              <FieldError message={fields.code} />
            </div>
            <div className="field field--full">
              <label htmlFor="type-description">Description</label>
              <textarea
                id="type-description"
                rows={2}
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                placeholder="Optional notes for staff"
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
              {busy ? "Saving…" : "Save type"}
            </button>
          </div>
        </section>
      ) : null}

      <section className="panel" aria-label="Examination types">
        {data.items.length === 0 ? (
          <div className="empty-state">
            <h2>No examination types</h2>
            <p>Add at least one type before creating an examination.</p>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <caption className="sr-only">Examination types</caption>
              <thead>
                <tr>
                  <th scope="col">Name</th>
                  <th scope="col">Code</th>
                  <th scope="col">Examinations</th>
                  <th scope="col">Status</th>
                  <th scope="col">Actions</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((row) => (
                  <tr key={row.id}>
                    <td>
                      <div className="cell-name">{row.name}</div>
                      <div className="cell-sub">{row.description || "—"}</div>
                    </td>
                    <td>
                      <code>{row.code}</code>
                    </td>
                    <td>{row.examCount}</td>
                    <td>
                      <StatusPill status={row.status} />
                    </td>
                    <td>
                      {data.canManage ? (
                        <button
                          type="button"
                          className="btn btn--secondary btn--sm"
                          onClick={() =>
                            toggle(
                              row.id,
                              row.status === "active" ? "inactive" : "active",
                            )
                          }
                        >
                          {row.status === "active" ? "Archive" : "Reactivate"}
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
        )}
      </section>
    </>
  );
}
