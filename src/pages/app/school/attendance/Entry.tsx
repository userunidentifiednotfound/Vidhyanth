import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { useSearchParams } from "react-router";
import { toast } from "sonner";
import {
  ConfirmButton,
  errorText,
  FieldError,
  PageLoading,
  PermissionNotice,
  useSchoolContext,
} from "../shared";

const STATUS_OPTIONS = ["present", "absent", "late", "leave"] as const;

export default function AttendanceEntry() {
  const { organizationId, schoolId, can } = useSchoolContext();
  const [searchParams] = useSearchParams();

  if (!can("attendance.entry")) {
    return (
      <>
        <header className="page-head">
          <div>
            <p className="page-eyebrow">Attendance</p>
            <h1 className="page-title">Mark attendance.</h1>
          </div>
        </header>
        <PermissionNotice action="record attendance" />
      </>
    );
  }

  if (!organizationId || !schoolId) {
    return <PageLoading label="Opening attendance…" />;
  }

  return (
    <EntryForm
      organizationId={organizationId}
      schoolId={schoolId}
      initialSectionId={searchParams.get("section") ?? ""}
      canManage={can("attendance.manage")}
    />
  );
}

function EntryForm({
  organizationId,
  schoolId,
  initialSectionId,
  canManage,
}: {
  organizationId: Id<"organizations">;
  schoolId: Id<"schools">;
  initialSectionId: string;
  canManage: boolean;
}) {
  const save = useMutation(api.attendance.saveAttendance);
  const finalize = useMutation(api.attendance.finalizeAttendance);
  const reopen = useMutation(api.attendance.reopenAttendance);

  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [sectionId, setSectionId] = useState(initialSectionId);
  const [correctionReason, setCorrectionReason] = useState("");
  const [reopenReason, setReopenReason] = useState("");
  const [showReopen, setShowReopen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const day = useQuery(api.attendance.attendanceDay, {
    organizationId,
    schoolId,
    date,
  });
  const roster = useQuery(
    api.attendance.attendanceRoster,
    sectionId
      ? { organizationId, schoolId, sectionId: sectionId as Id<"sections">, date }
      : "skip",
  );

  // The draft is scoped to the selected section + date: switching either reads
  // as a fresh draft, so no effect is needed to resync it after a refetch.
  const rosterKey = `${sectionId}|${date}`;
  const [draftState, setDraftState] = useState<{
    key: string;
    values: Record<string, string>;
  }>({ key: "", values: {} });
  const draft = draftState.key === rosterKey ? draftState.values : {};
  const setDraft = (values: Record<string, string>) =>
    setDraftState({ key: rosterKey, values });
  const patchDraft = (
    update: (current: Record<string, string>) => Record<string, string>,
  ) =>
    setDraftState((state) => ({
      key: rosterKey,
      values: update(state.key === rosterKey ? state.values : {}),
    }));

  if (day === undefined) {
    return <PageLoading label="Loading sections…" />;
  }

  const sections = day.sections;
  const selected =
    sectionId && roster?.section.id === sectionId ? roster : null;
  const settings = selected?.settings;
  // A student counts as marked when the local draft or the saved record says
  // so; switching rosters falls back to the server values automatically.
  const markedCount = selected
    ? selected.students.filter(
        (student) => draft[student.studentId] ?? student.status,
      ).length
    : 0;
  const totalStudents = selected?.students.length ?? 0;

  function allowedOptions(): readonly string[] {
    return STATUS_OPTIONS.filter(
      (option) =>
        option === "present" ||
        (option === "late" ? settings?.allowLate ?? true : true) &&
          (option === "leave" ? settings?.allowLeave ?? true : true),
    );
  }

  async function handleSave() {
    if (!selected || sectionId.length === 0) return;
    const marks = selected.students
      .map((student) => ({
        student,
        status: draft[student.studentId] ?? student.status,
      }))
      .filter((entry) => entry.status)
      .map((entry) => ({
        studentId: entry.student.studentId as Id<"students">,
        status: entry.status as string,
      }));
    if (marks.length === 0) {
      setFieldErrors({ marks: "Mark at least one student before saving." });
      return;
    }
    setBusy(true);
    setError(undefined);
    setFieldErrors({});
    try {
      const result = await save({
        organizationId,
        schoolId,
        sectionId: sectionId as Id<"sections">,
        date,
        ...(selected.sessionStatus === "finalized" && correctionReason
          ? { correctionReason }
          : {}),
        marks,
      });
      toast.success(
        `Attendance saved for ${result.saved} student${result.saved === 1 ? "" : "s"}.`,
      );
    } catch (caught) {
      const fields = (caught as { data?: { fields?: Record<string, string> } })
        .data?.fields;
      if (fields) setFieldErrors(fields);
      setError(errorText(caught, "Attendance was not saved."));
    } finally {
      setBusy(false);
    }
  }

  async function handleFinalize() {
    if (!sectionId) return;
    setBusy(true);
    setError(undefined);
    try {
      await finalize({
        organizationId,
        schoolId,
        sectionId: sectionId as Id<"sections">,
        date,
      });
      toast.success("Attendance finalized for this day.");
    } catch (caught) {
      setError(errorText(caught, "Attendance could not be finalized."));
    } finally {
      setBusy(false);
    }
  }

  async function handleReopen() {
    if (!sectionId) return;
    setBusy(true);
    setError(undefined);
    setFieldErrors({});
    try {
      await reopen({
        organizationId,
        schoolId,
        sectionId: sectionId as Id<"sections">,
        date,
        reason: reopenReason,
      });
      toast.success("Attendance reopened for corrections.");
      setShowReopen(false);
      setReopenReason("");
    } catch (caught) {
      const fields = (caught as { data?: { fields?: Record<string, string> } })
        .data?.fields;
      if (fields) setFieldErrors(fields);
      setError(errorText(caught, "Attendance could not be reopened."));
    } finally {
      setBusy(false);
    }
  }

  const options = allowedOptions();

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">Attendance</p>
          <h1 className="page-title">Mark attendance.</h1>
          <p className="page-lead">
            Pick a date and section to load the real enrolled roster, mark each
            student, review, then save. Finalized days are locked until a
            manager reopens them with a reason.
          </p>
        </div>
      </header>

      <section className="panel" aria-label="Selection" style={{ marginBottom: "1.5rem" }}>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="attendance-date">Date</label>
            <input
              id="attendance-date"
              type="date"
              value={date}
              max={new Date().toISOString().slice(0, 10)}
              onChange={(event) => {
                setDate(event.target.value);
                setDraft({});
                setCorrectionReason("");
              }}
            />
          </div>
          <div className="field">
            <label htmlFor="attendance-section">Class &amp; section</label>
            <select
              id="attendance-section"
              value={sectionId}
              onChange={(event) => {
                setSectionId(event.target.value);
                setDraft({});
                setCorrectionReason("");
                setError(undefined);
                setFieldErrors({});
              }}
            >
              <option value="">Choose a section…</option>
              {sections.map((section) => (
                <option key={section.sectionId} value={section.sectionId}>
                  {section.className} — {section.sectionName}
                  {section.sessionStatus !== "none"
                    ? ` (${section.sessionStatus})`
                    : ""}
                </option>
              ))}
            </select>
          </div>
        </div>
        {sections.length === 0 ? (
          <p className="cell-sub">
            No sections are visible to you on this date.
          </p>
        ) : null}
      </section>

      {!sectionId ? (
        <div className="empty-state">
          <h2>Choose a section</h2>
          <p>Select a class and section to load its attendance roster.</p>
        </div>
      ) : roster === undefined ? (
        <PageLoading label="Loading roster…" />
      ) : (
        <>
          {roster.sessionStatus === "finalized" ? (
            <div className="notice" role="status">
              <strong>Finalized.</strong> Attendance for this day is locked.
              {canManage
                ? " As a manager you can correct it below — a correction reason is required."
                : " Only a manager can reopen or correct it."}
            </div>
          ) : null}

          {roster.editable && roster.sessionStatus === "finalized" && canManage ? (
            <section className="panel" aria-label="Correction reason" style={{ marginBottom: "1.5rem" }}>
              <div className="field">
                <label htmlFor="correction-reason">Correction reason</label>
                <input
                  id="correction-reason"
                  value={correctionReason}
                  maxLength={300}
                  placeholder="Why is this finalized record being corrected?"
                  onChange={(event) => setCorrectionReason(event.target.value)}
                  aria-invalid={Boolean(fieldErrors.correctionReason)}
                />
                <FieldError message={fieldErrors.correctionReason} />
              </div>
            </section>
          ) : null}

          <section className="panel" aria-label="Roster">
            <div className="section-head" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <h2 className="panel-title" style={{ margin: 0 }}>
                {roster.section.className} — {roster.section.name}
              </h2>
              <div className="actions-row">
                {roster.editable ? (
                  <button
                    type="button"
                    className="btn btn--secondary btn--sm"
                    onClick={() => {
                      const next: Record<string, string> = {};
                      for (const student of roster.students) {
                        next[student.studentId] = "present";
                      }
                      setDraft(next);
                    }}
                  >
                    Mark everyone present
                  </button>
                ) : null}
              </div>
            </div>
            <p className="cell-sub">
              {totalStudents} enrolled student{totalStudents === 1 ? "" : "s"} ·{" "}
              {markedCount} marked · {roster.students.length - markedCount}{" "}
              unmarked
            </p>

            {roster.students.length === 0 ? (
              <div className="empty-state">
                <h2>No students on this roster</h2>
                <p>
                  No active enrollment exists in this section on that date.
                </p>
              </div>
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <caption className="sr-only">Attendance roster</caption>
                  <thead>
                    <tr>
                      <th scope="col">Student</th>
                      <th scope="col">Admission no.</th>
                      <th scope="col">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {roster.students.map((student) => (
                      <tr key={student.studentId}>
                        <td>
                          <div className="cell-name">{student.name}</div>
                        </td>
                        <td>{student.admissionNumber}</td>
                        <td>
                          {roster.editable ? (
                            <select
                              aria-label={`Attendance for ${student.name}`}
                              value={draft[student.studentId] ?? student.status ?? ""}
                              onChange={(event) => {
                                const value = event.target.value;
                                patchDraft((current) => ({
                                  ...current,
                                  [student.studentId]: value,
                                }));
                              }}
                            >
                              <option value="">Not marked</option>
                              {options.map((option) => (
                                <option key={option} value={option}>
                                  {option}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <span
                              className={`status-pill ${student.status ?? "new"}`}
                            >
                              {student.status ?? "not marked"}
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {fieldErrors.marks ? (
              <p className="field-error" role="alert">
                {fieldErrors.marks}
              </p>
            ) : null}
            {error ? (
              <p className="field-error" role="alert">
                {error}
              </p>
            ) : null}

            {roster.editable ? (
              <div className="actions-row" style={{ marginTop: "1rem" }}>
                <button
                  type="button"
                  className="btn btn--primary btn--sm"
                  disabled={busy}
                  onClick={handleSave}
                >
                  {busy ? "Saving…" : "Save attendance"}
                </button>
                <p className="cell-sub" style={{ margin: 0 }}>
                  Saving is idempotent: re-saving the same roster updates the
                  same rows instead of duplicating them.
                </p>
              </div>
            ) : (
              <p className="cell-sub" style={{ marginTop: "1rem" }}>
                Read-only: this roster is not editable for your access or date.
              </p>
            )}
          </section>

          {canManage && roster.sessionStatus !== "none" ? (
            <section
              className="panel"
              aria-label="Finalization"
              style={{ marginTop: "1.5rem" }}
            >
              <h2 className="panel-title">Finalization</h2>
              {roster.sessionStatus === "open" ? (
                <div className="actions-row">
                  <ConfirmButton
                    variant="button"
                    label="Finalize this day"
                    confirmLabel="Yes, finalize"
                    description="Finalizing locks these records; corrections then require a manager and a reason."
                    busy={busy}
                    onConfirm={handleFinalize}
                  />
                </div>
              ) : (
                <div className="actions-row">
                  {showReopen ? (
                    <>
                      <div className="field" style={{ flex: 1, minWidth: "16rem" }}>
                        <label htmlFor="reopen-reason">Reopen reason</label>
                        <input
                          id="reopen-reason"
                          value={reopenReason}
                          maxLength={300}
                          onChange={(event) =>
                            setReopenReason(event.target.value)
                          }
                          aria-invalid={Boolean(fieldErrors.reason)}
                        />
                        <FieldError message={fieldErrors.reason} />
                      </div>
                      <button
                        type="button"
                        className="btn btn--danger-outline btn--sm"
                        disabled={busy}
                        onClick={handleReopen}
                      >
                        {busy ? "Reopening…" : "Confirm reopen"}
                      </button>
                      <button
                        type="button"
                        className="table-action"
                        onClick={() => setShowReopen(false)}
                      >
                        Cancel
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="btn btn--secondary btn--sm"
                      onClick={() => setShowReopen(true)}
                    >
                      Reopen finalized day
                    </button>
                  )}
                </div>
              )}
            </section>
          ) : null}
        </>
      )}
    </>
  );
}
