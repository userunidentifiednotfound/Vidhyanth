import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { useSearchParams } from "react-router";
import { toast } from "sonner";
import { formatMinor } from "../finance/finance-shared";
import {
  ConfirmButton,
  errorText,
  FieldError,
  formatDay,
  fromDateInput,
  PageLoading,
  PermissionNotice,
  toDateInput,
  useSchoolContext,
} from "../shared";

const VEHICLE_TYPES = ["bus", "van", "car", "other"] as const;
const VEHICLE_STATUSES = ["active", "maintenance", "retired"] as const;

function statusClass(status: string): string {
  switch (status) {
    case "active":
      return "active";
    case "maintenance":
      return "open";
    case "retired":
      return "archived";
    default:
      return status;
  }
}

export default function TransportVehicles() {
  const { organizationId, schoolId, can } = useSchoolContext();
  const [searchParams, setSearchParams] = useSearchParams();
  const vehicleId = searchParams.get("vehicle") ?? "";

  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("all");
  const [showCreate, setShowCreate] = useState(false);

  const vehicles = useQuery(
    api.transport.transportVehicles,
    organizationId && schoolId
      ? {
          organizationId,
          schoolId,
          ...(search.trim() ? { search: search.trim() } : {}),
          ...(status !== "all" ? { status } : {}),
        }
      : "skip",
  );

  if (!can("transport.read")) {
    return (
      <>
        <header className="page-head">
          <div>
            <p className="page-eyebrow">Transport</p>
            <h1 className="page-title">Vehicles.</h1>
          </div>
        </header>
        <PermissionNotice action="view transport vehicles" />
      </>
    );
  }

  if (vehicles === undefined || !organizationId || !schoolId) {
    return <PageLoading label="Loading vehicles…" />;
  }

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">Transport</p>
          <h1 className="page-title">Vehicles.</h1>
          <p className="page-lead">
            Fleet registration, capacity, document expiry and maintenance
            history. Vehicle and personnel conflicts are rejected server-side.
          </p>
        </div>
        {can("transport.manage") ? (
          <div className="actions-row">
            <button
              type="button"
              className="btn btn--primary btn--sm"
              onClick={() => setShowCreate((value) => !value)}
            >
              {showCreate ? "Cancel" : "Register vehicle"}
            </button>
          </div>
        ) : null}
      </header>

      {showCreate ? (
        <VehicleForm
          organizationId={organizationId}
          schoolId={schoolId}
          onDone={() => {
            setShowCreate(false);
            toast.success("Vehicle registered.");
          }}
        />
      ) : null}

      <section className="panel" aria-label="Filters" style={{ marginBottom: "1.5rem" }}>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="vehicle-search">Search</label>
            <input
              id="vehicle-search"
              value={search}
              placeholder="Registration number or label"
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="vehicle-status">Status</label>
            <select
              id="vehicle-status"
              value={status}
              onChange={(event) => setStatus(event.target.value)}
            >
              <option value="all">All statuses</option>
              {VEHICLE_STATUSES.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          </div>
        </div>
      </section>

      <section className="panel" aria-label="Vehicles">
        <h2 className="panel-title">Fleet</h2>
        {vehicles.items.length === 0 ? (
          <div className="empty-state">
            <h2>No vehicles found</h2>
            <p>
              {search || status !== "all"
                ? "No vehicle matches these filters."
                : "Register a vehicle to assign it to a route."}
            </p>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <caption className="sr-only">Vehicles</caption>
              <thead>
                <tr>
                  <th scope="col">Registration</th>
                  <th scope="col">Type</th>
                  <th scope="col">Seats</th>
                  <th scope="col">Status</th>
                  <th scope="col">Route</th>
                  <th scope="col">Documents</th>
                  <th scope="col">Next service</th>
                  <th scope="col"> </th>
                </tr>
              </thead>
              <tbody>
                {vehicles.items.map((vehicle) => (
                  <tr key={vehicle.id}>
                    <td>
                      <code>{vehicle.registrationNumber}</code>
                      {vehicle.label ? (
                        <div className="cell-sub">{vehicle.label}</div>
                      ) : null}
                    </td>
                    <td>{vehicle.vehicleType}</td>
                    <td>{vehicle.capacity}</td>
                    <td>
                      <span className={`status-pill ${statusClass(vehicle.status)}`}>
                        {vehicle.status}
                      </span>
                    </td>
                    <td>{vehicle.assignedRouteName ?? "—"}</td>
                    <td>
                      {vehicle.documentsExpired ? (
                        <span className="status-pill failure">expired</span>
                      ) : (
                        <span className="status-pill active">valid</span>
                      )}
                    </td>
                    <td>{formatDay(vehicle.nextServiceDueAt)}</td>
                    <td>
                      <button
                        type="button"
                        className="table-action"
                        onClick={() => {
                          const next = new URLSearchParams(searchParams);
                          next.set("vehicle", vehicle.id);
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

      {vehicleId ? (
        <VehicleDetail
          key={vehicleId}
          organizationId={organizationId}
          schoolId={schoolId}
          vehicleId={vehicleId as Id<"transportVehicles">}
          canManage={can("transport.manage")}
          onBack={() => {
            const next = new URLSearchParams(searchParams);
            next.delete("vehicle");
            setSearchParams(next);
          }}
        />
      ) : null}
    </>
  );
}

function VehicleForm({
  organizationId,
  schoolId,
  initial,
  onDone,
}: {
  organizationId: Id<"organizations">;
  schoolId: Id<"schools">;
  initial?: {
    id: Id<"transportVehicles">;
    registrationNumber: string;
    label: string | null;
    vehicleType: string;
    capacity: number;
    insuranceExpiry: number | null;
    fitnessExpiry: number | null;
    permitExpiry: number | null;
    notes: string | null;
  };
  onDone: () => void;
}) {
  const create = useMutation(api.transport.createTransportVehicle);
  const update = useMutation(api.transport.updateTransportVehicle);

  const [registrationNumber, setRegistrationNumber] = useState(
    initial?.registrationNumber ?? "",
  );
  const [label, setLabel] = useState(initial?.label ?? "");
  const [vehicleType, setVehicleType] = useState(initial?.vehicleType ?? "bus");
  const [capacity, setCapacity] = useState(
    initial ? String(initial.capacity) : "",
  );
  const [insuranceExpiry, setInsuranceExpiry] = useState(
    toDateInput(initial?.insuranceExpiry ?? null),
  );
  const [fitnessExpiry, setFitnessExpiry] = useState(
    toDateInput(initial?.fitnessExpiry ?? null),
  );
  const [permitExpiry, setPermitExpiry] = useState(
    toDateInput(initial?.permitExpiry ?? null),
  );
  const [notes, setNotes] = useState(initial?.notes ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  async function handleSubmit() {
    setBusy(true);
    setError(undefined);
    setFieldErrors({});
    try {
      const insurance = fromDateInput(insuranceExpiry);
      const fitness = fromDateInput(fitnessExpiry);
      const permit = fromDateInput(permitExpiry);
      const payload = {
        organizationId,
        schoolId,
        registrationNumber: registrationNumber.trim(),
        label: label.trim() || undefined,
        vehicleType,
        capacity: Number(capacity),
        ...(insurance !== null ? { insuranceExpiry: insurance } : {}),
        ...(fitness !== null ? { fitnessExpiry: fitness } : {}),
        ...(permit !== null ? { permitExpiry: permit } : {}),
        notes: notes.trim() || undefined,
      };
      if (initial) {
        await update({ ...payload, vehicleId: initial.id });
        toast.success("Vehicle updated.");
      } else {
        await create(payload);
        toast.success("Vehicle registered.");
      }
      onDone();
    } catch (caught) {
      const fields = (caught as { data?: { fields?: Record<string, string> } })
        .data?.fields;
      if (fields) setFieldErrors(fields);
      setError(errorText(caught, "The vehicle was not saved."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel" aria-label="Vehicle form" style={{ marginBottom: "1.5rem" }}>
      <h2 className="panel-title">
        {initial ? "Edit vehicle" : "Register vehicle"}
      </h2>
      <div className="form-grid">
        <div className="field">
          <label htmlFor="v-reg">Registration number</label>
          <input
            id="v-reg"
            value={registrationNumber}
            maxLength={24}
            placeholder="KA-01-AB-1234"
            onChange={(event) => setRegistrationNumber(event.target.value)}
            aria-invalid={Boolean(fieldErrors.registrationNumber)}
          />
          <FieldError message={fieldErrors.registrationNumber} />
        </div>
        <div className="field">
          <label htmlFor="v-label">Label (optional)</label>
          <input
            id="v-label"
            value={label}
            maxLength={80}
            placeholder="School bus 1"
            onChange={(event) => setLabel(event.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="v-type">Type</label>
          <select
            id="v-type"
            value={vehicleType}
            onChange={(event) => setVehicleType(event.target.value)}
          >
            {VEHICLE_TYPES.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="v-capacity">Seats</label>
          <input
            id="v-capacity"
            type="number"
            min={1}
            max={1000}
            value={capacity}
            onChange={(event) => setCapacity(event.target.value)}
            aria-invalid={Boolean(fieldErrors.capacity)}
          />
          <FieldError message={fieldErrors.capacity} />
        </div>
        <div className="field">
          <label htmlFor="v-insurance">Insurance expiry</label>
          <input
            id="v-insurance"
            type="date"
            value={insuranceExpiry}
            onChange={(event) => setInsuranceExpiry(event.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="v-fitness">Fitness expiry</label>
          <input
            id="v-fitness"
            type="date"
            value={fitnessExpiry}
            onChange={(event) => setFitnessExpiry(event.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="v-permit">Permit expiry</label>
          <input
            id="v-permit"
            type="date"
            value={permitExpiry}
            onChange={(event) => setPermitExpiry(event.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="v-notes">Notes (optional)</label>
          <input
            id="v-notes"
            value={notes}
            maxLength={500}
            onChange={(event) => setNotes(event.target.value)}
          />
        </div>
      </div>
      {error ? <p className="field-error" role="alert">{error}</p> : null}
      <div className="actions-row">
        <button
          type="button"
          className="btn btn--primary btn--sm"
          disabled={busy || !registrationNumber.trim() || !capacity}
          onClick={handleSubmit}
        >
          {busy ? "Saving…" : initial ? "Save changes" : "Register vehicle"}
        </button>
      </div>
    </section>
  );
}

function VehicleDetail({
  organizationId,
  schoolId,
  vehicleId,
  canManage,
  onBack,
}: {
  organizationId: Id<"organizations">;
  schoolId: Id<"schools">;
  vehicleId: Id<"transportVehicles">;
  canManage: boolean;
  onBack: () => void;
}) {
  const detail = useQuery(api.transport.transportVehicle, {
    organizationId,
    schoolId,
    vehicleId,
  });
  const setStatus = useMutation(api.transport.setTransportVehicleStatus);
  const recordMaintenance = useMutation(
    api.transport.recordTransportVehicleMaintenance,
  );

  const [showEdit, setShowEdit] = useState(false);
  const [showMaintenance, setShowMaintenance] = useState(false);
  const [description, setDescription] = useState("");
  const [servicedAt, setServicedAt] = useState(
    new Date().toISOString().slice(0, 10),
  );
  const [cost, setCost] = useState("");
  const [vendor, setVendor] = useState("");
  const [nextDueAt, setNextDueAt] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  if (detail === undefined) return <PageLoading label="Loading vehicle…" />;

  const vehicle = detail.vehicle;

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
      <section className="panel" aria-label="Vehicle detail" style={{ marginTop: "1.5rem" }}>
        <div className="section-head" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <h2 className="panel-title" style={{ margin: 0 }}>
            <code>{vehicle.registrationNumber}</code>
            {vehicle.label ? ` · ${vehicle.label}` : ""}
          </h2>
          <div className="actions-row">
            <button type="button" className="table-action" onClick={onBack}>
              Close
            </button>
            {canManage ? (
              <button
                type="button"
                className="table-action"
                onClick={() => setShowEdit((value) => !value)}
              >
                {showEdit ? "Close editor" : "Edit"}
              </button>
            ) : null}
          </div>
        </div>
        <p className="cell-sub">
          <span className={`status-pill ${statusClass(vehicle.status)}`}>
            {vehicle.status}
          </span>{" "}
          · {vehicle.vehicleType} · {vehicle.capacity} seats
        </p>
        <p className="cell-sub">
          Insurance expires {formatDay(vehicle.insuranceExpiry)} · Fitness{" "}
          {formatDay(vehicle.fitnessExpiry)} · Permit{" "}
          {formatDay(vehicle.permitExpiry)}
        </p>
        <p className="cell-sub">
          Last serviced {formatDay(vehicle.lastServicedAt)} · Next service due{" "}
          {formatDay(vehicle.nextServiceDueAt)}
        </p>
        {vehicle.notes ? <p className="cell-sub">{vehicle.notes}</p> : null}
        {error ? <p className="field-error" role="alert">{error}</p> : null}

        {canManage ? (
          <div className="actions-row" style={{ marginTop: "0.75rem" }}>
            {vehicle.status !== "active" ? (
              <button
                type="button"
                className="btn btn--secondary btn--sm"
                disabled={busy}
                onClick={() =>
                  run(
                    () =>
                      setStatus({
                        organizationId,
                        schoolId,
                        vehicleId,
                        status: "active",
                      }),
                    "Vehicle marked active.",
                    "The status was not changed.",
                  )
                }
              >
                Mark active
              </button>
            ) : null}
            {vehicle.status === "active" ? (
              <button
                type="button"
                className="btn btn--secondary btn--sm"
                disabled={busy}
                onClick={() =>
                  run(
                    () =>
                      setStatus({
                        organizationId,
                        schoolId,
                        vehicleId,
                        status: "maintenance",
                      }),
                    "Vehicle sent to maintenance.",
                    "The status was not changed.",
                  )
                }
              >
                Send to maintenance
              </button>
            ) : null}
            {vehicle.status !== "retired" ? (
              <ConfirmButton
                variant="button"
                label="Retire vehicle"
                confirmLabel="Yes, retire"
                description="Retiring requires the vehicle to be unassigned from any route."
                busy={busy}
                onConfirm={() =>
                  void run(
                    () =>
                      setStatus({
                        organizationId,
                        schoolId,
                        vehicleId,
                        status: "retired",
                      }),
                    "Vehicle retired.",
                    "The vehicle could not be retired.",
                  )
                }
              />
            ) : null}
          </div>
        ) : null}
      </section>

      {showEdit && canManage ? (
        <div style={{ marginTop: "1.5rem" }}>
          <VehicleForm
            organizationId={organizationId}
            schoolId={schoolId}
            initial={{
              id: vehicle.id,
              registrationNumber: vehicle.registrationNumber,
              label: vehicle.label,
              vehicleType: vehicle.vehicleType,
              capacity: vehicle.capacity,
              insuranceExpiry: vehicle.insuranceExpiry,
              fitnessExpiry: vehicle.fitnessExpiry,
              permitExpiry: vehicle.permitExpiry,
              notes: vehicle.notes,
            }}
            onDone={() => {
              setShowEdit(false);
              toast.success("Vehicle updated.");
            }}
          />
        </div>
      ) : null}

      <section className="panel" aria-label="Route assignments" style={{ marginTop: "1.5rem" }}>
        <h2 className="panel-title">Route assignments</h2>
        {detail.routeAssignments.length === 0 ? (
          <p className="cell-sub">
            Not assigned to any route. Assign it from the route's page.
          </p>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <caption className="sr-only">Route assignments</caption>
              <thead>
                <tr>
                  <th scope="col">Route</th>
                  <th scope="col">Driver</th>
                  <th scope="col">Attendant</th>
                  <th scope="col">Status</th>
                </tr>
              </thead>
              <tbody>
                {detail.routeAssignments.map((row) => (
                  <tr key={row.id}>
                    <td>{row.routeName}</td>
                    <td>{row.driverName ?? "—"}</td>
                    <td>{row.attendantName ?? "—"}</td>
                    <td>
                      <span className={`status-pill ${statusClass(row.status)}`}>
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

      <section className="panel" aria-label="Maintenance" style={{ marginTop: "1.5rem" }}>
        <div className="section-head" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <h2 className="panel-title" style={{ margin: 0 }}>Maintenance history</h2>
          {canManage ? (
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              onClick={() => setShowMaintenance((value) => !value)}
            >
              {showMaintenance ? "Cancel" : "Record service"}
            </button>
          ) : null}
        </div>

        {showMaintenance && canManage ? (
          <div className="form-grid" style={{ marginBottom: "1rem" }}>
            <div className="field">
              <label htmlFor="maint-desc">What was serviced?</label>
              <input
                id="maint-desc"
                value={description}
                maxLength={300}
                placeholder="Engine oil and filter change"
                onChange={(event) => setDescription(event.target.value)}
                aria-invalid={Boolean(fieldErrors.description)}
              />
              <FieldError message={fieldErrors.description} />
            </div>
            <div className="field">
              <label htmlFor="maint-date">Service date</label>
              <input
                id="maint-date"
                type="date"
                value={servicedAt}
                max={new Date().toISOString().slice(0, 10)}
                onChange={(event) => setServicedAt(event.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="maint-cost">Cost (₹, optional)</label>
              <input
                id="maint-cost"
                type="number"
                min={0}
                step="0.01"
                value={cost}
                onChange={(event) => setCost(event.target.value)}
                aria-invalid={Boolean(fieldErrors.costMinor)}
              />
              <FieldError message={fieldErrors.costMinor} />
            </div>
            <div className="field">
              <label htmlFor="maint-vendor">Vendor (optional)</label>
              <input
                id="maint-vendor"
                value={vendor}
                maxLength={120}
                onChange={(event) => setVendor(event.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="maint-next">Next due (optional)</label>
              <input
                id="maint-next"
                type="date"
                value={nextDueAt}
                onChange={(event) => setNextDueAt(event.target.value)}
              />
            </div>
            <div className="actions-row" style={{ alignSelf: "end" }}>
              <button
                type="button"
                className="btn btn--primary btn--sm"
                disabled={busy || !description.trim()}
                onClick={async () => {
                  const serviced = fromDateInput(servicedAt);
                  const nextDue = fromDateInput(nextDueAt);
                  const ok = await run(
                    () =>
                      recordMaintenance({
                        organizationId,
                        schoolId,
                        vehicleId,
                        description: description.trim(),
                        servicedAt: serviced ?? Date.now(),
                        ...(cost.trim()
                          ? { costMinor: Math.round(Number(cost) * 100) }
                          : {}),
                        ...(vendor.trim() ? { vendor: vendor.trim() } : {}),
                        ...(nextDue !== null ? { nextDueAt: nextDue } : {}),
                      }),
                    "Maintenance recorded.",
                    "The maintenance record was not saved.",
                  );
                  if (ok) {
                    setShowMaintenance(false);
                    setDescription("");
                    setCost("");
                    setVendor("");
                    setNextDueAt("");
                  }
                }}
              >
                {busy ? "Saving…" : "Record service"}
              </button>
            </div>
          </div>
        ) : null}

        {detail.maintenance.length === 0 ? (
          <p className="cell-sub">No maintenance recorded yet.</p>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <caption className="sr-only">Maintenance records</caption>
              <thead>
                <tr>
                  <th scope="col">Service date</th>
                  <th scope="col">Description</th>
                  <th scope="col">Vendor</th>
                  <th scope="col">Cost</th>
                  <th scope="col">Next due</th>
                </tr>
              </thead>
              <tbody>
                {detail.maintenance.map((row) => (
                  <tr key={row.id}>
                    <td>{formatDay(row.servicedAt)}</td>
                    <td>{row.description}</td>
                    <td>{row.vendor ?? "—"}</td>
                    <td>{row.costMinor ? formatMinor(row.costMinor) : "—"}</td>
                    <td>{formatDay(row.nextDueAt)}</td>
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
