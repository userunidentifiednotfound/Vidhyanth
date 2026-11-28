import { api } from "@/convex/_generated/api";
import { useQuery } from "convex/react";

const STATUS_LABEL: Record<string, string> = {
  operational: "Operational",
  degraded: "Degraded",
  down: "Down",
  not_configured: "Not configured",
};

export default function Health() {
  const data = useQuery(api.platform.platformHealth);

  if (data === undefined) {
    return (
      <div className="page-loading">
        <div className="loading-spinner" aria-hidden="true" />
        <p>Running health checks…</p>
      </div>
    );
  }

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">Platform Health</p>
          <h1 className="page-title">Operational status</h1>
          <p className="page-lead">
            Live checks against this deployment, run at{" "}
            {new Date(data.checkedAt).toLocaleString()}. Nothing on this page is
            simulated; unconfigured integrations say so.
          </p>
        </div>
        <div className="page-head-actions">
          <span className={`status-pill ${data.overall}`}>
            {STATUS_LABEL[data.overall] ?? data.overall}
          </span>
        </div>
      </header>

      <div className="stack">
        {data.checks.map((check) => (
          <section key={check.id} className="panel">
            <div className="panel-head">
              <div>
                <h2 className="panel-title">{check.label}</h2>
                <p className="panel-sub">{check.detail}</p>
              </div>
              <span className={`status-pill ${check.status}`}>
                {STATUS_LABEL[check.status] ?? check.status}
              </span>
            </div>
            {check.latencyMs !== null ? (
              <p className="muted-small">Measured latency: {check.latencyMs} ms</p>
            ) : null}
          </section>
        ))}
      </div>

      <div className="notice" style={{ marginTop: "1.5rem" }}>
        <strong>Not monitored yet:</strong> background-job queues, error
        trackers and uptime history need an external monitoring provider. No
        uptime percentage is displayed because none is measured.
      </div>
    </>
  );
}
