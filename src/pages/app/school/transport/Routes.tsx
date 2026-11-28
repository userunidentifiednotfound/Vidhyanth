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
  formatDay,
  PageLoading,
  PermissionNotice,
  useSchoolContext,
} from "../shared";

function statusClass(status: string): string {
  switch (status) {
    case "active":
      return "active";
    case "archived":
    case "retired":
    case "ended":
      return "archived";
    case "maintenance":
      return "open";
    default:
      return status;
  }
}

function minutesToTime(value: number | null | undefined): string {
  if (value === null || value === undefined) return "—";
  const hours = Math.floor(value / 60);
  const minutes = value % 60;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

function timeToMinutes(value: string): number | undefined {
  if (!value) return undefined;
  const [hours, minutes] = value.split(":").map(Number);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes)) return undefined;
  return hours * 60 + minutes;
}

export default function TransportRoutes() {
  const { organizationId, schoolId, can, href } = useSchoolContext();
  const [searchParams, setSearchParams] = useSearchParams();
  const routeId = searchParams.get("route") ?? "";

  const [showCreate, setShowCreate] = useState(false);

  const routes = useQuery(
    api.transport.transportRoutes,
    organizationId && schoolId ? { organizationId, schoolId } : "skip",
  );

  if (!can("transport.read")) {
    return (
      <>
        <header className="page-head">
          <div>
            <p className="page-eyebrow">Transport</p>
            <h1 className="page-title">Routes &amp; stops.</h1>
          </div>
        </header>
        <PermissionNotice action="view transport routes" />
      </>
    );
  }

  if (routes === undefined || !organizationId || !schoolId) {
    return <PageLoading label="Loading routes…" />;
  }

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">Transport</p>
          <h1 className="page-title">Routes &amp; stops.</h1>
          <p className="page-lead">
            Ordered stops, capacity, vehicles and the student roster for each
            route. Capacity and conflicts are enforced on the server.
          </p>
        </div>
        {can("transport.manage") ? (
          <div className="actions-row">
            <button
              type="button"
              className="btn btn--primary btn--sm"
              onClick={() => setShowCreate((value) => !value)}
            >
              {showCreate ? "Cancel" : "New route"}
            </button>
          </div>
        ) : null}
      </header>

      {showCreate ? (
        <RouteForm
          organizationId={organizationId}
          schoolId={schoolId}
          onDone={() => {
            setShowCreate(false);
            toast.success("Route created.");
          }}
        />
      ) : null}

      <section className="panel" aria-label="Routes">
        <h2 className="panel-title">All routes</h2>
        {routes.items.length === 0 ? (
          <div className="empty-state">
            <h2>No routes yet</h2>
            <p>Create a route, add ordered stops, then assign a vehicle and students.</p>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <caption className="sr-only">Transport routes</caption>
              <thead>
                <tr>
                  <th scope="col">Route</th>
                  <th scope="col">Status</th>
                  <th scope="col">Stops</th>
                  <th scope="col">Students</th>
                  <th scope="col">Capacity</th>
                  <th scope="col">Vehicle</th>
                  <th scope="col"> </th>
                </tr>
              </thead>
              <tbody>
                {routes.items.map((route) => (
                  <tr key={route.id}>
                    <td>
                      <div className="cell-name">{route.name}</div>
                      <div className="cell-sub">
                        {route.code ? `Code ${route.code}` : "No code"}
                      </div>
                    </td>
                    <td>
                      <span className={`status-pill ${statusClass(route.status)}`}>
                        {route.status}
                      </span>
                    </td>
                    <td>{route.stopCount}</td>
                    <td>{route.assignedStudents}</td>
                    <td>{route.capacity ?? "—"}</td>
                    <td>{route.vehicleLabel ?? "—"}</td>
                    <td>
                      <button
                        type="button"
                        className="table-action"
                        onClick={() => {
                          const next = new URLSearchParams(searchParams);
                          next.set("route", route.id);
                          setSearchParams(next);
                        }}
                      >
                        Open
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {routeId ? (
        <RouteDetail
          key={routeId}
          organizationId={organizationId}
          schoolId={schoolId}
          routeId={routeId as Id<"transportRoutes">}
          canManage={can("transport.manage")}
          canReadStaff={can("membership.read")}
          onBack={() => {
            const next = new URLSearchParams(searchParams);
            next.delete("route");
            setSearchParams(next);
          }}
        />
      ) : null}

      {!can("transport.manage") ? (
        <p className="cell-sub" style={{ marginTop: "1rem" }}>
          Read-only access — route changes require transport management
          permission.
        </p>
      ) : null}
      <p className="cell-sub" style={{ marginTop: "0.5rem" }}>
        <a href={href("/app/school/transport/assignments")}>
          Manage student assignments →
        </a>
      </p>
    </>
  );
}

function RouteForm({
  organizationId,
  schoolId,
  initial,
  onDone,
}: {
  organizationId: Id<"organizations">;
  schoolId: Id<"schools">;
  initial?: {
    id: Id<"transportRoutes">;
    name: string;
    code: string | null;
    description: string | null;
    capacity: number | null;
  };
  onDone: () => void;
}) {
  const create = useMutation(api.transport.createTransportRoute);
  const update = useMutation(api.transport.updateTransportRoute);

  const [name, setName] = useState(initial?.name ?? "");
  const [code, setCode] = useState(initial?.code ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [capacity, setCapacity] = useState(
    initial?.capacity !== null && initial?.capacity !== undefined
      ? String(initial.capacity)
      : "",
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  async function handleSubmit() {
    setBusy(true);
    setError(undefined);
    setFieldErrors({});
    try {
      const payload = {
        organizationId,
        schoolId,
        name: name.trim(),
        code: code.trim() || undefined,
        description: description.trim() || undefined,
        capacity: capacity.trim() ? Number(capacity) : null,
      };
      if (initial) {
        await update({ ...payload, routeId: initial.id });
        toast.success("Route updated.");
      } else {
        await create(payload);
        toast.success("Route created.");
      }
      onDone();
    } catch (caught) {
      const fields = (caught as { data?: { fields?: Record<string, string> } })
        .data?.fields;
      if (fields) setFieldErrors(fields);
      setError(errorText(caught, "The route was not saved."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel" aria-label="Route form" style={{ marginBottom: "1.5rem" }}>
      <h2 className="panel-title">{initial ? "Edit route" : "New route"}</h2>
      <div className="form-grid">
        <div className="field">
          <label htmlFor="route-name">Route name</label>
          <input
            id="route-name"
            value={name}
            maxLength={120}
            placeholder="North Loop"
            onChange={(event) => setName(event.target.value)}
            aria-invalid={Boolean(fieldErrors.name)}
          />
          <FieldError message={fieldErrors.name} />
        </div>
        <div className="field">
          <label htmlFor="route-code">Code (optional)</label>
          <input
            id="route-code"
            value={code}
            maxLength={24}
            placeholder="R-01"
            onChange={(event) => setCode(event.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="route-capacity">Capacity (optional)</label>
          <input
            id="route-capacity"
            type="number"
            min={1}
            max={1000}
            value={capacity}
            placeholder="Leave blank to use the vehicle's seats"
            onChange={(event) => setCapacity(event.target.value)}
            aria-invalid={Boolean(fieldErrors.capacity)}
          />
          <FieldError message={fieldErrors.capacity} />
        </div>
        <div className="field">
          <label htmlFor="route-description">Description (optional)</label>
          <input
            id="route-description"
            value={description}
            maxLength={500}
            onChange={(event) => setDescription(event.target.value)}
          />
        </div>
      </div>
      {error ? <p className="field-error" role="alert">{error}</p> : null}
      <div className="actions-row">
        <button
          type="button"
          className="btn btn--primary btn--sm"
          disabled={busy || !name.trim()}
          onClick={handleSubmit}
        >
          {busy ? "Saving…" : initial ? "Save changes" : "Create route"}
        </button>
      </div>
    </section>
  );
}

function RouteDetail({
  organizationId,
  schoolId,
  routeId,
  canManage,
  canReadStaff,
  onBack,
}: {
  organizationId: Id<"organizations">;
  schoolId: Id<"schools">;
  routeId: Id<"transportRoutes">;
  canManage: boolean;
  canReadStaff: boolean;
  onBack: () => void;
}) {
  const detail = useQuery(api.transport.transportRouteDetail, {
    organizationId,
    schoolId,
    routeId,
  });
  const vehicles = useQuery(api.transport.transportVehicles, {
    organizationId,
    schoolId,
    status: "active",
  });
  const staff = useQuery(
    api.school.staff,
    canReadStaff ? { organizationId, schoolId, status: "active" } : "skip",
  );

  const setStatus = useMutation(api.transport.setTransportRouteStatus);
  const createStop = useMutation(api.transport.createTransportStop);
  const updateStop = useMutation(api.transport.updateTransportStop);
  const deleteStop = useMutation(api.transport.deleteTransportStop);
  const assignVehicle = useMutation(api.transport.assignTransportVehicle);
  const removeVehicle = useMutation(api.transport.removeTransportRouteVehicle);

  const [editing, setEditing] = useState<null | {
    id?: Id<"transportStops">;
    name: string;
    sequence: string;
    pickup: string;
    drop: string;
    address: string;
    latitude: string;
    longitude: string;
  }>(null);
  const [vehicleForm, setVehicleForm] = useState(false);
  const [vehicleId, setVehicleId] = useState("");
  const [driverId, setDriverId] = useState("");
  const [attendantId, setAttendantId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  if (detail === undefined) return <PageLoading label="Loading route…" />;

  const route = detail.route;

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
      <section className="panel" aria-label="Route detail" style={{ marginTop: "1.5rem" }}>
        <div className="section-head" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <h2 className="panel-title" style={{ margin: 0 }}>
            {route.name}
            {route.code ? ` · ${route.code}` : ""}
          </h2>
          <div className="actions-row">
            <button type="button" className="table-action" onClick={onBack}>
              Close
            </button>
            {canManage ? (
              route.status === "active" ? (
                <ConfirmButton
                  label="Archive route"
                  confirmLabel="Yes, archive"
                  description="The route must have no active students or vehicle first."
                  busy={busy}
                  onConfirm={() =>
                    void run(
                      () =>
                        setStatus({
                          organizationId,
                          schoolId,
                          routeId,
                          status: "archived",
                        }),
                      "Route archived.",
                      "The route could not be archived.",
                    )
                  }
                />
              ) : (
                <button
                  type="button"
                  className="table-action"
                  disabled={busy}
                  onClick={() =>
                    run(
                      () =>
                        setStatus({
                          organizationId,
                          schoolId,
                          routeId,
                          status: "active",
                        }),
                      "Route reactivated.",
                      "The route could not be reactivated.",
                    )
                  }
                >
                  Reactivate
                </button>
              )
            ) : null}
          </div>
        </div>
        <p className="cell-sub">
          <span className={`status-pill ${statusClass(route.status)}`}>{route.status}</span>{" "}
          · Capacity {route.capacity ?? "not configured"}
          {route.capacitySource === "vehicle" ? " (from assigned vehicle)" : ""}
          {route.capacitySource === "route" ? " (route setting)" : ""} ·{" "}
          {detail.assignedCount} student{detail.assignedCount === 1 ? "" : "s"} assigned
        </p>
        {route.description ? <p className="cell-sub">{route.description}</p> : null}
        <p className="cell-sub">Created {formatDay(route.createdAt)}</p>
        {error ? <p className="field-error" role="alert">{error}</p> : null}
      </section>

      <section className="panel" aria-label="Stops" style={{ marginTop: "1.5rem" }}>
        <div className="section-head" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <h2 className="panel-title" style={{ margin: 0 }}>Stops</h2>
          {canManage && route.status === "active" && !editing ? (
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              onClick={() =>
                setEditing({
                  name: "",
                  sequence: String(detail.stops.length + 1),
                  pickup: "",
                  drop: "",
                  address: "",
                  latitude: "",
                  longitude: "",
                })
              }
            >
              Add stop
            </button>
          ) : null}
        </div>
        {detail.stops.length === 0 && !editing ? (
          <p className="cell-sub">No stops yet. Add them in pickup order.</p>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <caption className="sr-only">Route stops</caption>
              <thead>
                <tr>
                  <th scope="col">#</th>
                  <th scope="col">Stop</th>
                  <th scope="col">Pickup</th>
                  <th scope="col">Drop</th>
                  <th scope="col">Address</th>
                  <th scope="col">Coordinates</th>
                  {canManage ? <th scope="col"> </th> : null}
                </tr>
              </thead>
              <tbody>
                {detail.stops.map((stop) =>
                  editing?.id === stop.id ? (
                    <tr key={stop.id}>
                      <td colSpan={6}>
                        <StopEditor
                          initial={editing}
                          busy={busy}
                          fieldErrors={fieldErrors}
                          onCancel={() => setEditing(null)}
                          onSave={async (payload) => {
                            const ok = await run(
                              () =>
                                updateStop({
                                  organizationId,
                                  schoolId,
                                  stopId: stop.id,
                                  ...payload,
                                }),
                              "Stop updated.",
                              "The stop was not saved.",
                            );
                            if (ok) setEditing(null);
                          }}
                        />
                      </td>
                    </tr>
                  ) : (
                    <tr key={stop.id}>
                      <td>{stop.sequence}</td>
                      <td>
                        <div className="cell-name">{stop.name}</div>
                      </td>
                      <td>{minutesToTime(stop.pickupTimeMinutes)}</td>
                      <td>{minutesToTime(stop.dropTimeMinutes)}</td>
                      <td>{stop.address ?? "—"}</td>
                      <td>
                        {stop.latitude !== null && stop.longitude !== null
                          ? `${stop.latitude.toFixed(5)}, ${stop.longitude.toFixed(5)}`
                          : "—"}
                      </td>
                      {canManage ? (
                        <td>
                          <div className="actions-row" style={{ gap: "0.5rem" }}>
                            <button
                              type="button"
                              className="table-action"
                              onClick={() =>
                                setEditing({
                                  id: stop.id,
                                  name: stop.name,
                                  sequence: String(stop.sequence),
                                  pickup:
                                    stop.pickupTimeMinutes !== null
                                      ? minutesToTime(stop.pickupTimeMinutes)
                                      : "",
                                  drop:
                                    stop.dropTimeMinutes !== null
                                      ? minutesToTime(stop.dropTimeMinutes)
                                      : "",
                                  address: stop.address ?? "",
                                  latitude:
                                    stop.latitude !== null
                                      ? String(stop.latitude)
                                      : "",
                                  longitude:
                                    stop.longitude !== null
                                      ? String(stop.longitude)
                                      : "",
                                })
                              }
                            >
                              Edit
                            </button>
                            <ConfirmButton
                              label="Delete"
                              confirmLabel="Confirm"
                              description="Students assigned to this stop must be moved first."
                              busy={busy}
                              onConfirm={() =>
                                void run(
                                  () =>
                                    deleteStop({
                                      organizationId,
                                      schoolId,
                                      stopId: stop.id,
                                    }),
                                  "Stop removed.",
                                  "The stop could not be removed.",
                                )
                              }
                            />
                          </div>
                        </td>
                      ) : null}
                    </tr>
                  ),
                )}
                {editing && !editing.id ? (
                  <tr>
                    <td colSpan={5}>
                      <StopEditor
                        initial={editing}
                        busy={busy}
                        fieldErrors={fieldErrors}
                        onCancel={() => setEditing(null)}
                        onSave={async (payload) => {
                          const ok = await run(
                            () =>
                              createStop({
                                organizationId,
                                schoolId,
                                routeId,
                                ...payload,
                              }),
                            "Stop added.",
                            "The stop was not added.",
                          );
                          if (ok) setEditing(null);
                        }}
                      />
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="panel" aria-label="Vehicle and personnel" style={{ marginTop: "1.5rem" }}>
        <div className="section-head" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <h2 className="panel-title" style={{ margin: 0 }}>Vehicle &amp; personnel</h2>
          {canManage && detail.routeVehicles.every((row) => row.status !== "active") ? (
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              onClick={() => setVehicleForm((value) => !value)}
            >
              {vehicleForm ? "Cancel" : "Assign vehicle"}
            </button>
          ) : null}
        </div>
        {detail.routeVehicles.length === 0 && !vehicleForm ? (
          <p className="cell-sub">No vehicle assigned to this route yet.</p>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <caption className="sr-only">Assigned vehicles</caption>
              <thead>
                <tr>
                  <th scope="col">Vehicle</th>
                  <th scope="col">Driver</th>
                  <th scope="col">Attendant</th>
                  <th scope="col">Status</th>
                  {canManage ? <th scope="col"> </th> : null}
                </tr>
              </thead>
              <tbody>
                {detail.routeVehicles.map((row) => (
                  <tr key={row.id}>
                    <td>
                      <code>{row.registrationNumber}</code>
                      {row.vehicleLabel ? (
                        <div className="cell-sub">{row.vehicleLabel}</div>
                      ) : null}
                    </td>
                    <td>{row.driverName ?? "—"}</td>
                    <td>{row.attendantName ?? "—"}</td>
                    <td>
                      <span className={`status-pill ${statusClass(row.status)}`}>
                        {row.status}
                      </span>
                    </td>
                    {canManage ? (
                      <td>
                        {row.status === "active" ? (
                          <ConfirmButton
                            label="Remove"
                            confirmLabel="Yes, remove"
                            description="The route will have no vehicle until another is assigned."
                            busy={busy}
                            onConfirm={() =>
                              void run(
                                () =>
                                  removeVehicle({
                                    organizationId,
                                    schoolId,
                                    assignmentId: row.id,
                                  }),
                                "Vehicle removed from route.",
                                "The vehicle could not be removed.",
                              )
                            }
                          />
                        ) : null}
                      </td>
                    ) : null}
                  </tr>
                ))}
                {vehicleForm ? (
                  <tr>
                    <td colSpan={5}>
                      <div className="form-grid">
                        <div className="field">
                          <label htmlFor="vehicle-pick">Vehicle</label>
                          <select
                            id="vehicle-pick"
                            value={vehicleId}
                            onChange={(event) => setVehicleId(event.target.value)}
                          >
                            <option value="">Choose an active vehicle…</option>
                            {(vehicles?.items ?? []).map((vehicle) => (
                              <option key={vehicle.id} value={vehicle.id}>
                                {vehicle.registrationNumber}
                                {vehicle.label ? ` · ${vehicle.label}` : ""} ·{" "}
                                {vehicle.capacity} seats
                                {vehicle.assignedRouteName
                                  ? ` (on ${vehicle.assignedRouteName})`
                                  : ""}
                              </option>
                            ))}
                          </select>
                          <FieldError message={fieldErrors.vehicleId} />
                        </div>
                        {canReadStaff ? (
                          <>
                            <div className="field">
                              <label htmlFor="driver-pick">Driver (optional)</label>
                              <select
                                id="driver-pick"
                                value={driverId}
                                onChange={(event) => setDriverId(event.target.value)}
                              >
                                <option value="">No driver</option>
                                {(staff?.members ?? []).map((member) => (
                                  <option key={member.membershipId} value={member.membershipId}>
                                    {member.name}
                                  </option>
                                ))}
                              </select>
                            </div>
                            <div className="field">
                              <label htmlFor="attendant-pick">Attendant (optional)</label>
                              <select
                                id="attendant-pick"
                                value={attendantId}
                                onChange={(event) => setAttendantId(event.target.value)}
                              >
                                <option value="">No attendant</option>
                                {(staff?.members ?? []).map((member) => (
                                  <option key={member.membershipId} value={member.membershipId}>
                                    {member.name}
                                  </option>
                                ))}
                              </select>
                              <FieldError message={fieldErrors.attendantMembershipId} />
                            </div>
                          </>
                        ) : null}
                      </div>
                      <div className="actions-row">
                        <button
                          type="button"
                          className="btn btn--primary btn--sm"
                          disabled={busy || !vehicleId}
                          onClick={async () => {
                            const ok = await run(
                              () =>
                                assignVehicle({
                                  organizationId,
                                  schoolId,
                                  routeId,
                                  vehicleId: vehicleId as Id<"transportVehicles">,
                                  ...(driverId
                                    ? {
                                        driverMembershipId:
                                          driverId as Id<"memberships">,
                                      }
                                    : {}),
                                  ...(attendantId
                                    ? {
                                        attendantMembershipId:
                                          attendantId as Id<"memberships">,
                                      }
                                    : {}),
                                }),
                              "Vehicle assigned.",
                              "The vehicle could not be assigned.",
                            );
                            if (ok) {
                              setVehicleForm(false);
                              setVehicleId("");
                              setDriverId("");
                              setAttendantId("");
                            }
                          }}
                        >
                          {busy ? "Assigning…" : "Assign"}
                        </button>
                      </div>
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        )}
        {!canReadStaff ? (
          <p className="cell-sub">
            Driver and attendant selection needs staff directory access; the
            vehicle can be assigned without personnel.
          </p>
        ) : null}
      </section>

      <section className="panel" aria-label="Roster" style={{ marginTop: "1.5rem" }}>
        <h2 className="panel-title">Student roster</h2>
        {detail.roster.length === 0 ? (
          <p className="cell-sub">No students assigned to this route yet.</p>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <caption className="sr-only">Route roster</caption>
              <thead>
                <tr>
                  <th scope="col">Student</th>
                  <th scope="col">Admission no.</th>
                  <th scope="col">Stop</th>
                  <th scope="col">Direction</th>
                  <th scope="col">Effective from</th>
                </tr>
              </thead>
              <tbody>
                {detail.roster.map((row) => (
                  <tr key={row.assignmentId}>
                    <td>
                      <div className="cell-name">{row.studentName}</div>
                    </td>
                    <td>{row.admissionNumber}</td>
                    <td>{row.stopName}</td>
                    <td>{row.direction}</td>
                    <td>{formatDay(row.effectiveFrom)}</td>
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

function StopEditor({
  initial,
  busy,
  fieldErrors,
  onSave,
  onCancel,
}: {
  initial: {
    id?: Id<"transportStops">;
    name: string;
    sequence: string;
    pickup: string;
    drop: string;
    address: string;
    latitude: string;
    longitude: string;
  };
  busy: boolean;
  fieldErrors: Record<string, string>;
  onSave: (payload: {
    name: string;
    sequence: number;
    pickupTimeMinutes?: number;
    dropTimeMinutes?: number;
    address?: string;
    latitude?: number;
    longitude?: number;
  }) => Promise<void>;
  onCancel: () => void;
}) {
  const [name, setName] = useState(initial.name);
  const [sequence, setSequence] = useState(initial.sequence);
  const [pickup, setPickup] = useState(initial.pickup);
  const [drop, setDrop] = useState(initial.drop);
  const [address, setAddress] = useState(initial.address);
  const [latitude, setLatitude] = useState(initial.latitude);
  const [longitude, setLongitude] = useState(initial.longitude);

  return (
    <div className="form-grid">
      <div className="field">
        <label htmlFor={`stop-name-${initial.id ?? "new"}`}>Stop name</label>
        <input
          id={`stop-name-${initial.id ?? "new"}`}
          value={name}
          maxLength={120}
          onChange={(event) => setName(event.target.value)}
        />
      </div>
      <div className="field">
        <label htmlFor={`stop-seq-${initial.id ?? "new"}`}>Position</label>
        <input
          id={`stop-seq-${initial.id ?? "new"}`}
          type="number"
          min={1}
          max={999}
          value={sequence}
          onChange={(event) => setSequence(event.target.value)}
        />
        <FieldError message={fieldErrors.sequence} />
      </div>
      <div className="field">
        <label htmlFor={`stop-pickup-${initial.id ?? "new"}`}>Pickup time</label>
        <input
          id={`stop-pickup-${initial.id ?? "new"}`}
          type="time"
          value={pickup}
          onChange={(event) => setPickup(event.target.value)}
        />
        <FieldError message={fieldErrors.pickupTimeMinutes} />
      </div>
      <div className="field">
        <label htmlFor={`stop-drop-${initial.id ?? "new"}`}>Drop time</label>
        <input
          id={`stop-drop-${initial.id ?? "new"}`}
          type="time"
          value={drop}
          onChange={(event) => setDrop(event.target.value)}
        />
        <FieldError message={fieldErrors.dropTimeMinutes} />
      </div>
      <div className="field">
        <label htmlFor={`stop-address-${initial.id ?? "new"}`}>Address</label>
        <input
          id={`stop-address-${initial.id ?? "new"}`}
          value={address}
          maxLength={300}
          onChange={(event) => setAddress(event.target.value)}
        />
      </div>
      <div className="field">
        <label htmlFor={`stop-lat-${initial.id ?? "new"}`}>Latitude</label>
        <input
          id={`stop-lat-${initial.id ?? "new"}`}
          type="number"
          step="0.00001"
          min={-90}
          max={90}
          value={latitude}
          placeholder="12.9716"
          onChange={(event) => setLatitude(event.target.value)}
        />
        <FieldError message={fieldErrors.latitude} />
      </div>
      <div className="field">
        <label htmlFor={`stop-lng-${initial.id ?? "new"}`}>Longitude</label>
        <input
          id={`stop-lng-${initial.id ?? "new"}`}
          type="number"
          step="0.00001"
          min={-180}
          max={180}
          value={longitude}
          placeholder="77.5946"
          onChange={(event) => setLongitude(event.target.value)}
        />
        <FieldError message={fieldErrors.longitude} />
      </div>
      <div className="actions-row" style={{ alignSelf: "end" }}>
        <button
          type="button"
          className="btn btn--primary btn--sm"
          disabled={busy || !name.trim()}
          onClick={() =>
            void onSave({
              name: name.trim(),
              sequence: Number(sequence),
              ...(timeToMinutes(pickup) !== undefined
                ? { pickupTimeMinutes: timeToMinutes(pickup) }
                : {}),
              ...(timeToMinutes(drop) !== undefined
                ? { dropTimeMinutes: timeToMinutes(drop) }
                : {}),
              ...(address.trim() ? { address: address.trim() } : {}),
              ...(latitude.trim() ? { latitude: Number(latitude) } : {}),
              ...(longitude.trim() ? { longitude: Number(longitude) } : {}),
            })
          }
        >
          {busy ? "Saving…" : initial.id ? "Save stop" : "Add stop"}
        </button>
        <button type="button" className="table-action" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}
