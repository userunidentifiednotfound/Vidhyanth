import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { toast } from "sonner";
import {
  errorText,
  FieldError,
  formatDay,
  PageLoading,
  PermissionNotice,
  useSchoolContext,
} from "../shared";

const DIRECTIONS = ["pickup", "dropoff", "both"] as const;

export default function TransportAssignments() {
  const { organizationId, schoolId, can } = useSchoolContext();

  const [routeFilter, setRouteFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("active");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [showAssign, setShowAssign] = useState(false);

  const routes = useQuery(
    api.transport.transportRoutes,
    organizationId && schoolId ? { organizationId, schoolId } : "skip",
  );
  const students = useQuery(
    api.transport.transportStudents,
    organizationId && schoolId
      ? {
          organizationId,
          schoolId,
          page,
          ...(routeFilter ? { routeId: routeFilter as Id<"transportRoutes"> } : {}),
          ...(statusFilter !== "all" ? { status: statusFilter } : {}),
          ...(search.trim() ? { search: search.trim() } : {}),
        }
      : "skip",
  );

  if (!can("transport.read")) {
    return (
      <>
        <header className="page-head">
          <div>
            <p className="page-eyebrow">Transport</p>
            <h1 className="page-title">Student assignments.</h1>
          </div>
        </header>
        <PermissionNotice action="view transport assignments" />
      </>
    );
  }

  if (students === undefined || routes === undefined || !organizationId || !schoolId) {
    return <PageLoading label="Loading assignments…" />;
  }

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">Transport</p>
          <h1 className="page-title">Student assignments.</h1>
          <p className="page-lead">
            Which students ride which route, from which stop, in which
            direction. Capacity, duplicate assignments and effective dating are
            validated on the server.
          </p>
        </div>
        {can("transport.manage") ? (
          <div className="actions-row">
            <button
              type="button"
              className="btn btn--primary btn--sm"
              onClick={() => setShowAssign((value) => !value)}
            >
              {showAssign ? "Cancel" : "Assign a student"}
            </button>
          </div>
        ) : null}
      </header>

      {showAssign && can("transport.manage") ? (
        <AssignForm
          organizationId={organizationId}
          schoolId={schoolId}
          routes={routes.items
            .filter((route) => route.status === "active")
            .map((route) => ({ id: route.id, name: route.name }))}
          onDone={() => {
            setShowAssign(false);
            toast.success("Student assigned to route.");
          }}
        />
      ) : null}

      <section className="panel" aria-label="Filters" style={{ marginBottom: "1.5rem" }}>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="assign-route">Route</label>
            <select
              id="assign-route"
              value={routeFilter}
              onChange={(event) => {
                setRouteFilter(event.target.value);
                setPage(1);
              }}
            >
              <option value="">All routes</option>
              {routes.items.map((route) => (
                <option key={route.id} value={route.id}>
                  {route.name}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="assign-status">Status</label>
            <select
              id="assign-status"
              value={statusFilter}
              onChange={(event) => {
                setStatusFilter(event.target.value);
                setPage(1);
              }}
            >
              <option value="all">All</option>
              <option value="active">Active</option>
              <option value="ended">Ended</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="assign-search">Search students</label>
            <input
              id="assign-search"
              value={search}
              placeholder="Name or admission number"
              onChange={(event) => {
                setSearch(event.target.value);
                setPage(1);
              }}
            />
          </div>
        </div>
      </section>

      <section className="panel" aria-label="Assignments">
        <div className="section-head" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <h2 className="panel-title" style={{ margin: 0 }}>
            Assignments ({students.total})
          </h2>
          <div className="actions-row">
            <button
              type="button"
              className="table-action"
              disabled={students.page <= 1}
              onClick={() => setPage((value) => Math.max(1, value - 1))}
            >
              ← Previous
            </button>
            <span className="cell-sub">
              Page {students.page} of {students.totalPages}
            </span>
            <button
              type="button"
              className="table-action"
              disabled={students.page >= students.totalPages}
              onClick={() => setPage((value) => value + 1)}
            >
              Next →
            </button>
          </div>
        </div>
        {students.items.length === 0 ? (
          <div className="empty-state">
            <h2>No assignments</h2>
            <p>
              {search || routeFilter || statusFilter !== "active"
                ? "Nothing matches these filters."
                : "Assign students to a route to build its roster."}
            </p>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <caption className="sr-only">Student transport assignments</caption>
              <thead>
                <tr>
                  <th scope="col">Student</th>
                  <th scope="col">Route</th>
                  <th scope="col">Stop</th>
                  <th scope="col">Direction</th>
                  <th scope="col">Status</th>
                  <th scope="col">Effective</th>
                  {can("transport.manage") ? <th scope="col"> </th> : null}
                </tr>
              </thead>
              <tbody>
                {students.items.map((row) => (
                  <tr key={row.id}>
                    <td>
                      <div className="cell-name">{row.studentName}</div>
                      <div className="cell-sub">{row.admissionNumber}</div>
                    </td>
                    <td>{row.routeName}</td>
                    <td>{row.stopName}</td>
                    <td>{row.direction}</td>
                    <td>
                      <span
                        className={`status-pill ${row.status === "active" ? "active" : "archived"}`}
                      >
                        {row.status}
                      </span>
                    </td>
                    <td>
                      {formatDay(row.effectiveFrom)}
                      {row.effectiveTo ? ` – ${formatDay(row.effectiveTo)}` : ""}
                    </td>
                    {can("transport.manage") ? (
                      <td>
                        {row.status === "active" ? (
                          <EndAssignment
                            organizationId={organizationId}
                            schoolId={schoolId}
                            assignmentId={row.id}
                            studentName={row.studentName}
                          />
                        ) : null}
                      </td>
                    ) : null}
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

function EndAssignment({
  organizationId,
  schoolId,
  assignmentId,
  studentName,
}: {
  organizationId: Id<"organizations">;
  schoolId: Id<"schools">;
  assignmentId: Id<"transportStudentAssignments">;
  studentName: string;
}) {
  const end = useMutation(api.transport.endTransportStudentAssignment);
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();

  if (!open) {
    return (
      <button type="button" className="table-action" onClick={() => setOpen(true)}>
        End
      </button>
    );
  }

  return (
    <span className="confirm-inline">
      <input
        aria-label="Reason for ending assignment"
        value={reason}
        maxLength={300}
        placeholder="Reason (optional)"
        onChange={(event) => setReason(event.target.value)}
        style={{ maxWidth: "12rem" }}
      />
      <button
        type="button"
        className="table-action"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setError(undefined);
          try {
            await end({
              organizationId,
              schoolId,
              assignmentId,
              ...(reason.trim() ? { reason: reason.trim() } : {}),
            });
            toast.success(`${studentName}'s assignment ended.`);
            setOpen(false);
          } catch (caught) {
            setError(errorText(caught, "The assignment could not be ended."));
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy ? "Saving…" : "Confirm"}
      </button>
      <button type="button" className="table-action" onClick={() => setOpen(false)}>
        Cancel
      </button>
      {error ? <span className="field-error">{error}</span> : null}
    </span>
  );
}

function AssignForm({
  organizationId,
  schoolId,
  routes,
  onDone,
}: {
  organizationId: Id<"organizations">;
  schoolId: Id<"schools">;
  routes: { id: Id<"transportRoutes">; name: string }[];
  onDone: () => void;
}) {
  const assign = useMutation(api.transport.assignTransportStudent);
  const [studentSearch, setStudentSearch] = useState("");
  const [studentId, setStudentId] = useState("");
  const [routeId, setRouteId] = useState("");
  const [stopId, setStopId] = useState("");
  const [direction, setDirection] = useState("both");
  const [effectiveFrom, setEffectiveFrom] = useState(
    new Date().toISOString().slice(0, 10),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const picker = useQuery(
    api.transport.transportStudentPicker,
    organizationId && schoolId && studentSearch.trim()
      ? { organizationId, schoolId, search: studentSearch.trim() }
      : "skip",
  );
  const routeDetail = useQuery(
    api.transport.transportRouteDetail,
    organizationId && schoolId && routeId
      ? {
          organizationId,
          schoolId,
          routeId: routeId as Id<"transportRoutes">,
        }
      : "skip",
  );

  const selectedStudent = (picker?.students ?? []).find(
    (row) => row.studentId === studentId,
  );

  return (
    <section className="panel" aria-label="Assign student" style={{ marginBottom: "1.5rem" }}>
      <h2 className="panel-title">Assign a student</h2>
      <div className="form-grid">
        <div className="field">
          <label htmlFor="pick-student">Find student</label>
          <input
            id="pick-student"
            value={studentSearch}
            placeholder="Search by name or admission number"
            onChange={(event) => {
              setStudentSearch(event.target.value);
              setStudentId("");
            }}
          />
          {studentSearch.trim() && picker ? (
            picker.students.length === 0 ? (
              <p className="cell-sub">No active student matches that search.</p>
            ) : (
              <select
                aria-label="Matching students"
                value={studentId}
                onChange={(event) => setStudentId(event.target.value)}
              >
                <option value="">Choose a student…</option>
                {picker.students.map((row) => (
                  <option key={row.studentId} value={row.studentId}>
                    {row.name} · {row.admissionNumber}
                  </option>
                ))}
              </select>
            )
          ) : null}
          <FieldError message={fieldErrors.studentId} />
        </div>
        <div className="field">
          <label htmlFor="pick-route">Route</label>
          <select
            id="pick-route"
            value={routeId}
            onChange={(event) => {
              setRouteId(event.target.value);
              setStopId("");
            }}
          >
            <option value="">Choose an active route…</option>
            {routes.map((route) => (
              <option key={route.id} value={route.id}>
                {route.name}
              </option>
            ))}
          </select>
          <FieldError message={fieldErrors.routeId} />
        </div>
        <div className="field">
          <label htmlFor="pick-stop">Stop</label>
          <select
            id="pick-stop"
            value={stopId}
            disabled={!routeId}
            onChange={(event) => setStopId(event.target.value)}
          >
            <option value="">
              {routeId ? "Choose a stop…" : "Choose a route first"}
            </option>
            {(routeDetail?.stops ?? []).map((stop) => (
              <option key={stop.id} value={stop.id}>
                {stop.sequence}. {stop.name}
              </option>
            ))}
          </select>
          <FieldError message={fieldErrors.stopId} />
        </div>
        <div className="field">
          <label htmlFor="pick-direction">Direction</label>
          <select
            id="pick-direction"
            value={direction}
            onChange={(event) => setDirection(event.target.value)}
          >
            {DIRECTIONS.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="pick-effective">Effective from</label>
          <input
            id="pick-effective"
            type="date"
            value={effectiveFrom}
            max={new Date().toISOString().slice(0, 10)}
            onChange={(event) => setEffectiveFrom(event.target.value)}
          />
        </div>
      </div>
      {selectedStudent ? (
        <p className="cell-sub">
          Assigning {selectedStudent.name} ({selectedStudent.admissionNumber}).
        </p>
      ) : null}
      {error ? <p className="field-error" role="alert">{error}</p> : null}
      <div className="actions-row">
        <button
          type="button"
          className="btn btn--primary btn--sm"
          disabled={busy || !studentId || !routeId || !stopId}
          onClick={async () => {
            setBusy(true);
            setError(undefined);
            setFieldErrors({});
            try {
              await assign({
                organizationId,
                schoolId,
                studentId: studentId as Id<"students">,
                routeId: routeId as Id<"transportRoutes">,
                stopId: stopId as Id<"transportStops">,
                direction,
                ...(effectiveFrom
                  ? { effectiveFrom: Date.parse(`${effectiveFrom}T00:00:00Z`) }
                  : {}),
              });
              onDone();
            } catch (caught) {
              const fields = (caught as { data?: { fields?: Record<string, string> } })
                .data?.fields;
              if (fields) setFieldErrors(fields);
              setError(errorText(caught, "The student was not assigned."));
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? "Assigning…" : "Assign student"}
        </button>
      </div>
    </section>
  );
}
