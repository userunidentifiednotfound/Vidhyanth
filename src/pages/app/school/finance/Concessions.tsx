import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { toast } from "sonner";
import {
  ConfirmButton,
  errorText,
  FieldError,
  formatDay,
  PageLoading,
  PermissionNotice,
  StatusPill,
  useSchoolContext,
} from "../shared";
import { formatMinor, parseMinor } from "./finance-shared";

const TYPE_OPTIONS = [
  { value: "merit", label: "Merit scholarship" },
  { value: "need_based", label: "Need-based assistance" },
  { value: "sibling", label: "Sibling concession" },
  { value: "staff_child", label: "Staff-child concession" },
  { value: "other", label: "Other approved discount" },
];

const STATUS_OPTIONS = [
  { value: "", label: "All statuses" },
  { value: "pending", label: "Pending" },
  { value: "approved", label: "Approved" },
  { value: "rejected", label: "Rejected" },
];

export default function Concessions() {
  const { organizationId, schoolId, can } = useSchoolContext();
  const [status, setStatus] = useState("");
  const [creating, setCreating] = useState(false);
  const [page, setPage] = useState(1);

  const data = useQuery(
    api.finance.concessions,
    organizationId && schoolId
      ? {
          organizationId,
          schoolId,
          ...(status ? { status } : {}),
          page,
          pageSize: 25,
        }
      : "skip",
  );

  if (!can("finance.read")) {
    return (
      <>
        <header className="page-head">
          <div>
            <p className="page-eyebrow">Finance</p>
            <h1 className="page-title">Concessions.</h1>
          </div>
        </header>
        <PermissionNotice action="view concessions" />
      </>
    );
  }

  if (data === undefined) return <PageLoading label="Loading concessions…" />;

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">Finance</p>
          <h1 className="page-title">Concessions & scholarships.</h1>
          <p className="page-lead">
            Merit scholarships, sibling discounts and need-based assistance.
            Requests need approval from an authorized finance user before they
            count towards billing.
          </p>
        </div>
        {data.canManage ? (
          <div className="page-head-actions">
            <button
              type="button"
              className="btn btn--primary btn--sm"
              onClick={() => setCreating((value) => !value)}
            >
              {creating ? "Close form" : "Request concession"}
            </button>
          </div>
        ) : null}
      </header>

      {creating && data.canManage && organizationId && schoolId ? (
        <ConcessionForm
          organizationId={organizationId}
          schoolId={schoolId}
          onDone={() => setCreating(false)}
        />
      ) : null}

      <div className="table-tools">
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
          <h2>No concessions yet</h2>
          <p>
            Concessions you request for students will appear here with their
            approval status.
          </p>
        </div>
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <caption className="sr-only">Concession requests</caption>
            <thead>
              <tr>
                <th scope="col">Student</th>
                <th scope="col">Concession</th>
                <th scope="col">Value</th>
                <th scope="col">Requested</th>
                <th scope="col">Status</th>
                {data.canApprove ? <th scope="col">Actions</th> : null}
              </tr>
            </thead>
            <tbody>
              {data.items.map((row) => (
                <tr key={row.id}>
                  <td>
                    <div className="cell-name">{row.studentName}</div>
                  </td>
                  <td>
                    <div className="cell-name">{row.name}</div>
                    <div className="cell-sub">
                      {TYPE_OPTIONS.find((option) => option.value === row.type)
                        ?.label ?? row.type}
                    </div>
                  </td>
                  <td>
                    {row.mode === "percent"
                      ? `${(row.valueMinor / 100).toFixed(1)}%`
                      : formatMinor(row.valueMinor)}
                  </td>
                  <td>{formatDay(row.createdAt)}</td>
                  <td>
                    <StatusPill status={row.status} />
                  </td>
                  {data.canApprove ? (
                    <td>
                      {row.status === "pending" ? (
                        <ConcessionDecisionButtons
                          organizationId={organizationId!}
                          schoolId={schoolId!}
                          concessionId={row.id}
                        />
                      ) : (
                        <span className="cell-sub">—</span>
                      )}
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

function ConcessionDecisionButtons({
  organizationId,
  schoolId,
  concessionId,
}: {
  organizationId: Id<"organizations">;
  schoolId: Id<"schools">;
  concessionId: Id<"concessions">;
}) {
  const decide = useMutation(api.finance.decideConcession);
  const [busy, setBusy] = useState(false);

  async function run(decision: "approved" | "rejected") {
    setBusy(true);
    try {
      await decide({ organizationId, schoolId, concessionId, decision });
      toast.success(`Concession ${decision}.`);
    } catch (error) {
      toast.error(errorText(error, "The decision was not saved."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <span className="actions-row">
      <ConfirmButton
        label="Approve"
        confirmLabel="Confirm approve"
        busy={busy}
        onConfirm={() => run("approved")}
      />
      <ConfirmButton
        label="Reject"
        confirmLabel="Confirm reject"
        busy={busy}
        onConfirm={() => run("rejected")}
      />
    </span>
  );
}

function ConcessionForm({
  organizationId,
  schoolId,
  onDone,
}: {
  organizationId: Id<"organizations">;
  schoolId: Id<"schools">;
  onDone: () => void;
}) {
  const create = useMutation(api.finance.createConcession);
  const students = useQuery(api.students.students, {
    organizationId,
    schoolId,
    pageSize: 200,
  });
  const years = useQuery(api.academics.academicYears, {
    organizationId,
    schoolId,
  });

  const [studentId, setStudentId] = useState("");
  const [yearId, setYearId] = useState("");
  const [name, setName] = useState("");
  const [type, setType] = useState("merit");
  const [mode, setMode] = useState<"fixed" | "percent">("fixed");
  const [value, setValue] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  if (students === undefined || years === undefined) {
    return <PageLoading label="Loading students…" />;
  }

  async function submit() {
    setBusy(true);
    setError(undefined);
    setFieldErrors({});
    try {
      const minor = mode === "fixed" ? parseMinor(value) : null;
      const percent = mode === "percent" ? Number(value) : null;
      let valueMinor: number | null = minor;
      if (mode === "percent") {
        if (
          percent === null ||
          !Number.isFinite(percent) ||
          percent <= 0 ||
          percent > 100
        ) {
          setError("Enter a percentage between 0 and 100.");
          setBusy(false);
          return;
        }
        valueMinor = Math.round(percent * 100); // basis points
      }
      if (valueMinor === null) {
        setError("Enter a valid concession value.");
        setBusy(false);
        return;
      }
      await create({
        organizationId,
        schoolId,
        studentId: studentId as Id<"students">,
        academicYearId: yearId as Id<"academicYears">,
        name,
        type,
        mode,
        valueMinor,
        ...(reason.trim() ? { reason: reason.trim() } : {}),
      });
      toast.success("Concession requested. It awaits approval.");
      onDone();
    } catch (caught) {
      const fields = (caught as { data?: { fields?: Record<string, string> } })
        .data?.fields;
      if (fields) setFieldErrors(fields);
      setError(errorText(caught, "The concession was not created."));
    } finally {
      setBusy(false);
    }
  }

  const activeYears = years.years.filter((year) => year.status !== "closed");

  return (
    <section className="panel" aria-label="Request a concession" style={{ marginBottom: "1.5rem" }}>
      <div className="panel-head">
        <div>
          <h2 className="panel-title">Request a concession</h2>
          <p className="panel-sub">
            The request is recorded with your name and waits for an authorized
            approver.
          </p>
        </div>
      </div>
      <div className="form-grid">
        <div className="field">
          <label htmlFor="concession-student">
            Student <span className="required">*</span>
          </label>
          <select
            id="concession-student"
            value={studentId}
            onChange={(event) => setStudentId(event.target.value)}
            aria-invalid={Boolean(fieldErrors.studentId)}
          >
            <option value="">Select a student…</option>
            {(students.items ?? []).map((student) => (
              <option key={student.id} value={student.id}>
                {student.name} · {student.admissionNumber}
              </option>
            ))}
          </select>
          <FieldError message={fieldErrors.studentId} />
        </div>
        <div className="field">
          <label htmlFor="concession-year">
            Academic year <span className="required">*</span>
          </label>
          <select
            id="concession-year"
            value={yearId}
            onChange={(event) => setYearId(event.target.value)}
          >
            <option value="">Select a year…</option>
            {activeYears.map((year) => (
              <option key={year.id} value={year.id}>
                {year.name}
              </option>
            ))}
          </select>
          <FieldError message={fieldErrors.academicYearId} />
        </div>
        <div className="field">
          <label htmlFor="concession-name">
            Name <span className="required">*</span>
          </label>
          <input
            id="concession-name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Merit scholarship 2026"
            aria-invalid={Boolean(fieldErrors.name)}
          />
          <FieldError message={fieldErrors.name} />
        </div>
        <div className="field">
          <label htmlFor="concession-type">Type</label>
          <select
            id="concession-type"
            value={type}
            onChange={(event) => setType(event.target.value)}
          >
            {TYPE_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="concession-mode">Mode</label>
          <select
            id="concession-mode"
            value={mode}
            onChange={(event) =>
              setMode(event.target.value as "fixed" | "percent")
            }
          >
            <option value="fixed">Fixed amount</option>
            <option value="percent">Percentage</option>
          </select>
        </div>
        <div className="field">
          <label htmlFor="concession-value">
            {mode === "fixed" ? "Amount" : "Percentage"}{" "}
            <span className="required">*</span>
          </label>
          <input
            id="concession-value"
            value={value}
            onChange={(event) => setValue(event.target.value)}
            placeholder={mode === "fixed" ? "5000.00" : "10"}
            aria-invalid={Boolean(fieldErrors.valueMinor)}
          />
          <FieldError message={fieldErrors.valueMinor} />
        </div>
        <div className="field field--full">
          <label htmlFor="concession-reason">Reason (optional)</label>
          <input
            id="concession-reason"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            placeholder="Recorded in the audit trail"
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
          disabled={busy || !studentId || !yearId || !name || !value}
          onClick={submit}
        >
          {busy ? "Submitting…" : "Submit request"}
        </button>
        <button type="button" className="table-action" onClick={onDone}>
          Cancel
        </button>
      </div>
    </section>
  );
}
