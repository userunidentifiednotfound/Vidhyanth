import { api } from "@/convex/_generated/api";
import { downloadTextFile, toCsv } from "@/lib/csv";
import { useQuery } from "convex/react";
import { useState } from "react";
import { formatDay, PageLoading, PermissionNotice, useSchoolContext } from "../shared";
import { formatMinor, PAYMENT_METHOD_LABELS } from "./finance-shared";

export default function FinanceReports() {
  const { organizationId, schoolId, can } = useSchoolContext();
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");

  const fromMs = from ? daysAgo(from) : undefined;
  const toMs = to ? endOfDay(to) : undefined;

  const data = useQuery(
    api.finance.financeReports,
    organizationId && schoolId
      ? {
          organizationId,
          schoolId,
          ...(fromMs !== undefined ? { from: fromMs } : {}),
          ...(toMs !== undefined ? { to: toMs } : {}),
        }
      : "skip",
  );

  if (!can("finance.report")) {
    return (
      <>
        <header className="page-head">
          <div>
            <p className="page-eyebrow">Finance</p>
            <h1 className="page-title">Reports.</h1>
          </div>
        </header>
        <PermissionNotice action="view finance reports" />
      </>
    );
  }

  if (data === undefined) return <PageLoading label="Loading reports…" />;

  const hasData = data.totals.invoicedMinor > 0;

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">Finance</p>
          <h1 className="page-title">Finance reports.</h1>
          <p className="page-lead">
            Collection summaries calculated from recorded invoices and payments.
            Cancelled invoices are excluded; refunds are reported separately and
            never deducted silently from collections.
          </p>
        </div>
      </header>

      <section className="panel" aria-label="Date filters" style={{ marginBottom: "1.5rem" }}>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="report-from">From</label>
            <input
              id="report-from"
              type="date"
              value={from}
              onChange={(event) => setFrom(event.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="report-to">To</label>
            <input
              id="report-to"
              type="date"
              value={to}
              onChange={(event) => setTo(event.target.value)}
            />
          </div>
        </div>
        <p className="cell-sub">
          Date filters apply to payment collection. Leave empty to include all
          recorded payments.
        </p>
        <div
          style={{
            display: "flex",
            justifyContent: "flex-end",
            marginTop: "0.75rem",
          }}
        >
          <button
            type="button"
            className="btn btn--primary btn--sm"
            onClick={() => exportReceivables(data)}
            disabled={data.outstanding.length === 0}
          >
            Export receivables CSV
          </button>
        </div>
        <p className="cell-sub">
          Exports require the finance report permission. Cell values are
          sanitized so spreadsheet formulas cannot be injected.
        </p>
      </section>

      {!hasData ? (
        <div className="empty-state">
          <h2>No financial data yet</h2>
          <p>
            Reports appear once you generate invoices and record payments.
            Nothing here is estimated — every number comes from real records.
          </p>
        </div>
      ) : (
        <>
          <div className="kpi-grid">
            <div className="kpi-card">
              <div className="kpi-head">
                <span className="kpi-title">Invoiced</span>
              </div>
              <p className="kpi-value">
                {formatMinor(data.totals.invoicedMinor)}
              </p>
            </div>
            <div className="kpi-card">
              <div className="kpi-head">
                <span className="kpi-title">Collected</span>
              </div>
              <p className="kpi-value">
                {formatMinor(data.totals.collectedMinor)}
              </p>
            </div>
            <div className="kpi-card">
              <div className="kpi-head">
                <span className="kpi-title">Refunded</span>
              </div>
              <p className="kpi-value">
                {formatMinor(data.totals.refundedMinor)}
              </p>
              <p className="kpi-sub">{data.refundedCount} approved refunds</p>
            </div>
          </div>

          <div className="overview-grid">
            <section className="panel" aria-label="Collection by method">
              <h2 className="panel-title">Collection by method</h2>
              {data.byMethod.length === 0 ? (
                <p className="cell-sub">No payments in this window.</p>
              ) : (
                <div className="table-wrap">
                  <table className="data-table">
                    <caption className="sr-only">Collection by payment method</caption>
                    <thead>
                      <tr>
                        <th scope="col">Method</th>
                        <th scope="col">Collected</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.byMethod.map((row) => (
                        <tr key={row.method}>
                          <td>
                            {PAYMENT_METHOD_LABELS[row.method] ?? row.method}
                          </td>
                          <td>{formatMinor(row.amountMinor)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <section className="panel" aria-label="Collection by class">
              <h2 className="panel-title">Collection by class</h2>
              {data.byClass.length === 0 ? (
                <p className="cell-sub">No invoices in this scope.</p>
              ) : (
                <div className="table-wrap">
                  <table className="data-table">
                    <caption className="sr-only">Collection by class</caption>
                    <thead>
                      <tr>
                        <th scope="col">Class</th>
                        <th scope="col">Invoiced</th>
                        <th scope="col">Collected</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.byClass.map((row) => (
                        <tr key={row.name}>
                          <td>{row.name}</td>
                          <td>{formatMinor(row.invoicedMinor)}</td>
                          <td>{formatMinor(row.collectedMinor)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>

          <section className="panel" aria-label="Collection by fee component" style={{ marginTop: "1.5rem" }}>
            <h2 className="panel-title">Collection by fee component</h2>
            {data.byComponent.length === 0 ? (
              <p className="cell-sub">No payments to attribute in this window.</p>
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <caption className="sr-only">Collection by fee component</caption>
                  <thead>
                    <tr>
                      <th scope="col">Component</th>
                      <th scope="col">Collected</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.byComponent.map((row) => (
                      <tr key={row.code}>
                        <td>
                          <code>{row.code}</code>
                        </td>
                        <td>{formatMinor(row.amountMinor)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <p className="cell-sub" style={{ marginTop: "0.75rem" }}>
              Payments are attributed across invoice lines proportionally to
              each line amount; the last line absorbs rounding.
            </p>
          </section>

          <section className="panel" aria-label="Daily collection" style={{ marginTop: "1.5rem" }}>
            <h2 className="panel-title">Daily collection</h2>
            {data.daily.length === 0 ? (
              <p className="cell-sub">No payments in the selected window.</p>
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <caption className="sr-only">Daily collection</caption>
                  <thead>
                    <tr>
                      <th scope="col">Day</th>
                      <th scope="col">Collected</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.daily.map((row) => (
                      <tr key={row.day}>
                        <td>{row.day}</td>
                        <td>{formatMinor(row.amountMinor)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="panel" aria-label="Outstanding receivables" style={{ marginTop: "1.5rem" }}>
            <h2 className="panel-title">Outstanding receivables</h2>
            {data.outstanding.length === 0 ? (
              <p className="cell-sub">
                Every issued invoice is fully paid. Nothing is outstanding.
              </p>
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <caption className="sr-only">Outstanding invoices</caption>
                  <thead>
                    <tr>
                      <th scope="col">Invoice</th>
                      <th scope="col">Student</th>
                      <th scope="col">Due</th>
                      <th scope="col">Days overdue</th>
                      <th scope="col">Outstanding</th>
                      <th scope="col">Late fees</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.outstanding.map((row) => (
                      <tr key={row.id}>
                        <td>
                          <code>{row.number}</code>
                        </td>
                        <td>
                          <div className="cell-name">{row.studentName}</div>
                          <div className="cell-sub">{row.admissionNumber}</div>
                        </td>
                        <td>{formatDay(row.dueDate)}</td>
                        <td>{row.daysOverdue > 0 ? row.daysOverdue : "—"}</td>
                        <td>{formatMinor(row.outstandingMinor)}</td>
                        <td>
                          {row.lateFeeMinor > 0
                            ? formatMinor(row.lateFeeMinor)
                            : "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </>
  );
}

/** Exports the already-authorized receivables rows; no extra data is fetched. */
function exportReceivables(report: {
  outstanding: readonly {
    number: string;
    studentName: string;
    admissionNumber: string;
    dueDate: number;
    daysOverdue: number;
    outstandingMinor: number;
    lateFeeMinor: number;
  }[];
}) {
  const rows = report.outstanding.slice(0, 500).map((row) => ({
    invoice: row.number,
    student: row.studentName,
    admission_number: row.admissionNumber,
    due_date: new Date(row.dueDate).toISOString().slice(0, 10),
    days_overdue: row.daysOverdue,
    outstanding: (row.outstandingMinor / 100).toFixed(2),
    late_fee: (row.lateFeeMinor / 100).toFixed(2),
  }));
  downloadTextFile(
    `receivables-${new Date().toISOString().slice(0, 10)}.csv`,
    toCsv(
      [
        "invoice",
        "student",
        "admission_number",
        "due_date",
        "days_overdue",
        "outstanding",
        "late_fee",
      ],
      rows,
    ),
  );
}

function daysAgo(value: string): number {
  const [year, month, day] = value.split("-").map(Number);
  return Date.UTC(year, month - 1, day);
}

function endOfDay(value: string): number {
  const [year, month, day] = value.split("-").map(Number);
  return Date.UTC(year, month - 1, day, 23, 59, 59);
}
