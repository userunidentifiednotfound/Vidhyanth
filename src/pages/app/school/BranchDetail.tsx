import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useMutation, useQuery } from "convex/react";
import { fieldErrorsOf } from "@/lib/errors";
import { looksLikeConvexId } from "@/lib/ids";
import { useState } from "react";
import { Link, useParams } from "react-router";
import { toast } from "sonner";
import {
  ConfirmButton,
  errorText,
  FieldError,
  formatDay,
  formatDateTime,
  PageLoading,
  StatusPill,
  useSchoolContext,
  useUnsavedWarning,
} from "./shared";

export default function BranchDetail() {
  const { branchId } = useParams<{ branchId: string }>();
  const { organizationId, schoolId, schoolName, search } = useSchoolContext();
  const id = looksLikeConvexId(branchId) ? (branchId as Id<"branches">) : null;

  const data = useQuery(
    api.school.branch,
    id && organizationId && schoolId
      ? { organizationId, schoolId, branchId: id }
      : "skip",
  );

  if (!id) {
    return (
      <div className="empty-state">
        <h2>Branch not found</h2>
        <Link
          to={`/app/school/branches${search}`}
          className="btn btn--secondary btn--sm"
        >
          Back to branches
        </Link>
      </div>
    );
  }

  if (data === undefined) {
    return <PageLoading label="Loading branch…" />;
  }

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">
            <Link to={`/app/school/branches${search}`}>Branches</Link> /{" "}
            {data.branch.code}
          </p>
          <h1 className="page-title">{data.branch.name}</h1>
          <p className="page-lead">
            {[data.branch.city, data.branch.state, data.branch.country]
              .filter(Boolean)
              .join(", ") || "No location recorded yet."}
          </p>
        </div>
        <div className="school-head-meta">
          <StatusPill status={data.branch.status} />
        </div>
      </header>

      <div className="overview-grid">
        <section className="panel" aria-labelledby="details-title">
          <div className="panel-head">
            <div>
              <h2 className="panel-title" id="details-title">
                Branch details
              </h2>
              <p className="panel-sub">
                Created {formatDay(data.branch.createdAt)} · last updated{" "}
                {formatDateTime(data.branch.updatedAt)}
              </p>
            </div>
          </div>

          {data.canEdit ? (
            <BranchEditForm
              key={data.branch.updatedAt}
              organizationId={organizationId!}
              schoolId={schoolId!}
              branchId={data.branch.id}
              initial={data.branch}
            />
          ) : (
            <dl className="meta-grid">
              <div className="meta-item">
                <dt>Code</dt>
                <dd className="meta-subtle">{data.branch.code}</dd>
              </div>
              <div className="meta-item">
                <dt>Address</dt>
                <dd>{data.branch.addressLine1 || "—"}</dd>
              </div>
              <div className="meta-item">
                <dt>City</dt>
                <dd>{data.branch.city || "—"}</dd>
              </div>
              <div className="meta-item">
                <dt>State</dt>
                <dd>{data.branch.state || "—"}</dd>
              </div>
              <div className="meta-item">
                <dt>Postal code</dt>
                <dd>{data.branch.postalCode || "—"}</dd>
              </div>
              <div className="meta-item">
                <dt>Country</dt>
                <dd>{data.branch.country || "—"}</dd>
              </div>
              <div className="meta-item">
                <dt>Phone</dt>
                <dd>{data.branch.phone || "—"}</dd>
              </div>
              <div className="meta-item">
                <dt>Email</dt>
                <dd>{data.branch.email || "—"}</dd>
              </div>
            </dl>
          )}
        </section>

        <section className="panel" aria-labelledby="lifecycle-title">
          <div className="panel-head">
            <div>
              <h2 className="panel-title" id="lifecycle-title">
                Lifecycle
              </h2>
              <p className="panel-sub">
                Deactivation keeps historical references intact. Branches are
                never hard-deleted from the workspace.
              </p>
            </div>
          </div>

          <dl className="meta-grid">
            <div className="meta-item">
              <dt>Parent school</dt>
              <dd>{schoolName}</dd>
            </div>
            <div className="meta-item">
              <dt>Status</dt>
              <dd>
                <StatusPill status={data.branch.status} />
              </dd>
            </div>
            <div className="meta-item">
              <dt>Classes attached</dt>
              <dd>{data.classes.length}</dd>
            </div>
          </dl>

          {data.canEdit ? (
            <div className="actions-row" style={{ marginTop: "1.25rem" }}>
              {data.branch.status === "active" ? (
                <BranchStatusAction
                  organizationId={organizationId!}
                  schoolId={schoolId!}
                  branchId={data.branch.id}
                  status="suspended"
                  label="Deactivate branch"
                  confirmLabel="Confirm deactivation"
                  description="Staff will lose branch-scoped access. Classes and history stay attached."
                />
              ) : null}
              {data.branch.status === "suspended" ? (
                <BranchStatusAction
                  organizationId={organizationId!}
                  schoolId={schoolId!}
                  branchId={data.branch.id}
                  status="active"
                  label="Reactivate branch"
                  confirmLabel="Confirm reactivation"
                  description="Branch-scoped memberships will work again on their next request."
                />
              ) : null}
              {data.branch.status !== "archived" ? (
                <BranchStatusAction
                  organizationId={organizationId!}
                  schoolId={schoolId!}
                  branchId={data.branch.id}
                  status="archived"
                  label="Archive branch"
                  confirmLabel="Confirm archive"
                  description="Archiving is permanent for this branch. Create a new branch for a future campus."
                />
              ) : (
                <p className="muted-small">
                  Archived branches are read-only. Create a new branch if this
                  campus returns.
                </p>
              )}
            </div>
          ) : (
            <p className="muted-small" style={{ marginTop: "1rem" }}>
              Your roles do not include <code>branch.update</code>, so lifecycle
              actions are unavailable.
            </p>
          )}
        </section>
      </div>

      <section className="panel" aria-labelledby="classes-title">
        <div className="panel-head">
          <div>
            <h2 className="panel-title" id="classes-title">
              Classes at this branch
            </h2>
            <p className="panel-sub">
              Classes keep their branch assignment even if the branch is
              deactivated.
            </p>
          </div>
          <Link
            className="panel-link"
            to={`/app/school/classes${search}`}
          >
            All classes
          </Link>
        </div>

        {data.classes.length === 0 ? (
          <div className="empty-table">
            <p>No classes reference this branch yet.</p>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">Class</th>
                  <th scope="col">Code</th>
                  <th scope="col">Academic year</th>
                  <th scope="col">Status</th>
                  <th scope="col">Action</th>
                </tr>
              </thead>
              <tbody>
                {data.classes.map((entry) => (
                  <tr key={entry.id}>
                    <td className="cell-name">{entry.name}</td>
                    <td className="cell-sub">
                      <code>{entry.code}</code>
                    </td>
                    <td className="cell-sub">{entry.yearName}</td>
                    <td>
                      <StatusPill status={entry.status} />
                    </td>
                    <td>
                      <Link
                        className="table-action"
                        to={`/app/school/classes/${entry.id}${search}`}
                      >
                        Open
                      </Link>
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

function BranchStatusAction({
  organizationId,
  schoolId,
  branchId,
  status,
  label,
  confirmLabel,
  description,
}: {
  organizationId: Id<"organizations">;
  schoolId: Id<"schools">;
  branchId: Id<"branches">;
  status: "active" | "suspended" | "archived";
  label: string;
  confirmLabel: string;
  description: string;
}) {
  const setStatus = useMutation(api.school.setBranchStatus);
  const [busy, setBusy] = useState(false);

  return (
    <ConfirmButton
      variant="button"
      label={label}
      confirmLabel={confirmLabel}
      description={description}
      busy={busy}
      onConfirm={async () => {
        setBusy(true);
        try {
          await setStatus({ organizationId, schoolId, branchId, status });
          toast.success(`Branch marked ${status}.`);
        } catch (error) {
          toast.error(errorText(error, "The branch status was not changed."));
        } finally {
          setBusy(false);
        }
      }}
    />
  );
}

function BranchEditForm({
  organizationId,
  schoolId,
  branchId,
  initial,
}: {
  organizationId: Id<"organizations">;
  schoolId: Id<"schools">;
  branchId: Id<"branches">;
  initial: {
    name: string;
    code: string;
    addressLine1: string;
    city: string;
    state: string;
    postalCode: string;
    country: string;
    phone: string;
    email: string;
  };
}) {
  const updateBranch = useMutation(api.school.updateBranch);
  const [form, setForm] = useState(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const dirty = (Object.keys(initial) as (keyof typeof initial)[]).some(
    (key) => form[key] !== initial[key],
  );
  useUnsavedWarning(dirty);

  function set(key: keyof typeof form, value: string) {
    setForm((current) => ({ ...current, [key]: value }));
    setErrors((current) => {
      if (!current[key]) return current;
      const next = { ...current };
      delete next[key];
      return next;
    });
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const clientErrors: Record<string, string> = {};
    if (form.name.trim().length < 2) clientErrors.name = "Enter a branch name.";
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,23}$/.test(form.code.trim())) {
      clientErrors.code =
        "Use letters, numbers, hyphens or underscores (max 24).";
    }
    if (Object.keys(clientErrors).length > 0) {
      setErrors(clientErrors);
      setFormError("Please review the highlighted fields.");
      return;
    }

    setSaving(true);
    setErrors({});
    setFormError(null);
    try {
      await updateBranch({ organizationId, schoolId, branchId, ...form });
      toast.success("Branch updated.");
    } catch (error) {
      setErrors(fieldErrorsOf(error));
      setFormError(errorText(error, "The branch could not be updated."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="stack-form" onSubmit={handleSubmit} noValidate>
      {formError ? (
        <div className="notice notice--error" role="alert">
          {formError}
        </div>
      ) : null}

      <div className="form-grid">
        <div className="field">
          <label htmlFor="branch-detail-name">
            Branch name <span className="required">*</span>
          </label>
          <input
            id="branch-detail-name"
            value={form.name}
            onChange={(event) => set("name", event.target.value)}
            aria-invalid={Boolean(errors.name)}
          />
          <FieldError message={errors.name} />
        </div>
        <div className="field">
          <label htmlFor="branch-detail-code">
            Branch code <span className="required">*</span>
          </label>
          <input
            id="branch-detail-code"
            value={form.code}
            onChange={(event) => set("code", event.target.value)}
            aria-invalid={Boolean(errors.code)}
            autoCapitalize="characters"
          />
          <FieldError message={errors.code} />
        </div>
        <div className="field field--full">
          <label htmlFor="branch-detail-address">Address</label>
          <input
            id="branch-detail-address"
            value={form.addressLine1}
            onChange={(event) => set("addressLine1", event.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="branch-detail-city">City</label>
          <input
            id="branch-detail-city"
            value={form.city}
            onChange={(event) => set("city", event.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="branch-detail-state">State</label>
          <input
            id="branch-detail-state"
            value={form.state}
            onChange={(event) => set("state", event.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="branch-detail-postal">Postal code</label>
          <input
            id="branch-detail-postal"
            value={form.postalCode}
            onChange={(event) => set("postalCode", event.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="branch-detail-country">Country</label>
          <input
            id="branch-detail-country"
            value={form.country}
            onChange={(event) => set("country", event.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="branch-detail-phone">Phone</label>
          <input
            id="branch-detail-phone"
            value={form.phone}
            onChange={(event) => set("phone", event.target.value)}
            aria-invalid={Boolean(errors.phone)}
          />
          <FieldError message={errors.phone} />
        </div>
        <div className="field">
          <label htmlFor="branch-detail-email">Email</label>
          <input
            id="branch-detail-email"
            type="email"
            value={form.email}
            onChange={(event) => set("email", event.target.value)}
            aria-invalid={Boolean(errors.email)}
          />
          <FieldError message={errors.email} />
        </div>
      </div>

      <div className="form-actions">
        <button
          type="submit"
          className="btn btn--primary btn--sm"
          disabled={!dirty || saving}
          aria-busy={saving}
        >
          {saving ? "Saving" : "Save branch"}
        </button>
        <button
          type="button"
          className="btn btn--secondary btn--sm"
          disabled={!dirty || saving}
          onClick={() => {
            setForm(initial);
            setErrors({});
            setFormError(null);
          }}
        >
          Discard
        </button>
        {dirty ? <span className="muted-small">Unsaved changes</span> : null}
      </div>
    </form>
  );
}
