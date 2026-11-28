import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { toast } from "sonner";
import {
  ConfirmButton,
  errorText,
  FieldError,
  PageLoading,
  PermissionNotice,
  useSchoolContext,
} from "../shared";

const TRIP_DIRECTIONS = ["pickup", "dropoff"] as const;
const TRIP_STATUSES = ["present", "absent", "late", "leave"] as const;

export default function TransportTrips() {
  const { organizationId, schoolId, can } = useSchoolContext();
  const [routeId, setRouteId] = useState("");
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [direction, setDirection] = useState("pickup");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [historyPage, setHistoryPage] = useState(1);
  const [reopenOpen, setReopenOpen] = useState(false);
  const [reopenReason, setReopenReason] = useState("");

  // The draft is scoped to the selected route + date + direction, so switching
  // any of them reads as a fresh draft without an effect to resync it.
  const rosterKey = `${routeId}|${date}|${direction}`;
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

  const routes = useQuery(
    api.transport.transportRoutes,
    organizationId && schoolId ? { organizationId, schoolId, status: "active" } : "skip",
  );
  const trip = useQuery(
    api.transport.transportTrip,
    organizationId && schoolId && routeId
      ? {
          organizationId,
          schoolId,
          routeId: routeId as Id<"transportRoutes">,
          date,
          direction,
        }
      : "skip",
  );
  const history = useQuery(
    api.transport.transportTripHistory,
    organizationId && schoolId
      ? { organizationId, schoolId, page: historyPage }
      : "skip",
  );

  const save = useMutation(api.transport.saveTripAttendance);
  const finalize = useMutation(api.transport.finalizeTrip);
  const reopen = useMutation(api.transport.reopenTrip);

  if (!can("transport.read")) {
    return (
      <>
        <header className="page-head">
          <div>
            <p className="page-eyebrow">Transport</p>
            <h1 className="page-title">Trips &amp; rosters.</h1>
          </div>
        </header>
        <PermissionNotice action="record trip attendance" />
      </>
    );
  }

  if (routes === undefined || history === undefined || !organizationId || !schoolId) {
    return <PageLoading label="Loading trips…" />;
  }

  const markedCount = trip
    ? trip.students.filter(
        (student) => draft[student.assignmentId] ?? student.status,
      ).length
    : 0;

  async function run(
    work: () => Promise<unknown>,
    success: string,
    fallback: string,
  ) {
    setBusy(true);
    setError(undefined);
    setFieldErrors({});
    try {
      await work();
      toast.success(success);
      return true;
    } catch (caught) {
      const fields = (caught as { data?: { fields?: Record<string, string> } })
        .data?.fields;
      if (fields) setFieldErrors(fields);
      setError(errorText(caught, fallback));
      return false;
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">Transport</p>
          <h1 className="page-title">Trips &amp; rosters.</h1>
          <p className="page-lead">
            Record pickup and drop-off attendance from the real route roster,
            then finalize the trip. Finalized trips stay locked until reopened
            with a reason.
          </p>
        </div>
      </header>

      <section className="panel" aria-label="Trip selection" style={{ marginBottom: "1.5rem" }}>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="trip-route">Route</label>
            <select
              id="trip-route"
              value={routeId}
              onChange={(event) => {
                setRouteId(event.target.value);
                setDraft({});
              }}
            >
              <option value="">Choose a route…</option>
              {(routes.items ?? []).map((route) => (
                <option key={route.id} value={route.id}>
                  {route.name}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="trip-date">Date</label>
            <input
              id="trip-date"
              type="date"
              value={date}
              max={new Date().toISOString().slice(0, 10)}
              onChange={(event) => {
                setDate(event.target.value);
                setDraft({});
              }}
            />
            <FieldError message={fieldErrors.date} />
          </div>
          <div className="field">
            <label htmlFor="trip-direction">Direction</label>
            <select
              id="trip-direction"
              value={direction}
              onChange={(event) => {
                setDirection(event.target.value);
                setDraft({});
              }}
            >
              {TRIP_DIRECTIONS.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          </div>
        </div>
        {routes.items.length === 0 ? (
          <p className="cell-sub">
            No active routes. Create a route with stops and student assignments
            first.
          </p>
        ) : null}
      </section>

      {!routeId ? (
        <div className="empty-state">
          <h2>Choose a route</h2>
          <p>Select a route, date and direction to load its roster.</p>
        </div>
      ) : trip === undefined ? (
        <PageLoading label="Loading roster…" />
      ) : (
        <>
          {trip.sessionStatus === "finalized" ? (
            <div className="notice" role="status">
              <strong>Finalized.</strong> This trip is locked. Reopen it with a
              reason to make corrections.
            </div>
          ) : null}
          {trip.sessionStatus === "none" && !trip.editable ? (
            <div className="notice" role="status">
              Read-only: trip attendance can only be recorded for today or
              earlier, by a user with transport management permission.
            </div>
          ) : null}

          <section className="panel" aria-label="Trip roster">
            <div
              className="section-head"
              style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}
            >
              <h2 className="panel-title" style={{ margin: 0 }}>
                {trip.routeName} · {trip.date} · {trip.direction}
              </h2>
              <div className="actions-row">
                {trip.editable ? (
                  <button
                    type="button"
                    className="btn btn--secondary btn--sm"
                    onClick={() => {
                      const next: Record<string, string> = {};
                      for (const student of trip.students) {
                        next[student.assignmentId] = "present";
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
              {trip.students.length} student{trip.students.length === 1 ? "" : "s"} on
              this roster · {markedCount} marked
            </p>

            {trip.students.length === 0 ? (
              <div className="empty-state">
                <h2>No students on this roster</h2>
                <p>
                  No active student assignment matches this route and direction.
                </p>
              </div>
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <caption className="sr-only">Trip roster</caption>
                  <thead>
                    <tr>
                      <th scope="col">Student</th>
                      <th scope="col">Admission no.</th>
                      <th scope="col">Stop</th>
                      <th scope="col">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {trip.students.map((student) => (
                      <tr key={student.assignmentId}>
                        <td>
                          <div className="cell-name">{student.studentName}</div>
                        </td>
                        <td>{student.admissionNumber}</td>
                        <td>{student.stopName}</td>
                        <td>
                          {trip.editable ? (
                            <select
                              aria-label={`Attendance for ${student.studentName}`}
                              value={
                                draft[student.assignmentId] ??
                                student.status ??
                                ""
                              }
                              onChange={(event) => {
                                const value = event.target.value;
                                patchDraft((current) => ({
                                  ...current,
                                  [student.assignmentId]: value,
                                }));
                              }}
                            >
                              <option value="">Not marked</option>
                              {TRIP_STATUSES.map((option) => (
                                <option key={option} value={option}>
                                  {option}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <span
                              className={`status-pill ${student.status ?? "open"}`}
                            >
                              {student.status ?? "not recorded"}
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
              <p className="field-error" role="alert">{fieldErrors.marks}</p>
            ) : null}
            {error ? <p className="field-error" role="alert">{error}</p> : null}

            {trip.editable ? (
              <div className="actions-row" style={{ marginTop: "1rem" }}>
                <button
                  type="button"
                  className="btn btn--primary btn--sm"
                  disabled={busy}
                  onClick={() =>
                    void run(
                      () =>
                        save({
                          organizationId,
                          schoolId,
                          routeId: routeId as Id<"transportRoutes">,
                          date,
                          direction,
                          marks: trip.students.flatMap((student) => {
                            const status =
                              draft[student.assignmentId] ?? student.status;
                            return status
                              ? [{ assignmentId: student.assignmentId, status }]
                              : [];
                          }),
                        }),
                      "Trip attendance saved.",
                      "Attendance was not saved.",
                    )
                  }
                >
                  {busy ? "Saving…" : "Save attendance"}
                </button>
                <p className="cell-sub" style={{ margin: 0 }}>
                  Saving updates the same trip rows instead of duplicating them.
                </p>
              </div>
            ) : null}
          </section>

          {can("transport.manage") ? (
            <section className="panel" aria-label="Finalization" style={{ marginTop: "1.5rem" }}>
              <h2 className="panel-title">Finalization</h2>
              {trip.sessionStatus === "open" ? (
                <div className="actions-row">
                  <ConfirmButton
                    variant="button"
                    label="Finalize this trip"
                    confirmLabel="Yes, finalize"
                    description="Finalizing locks the trip's attendance records."
                    busy={busy}
                    onConfirm={() =>
                      void run(
                        () =>
                          finalize({
                            organizationId,
                            schoolId,
                            routeId: routeId as Id<"transportRoutes">,
                            date,
                            direction,
                          }),
                        "Trip finalized.",
                        "The trip could not be finalized.",
                      )
                    }
                  />
                </div>
              ) : trip.sessionStatus === "finalized" ? (
                <div className="actions-row">
                  {reopenOpen ? (
                    <>
                      <div className="field" style={{ flex: 1, minWidth: "16rem" }}>
                        <label htmlFor="trip-reopen-reason">Reopen reason</label>
                        <input
                          id="trip-reopen-reason"
                          value={reopenReason}
                          maxLength={300}
                          onChange={(event) => setReopenReason(event.target.value)}
                          aria-invalid={Boolean(fieldErrors.reason)}
                        />
                        <FieldError message={fieldErrors.reason} />
                      </div>
                      <button
                        type="button"
                        className="btn btn--danger-outline btn--sm"
                        disabled={busy}
                        onClick={async () => {
                          const ok = await run(
                            () =>
                              reopen({
                                organizationId,
                                schoolId,
                                routeId: routeId as Id<"transportRoutes">,
                                date,
                                direction,
                                reason: reopenReason,
                              }),
                            "Trip reopened.",
                            "The trip could not be reopened.",
                          );
                          if (ok) {
                            setReopenOpen(false);
                            setReopenReason("");
                          }
                        }}
                      >
                        {busy ? "Reopening…" : "Confirm reopen"}
                      </button>
                      <button
                        type="button"
                        className="table-action"
                        onClick={() => setReopenOpen(false)}
                      >
                        Cancel
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="btn btn--secondary btn--sm"
                      onClick={() => setReopenOpen(true)}
                    >
                      Reopen finalized trip
                    </button>
                  )}
                </div>
              ) : (
                <p className="cell-sub">
                  Record and save attendance first, then finalize the trip.
                </p>
              )}
            </section>
          ) : null}
        </>
      )}

      <section className="panel" aria-label="Trip history" style={{ marginTop: "1.5rem" }}>
        <div
          className="section-head"
          style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}
        >
          <h2 className="panel-title" style={{ margin: 0 }}>
            Trip history ({history.total})
          </h2>
          <div className="actions-row">
            <button
              type="button"
              className="table-action"
              disabled={history.page <= 1}
              onClick={() => setHistoryPage((value) => Math.max(1, value - 1))}
            >
              ← Previous
            </button>
            <span className="cell-sub">
              Page {history.page} of {history.totalPages}
            </span>
            <button
              type="button"
              className="table-action"
              disabled={history.page >= history.totalPages}
              onClick={() => setHistoryPage((value) => value + 1)}
            >
              Next →
            </button>
          </div>
        </div>
        {history.items.length === 0 ? (
          <p className="cell-sub">No trips have been recorded yet.</p>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <caption className="sr-only">Trip history</caption>
              <thead>
                <tr>
                  <th scope="col">Date</th>
                  <th scope="col">Route</th>
                  <th scope="col">Direction</th>
                  <th scope="col">Recorded</th>
                  <th scope="col">Present / absent</th>
                  <th scope="col">Status</th>
                </tr>
              </thead>
              <tbody>
                {history.items.map((row) => (
                  <tr key={row.id}>
                    <td>{row.date}</td>
                    <td>{row.routeName}</td>
                    <td>{row.direction}</td>
                    <td>{row.recordedCount}</td>
                    <td>
                      {row.presentCount} / {row.absentCount}
                    </td>
                    <td>
                      <span
                        className={`status-pill ${row.status === "finalized" ? "completed" : "open"}`}
                      >
                        {row.status}
                      </span>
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
