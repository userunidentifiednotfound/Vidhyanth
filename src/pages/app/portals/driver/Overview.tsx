import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useMutation, useQuery } from "convex/react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  errorText,
  PageLoading,
  PermissionNotice,
  useSchoolContext,
} from "../../school/shared";
import { PortalHead, PortalEmpty } from "../shared";
import { TransportMap } from "@/components/TransportMap";

const DIRECTIONS = [
  { value: "pickup", label: "Morning pickup" },
  { value: "dropoff", label: "Evening drop-off" },
] as const;

function timeOf(value: number | null | undefined): string {
  if (!value) return "—";
  return new Date(value).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });
}

/**
 * Transport driver workspace.
 *
 * The driver only ever sees the routes where their staff membership is the
 * assigned driver. Boarding and drop-off here are real events in the shared
 * ledger, tagged with the location at the time; eSSL punches arrive in the same
 * list, so the driver can trust one screen on the bus.
 */
export default function DriverOverview() {
  const { organizationId, schoolId, can } = useSchoolContext();

  if (!can("portal.driver.read")) {
    return (
      <>
        <PortalHead
          eyebrow="Driver workspace"
          title="No driver access."
          lead="This workspace is for staff whose membership carries the Transport Driver role."
        />
        <PermissionNotice action="open the driver workspace" />
      </>
    );
  }

  if (!organizationId || !schoolId) {
    return <PageLoading label="Opening the driver workspace…" />;
  }

  return (
    <DriverBody organizationId={organizationId} schoolId={schoolId} />
  );
}

function DriverBody({
  organizationId,
  schoolId,
}: {
  organizationId: Id<"organizations">;
  schoolId: Id<"schools">;
}) {
  const [direction, setDirection] = useState<(typeof DIRECTIONS)[number]["value"]>(
    "pickup",
  );
  const [routeId, setRouteId] = useState<string | null>(null);
  const [sharing, setSharing] = useState(false);
  const [busy, setBusy] = useState(false);
  const lastSentRef = useRef(0);

  const data = useQuery(api.transport.driverWorkspace, {
    organizationId,
    schoolId,
    direction,
  });

  const startTrip = useMutation(api.transport.startDriverTrip);
  const finishTrip = useMutation(api.transport.finishDriverTrip);
  const reportLocation = useMutation(api.transport.recordVehicleLocation);
  const recordBoarding = useMutation(api.transport.recordStudentBoarding);

  const routes = data?.routes ?? [];
  const active = routes.find((route) => route.routeId === routeId) ?? routes[0];
  const activeRouteId = active?.routeId ?? null;

  useEffect(() => {
    if (!sharing || !activeRouteId) return;
    if (typeof navigator === "undefined" || !navigator.geolocation) return;
    const watchId = navigator.geolocation.watchPosition(
      (position) => {
        const now = Date.now();
        if (now - lastSentRef.current < 10_000) return;
        lastSentRef.current = now;
        void reportLocation({
          organizationId,
          schoolId,
          routeId: activeRouteId,
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          accuracyMeters: position.coords.accuracy,
        }).catch((error) => {
          toast.error(errorText(error, "The location was not saved."));
        });
      },
      (error) => {
        toast.error(
          error.code === error.PERMISSION_DENIED
            ? "Location permission was denied. Allow it in the browser to track the bus."
            : `Location unavailable: ${error.message}`,
        );
        setSharing(false);
      },
      { enableHighAccuracy: true, maximumAge: 5_000, timeout: 20_000 },
    );
    return () => navigator.geolocation.clearWatch(watchId);
  }, [sharing, activeRouteId, organizationId, schoolId, reportLocation]);

  if (data === undefined) {
    return <PageLoading label="Loading today's trips…" />;
  }

  async function run(work: () => Promise<unknown>, success: string) {
    setBusy(true);
    try {
      await work();
      toast.success(success);
    } catch (error) {
      toast.error(errorText(error, "The change was not saved."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PortalHead
        eyebrow="Driver workspace"
        title={active ? active.routeName : "No route assigned yet"}
        lead={
          active
            ? `${active.vehicleLabel}${active.registrationNumber ? ` · ${active.registrationNumber}` : ""} · ${data.date}. Boarding and drop-off you record here reach the school office immediately.`
            : "A school administrator assigns you to a route and vehicle from the transport assignments screen. Once that is saved, the trip, map and student list appear here."
        }
      />

      {routes.length === 0 ? (
        <PortalEmpty
          title="No bus assigned"
          body="Your staff membership is not the assigned driver on any active route. Ask the school office to assign you as the driver for your bus."
        />
      ) : (
        <>
          <div className="tab-strip" role="tablist" aria-label="Trip direction">
            {DIRECTIONS.map((option) => (
              <button
                key={option.value}
                type="button"
                role="tab"
                aria-selected={direction === option.value}
                className={`tab-btn${direction === option.value ? " is-active" : ""}`}
                onClick={() => setDirection(option.value)}
              >
                {option.label}
              </button>
            ))}
          </div>

          {routes.length > 1 ? (
            <div className="field" style={{ maxWidth: "22rem", marginBottom: "1.5rem" }}>
              <label htmlFor="driver-route">Route</label>
              <select
                id="driver-route"
                value={active?.routeId ?? ""}
                onChange={(event) => setRouteId(event.target.value)}
              >
                {routes.map((route) => (
                  <option key={route.routeId} value={route.routeId}>
                    {route.routeName}
                  </option>
                ))}
              </select>
            </div>
          ) : null}

          {active ? (
            <>
              <section className="metric-grid" aria-label="Today's trip">
                <div className="metric-card">
                  <span className="metric-label">Students</span>
                  <span className="metric-value">{active.counts.total}</span>
                  <span className="metric-note">on this {direction === "pickup" ? "pickup" : "drop-off"}</span>
                </div>
                <div className="metric-card">
                  <span className="metric-label">On the bus</span>
                  <span className="metric-value">{active.counts.boarded}</span>
                  <span className="metric-note">marked boarded</span>
                </div>
                <div className="metric-card">
                  <span className="metric-label">Dropped</span>
                  <span className="metric-value">{active.counts.dropped}</span>
                  <span className="metric-note">reached their stop</span>
                </div>
                <div className="metric-card">
                  <span className="metric-label">Trip</span>
                  <span className="metric-value" style={{ fontSize: "1.1rem" }}>
                    {active.tripStatus === "none"
                      ? "Not started"
                      : active.tripStatus === "open"
                        ? "In progress"
                        : "Finished"}
                  </span>
                  <span className="metric-note">
                    {direction === "pickup" ? "morning run" : "evening run"}
                  </span>
                </div>
              </section>

              <div className="actions-row" style={{ marginBottom: "1.5rem" }}>
                {active.tripStatus === "open" ? (
                  <button
                    type="button"
                    className="btn btn--secondary btn--sm"
                    disabled={busy}
                    onClick={() =>
                      void run(
                        () =>
                          finishTrip({
                            organizationId,
                            schoolId,
                            routeId: active.routeId,
                            direction,
                          }),
                        "Trip finished.",
                      )
                    }
                  >
                    Finish trip
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn btn--primary btn--sm"
                    disabled={busy}
                    onClick={() =>
                      void run(
                        () =>
                          startTrip({
                            organizationId,
                            schoolId,
                            routeId: active.routeId,
                            direction,
                          }),
                        "Trip started.",
                      )
                    }
                  >
                    {active.tripStatus === "finalized"
                      ? "Start a new trip"
                      : "Start trip"}
                  </button>
                )}
                {data.can.track ? (
                  <button
                    type="button"
                    className={`btn btn--sm ${sharing ? "btn--primary" : "btn--secondary"}`}
                    aria-pressed={sharing}
                    onClick={() => {
                      if (
                        !sharing &&
                        (typeof navigator === "undefined" ||
                          !navigator.geolocation)
                      ) {
                        toast.error("This device cannot share a location.");
                        return;
                      }
                      setSharing((current) => !current);
                    }}
                  >
                    {sharing ? "Sharing location · stop" : "Share bus location"}
                  </button>
                ) : null}
                {active.lastLocation ? (
                  <span className="cell-sub">
                    Last fix {timeOf(active.lastLocation.recordedAt)}
                    {active.lastLocation.accuracyMeters !== null
                      ? ` · ±${Math.round(active.lastLocation.accuracyMeters)} m`
                      : ""}
                  </span>
                ) : (
                  <span className="cell-sub">
                    No position reported yet. Share the location so the office
                    can follow the bus.
                  </span>
                )}
              </div>

              <section className="panel" aria-label="Live map" style={{ marginBottom: "1.5rem" }}>
                <div className="panel-head">
                  <div>
                    <h2 className="panel-title">Route map</h2>
                    <p className="panel-sub">
                      {active.stops.filter((stop) => stop.latitude !== null).length}
                      {" "}of {active.stops.length} stop{active.stops.length === 1 ? "" : "s"} have
                      coordinates. Add them on the route page to draw the full path.
                    </p>
                  </div>
                </div>
                {active.stops.some((stop) => stop.latitude !== null) ||
                active.lastLocation ? (
                  <TransportMap
                    stops={active.stops
                      .filter(
                        (stop) =>
                          stop.latitude !== null && stop.longitude !== null,
                      )
                      .map((stop) => ({
                        id: stop.id,
                        name: stop.name,
                        latitude: stop.latitude as number,
                        longitude: stop.longitude as number,
                      }))}
                    vehicle={
                      active.lastLocation
                        ? {
                            label: `${active.vehicleLabel} · ${timeOf(active.lastLocation.recordedAt)}`,
                            latitude: active.lastLocation.latitude,
                            longitude: active.lastLocation.longitude,
                          }
                        : null
                    }
                  />
                ) : (
                  <p className="cell-sub">
                    No coordinates yet. Save latitude and longitude for the
                    stops, and share the bus location from this screen.
                  </p>
                )}
              </section>

              <section className="panel" aria-label="Students" style={{ marginBottom: "1.5rem" }}>
                <div className="panel-head">
                  <div>
                    <h2 className="panel-title">Students on this trip</h2>
                    <p className="panel-sub">
                      Boarding is captured by the eSSL terminal when configured;
                      use the buttons when a student forgets their card or the
                      device is offline.
                    </p>
                  </div>
                  {active.essl ? (
                    <span className="status-pill status-pill--success">
                      eSSL {active.essl.serial}
                    </span>
                  ) : (
                    <span className="status-pill status-pill--muted">
                      No eSSL terminal linked
                    </span>
                  )}
                </div>

                {active.roster.length === 0 ? (
                  <p className="cell-sub">
                    No students are assigned to this route for this direction.
                  </p>
                ) : (
                  <ul className="stat-list">
                    {active.roster.map((student) => (
                      <li key={student.assignmentId}>
                        <span>
                          <strong>{student.name}</strong>
                          <span className="cell-sub">
                            {" "}
                            · {student.admissionNumber} · {student.stopName}
                          </span>
                        </span>
                        <span
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: "0.5rem",
                            whiteSpace: "nowrap",
                          }}
                        >
                          {student.status ? (
                            <span
                              className={`status-pill ${
                                student.status === "boarded"
                                  ? "status-pill--success"
                                  : "status-pill--muted"
                              }`}
                            >
                              {student.status === "boarded" ? "Boarded" : "Dropped"}{" "}
                              {timeOf(student.statusAt)}
                              {student.source === "essl" ? " · eSSL" : ""}
                            </span>
                          ) : (
                            <span className="cell-sub">Not recorded</span>
                          )}
                          {data.can.board ? (
                            <>
                              <button
                                type="button"
                                className="table-action"
                                disabled={busy || student.status === "boarded"}
                                onClick={() =>
                                  void run(
                                    () =>
                                      recordBoarding({
                                        organizationId,
                                        schoolId,
                                        routeId: active.routeId,
                                        direction,
                                        assignmentId:
                                          student.assignmentId,
                                        status: "boarded",
                                      }),
                                    `${student.name} marked boarded.`,
                                  )
                                }
                              >
                                Board
                              </button>
                              <button
                                type="button"
                                className="table-action"
                                disabled={busy || student.status === "dropped"}
                                onClick={() =>
                                  void run(
                                    () =>
                                      recordBoarding({
                                        organizationId,
                                        schoolId,
                                        routeId: active.routeId,
                                        direction,
                                        assignmentId:
                                          student.assignmentId,
                                        status: "dropped",
                                      }),
                                    `${student.name} marked dropped.`,
                                  )
                                }
                              >
                                Drop
                              </button>
                            </>
                          ) : null}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <div className="split">
                <section className="panel" aria-label="Recent boarding activity">
                  <h2 className="panel-title">Recent activity</h2>
                  {active.recentEvents.length === 0 ? (
                    <p className="cell-sub">
                      Nothing recorded on this trip yet.
                    </p>
                  ) : (
                    <ul className="stat-list">
                      {active.recentEvents.map((event) => (
                        <li key={event.id}>
                          <span>
                            {event.studentName} ·{" "}
                            {event.status === "boarded" ? "boarded" : "dropped"}
                          </span>
                          <span>
                            {timeOf(event.at)}
                            {event.source === "essl" ? " · eSSL" : ""}
                            {event.latitude !== null && event.longitude !== null
                              ? ` · ${event.latitude.toFixed(4)}, ${event.longitude.toFixed(4)}`
                              : ""}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>

                <section className="panel" aria-label="Route stops">
                  <h2 className="panel-title">Stops in order</h2>
                  {active.stops.length === 0 ? (
                    <p className="cell-sub">This route has no stops yet.</p>
                  ) : (
                    <ul className="stat-list">
                      {active.stops.map((stop) => (
                        <li key={stop.id}>
                          <span>
                            {stop.sequence}. {stop.name}
                          </span>
                          <span>
                            {stop.studentCount} student
                            {stop.studentCount === 1 ? "" : "s"}
                            {direction === "pickup" && stop.pickupTimeMinutes !== null
                              ? ` · ${String(Math.floor(stop.pickupTimeMinutes / 60)).padStart(2, "0")}:${String(stop.pickupTimeMinutes % 60).padStart(2, "0")}`
                              : ""}
                            {direction === "dropoff" && stop.dropTimeMinutes !== null
                              ? ` · ${String(Math.floor(stop.dropTimeMinutes / 60)).padStart(2, "0")}:${String(stop.dropTimeMinutes % 60).padStart(2, "0")}`
                              : ""}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              </div>
            </>
          ) : null}
        </>
      )}
    </>
  );
}
