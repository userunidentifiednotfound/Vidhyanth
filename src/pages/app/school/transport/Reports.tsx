import { api } from "@/convex/_generated/api";
import { useQuery } from "convex/react";
import { downloadTextFile, toCsv } from "@/lib/csv";
import {
  PageLoading,
  PermissionNotice,
  useSchoolContext,
} from "../shared";

export default function TransportReports() {
  const { organizationId, schoolId, can } = useSchoolContext();
  const data = useQuery(
    api.transport.transportReports,
    organizationId && schoolId ? { organizationId, schoolId } : "skip",
  );

  if (!can("transport.read")) {
    return (
      <>
        <header className="page-head">
          <div>
            <p className="page-eyebrow">Transport</p>
            <h1 className="page-title">Transport reports.</h1>
          </div>
        </header>
        <PermissionNotice action="view transport reports" />
      </>
    );
  }

  if (data === undefined || !organizationId || !schoolId) {
    return <PageLoading label="Loading reports…" />;
  }

  function utilization(value: number | null): string {
    if (value === null) return "—";
    return `${(value / 100).toFixed(0)}%`;
  }

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">Transport</p>
          <h1 className="page-title">Transport reports.</h1>
          <p className="page-lead">
            Route and vehicle utilization computed from real assignments and
            configured capacities. There is no GPS tracking in this product and
            none is simulated here.
          </p>
        </div>
        <div className="actions-row">
          <button
            type="button"
            className="btn btn--secondary btn--sm"
            onClick={() =>
              downloadTextFile(
                "route-utilization.csv",
                toCsv(
                  [
                    "route",
                    "assigned_students",
                    "capacity",
                    "capacity_source",
                    "utilization_percent",
                  ],
                  data.routeUtilization.map((row) => ({
                    route: row.routeName,
                    assigned_students: row.assigned,
                    capacity: row.capacity ?? "",
                    capacity_source: row.capacitySource ?? "",
                    utilization_percent: row.utilizationBp
                      ? (row.utilizationBp / 100).toFixed(1)
                      : "",
                  })),
                ),
              )
            }
          >
            Export routes CSV
          </button>
          <button
            type="button"
            className="btn btn--secondary btn--sm"
            onClick={() =>
              downloadTextFile(
                "vehicle-utilization.csv",
                toCsv(
                  [
                    "registration_number",
                    "label",
                    "status",
                    "capacity",
                    "route",
                    "riders",
                    "utilization_percent",
                  ],
                  data.vehicleUtilization.map((row) => ({
                    registration_number: row.registrationNumber,
                    label: row.label ?? "",
                    status: row.status,
                    capacity: row.capacity,
                    route: row.routeName ?? "",
                    riders: row.riders,
                    utilization_percent: row.utilizationBp
                      ? (row.utilizationBp / 100).toFixed(1)
                      : "",
                  })),
                ),
              )
            }
          >
            Export vehicles CSV
          </button>
        </div>
      </header>

      <div className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-head">
            <span className="kpi-title">Active routes</span>
          </div>
          <p className="kpi-value">{data.totals.routes}</p>
          <p className="kpi-sub">With configured stops</p>
        </div>
        <div className="kpi-card">
          <div className="kpi-head">
            <span className="kpi-title">Active vehicles</span>
          </div>
          <p className="kpi-value">{data.totals.vehicles}</p>
          <p className="kpi-sub">Out of the registered fleet</p>
        </div>
        <div className="kpi-card">
          <div className="kpi-head">
            <span className="kpi-title">Active assignments</span>
          </div>
          <p className="kpi-value">{data.totals.activeAssignments}</p>
          <p className="kpi-sub">
            {data.totals.endedAssignments} ended historically
          </p>
        </div>
      </div>

      <section className="panel" aria-label="Route utilization" style={{ marginBottom: "1.5rem" }}>
        <h2 className="panel-title">Route utilization</h2>
        {data.routeUtilization.length === 0 ? (
          <p className="cell-sub">No active routes yet.</p>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <caption className="sr-only">Route utilization</caption>
              <thead>
                <tr>
                  <th scope="col">Route</th>
                  <th scope="col">Assigned</th>
                  <th scope="col">Capacity</th>
                  <th scope="col">Utilization</th>
                  <th scope="col">Status</th>
                </tr>
              </thead>
              <tbody>
                {data.routeUtilization.map((row) => (
                  <tr key={row.routeId}>
                    <td>
                      <div className="cell-name">{row.routeName}</div>
                      <div className="cell-sub">
                        {row.capacitySource === "vehicle"
                          ? "capacity from assigned vehicle"
                          : row.capacitySource === "route"
                            ? "capacity from route setting"
                            : "no capacity configured"}
                      </div>
                    </td>
                    <td>{row.assigned}</td>
                    <td>{row.capacity ?? "—"}</td>
                    <td>{utilization(row.utilizationBp)}</td>
                    <td>
                      {row.full ? (
                        <span className="status-pill past_due">full</span>
                      ) : (
                        <span className="status-pill active">available</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="panel" aria-label="Vehicle utilization">
        <h2 className="panel-title">Vehicle utilization</h2>
        {data.vehicleUtilization.length === 0 ? (
          <p className="cell-sub">No vehicles registered yet.</p>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <caption className="sr-only">Vehicle utilization</caption>
              <thead>
                <tr>
                  <th scope="col">Vehicle</th>
                  <th scope="col">Status</th>
                  <th scope="col">Seats</th>
                  <th scope="col">Route</th>
                  <th scope="col">Riders</th>
                  <th scope="col">Utilization</th>
                </tr>
              </thead>
              <tbody>
                {data.vehicleUtilization.map((row) => (
                  <tr key={row.vehicleId}>
                    <td>
                      <code>{row.registrationNumber}</code>
                      {row.label ? (
                        <div className="cell-sub">{row.label}</div>
                      ) : null}
                    </td>
                    <td>
                      <span
                        className={`status-pill ${
                          row.status === "active"
                            ? "active"
                            : row.status === "maintenance"
                              ? "open"
                              : "archived"
                        }`}
                      >
                        {row.status}
                      </span>
                    </td>
                    <td>{row.capacity}</td>
                    <td>{row.routeName ?? "—"}</td>
                    <td>{row.riders}</td>
                    <td>{utilization(row.utilizationBp)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <p className="cell-sub" style={{ marginTop: "1rem" }}>
        Utilization = assigned riders ÷ configured capacity. Routes without a
        configured capacity or vehicle show an em dash instead of a guessed
        percentage.
      </p>
    </>
  );
}
