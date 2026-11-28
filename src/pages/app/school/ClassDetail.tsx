import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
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
  PageLoading,
  StatusPill,
  useSchoolContext,
  useUnsavedWarning,
} from "./shared";

type ClassDetailData = FunctionReturnType<typeof api.academics.classDetail>;
type TeacherOption = ClassDetailData["teacherOptions"][number];

export default function ClassDetail() {
  const { classId } = useParams<{ classId: string }>();
  const { organizationId, schoolId, search } = useSchoolContext();
  const id = looksLikeConvexId(classId) ? (classId as Id<"classes">) : null;

  const data = useQuery(
    api.academics.classDetail,
    id && organizationId && schoolId
      ? { organizationId, schoolId, classId: id }
      : "skip",
  );
  const [sectionFormOpen, setSectionFormOpen] = useState(false);
  const [editingSectionId, setEditingSectionId] = useState<string | null>(null);

  if (!id) {
    return (
      <div className="empty-state">
        <h2>Class not found</h2>
        <Link
          to={`/app/school/classes${search}`}
          className="btn btn--secondary btn--sm"
        >
          Back to classes
        </Link>
      </div>
    );
  }

  if (data === undefined) {
    return <PageLoading label="Loading class…" />;
  }

  const readOnlyYear = data.class.yearStatus === "closed";
  const canEdit = data.canManage && !readOnlyYear;

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">
            <Link to={`/app/school/classes${search}`}>Classes</Link> /{" "}
            {data.class.code}
          </p>
          <h1 className="page-title">{data.class.name}</h1>
          <p className="page-lead">
            {data.class.yearName} ·{" "}
            {data.class.branchName ?? "School-wide"} ·{" "}
            {data.sections.length} section
            {data.sections.length === 1 ? "" : "s"}
          </p>
        </div>
        <div className="school-head-meta">
          <StatusPill status={data.class.status} />
          <StatusPill status={data.class.yearStatus} />
        </div>
      </header>

      {readOnlyYear ? (
        <div className="notice" role="status">
          <strong>This class belongs to a closed academic year.</strong> It stays
          readable for history and reporting, but classes and sections can no
          longer be edited. Create a class in the active year for the current
          session.
        </div>
      ) : null}

      {!data.canManage ? (
        <div className="notice" role="status">
          Your roles do not include <code>academic.manage</code>, so this page is
          read-only.
        </div>
      ) : null}

      <div className="overview-grid">
        <section className="panel" aria-labelledby="class-details-title">
          <div className="panel-head">
            <div>
              <h2 className="panel-title" id="class-details-title">
                Class details
              </h2>
              <p className="panel-sub">
                Created {formatDay(data.class.createdAt)}. The academic year
                cannot be changed — create a new class for a new year.
              </p>
            </div>
          </div>

          {canEdit ? (
            <ClassEditForm
              key={data.class.updatedAt}
              organizationId={organizationId!}
              schoolId={schoolId!}
              classId={data.class.id}
              branchOptions={data.branchOptions}
              initial={{
                name: data.class.name,
                code: data.class.code,
                displayOrder: data.class.displayOrder,
                branchId: data.class.branchId ?? "",
              }}
            />
          ) : (
            <dl className="meta-grid">
              <div className="meta-item">
                <dt>Code</dt>
                <dd className="meta-subtle">{data.class.code}</dd>
              </div>
              <div className="meta-item">
                <dt>Academic year</dt>
                <dd>{data.class.yearName}</dd>
              </div>
              <div className="meta-item">
                <dt>Branch</dt>
                <dd>{data.class.branchName ?? "School-wide"}</dd>
              </div>
              <div className="meta-item">
                <dt>Display order</dt>
                <dd>{data.class.displayOrder}</dd>
              </div>
              <div className="meta-item">
                <dt>Status</dt>
                <dd>
                  <StatusPill status={data.class.status} />
                </dd>
              </div>
            </dl>
          )}
        </section>

        <section className="panel" aria-labelledby="class-lifecycle-title">
          <div className="panel-head">
            <div>
              <h2 className="panel-title" id="class-lifecycle-title">
                Lifecycle
              </h2>
              <p className="panel-sub">
                Deactivating a class keeps its sections and history. Nothing is
                deleted.
              </p>
            </div>
          </div>

          <dl className="meta-grid">
            <div className="meta-item">
              <dt>Status</dt>
              <dd>
                <StatusPill status={data.class.status} />
              </dd>
            </div>
            <div className="meta-item">
              <dt>Sections</dt>
              <dd>{data.sections.length}</dd>
            </div>
            <div className="meta-item">
              <dt>Configured capacity</dt>
              <dd>
                {data.sections.reduce(
                  (sum, section) => sum + (section.capacity ?? 0),
                  0,
                )}
              </dd>
            </div>
          </dl>

          {canEdit ? (
            <div className="actions-row" style={{ marginTop: "1.25rem" }}>
              <ClassStatusAction
                organizationId={organizationId!}
                schoolId={schoolId!}
                classId={data.class.id}
                status={data.class.status}
              />
            </div>
          ) : null}
        </section>
      </div>

      <section className="panel" aria-labelledby="sections-title">
        <div className="panel-head">
          <div>
            <h2 className="panel-title" id="sections-title">
              Sections
            </h2>
            <p className="panel-sub">
              Multiple sections per class are supported. Capacity is recorded
              now and enforced when student enrolment exists.
            </p>
          </div>
          {canEdit ? (
            <div className="page-head-actions">
              <button
                type="button"
                className="btn btn--primary btn--sm"
                onClick={() => {
                  setSectionFormOpen((current) => !current);
                  setEditingSectionId(null);
                }}
                aria-expanded={sectionFormOpen}
              >
                {sectionFormOpen ? "Close form" : "Add section"}
              </button>
            </div>
          ) : null}
        </div>

        {data.sections.length === 0 ? (
          <div className="empty-table">
            <p>
              No sections yet. Add Section A, B and so on to describe how this
              class is split.
            </p>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <caption className="sr-only">
                Sections in {data.class.name}
              </caption>
              <thead>
                <tr>
                  <th scope="col">Section</th>
                  <th scope="col">Capacity</th>
                  <th scope="col">Class teacher</th>
                  <th scope="col">Status</th>
                  {canEdit ? <th scope="col">Actions</th> : null}
                </tr>
              </thead>
              <tbody>
                {data.sections.map((section) => (
                  <tr key={section.id}>
                    <td className="cell-name">{section.name}</td>
                    <td className="cell-sub">
                      {section.capacity ?? "Not set"}
                    </td>
                    <td className="cell-sub">
                      {section.teacherName ?? "Unassigned"}
                    </td>
                    <td>
                      <StatusPill status={section.status} />
                    </td>
                    {canEdit ? (
                      <td>
                        <span className="actions-row">
                          <button
                            type="button"
                            className="table-action"
                            onClick={() => {
                              setEditingSectionId(section.id);
                              setSectionFormOpen(false);
                            }}
                          >
                            Edit
                          </button>
                          <SectionStatusAction
                            organizationId={organizationId!}
                            schoolId={schoolId!}
                            sectionId={section.id}
                            status={section.status}
                          />
                        </span>
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {editingSectionId ? (
          <SectionForm
            key={editingSectionId}
            mode="edit"
            organizationId={organizationId!}
            schoolId={schoolId!}
            classId={data.class.id}
            section={
              data.sections.find(
                (section) => section.id === editingSectionId,
              ) ?? null
            }
            teacherOptions={data.teacherOptions}
            onDone={() => setEditingSectionId(null)}
          />
        ) : null}

        {sectionFormOpen && canEdit ? (
          <SectionForm
            mode="create"
            organizationId={organizationId!}
            schoolId={schoolId!}
            classId={data.class.id}
            section={null}
            teacherOptions={data.teacherOptions}
            onDone={() => setSectionFormOpen(false)}
          />
        ) : null}
      </section>
    </>
  );
}

function ClassStatusAction({
  organizationId,
  schoolId,
  classId,
  status,
}: {
  organizationId: Id<"organizations">;
  schoolId: Id<"schools">;
  classId: Id<"classes">;
  status: "active" | "inactive";
}) {
  const setStatus = useMutation(api.academics.setClassStatus);
  const [busy, setBusy] = useState(false);
  const next = status === "active" ? "inactive" : "active";

  return (
    <ConfirmButton
      variant="button"
      label={status === "active" ? "Deactivate class" : "Reactivate class"}
      confirmLabel={
        status === "active" ? "Confirm deactivation" : "Confirm reactivation"
      }
      description={
        status === "active"
          ? "The class and its sections stay in the year but are marked inactive."
          : "The class becomes available again for current-year configuration."
      }
      busy={busy}
      onConfirm={async () => {
        setBusy(true);
        try {
          await setStatus({ organizationId, schoolId, classId, status: next });
          toast.success(`Class marked ${next}.`);
        } catch (error) {
          toast.error(errorText(error, "The class status was not changed."));
        } finally {
          setBusy(false);
        }
      }}
    />
  );
}

function SectionStatusAction({
  organizationId,
  schoolId,
  sectionId,
  status,
}: {
  organizationId: Id<"organizations">;
  schoolId: Id<"schools">;
  sectionId: Id<"sections">;
  status: "active" | "inactive";
}) {
  const setStatus = useMutation(api.academics.setSectionStatus);
  const [busy, setBusy] = useState(false);
  const next = status === "active" ? "inactive" : "active";

  return (
    <ConfirmButton
      label={status === "active" ? "Deactivate" : "Reactivate"}
      confirmLabel={status === "active" ? "Confirm" : "Confirm"}
      busy={busy}
      onConfirm={async () => {
        setBusy(true);
        try {
          await setStatus({ organizationId, schoolId, sectionId, status: next });
          toast.success(`Section marked ${next}.`);
        } catch (error) {
          toast.error(errorText(error, "The section status was not changed."));
        } finally {
          setBusy(false);
        }
      }}
    />
  );
}

function ClassEditForm({
  organizationId,
  schoolId,
  classId,
  branchOptions,
  initial,
}: {
  organizationId: Id<"organizations">;
  schoolId: Id<"schools">;
  classId: Id<"classes">;
  branchOptions: { id: Id<"branches">; name: string }[];
  initial: {
    name: string;
    code: string;
    displayOrder: number;
    branchId: string;
  };
}) {
  const updateClass = useMutation(api.academics.updateClass);
  const [form, setForm] = useState({
    name: initial.name,
    code: initial.code,
    displayOrder: String(initial.displayOrder),
    branchId: initial.branchId,
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const dirty =
    form.name !== initial.name ||
    form.code !== initial.code ||
    form.displayOrder !== String(initial.displayOrder) ||
    form.branchId !== initial.branchId;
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
      return;
    }

    setSaving(true);
    setErrors({});
    try {
      await updateClass({
        organizationId,
        schoolId,
        classId,
        branchId: form.branchId ? (form.branchId as Id<"branches">) : null,
        name: form.name,
        code: form.code,
        displayOrder: order,
      });
      toast.success("Class updated.");
    } catch (error) {
      setErrors(fieldErrorsOf(error));
      toast.error(errorText(error, "The class was not updated."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="stack-form" onSubmit={handleSubmit} noValidate>
      <div className="form-grid">
        <div className="field">
          <label htmlFor="class-edit-name">Class name</label>
          <input
            id="class-edit-name"
            value={form.name}
            onChange={(event) => set("name", event.target.value)}
            aria-invalid={Boolean(errors.name)}
          />
          <FieldError message={errors.name} />
        </div>
        <div className="field">
          <label htmlFor="class-edit-code">Short code</label>
          <input
            id="class-edit-code"
            value={form.code}
            onChange={(event) => set("code", event.target.value)}
            aria-invalid={Boolean(errors.code)}
            autoCapitalize="characters"
          />
          <FieldError message={errors.code} />
        </div>
        <div className="field">
          <label htmlFor="class-edit-order">Display order</label>
          <input
            id="class-edit-order"
            type="number"
            min={0}
            max={999}
            value={form.displayOrder}
            onChange={(event) => set("displayOrder", event.target.value)}
            aria-invalid={Boolean(errors.displayOrder)}
          />
          <FieldError message={errors.displayOrder} />
        </div>
        <div className="field">
          <label htmlFor="class-edit-branch">Branch</label>
          <select
            id="class-edit-branch"
            value={form.branchId}
            onChange={(event) => set("branchId", event.target.value)}
          >
            <option value="">School-wide (no branch)</option>
            {branchOptions.map((branch) => (
              <option key={branch.id} value={branch.id}>
                {branch.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="form-actions">
        <button
          type="submit"
          className="btn btn--primary btn--sm"
          disabled={saving || !dirty}
          aria-busy={saving}
        >
          {saving ? "Saving" : "Save class"}
        </button>
        {dirty ? <span className="muted-small">Unsaved changes</span> : null}
      </div>
    </form>
  );
}

function SectionForm({
  mode,
  organizationId,
  schoolId,
  classId,
  section,
  teacherOptions,
  onDone,
}: {
  mode: "create" | "edit";
  organizationId: Id<"organizations">;
  schoolId: Id<"schools">;
  classId: Id<"classes">;
  section: {
    id: Id<"sections">;
    name: string;
    capacity: number | null;
    teacherMembershipId: Id<"memberships"> | null;
  } | null;
  teacherOptions: TeacherOption[];
  onDone: () => void;
}) {
  const createSection = useMutation(api.academics.createSection);
  const updateSection = useMutation(api.academics.updateSection);
  const [name, setName] = useState(section?.name ?? "");
  const [capacity, setCapacity] = useState(
    section?.capacity ? String(section.capacity) : "",
  );
  const [teacherId, setTeacherId] = useState(
    section?.teacherMembershipId ?? "",
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const clientErrors: Record<string, string> = {};
    if (name.trim().length < 1) clientErrors.name = "Enter a section name.";
    let capacityValue: number | null = null;
    if (capacity.trim()) {
      const parsed = Number(capacity);
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 1000) {
        clientErrors.capacity = "Use a whole number from 1 to 1000.";
      } else {
        capacityValue = parsed;
      }
    }
    if (Object.keys(clientErrors).length > 0) {
      setErrors(clientErrors);
      return;
    }

    setSaving(true);
    setErrors({});
    try {
      const payload = {
        organizationId,
        schoolId,
        name,
        capacity: capacityValue,
        classTeacherMembershipId: teacherId
          ? (teacherId as Id<"memberships">)
          : null,
      };
      if (mode === "create") {
        await createSection({ ...payload, classId });
        toast.success("Section added.");
      } else if (section) {
        await updateSection({ ...payload, sectionId: section.id });
        toast.success("Section updated.");
      }
      onDone();
    } catch (error) {
      setErrors(fieldErrorsOf(error));
      toast.error(errorText(error, "The section was not saved."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="stack-form section-form" onSubmit={handleSubmit} noValidate>
      <h3 className="form-subtitle">
        {mode === "create" ? "New section" : "Edit section"}
      </h3>
      <div className="form-grid">
        <div className="field">
          <label htmlFor="section-name">
            Section name <span className="required">*</span>
          </label>
          <input
            id="section-name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="A"
            aria-invalid={Boolean(errors.name)}
          />
          <FieldError message={errors.name} />
        </div>
        <div className="field">
          <label htmlFor="section-capacity">Capacity limit</label>
          <input
            id="section-capacity"
            type="number"
            min={1}
            max={1000}
            value={capacity}
            onChange={(event) => setCapacity(event.target.value)}
            placeholder="Optional"
            aria-invalid={Boolean(errors.capacity)}
          />
          <p className="field-hint">
            Recorded now; enforced when enrolment is implemented.
          </p>
          <FieldError message={errors.capacity} />
        </div>
        <div className="field">
          <label htmlFor="section-teacher">Class teacher</label>
          <select
            id="section-teacher"
            value={teacherId}
            onChange={(event) => setTeacherId(event.target.value)}
            aria-invalid={Boolean(errors.classTeacherMembershipId)}
          >
            <option value="">Unassigned</option>
            {teacherOptions.map((teacher) => (
              <option key={teacher.membershipId} value={teacher.membershipId}>
                {teacher.name}
                {teacher.roleLabels.length
                  ? ` · ${teacher.roleLabels[0]}`
                  : ""}
              </option>
            ))}
          </select>
          <FieldError message={errors.classTeacherMembershipId} />
        </div>
      </div>
      <div className="form-actions">
        <button type="submit" className="btn btn--primary btn--sm" disabled={saving}>
          {saving ? "Saving" : mode === "create" ? "Add section" : "Save section"}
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
