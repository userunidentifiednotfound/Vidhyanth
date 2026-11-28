import { api } from "@/convex/_generated/api";
import { useMutation, useQuery } from "convex/react";
import { fieldErrorsOf } from "@/lib/errors";
import { useState } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import {
  errorText,
  FieldError,
  formatDay,
  PageLoading,
  PermissionNotice,
  StatusPill,
  useSchoolContext,
} from "./shared";

const STATUS_OPTIONS = [
  { value: "all", label: "All statuses" },
  { value: "active", label: "Active" },
  { value: "suspended", label: "Suspended" },
  { value: "archived", label: "Archived" },
];

export default function Branches() {
  const { organizationId, schoolId, schoolName, can, search } =
    useSchoolContext();
  const [term, setTerm] = useState("");
  const [status, setStatus] = useState("all");
  const [page, setPage] = useState(1);
  const [showForm, setShowForm] = useState(false);

  const data = useQuery(
    api.school.branches,
    organizationId && schoolId
      ? {
          organizationId,
          schoolId,
          search: term.trim() || undefined,
          status,
          page,
          pageSize: 20,
        }
      : "skip",
  );

  if (!can("branch.read")) {
    return (
      <>
        <header className="page-head">
          <div>
            <p className="page-eyebrow">Branches</p>
            <h1 className="page-title">Campuses and locations.</h1>
          </div>
        </header>
        <PermissionNotice action="view branch records" />
      </>
    );
  }

  if (data === undefined) {
    return <PageLoading label="Loading branches…" />;
  }

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">Branches</p>
          <h1 className="page-title">Campuses and locations.</h1>
          <p className="page-lead">
            {schoolName} can operate from a single campus or several. Branches
            are optional; classes can also be school-wide.
          </p>
        </div>
        {data.canCreate ? (
          <div className="page-head-actions">
            <button
              type="button"
              className="btn btn--primary btn--sm"
              onClick={() => setShowForm((current) => !current)}
              aria-expanded={showForm}
            >
              {showForm ? "Close form" : "Add branch"}
            </button>
          </div>
        ) : null}
      </header>

      {showForm && data.canCreate ? (
        <BranchCreateForm
          organizationId={organizationId!}
          schoolId={schoolId!}
          onDone={() => {
            setShowForm(false);
            setPage(1);
          }}
        />
      ) : null}

      <div className="table-tools">
        <input
          type="search"
          className="table-search"
          placeholder="Search branches, codes or cities…"
          aria-label="Search branches"
          value={term}
          onChange={(event) => {
            setTerm(event.target.value);
            setPage(1);
          }}
        />
        <select
          className="table-filter"
          aria-label="Filter by branch status"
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
        <span className="muted-small">
          {data.total} branch{data.total === 1 ? "" : "es"}
        </span>
      </div>

      {data.total === 0 ? (
        <div className="empty-state">
          <h2>
            {term || status !== "all"
              ? "No branches match these filters"
              : "No branches configured"}
          </h2>
          <p>
            {term || status !== "all"
              ? "Clear the search or choose a different status."
              : "A single-campus school does not need branches. Add one only if you operate a second location."}
          </p>
          {data.canCreate && !term && status === "all" ? (
            <div className="actions-row">
              <button
                type="button"
                className="btn btn--primary btn--sm"
                onClick={() => setShowForm(true)}
              >
                Add the first branch
              </button>
            </div>
          ) : null}
        </div>
      ) : (
        <>
          <div className="table-wrap">
            <table className="data-table">
              <caption className="sr-only">School branches</caption>
              <thead>
                <tr>
                  <th scope="col">Branch</th>
                  <th scope="col">Location</th>
                  <th scope="col">Classes</th>
                  <th scope="col">Status</th>
                  <th scope="col">Created</th>
                  <th scope="col">Action</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((branch) => (
                  <tr key={branch.id}>
                    <td>
                      <div className="cell-name">{branch.name}</div>
                      <div className="cell-sub">
                        <code>{branch.code}</code>
                      </div>
                    </td>
                    <td className="cell-sub">
                      {[branch.city, branch.state, branch.country]
                        .filter(Boolean)
                        .join(", ") || "—"}
                    </td>
                    <td className="cell-sub">{branch.classCount}</td>
                    <td>
                      <StatusPill status={branch.status} />
                    </td>
                    <td className="cell-sub">{formatDay(branch.createdAt)}</td>
                    <td>
                      <Link
                        className="table-action"
                        to={`/app/school/branches/${branch.id}${search}`}
                      >
                        Open
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="pagination">
            <div className="pagination-info">
              Page {data.page} of {data.totalPages} · {data.total} branch
              {data.total === 1 ? "" : "es"}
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
        Branches are deactivated rather than deleted, so historical class and
        future student records keep a valid location.
      </p>
    </>
  );
}

function BranchCreateForm({
  organizationId,
  schoolId,
  onDone,
}: {
  organizationId: NonNullable<
    ReturnType<typeof useSchoolContext>["organizationId"]
  >;
  schoolId: NonNullable<ReturnType<typeof useSchoolContext>["schoolId"]>;
  onDone: () => void;
}) {
  const createBranch = useMutation(api.school.createBranch);
  const [form, setForm] = useState({
    name: "",
    code: "",
    addressLine1: "",
    city: "",
    state: "",
    postalCode: "",
    country: "",
    phone: "",
    email: "",
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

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
      clientErrors.code = "Use letters, numbers, hyphens or underscores (max 24).";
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
      await createBranch({ organizationId, schoolId, ...form });
      toast.success("Branch created.");
      onDone();
    } catch (error) {
      setErrors(fieldErrorsOf(error));
      setFormError(errorText(error, "The branch could not be created."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="panel stack-form" onSubmit={handleSubmit} noValidate>
      <div className="panel-head">
        <div>
          <h2 className="panel-title">New branch</h2>
          <p className="panel-sub">
            Codes are unique within this school. Only one campus? You can skip
            this entirely.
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
          <label htmlFor="branch-name">
            Branch name <span className="required">*</span>
          </label>
          <input
            id="branch-name"
            value={form.name}
            onChange={(event) => set("name", event.target.value)}
            aria-invalid={Boolean(errors.name)}
            placeholder="Main Campus"
          />
          <FieldError message={errors.name} />
        </div>
        <div className="field">
          <label htmlFor="branch-code">
            Branch code <span className="required">*</span>
          </label>
          <input
            id="branch-code"
            value={form.code}
            onChange={(event) => set("code", event.target.value)}
            aria-invalid={Boolean(errors.code)}
            placeholder="MAIN"
            autoCapitalize="characters"
          />
          <FieldError message={errors.code} />
        </div>
        <div className="field field--full">
          <label htmlFor="branch-address">Address</label>
          <input
            id="branch-address"
            value={form.addressLine1}
            onChange={(event) => set("addressLine1", event.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="branch-city">City</label>
          <input
            id="branch-city"
            value={form.city}
            onChange={(event) => set("city", event.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="branch-state">State</label>
          <input
            id="branch-state"
            value={form.state}
            onChange={(event) => set("state", event.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="branch-postal">Postal code</label>
          <input
            id="branch-postal"
            value={form.postalCode}
            onChange={(event) => set("postalCode", event.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="branch-country">Country</label>
          <input
            id="branch-country"
            value={form.country}
            onChange={(event) => set("country", event.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="branch-phone">Phone</label>
          <input
            id="branch-phone"
            value={form.phone}
            onChange={(event) => set("phone", event.target.value)}
            aria-invalid={Boolean(errors.phone)}
          />
          <FieldError message={errors.phone} />
        </div>
        <div className="field">
          <label htmlFor="branch-email">Email</label>
          <input
            id="branch-email"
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
          disabled={saving}
          aria-busy={saving}
        >
          {saving ? "Creating branch" : "Create branch"}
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
