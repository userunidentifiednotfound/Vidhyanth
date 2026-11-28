import { api } from "@/convex/_generated/api";
import { useQuery } from "convex/react";
import { useState } from "react";
import { Link } from "react-router";

const RANGES = [
  { days: 7, label: "7 days" },
  { days: 30, label: "30 days" },
  { days: 90, label: "90 days" },
];

function formatCount(value: number) {
  return new Intl.NumberFormat("en-IN").format(value);
}

function formatMoney(minor: number, currency: string | null) {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: currency ?? "INR",
    maximumFractionDigits: 0,
  }).format(minor / 100);
}

function monthLabel(month: string) {
  const [year, index] = month.split("-").map(Number);
  return new Date(Date.UTC(year, (index ?? 1) - 1, 1)).toLocaleDateString(
    "en-IN",
    { month: "short" },
  );
}

export default function PlatformOverview() {
  const [days, setDays] = useState(30);
  const data = useQuery(api.platform.platformOverview, { days });

  if (data === undefined) {
    return (
      <div className="page-loading">
        <div className="loading-spinner" aria-hidden="true" />
        <p>Loading platform metrics…</p>
      </div>
    );
  }

  const metrics = [
    {
      label: "Total organizations",
      value: formatCount(data.organizations.total),
      note: `${data.organizations.active} active`,
      href: "/app/platform/organizations",
    },
    {
      label: "Schools",
      value: formatCount(data.schools.total),
      note: `${data.schools.branches} branches`,
      href: "/app/platform/schools",
    },
    {
      label: "Active accounts",
      value: formatCount(data.people.active),
      note: `${data.people.total} total`,
      href: "/app/platform/users",
    },
    {
      label: "Pending invitations",
      value: formatCount(data.people.pendingInvitations),
      note: "awaiting acceptance",
      href: "/app/platform/organizations",
    },
    {
      label: "New enquiries",
      value: formatCount(data.pipeline.newLeads),
      note: `${data.pipeline.qualifiedLeads} qualified`,
      href: "/app/platform/leads",
    },
    {
      label: "Demo requests",
      value: formatCount(data.pipeline.newDemoRequests),
      note: "unreviewed",
      href: "/app/platform/leads",
    },
    {
      label: "Tracked subscriptions",
      value: data.billing.tracked === 0 ? "—" : formatCount(data.billing.tracked),
      note: data.billing.tracked === 0 ? "billing not live" : `${data.billing.active} active`,
      href: "/app/platform/subscriptions",
    },
    {
      label: "Open support tickets",
      value: formatCount(data.support.open),
      note: "in the queue",
      href: "/app/platform/support",
    },
  ];

  const pipeline = [
    { label: "New enquiries", value: data.pipeline.newDemoRequests },
    { label: "New leads", value: data.pipeline.newLeads },
    { label: "Qualified", value: data.pipeline.qualifiedLeads },
    { label: "Converted", value: data.pipeline.convertedLeads },
  ];
  const pipelineMax = Math.max(1, ...pipeline.map((stage) => stage.value));

  const lifecycle = [
    { label: "Active", value: data.billing.active },
    { label: "Trial", value: data.billing.trial },
    { label: "Past due", value: data.billing.pastDue },
    { label: "Suspended", value: data.billing.suspended },
    { label: "Cancelled", value: data.billing.canceled },
    { label: "Expired", value: data.billing.expired },
  ];
  const lifecycleMax = Math.max(1, ...lifecycle.map((row) => row.value));

  const revenue = data.billing.revenue;
  const revenueCards = [
    {
      label: "Invoiced",
      value: formatMoney(revenue.invoicedMinor, data.billing.currency),
      note: `${revenue.invoiceCount} SaaS invoices`,
    },
    {
      label: "Collected",
      value: formatMoney(revenue.collectedMinor, data.billing.currency),
      note: `${revenue.paymentCount} recorded payments`,
    },
    {
      label: "Outstanding",
      value: formatMoney(revenue.outstandingMinor, data.billing.currency),
      note: "invoiced minus collected",
    },
    {
      label: "Refunded",
      value: formatMoney(revenue.refundedMinor, data.billing.currency),
      note: "reported separately",
    },
  ];

  const months = data.trends.months;
  const growthMax = Math.max(
    1,
    ...months.map((month) => month.organizations + month.schools),
  );
  const revenueMax = Math.max(
    1,
    ...months.map((month) => Math.max(month.invoicedMinor, month.collectedMinor)),
  );
  const planMax = Math.max(
    1,
    ...data.billing.planDistribution.map((plan) => plan.subscribers),
  );
  const hasBilling = data.billing.tracked > 0 || revenue.invoiceCount > 0;

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">Business Overview</p>
          <h1 className="page-title">Platform overview</h1>
          <p className="page-lead">Your Vidhyanth business, at a glance.</p>
        </div>
        <div className="page-head-actions">
          <div className="segmented" role="group" aria-label="Reporting period">
            {RANGES.map((range) => (
              <button
                key={range.days}
                type="button"
                className={`segmented-btn${days === range.days ? " is-active" : ""}`}
                aria-pressed={days === range.days}
                onClick={() => setDays(range.days)}
              >
                {range.label}
              </button>
            ))}
          </div>
        </div>
      </header>

      <div className="metric-grid">
        {metrics.map((metric) => (
          <Link
            key={metric.label}
            to={metric.href}
            className="metric-card"
          >
            <span className="metric-label">{metric.label}</span>
            <span className="metric-value">{metric.value}</span>
            <span className="metric-note">{metric.note}</span>
          </Link>
        ))}
      </div>

      <section className="panel" aria-labelledby="billing-title">
        <div className="panel-head">
          <div>
            <h2 className="panel-title" id="billing-title">
              Subscriptions and SaaS revenue
            </h2>
            <p className="panel-sub">
              Derived from subscription invoices and recorded payments. School
              fee collection is a separate domain and is never included here.
            </p>
          </div>
          <Link to="/app/platform/subscriptions" className="panel-link">
            Billing control plane
          </Link>
        </div>

        {!hasBilling ? (
          <p className="muted-small">
            No subscription records exist yet. Revenue metrics stay empty rather
            than showing a fabricated zero.
          </p>
        ) : (
          <>
            <div className="metric-grid metric-grid--compact">
              {revenueCards.map((card) => (
                <div key={card.label} className="metric-card">
                  <span className="metric-label">{card.label}</span>
                  <span className="metric-value">{card.value}</span>
                  <span className="metric-note">{card.note}</span>
                </div>
              ))}
            </div>

            <div className="overview-grid" style={{ marginTop: "1.5rem" }}>
              <div>
                <h3 className="panel-sub" style={{ fontWeight: 600 }}>
                  Organisation and school growth
                </h3>
                <div className="pipeline-bars">
                  {months.map((month) => (
                    <div key={month.month} className="pipeline-bar">
                      <span className="pipeline-bar-label">
                        {monthLabel(month.month)}
                      </span>
                      <div className="pipeline-bar-track">
                        <div
                          className="pipeline-bar-fill"
                          style={{
                            width: `${
                              ((month.organizations + month.schools) /
                                growthMax) *
                              100
                            }%`,
                          }}
                        />
                      </div>
                      <span className="pipeline-bar-value">
                        {month.organizations} org · {month.schools} school
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <h3 className="panel-sub" style={{ fontWeight: 600 }}>
                  Monthly subscription revenue
                </h3>
                <div className="pipeline-bars">
                  {months.map((month) => (
                    <div key={month.month} className="pipeline-bar">
                      <span className="pipeline-bar-label">
                        {monthLabel(month.month)}
                      </span>
                      <div className="pipeline-bar-track">
                        <div
                          className="pipeline-bar-fill"
                          style={{
                            width: `${(month.collectedMinor / revenueMax) * 100}%`,
                          }}
                        />
                      </div>
                      <span className="pipeline-bar-value">
                        {formatMoney(month.collectedMinor, data.billing.currency)}
                      </span>
                    </div>
                  ))}
                </div>
                <p className="muted-small">
                  Collected per month. Invoiced minus collected is shown as
                  outstanding above.
                </p>
              </div>
            </div>

            <div className="overview-grid" style={{ marginTop: "1.5rem" }}>
              <div>
                <h3 className="panel-sub" style={{ fontWeight: 600 }}>
                  Subscription lifecycle
                </h3>
                <div className="pipeline-bars">
                  {lifecycle.map((row) => (
                    <div key={row.label} className="pipeline-bar">
                      <span className="pipeline-bar-label">{row.label}</span>
                      <div className="pipeline-bar-track">
                        <div
                          className="pipeline-bar-fill"
                          style={{ width: `${(row.value / lifecycleMax) * 100}%` }}
                        />
                      </div>
                      <span className="pipeline-bar-value">{row.value}</span>
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <h3 className="panel-sub" style={{ fontWeight: 600 }}>
                  Plan distribution
                </h3>
                {data.billing.planDistribution.length === 0 ? (
                  <p className="muted-small">No plans assigned yet.</p>
                ) : (
                  <div className="pipeline-bars">
                    {data.billing.planDistribution.map((plan) => (
                      <div key={plan.code} className="pipeline-bar">
                        <span className="pipeline-bar-label">{plan.name}</span>
                        <div className="pipeline-bar-track">
                          <div
                            className="pipeline-bar-fill"
                            style={{
                              width: `${(plan.subscribers / planMax) * 100}%`,
                            }}
                          />
                        </div>
                        <span className="pipeline-bar-value">
                          {plan.subscribers}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </>
        )}
      </section>

      <div className="overview-grid">
        <section className="panel" aria-labelledby="activity-title">
          <div className="panel-head">
            <div>
              <h2 className="panel-title" id="activity-title">
                Recent activity
              </h2>
              <p className="panel-sub">Latest audited actions.</p>
            </div>
            <Link to="/app/platform/audit-logs" className="panel-link">
              Audit log
            </Link>
          </div>

          {data.recentActivity.length === 0 ? (
            <p className="muted-small">No activity recorded yet.</p>
          ) : (
            <div className="audit-list">
              {data.recentActivity.map((event) => (
                <div key={event.id} className="audit-entry">
                  <div className="audit-time">
                    {new Date(event.createdAt).toLocaleString("en-IN", {
                      month: "short",
                      day: "numeric",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </div>
                  <div className="audit-body">
                    <div className="audit-action">{event.action}</div>
                    <div className="audit-meta">
                      {event.resourceType}
                      {event.actorName ? ` · ${event.actorName}` : ""}
                    </div>
                  </div>
                  <span className={`status-pill ${event.outcome}`}>
                    {event.outcome}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="panel" aria-labelledby="pipeline-title">
          <div className="panel-head">
            <div>
              <h2 className="panel-title" id="pipeline-title">
                Onboarding pipeline
              </h2>
              <p className="panel-sub">Enquiries through to active tenants.</p>
            </div>
          </div>

          <div className="pipeline-bars">
            {pipeline.map((stage) => (
              <div key={stage.label} className="pipeline-bar">
                <span className="pipeline-bar-label">{stage.label}</span>
                <div className="pipeline-bar-track">
                  <div
                    className="pipeline-bar-fill"
                    style={{ width: `${(stage.value / pipelineMax) * 100}%` }}
                  />
                </div>
                <span className="pipeline-bar-value">{stage.value}</span>
              </div>
            ))}
          </div>

          <dl className="meta-grid" style={{ marginTop: "1.25rem" }}>
            <div className="meta-item">
              <dt>Awaiting onboarding</dt>
              <dd>{data.organizations.awaitingOnboarding}</dd>
            </div>
            <div className="meta-item">
              <dt>Suspended</dt>
              <dd>{data.organizations.suspended}</dd>
            </div>
            <div className="meta-item">
              <dt>Archived</dt>
              <dd>{data.organizations.archived}</dd>
            </div>
          </dl>
        </section>
      </div>

      <div className="overview-grid">
        <section className="panel" aria-labelledby="attention-title">
          <div className="panel-head">
            <div>
              <h2 className="panel-title" id="attention-title">
                Attention required
              </h2>
              <p className="panel-sub">
                Derived from live records — not decorative alerts.
              </p>
            </div>
          </div>

          {data.attention.length === 0 ? (
            <p className="muted-small">
              Nothing needs attention right now.
            </p>
          ) : (
            <ul className="attention-list">
              {data.attention.map((item) => (
                <li key={item.id}>
                  <Link to={item.href}>{item.label}</Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="panel" aria-labelledby="recent-orgs-title">
          <div className="panel-head">
            <div>
              <h2 className="panel-title" id="recent-orgs-title">
                Newest organizations
              </h2>
              <p className="panel-sub">Most recently created tenants.</p>
            </div>
            <Link to="/app/platform/organizations" className="panel-link">
              All organizations
            </Link>
          </div>

          {data.recentOrganizations.length === 0 ? (
            <p className="muted-small">No organizations yet.</p>
          ) : (
            <div className="members-list">
              {data.recentOrganizations.map((organization) => (
                <div key={organization.id} className="member-row">
                  <div className="member-avatar" aria-hidden="true">
                    {organization.name.charAt(0).toUpperCase()}
                  </div>
                  <div className="member-info">
                    <Link
                      to={`/app/platform/organizations/${organization.id}`}
                      className="member-name"
                      style={{ textDecoration: "none" }}
                    >
                      {organization.name}
                    </Link>
                    <div className="member-email">
                      {organization.schoolCount} school
                      {organization.schoolCount === 1 ? "" : "s"} ·{" "}
                      {organization.branchCount} branch
                      {organization.branchCount === 1 ? "" : "es"}
                    </div>
                  </div>
                  <span className={`status-pill ${organization.status}`}>
                    {organization.status}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      <p className="muted-small" style={{ marginTop: "1.5rem" }}>
        Metrics are computed server-side for the selected window. Values that are
        not tracked yet are shown as an em dash instead of a placeholder number.
      </p>
    </>
  );
}
