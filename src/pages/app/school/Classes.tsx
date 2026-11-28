import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { fieldErrorsOf } from "@/lib/errors";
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
} from "./shared";

type ClassesData = FunctionReturnType<typeof api.academics.classes>;

const STATUS_OPTIONS = [
  { value: "all", label: "All statuses" },
  { value: "active", label: "Active" },
  { value: "inactive", label: "Inactive" },
];

export default function Classes() {
  const { organizationId, schoolId, can, search } = useSchoolContext();
  const [term, setTerm] = useState("");
  const [yearChoice, setYearChoice] = useState<string>("");
  const [branchChoice, setBranchChoice] = useState<string>("");
  const [status, setStatus] = useState("all");
  const [page, setPage] = useState(1);
  const [formOpen, setFormOpen] = useState(false);

  const data = useQuery(
    api.academics.classes,
    organizationId && schoolId
      ? {
          organizationId,
          schoolId,
          ...(yearChoice ? { academicYearId: yearChoice as Id<"academicYears"> } : {}),
          ...(branchChoice ? { branchId: branchChoice as Id<"branches"> } : {}),
          status,
          search: term.trim() || undefined,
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
            <h1 className="page-title">Classes and sections.</h1>
          </div>
        </header>
        <PermissionNotice action="view classes and sections" />
      </>
    );
  }

  if (data === undefined) {
    return <PageLoading label="Loading classes…" />;
  }

  const selectedYearId =
    yearChoice || data.filters.selectedYearId || "";
  const openYears = data.filters.years.filter(
    (year) => year.status !== "closed",
  );

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">Academic structure</p>
          <h1 className="page-title">Classes, grades and sections.</h1>
          <p className="page-lead">
            Build the grade levels your school actually uses and split them into
            sections. Student enrolment arrives in a later phase.
          </p>
        </div>
        {data.canManage && openYears.length > 0 ? (
          <div className="page-head-actions">
            <button
              type="button"
              className="btn btn--primary btn--sm"
              onClick={() => setFormOpen((current) => !current)}
              aria-expanded={formOpen}
            >
              {formOpen ? "Close form" : "Add class"}
            </button>
          </div>
        ) : null}
      </header>

      {formOpen && data.canManage && openYears.length > 0 ? (
        <ClassCreateForm
          organizationId={organizationId!}
          schoolId={schoolId!}
          years={openYears}
          branches={data.filters.branches.filter(
            (branch) => branch.status !== "archived",
          )}
          defaultYearId={selectedYearId}
          onDone={() => {
            setFormOpen(false);
            setPage(1);
          }}
        />
      ) : null}

      <div className="table-tools">
        <input
          type="search"
          className="table-search"
          placeholder="Search class names or codes…"
          aria-label="Search classes"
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
            setPage(1);
          }}
        >
          {data.filters.years.map((year) => (
            <option key={year.id} value={year.id}>
              {year.name}
              {year.isActive ? " (active)" : ""}
            </option>
          ))}
        </select>
        <select
          className="table-filter"
          aria-label="Filter by branch"
          value={branchChoice}
          onChange={(event) => {
            setBranchChoice(event.target.value);
            setPage(1);
          }}
        >
          <option value="">All branches</option>
          {data.filters.branches.map((branch) => (
            <option key={branch.id} value={branch.id}>
              {branch.name}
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

      {data.filters.years.length === 0 ? (
        <div className="empty-state">
          <h2>Create an academic year first</h2>
          <p>
            Classes belong to an academic year, so the year must exist before
            grade levels can be added.
          </p>
          <div className="actions-row">
            <Link
              className="btn btn--primary btn--sm"
              to={`/app/school/academic-years${search}`}
            >
              Set up an academic year
            </Link>
          </div>
        </div>
      ) : data.total === 0 ? (
        <div className="empty-state">
          <h2>
            {term || branchChoice || status !== "all"
              ? "No classes match these filters"
              : "No classes in this academic year"}
          </h2>
          <p>
            {term || branchChoice || status !== "all"
              ? "Clear the filters or switch the academic year."
              : "Add the grade levels your school uses — LKG to Class 12, or only the levels you operate."}
          </p>
          {data.canManage && openYears.length > 0 && !term && status === "all" ? (
            <div className="actions-row">
              <button
                type="button"
                className="btn btn--primary btn--sm"
                onClick={() => setFormOpen(true)}
              >
                Add the first class
              </button>
            </div>
          ) : null}
        </div>
      ) : (
        <>
          <div className="table-wrap">
            <table className="data-table">
              <caption className="sr-only">Classes in the selected year</caption>
              <thead>
                <tr>
                  <th scope="col">Class</th>
                  <th scope="col">Academic year</th>
                  <th scope="col">Branch</th>
                  <th scope="col">Sections</th>
                  <th scope="col">Status</th>
                  <th scope="col">Action</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((entry) => (
                  <tr key={entry.id}>
                    <td>
                      <div className="cell-name">{entry.name}</div>
                      <div className="cell-sub">
                        <code>{entry.code}</code> · order {entry.displayOrder}
                      </div>
                    </td>
                    <td className="cell-sub">{entry.yearName}</td>
                    <td className="cell-sub">
                      {entry.branchName ?? "School-wide"}
                    </td>
                    <td>
                      {entry.sections.length === 0 ? (
                        <span className="cell-sub">No sections</span>
                      ) : (
                        <div className="chip-row">
                          {entry.sections.map((section) => (
                            <span
                              key={section.id}
                              className={`chip${section.status === "inactive" ? " chip--muted" : ""}`}
                            >
                              {section.name}
                              {section.capacity
                                ? ` · ${section.capacity}`
                                : ""}
                            </span>
                          ))}
                        </div>
                      )}
                    </td>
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

          <div className="pagination">
            <div className="pagination-info">
              Page {data.page} of {data.totalPages} · {data.total} class
              {data.total === 1 ? "" : "es"} · {data.counts.sections} section
              {data.counts.sections === 1 ? "" : "s"} in this year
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
        Capacity limits are advisory in this phase. Student counts and enrolment
        enforcement arrive with the admissions phase.
      </p>
    </>
  );
}

function ClassCreateForm({
  organizationId,
  schoolId,
  years,
  branches,
  defaultYearId,
  onDone,
}: {
  organizationId: Id<"organizations">;
  schoolId: Id<"schools">;
  years: ClassesData["filters"]["years"];
  branches: ClassesData["filters"]["branches"];
  defaultYearId: string;
  onDone: () => void;
}) {
  const createClass = useMutation(api.academics.createClass);
  const [form, setForm] = useState({
    academicYearId:
      defaultYearId || years.find((year) => year.isActive)?.id || years[0]?.id || "",
    branchId: "",
    name: "",
    code: "",
    displayOrder: "0",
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
    if (!form.academicYearId) clientErrors.academicYearId = "Choose an academic year.";
    if (form.name.trim().length < 1) clientErrors.name = "Enter a class name.";
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,15}$/.test(form.code.trim())) {
      clientErrors.code = "Use letters, numbers, hyphens or underscores (max 16).";
    }
    const order = Number(form.displayOrder);
    if (!Number.isInteger(order) || order < 0 || order > 999) {
      clientErrors.displayOrder = "Use a whole number from 0 to 999.";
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
      await createClass({
        organizationId,
        schoolId,
        academicYearId: form.academicYearId as Id<"academicYears">,
        branchId: form.branchId ? (form.branchId as Id<"branches">) : null,
        name: form.name,
        code: form.code,
        displayOrder: order,
      });
      toast.success("Class created. Add sections next.");
      onDone();
    } catch (error) {
      setErrors(fieldErrorsOf(error));
      setFormError(errorText(error, "The class could not be created."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="panel stack-form" onSubmit={handleSubmit} noValidate>
      <div className="panel-head">
        <div>
          <h2 className="panel-title">New class</h2>
          <p className="panel-sub">
            Names and codes are unique within the chosen year and branch. Add
            sections from the class page.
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
          <label htmlFor="class-year">
            Academic year <span className="required">*</span>
          </label>
          <select
            id="class-year"
            value={form.academicYearId}
            onChange={(event) => set("academicYearId", event.target.value)}
            aria-invalid={Boolean(errors.academicYearId)}
          >
            {years.map((year) => (
              <option key={year.id} value={year.id}>
                {year.name}
                {year.isActive ? " (active)" : ""}
              </option>
            ))}
          </select>
          <FieldError message={errors.academicYearId} />
        </div>
        <div className="field">
          <label htmlFor="class-branch">Branch</label>
          <select
            id="class-branch"
            value={form.branchId}
            onChange={(event) => set("branchId", event.target.value)}
          >
            <option value="">School-wide (no branch)</option>
            {branches.map((branch) => (
              <option key={branch.id} value={branch.id}>
                {branch.name}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="class-name">
            Class name <span className="required">*</span>
          </label>
          <input
            id="class-name"
            value={form.name}
            onChange={(event) => set("name", event.target.value)}
            placeholder="Class 6"
            aria-invalid={Boolean(errors.name)}
          />
          <FieldError message={errors.name} />
        </div>
        <div className="field">
          <label htmlFor="class-code">
            Short code <span className="required">*</span>
          </label>
          <input
            id="class-code"
            value={form.code}
            onChange={(event) => set("code", event.target.value)}
            placeholder="C6"
            aria-invalid={Boolean(errors.code)}
            autoCapitalize="characters"
          />
          <FieldError message={errors.code} />
        </div>
        <div className="field">
          <label htmlFor="class-order">Display order</label>
          <input
            id="class-order"
            type="number"
            min={0}
            max={999}
            value={form.displayOrder}
            onChange={(event) => set("displayOrder", event.target.value)}
            aria-invalid={Boolean(errors.displayOrder)}
          />
          <p className="field-hint">Lower numbers appear first in lists.</p>
          <FieldError message={errors.displayOrder} />
        </div>
      </div>

      <div className="form-actions">
        <button
          type="submit"
          className="btn btn--primary btn--sm"
          disabled={saving}
          aria-busy={saving}
        >
          {saving ? "Creating class" : "Create class"}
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
