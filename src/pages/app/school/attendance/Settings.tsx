import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { toast } from "sonner";
import {
  errorText,
  FieldError,
  PageLoading,
  PermissionNotice,
  useSchoolContext,
} from "../shared";

export default function AttendanceSettings() {
  const { organizationId, schoolId, can } = useSchoolContext();
  const data = useQuery(
    api.attendance.attendanceSettingsQuery,
    organizationId && schoolId ? { organizationId, schoolId } : "skip",
  );

  if (!can("attendance.read")) {
    return (
      <>
        <header className="page-head">
          <div>
            <p className="page-eyebrow">Attendance</p>
            <h1 className="page-title">Attendance settings.</h1>
          </div>
        </header>
        <PermissionNotice action="view attendance settings" />
      </>
    );
  }

  if (data === undefined || !organizationId || !schoolId) {
    return <PageLoading label="Loading attendance settings…" />;
  }

  return (
    <SettingsForm
      organizationId={organizationId}
      schoolId={schoolId}
      data={data}
    />
  );
}

function SettingsForm({
  organizationId,
  schoolId,
  data,
}: {
  organizationId: Id<"organizations">;
  schoolId: Id<"schools">;
  data: {
    settings: {
      allowLate: boolean;
      allowLeave: boolean;
      requireCorrectionReason: boolean;
    };
    canManage: boolean;
  };
}) {
  const update = useMutation(api.attendance.updateAttendanceSettings);
  const [allowLate, setAllowLate] = useState(data.settings.allowLate);
  const [allowLeave, setAllowLeave] = useState(data.settings.allowLeave);
  const [requireReason, setRequireReason] = useState(
    data.settings.requireCorrectionReason,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  async function save() {
    setBusy(true);
    setError(undefined);
    setFieldErrors({});
    try {
      await update({
        organizationId,
        schoolId,
        allowLate,
        allowLeave,
        requireCorrectionReason: requireReason,
      });
      toast.success("Attendance settings saved.");
    } catch (caught) {
      const fields = (caught as { data?: { fields?: Record<string, string> } })
        .data?.fields;
      if (fields) setFieldErrors(fields);
      setError(errorText(caught, "Settings were not saved."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">Attendance</p>
          <h1 className="page-title">Attendance settings.</h1>
          <p className="page-lead">
            Which statuses staff can record, and whether corrections to
            finalized records need a written reason. Changes are audited.
          </p>
        </div>
      </header>

      <section className="panel" aria-label="Attendance settings" style={{ marginBottom: "1.5rem" }}>
        <div className="form-grid">
          <div className="field">
            <label>
              <input
                type="checkbox"
                checked={allowLate}
                disabled={!data.canManage}
                onChange={(event) => setAllowLate(event.target.checked)}
                style={{ marginRight: "0.5rem" }}
              />
              Allow “late” status
            </label>
            <p className="cell-sub">
              Late counts as attended in report percentages.
            </p>
          </div>
          <div className="field">
            <label>
              <input
                type="checkbox"
                checked={allowLeave}
                disabled={!data.canManage}
                onChange={(event) => setAllowLeave(event.target.checked)}
                style={{ marginRight: "0.5rem" }}
              />
              Allow authorized “leave” status
            </label>
            <p className="cell-sub">
              Leave is recorded separately and shown apart from attendance.
            </p>
          </div>
          <div className="field">
            <label>
              <input
                type="checkbox"
                checked={requireReason}
                disabled={!data.canManage}
                onChange={(event) => setRequireReason(event.target.checked)}
                style={{ marginRight: "0.5rem" }}
              />
              Require a reason for corrections
            </label>
            <p className="cell-sub">
              When on, correcting a finalized day demands a reason of at least
              5 characters.
            </p>
          </div>
        </div>

        {error ? (
          <p className="field-error" role="alert">
            {error}
          </p>
        ) : null}
        <FieldError message={fieldErrors.allowLate} />

        <div className="actions-row">
          {data.canManage ? (
            <button
              type="button"
              className="btn btn--primary btn--sm"
              disabled={busy}
              onClick={save}
            >
              {busy ? "Saving…" : "Save settings"}
            </button>
          ) : (
            <p className="cell-sub">
              You have read-only access to attendance settings.
            </p>
          )}
        </div>
      </section>

      <section className="panel" aria-label="Period-wise attendance">
        <h2 className="panel-title">Period-wise attendance</h2>
        <p className="cell-sub">
          Period-wise attendance activates only when this school has a
          published timetable with real period data. Until the timetable module
          publishes a version, school-day attendance is the only mode — no
          periods are ever fabricated.
        </p>
      </section>
    </>
  );
}
