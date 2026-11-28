import { api } from "@/convex/_generated/api";
import { useQuery } from "convex/react";
import { Link } from "react-router";
import {
  formatDay,
  PageLoading,
  PermissionNotice,
  useSchoolContext,
} from "./shared";
import { formatMinor, PAYMENT_METHOD_LABELS } from "./finance/finance-shared";

export default function FinanceOverview() {
  const { organizationId, schoolId, can, search } = useSchoolContext();

  const data = useQuery(
    api.finance.financeDashboard,
    organizationId && schoolId
      ? { organizationId, schoolId }
      : "skip",
  );

  if (!can("finance.read")) {
    return (
      <>
        <header className="page-head">
          <div>
            <p className="page-eyebrow">Finance</p>
            <h1 className="page-title">School finance.</h1>
          </div>
        </header>
        <PermissionNotice action="view school finance" />
      </>
    );
  }

  if (data === undefined) {
    return <PageLoading label="Loading finance overview…" />;
  }

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">Finance</p>
          <h1 className="page-title">School finance.</h1>
          <p className="page-lead">
            Fee collection for this school — invoiced amounts, payments
            received, balances still outstanding and overdue accounts. All
            values come from recorded invoices and payments.
          </p>
        </div>
        <div className="page-head-actions">
          <Link
            className="btn btn--primary btn--sm"
            to={`/app/school/finance/invoices${search}`}
          >
            View invoices
          </Link>
        </div>
      </header>

      {data.empty ? (
        <div className="empty-state">
          <h2>No invoices yet</h2>
          <p>
            Create fee components and a fee structure, then generate invoices
            for enrolled students. Everything on this page is calculated from
            those records.
          </p>
          <div className="actions-row">
            <Link
              className="btn btn--primary btn--sm"
              to={`/app/school/finance/fee-structures${search}`}
            >
              Set up fees
            </Link>
          </div>
        </div>
      ) : (
        <>
          <div className="kpi-grid">
            <div className="kpi-card">
              <div className="kpi-head">
                <span className="kpi-title">Total invoiced</span>
              </div>
              <p className="kpi-value">{formatMinor(data.invoicedMinor)}</p>
            </div>
            <div className="kpi-card">
              <div className="kpi-head">
                <span className="kpi-title">Payments received</span>
              </div>
              <p className="kpi-value">{formatMinor(data.collectedMinor)}</p>
            </div>
            <div className="kpi-card">
              <div className="kpi-head">
                <span className="kpi-title">Outstanding</span>
              </div>
              <p className="kpi-value">{formatMinor(data.outstandingMinor)}</p>
            </div>
            <div className="kpi-card">
              <div className="kpi-head">
                <span className="kpi-title">Overdue</span>
              </div>
              <p className="kpi-value">{formatMinor(data.overdueMinor)}</p>
              <p className="kpi-sub">
                {data.overdueCount} invoice{data.overdueCount === 1 ? "" : "s"}
              </p>
            </div>
            <div className="kpi-card">
              <div className="kpi-head">
                <span className="kpi-title">Partly paid</span>
              </div>
              <p className="kpi-value">{data.partiallyPaid}</p>
            </div>
            <div className="kpi-card">
              <div className="kpi-head">
                <span className="kpi-title">Unpaid</span>
              </div>
              <p className="kpi-value">{data.unpaid}</p>
            </div>
            <div className="kpi-card">
              <div className="kpi-head">
                <span className="kpi-title">Approved concessions</span>
              </div>
              <p className="kpi-value">
                {formatMinor(data.approvedConcessionMinor)}
              </p>
              <p className="kpi-sub">
                {data.pendingConcessionCount} awaiting decision
              </p>
            </div>
            <div className="kpi-card">
              <div className="kpi-head">
                <span className="kpi-title">Refunded</span>
              </div>
              <p className="kpi-value">{formatMinor(data.refundedMinor)}</p>
              <p className="kpi-sub">
                {data.pendingRefundCount} pending request
                {data.pendingRefundCount === 1 ? "" : "s"}
              </p>
            </div>
          </div>

          <section className="panel" aria-label="Recent payments">
            <h2 className="panel-title">Recent payments</h2>
            {data.recentPayments.length === 0 ? (
              <p className="cell-sub">
                No payments recorded yet. Payments appear here once they are
                recorded against an issued invoice.
              </p>
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <caption className="sr-only">Recent payments</caption>
                  <thead>
                    <tr>
                      <th scope="col">Invoice</th>
                      <th scope="col">Amount</th>
                      <th scope="col">Method</th>
                      <th scope="col">Date</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.recentPayments.map((payment) => (
                      <tr key={payment.id}>
                        <td>
                          <Link
                            className="table-action"
                            to={`/app/school/finance/invoices${search}`}
                          >
                            {payment.invoiceNumber}
                          </Link>
                        </td>
                        <td>{formatMinor(payment.amountMinor)}</td>
                        <td>
                          {PAYMENT_METHOD_LABELS[payment.method] ??
                            payment.method}
                        </td>
                        <td>{formatDay(payment.paymentDate)}</td>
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
