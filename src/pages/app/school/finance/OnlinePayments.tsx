import { api } from "@/convex/_generated/api";
import { useQuery } from "convex/react";
import { useState } from "react";
import {
  formatDay,
  PageLoading,
  PermissionNotice,
  useSchoolContext,
} from "../shared";
import { formatMinor, PAYMENT_METHOD_LABELS } from "./finance-shared";

function dayStart(input: string): number | undefined {
  if (!input) return undefined;
  const value = Date.parse(`${input}T00:00:00.000Z`);
  return Number.isNaN(value) ? undefined : value;
}

function dayEnd(input: string): number | undefined {
  if (!input) return undefined;
  const value = Date.parse(`${input}T23:59:59.999Z`);
  return Number.isNaN(value) ? undefined : value;
}

export default function OnlinePayments() {
  const { organizationId, schoolId, can } = useSchoolContext();
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [status, setStatus] = useState("all");
  const [method, setMethod] = useState("all");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);

  const result = useQuery(
    api.payments.onlinePaymentsDashboard,
    organizationId && schoolId
      ? {
          organizationId,
          schoolId,
          from: dayStart(from),
          to: dayEnd(to),
          status,
          method,
          search: search.trim() ? search.trim() : undefined,
          page,
          pageSize: 20,
        }
      : "skip",
  );

  if (!can("finance.read")) {
    return (
      <>
        <header className="page-head">
          <div>
            <p className="page-eyebrow">Finance</p>
            <h1 className="page-title">Online payments.</h1>
          </div>
        </header>
        <PermissionNotice action="view online payments" />
      </>
    );
  }

  if (result === undefined) {
    return <PageLoading label="Loading online payments…" />;
  }

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">Finance</p>
          <h1 className="page-title">Online payments.</h1>
          <p className="page-lead">
            Collections settled into this school's own Razorpay account. Manual
            entries stay in the Payments ledger.
          </p>
        </div>
        <div className="page-head-actions">
          <span
            className={`status-pill ${
              result.gateway.status === "active"
                ? "status-pill--success"
                : "status-pill--muted"
            }`}
          >
            {result.gateway.status === "active"
              ? "Gateway active"
              : result.gateway.configured
                ? "Gateway inactive"
                : "Gateway not configured"}
          </span>
        </div>
      </header>

      <section className="metric-grid" aria-label="Totals">
        <div className="metric-card">
          <span className="metric-label">Online collected</span>
          <span className="metric-value">
            {formatMinor(result.totals.collectedMinor, result.currency)}
          </span>
          <span className="metric-note">settled in this period</span>
        </div>
        <div className="metric-card">
          <span className="metric-label">Successful payments</span>
          <span className="metric-value">{result.totals.paymentCount}</span>
          <span className="metric-note">matching these filters</span>
        </div>
        <div className="metric-card">
          <span className="metric-label">Pending / failed</span>
          <span className="metric-value">
            {result.totals.pendingCount} / {result.totals.failedCount}
          </span>
          <span className="metric-note">checkout orders</span>
        </div>
        <div className="metric-card">
          <span className="metric-label">Refunds (approved)</span>
          <span className="metric-value">
            {formatMinor(result.totals.refundedMinor, result.currency)}
          </span>
          <span className="metric-note">
            {result.totals.refundCount} refund
            {result.totals.refundCount === 1 ? "" : "s"}
          </span>
        </div>
      </section>

      <section
        className="panel"
        aria-label="Filters"
        style={{ marginBottom: "1.5rem" }}
      >
        <div className="form-grid">
          <div className="field">
            <label htmlFor="online-from">From</label>
            <input
              id="online-from"
              type="date"
              value={from}
              onChange={(event) => {
                setFrom(event.target.value);
                setPage(1);
              }}
            />
          </div>
          <div className="field">
            <label htmlFor="online-to">To</label>
            <input
              id="online-to"
              type="date"
              value={to}
              onChange={(event) => {
                setTo(event.target.value);
                setPage(1);
              }}
            />
          </div>
          <div className="field">
            <label htmlFor="online-status">Status</label>
            <select
              id="online-status"
              value={status}
              onChange={(event) => {
                setStatus(event.target.value);
                setPage(1);
              }}
            >
              <option value="all">All</option>
              <option value="succeeded">Succeeded</option>
              <option value="reversed">Reversed</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="online-method">Method</label>
            <select
              id="online-method"
              value={method}
              onChange={(event) => {
                setMethod(event.target.value);
                setPage(1);
              }}
            >
              <option value="all">All</option>
              {Object.entries(PAYMENT_METHOD_LABELS).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="online-search">Search</label>
            <input
              id="online-search"
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                setPage(1);
              }}
              placeholder="Invoice or transaction reference"
            />
          </div>
        </div>
      </section>

      <div className="split" style={{ marginBottom: "1.5rem" }}>
        <section className="panel" aria-label="Payment methods">
          <h2 className="panel-title">Method breakdown</h2>
          {result.methods.length === 0 ? (
            <p className="cell-sub">No online payments in this period.</p>
          ) : (
            <ul className="stat-list">
              {result.methods.map((row) => (
                <li key={row.method}>
                  <span>{PAYMENT_METHOD_LABELS[row.method] ?? row.method}</span>
                  <span>
                    {row.count} · {formatMinor(row.amountMinor, result.currency)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="panel" aria-label="Monthly trend">
          <h2 className="panel-title">Monthly collections</h2>
          {result.monthly.length === 0 ? (
            <p className="cell-sub">Nothing collected yet.</p>
          ) : (
            <ul className="stat-list">
              {result.monthly.map((row) => (
                <li key={row.month}>
                  <span>{row.month}</span>
                  <span>
                    {row.count} · {formatMinor(row.amountMinor, result.currency)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <section className="panel" aria-label="Transactions">
        <div className="panel-head">
          <div>
            <h2 className="panel-title">Transactions</h2>
            <p className="panel-sub">
              {result.payments.total} matching payment
              {result.payments.total === 1 ? "" : "s"}.
            </p>
          </div>
        </div>

        {result.payments.items.length === 0 ? (
          <p className="cell-sub">No online payments match these filters.</p>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">Date</th>
                  <th scope="col">Invoice</th>
                  <th scope="col">Method</th>
                  <th scope="col">Reference</th>
                  <th scope="col">Amount</th>
                  <th scope="col">Status</th>
                </tr>
              </thead>
              <tbody>
                {result.payments.items.map((row) => (
                  <tr key={row.id}>
                    <td>{formatDay(row.paymentDate)}</td>
                    <td>{row.invoiceNumber ?? "—"}</td>
                    <td>{PAYMENT_METHOD_LABELS[row.method] ?? row.method}</td>
                    <td>
                      <code>{row.providerPaymentId ?? row.reference ?? "—"}</code>
                    </td>
                    <td>{formatMinor(row.amountMinor, result.currency)}</td>
                    <td>
                      <span
                        className={`status-pill ${
                          row.status === "recorded"
                            ? "status-pill--success"
                            : "status-pill--muted"
                        }`}
                      >
                        {row.status === "recorded" ? "Succeeded" : "Reversed"}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {result.payments.totalPages > 1 ? (
          <div className="actions-row">
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              disabled={page <= 1}
              onClick={() => setPage(Math.max(1, page - 1))}
            >
              Previous
            </button>
            <span className="cell-sub">
              Page {result.payments.page} of {result.payments.totalPages}
            </span>
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              disabled={page >= result.payments.totalPages}
              onClick={() => setPage(page + 1)}
            >
              Next
            </button>
          </div>
        ) : null}
      </section>

      {result.orders.length > 0 ? (
        <section
          className="panel"
          aria-label="Recent attempts"
          style={{ marginTop: "1.5rem" }}
        >
          <h2 className="panel-title">Recent checkout attempts</h2>
          <ul className="stat-list">
            {result.orders.map((order) => (
              <li key={order.id}>
                <span>
                  {formatDay(order.createdAt)} ·{" "}
                  <code>{order.providerOrderId.slice(-10)}</code>
                </span>
                <span>
                  {formatMinor(order.amountMinor, order.currency)} ·{" "}
                  {order.status}
                  {order.failureReason ? ` — ${order.failureReason}` : ""}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </>
  );
}
