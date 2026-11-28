import { api } from "@/convex/_generated/api";
import { useQuery } from "convex/react";
import { Link } from "react-router";
import { formatDay, PageLoading, PermissionNotice, useSchoolContext } from "./shared";

export default function TransportOverview() {
  const { organizationId, schoolId, can, href } = useSchoolContext();
  const data = useQuery(
    api.transport.transportDashboard,
    organizationId && schoolId ? { organizationId, schoolId } : "skip",
  );

  if (!can("transport.read")) {
    return (
      <>
        <header className="page-head">
          <div>
            <p className="page-eyebrow">Transport</p>
            <h1 className="page-title">Transport.</h1>
          </div>
        </header>
        <PermissionNotice action="view school transport" />
      </>
    );
  }

  if (data === undefined || !organizationId || !schoolId) {
    return <PageLoading label="Loading transport…" />;
  }

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">Transport</p>
          <h1 className="page-title">Transport.</h1>
          <p className="page-lead">
            Routes, stops, vehicles, personnel and student assignments. Every
            count comes from real records — this module has no live tracking
            and never shows simulated locations.
          </p>
        </div>
        <div className="actions-row">
          <Link className="btn btn--secondary btn--sm" to={href("/app/school/transport/routes")}>
            Routes
          </Link>
          <Link className="btn btn--secondary btn--sm" to={href("/app/school/transport/vehicles")}>
            Vehicles
          </Link>
          {can("transport.manage") ? (
            <Link className="btn btn--primary btn--sm" to={href("/app/school/transport/trips")}>
              Record a trip
            </Link>
          ) : null}
        </div>
      </header>

      <div className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-head">
            <span className="kpi-title">Active routes</span>
          </div>
          <p className="kpi-value">{data.counts.routesActive}</p>
          <p className="kpi-sub">With stops and assignments</p>
        </div>
        <div className="kpi-card">
          <div className="kpi-head">
            <span className="kpi-title">Vehicles</span>
          </div>
          <p className="kpi-value">{data.counts.vehiclesActive}</p>
          <p className="kpi-sub">
            {data.counts.vehiclesMaintenance} in maintenance
          </p>
        </div>
        <div className="kpi-card">
          <div className="kpi-head">
            <span className="kpi-title">Student assignments</span>
          </div>
          <p className="kpi-value">{data.counts.activeAssignments}</p>
          <p className="kpi-sub">Active route assignments</p>
        </div>
        <div className="kpi-card">
          <div className="kpi-head">
            <span className="kpi-title">Trips today</span>
          </div>
          <p className="kpi-value">{data.counts.tripsToday}</p>
          <p className="kpi-sub">Pickup and drop-off attendance sessions</p>
        </div>
      </div>

      <section className="panel" aria-label="Document and service reminders" style={{ marginBottom: "1.5rem" }}>
        <h2 className="panel-title">Document &amp; service reminders</h2>
        {data.expiringDocuments.length === 0 ? (
          <p className="cell-sub">
            No documents or services are expiring in the next 30 days.
          </p>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <caption className="sr-only">Expiring vehicle documents</caption>
              <thead>
                <tr>
                  <th scope="col">Vehicle</th>
                  <th scope="col">Item</th>
                  <th scope="col">Expiry</th>
                  <th scope="col">Status</th>
                </tr>
              </thead>
              <tbody>
                {data.expiringDocuments.map((flag, index) => (
                  <tr key={`${flag.vehicleId}-${flag.kind}-${index}`}>
                    <td>
                      <code>{flag.registrationNumber}</code>
                    </td>
                    <td>{flag.kind}</td>
                    <td>{formatDay(flag.expiry)}</td>
                    <td>
                      <span
                        className={`status-pill ${flag.expired ? "failure" : "past_due"}`}
                      >
                        {flag.expired ? "expired" : "due soon"}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="panel" aria-label="Recent trips">
        <div className="section-head" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <h2 className="panel-title" style={{ margin: 0 }}>
            Recent trips
          </h2>
          <Link className="table-action" to={href("/app/school/transport/trips")}>
            All trips
          </Link>
        </div>
        {data.trips.length === 0 ? (
          <p className="cell-sub">
            No trips have been recorded yet. Trip attendance starts from the
            Trips screen once routes and student assignments exist.
          </p>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <caption className="sr-only">Recent trips</caption>
              <thead>
                <tr>
                  <th scope="col">Route</th>
                  <th scope="col">Date</th>
                  <th scope="col">Direction</th>
                  <th scope="col">Status</th>
                </tr>
              </thead>
              <tbody>
                {data.trips.map((trip) => (
                  <tr key={trip.tripId}>
                    <td>{trip.routeName}</td>
                    <td>{trip.date}</td>
                    <td>{trip.direction}</td>
                    <td>
                      <span
                        className={`status-pill ${trip.status === "finalized" ? "active" : "open"}`}
                      >
                        {trip.status}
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
