import { api } from "@/convex/_generated/api";
import PayNowButton from "@/components/PayNowButton";
import { useQuery } from "convex/react";
import { PageLoading, formatDay, useSchoolContext } from "../../school/shared";
import {
  INVOICE_STATUS_LABELS,
  formatMinor,
} from "../../school/finance/finance-shared";
import { PortalEmpty, PortalHead } from "../shared";

export default function StudentFees() {
  const { organizationId, schoolId, can } = useSchoolContext();
  const allowed = can("portal.student.fees");
  const data = useQuery(
    api.portals.studentFees,
    organizationId && schoolId && allowed ? { organizationId, schoolId } : "skip",
  );

  if (!organizationId || !schoolId) {
    return <PageLoading label="Loading fee information…" />;
  }

  // The server rejects without the opt-in permission; render an honest policy
  // state instead of an error wall. The backend check remains authoritative.
  if (!allowed) {
    return (
      <>
        <PortalHead
          eyebrow="Student workspace"
          title="My fees"
          lead="Fee visibility for students is switched off by your school's policy."
        />
        <PortalEmpty
          title="Fee information is not shared with students here"
          body="Your school has not enabled student fee visibility. Contact the school office for fee details."
        />
      </>
    );
  }

  if (data === undefined) {
    return <PageLoading label="Loading fee information…" />;
  }

  const money = (value: number) => formatMinor(value, data.totals.currency);

  return (
    <>
      <PortalHead
        eyebrow="Student workspace"
        title="My fees"
        lead={`Read-only fee information for ${data.studentName}. Amounts are calculated by the school's finance system.`}
      />

      <div className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-head">
            <span className="kpi-title">Invoiced</span>
          </div>
          <p className="kpi-value" style={{ fontSize: "1.4rem" }}>
            {money(data.totals.invoicedMinor)}
          </p>
        </div>
        <div className="kpi-card">
          <div className="kpi-head">
            <span className="kpi-title">Paid</span>
          </div>
          <p className="kpi-value" style={{ fontSize: "1.4rem" }}>
            {money(data.totals.paidMinor)}
          </p>
        </div>
        <div className="kpi-card">
          <div className="kpi-head">
            <span className="kpi-title">Outstanding</span>
          </div>
          <p className="kpi-value" style={{ fontSize: "1.4rem" }}>
            {money(data.totals.outstandingMinor)}
          </p>
          <p className="kpi-sub">
            {data.totals.overdueCount > 0
              ? `${data.totals.overdueCount} past the due date`
              : "Nothing overdue"}
          </p>
        </div>
      </div>

      {data.invoices.length === 0 ? (
        <PortalEmpty
          title="No invoices yet"
          body="Issued fee invoices appear here once your school generates them."
        />
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th scope="col">Invoice</th>
                <th scope="col">Status</th>
                <th scope="col">Total</th>
                <th scope="col">Paid</th>
                <th scope="col">Outstanding</th>
                <th scope="col">Due date</th>
                <th scope="col">Payment</th>
              </tr>
            </thead>
            <tbody>
              {data.invoices.map((invoice) => (
                <tr key={invoice.id}>
                  <td>{invoice.number}</td>
                  <td>
                    <span className={`status-pill ${invoice.status}`}>
                      {INVOICE_STATUS_LABELS[invoice.status] ?? invoice.status}
                    </span>
                    {invoice.overdue ? (
                      <span className="status-pill overdue"> overdue</span>
                    ) : null}
                  </td>
                  <td>{money(invoice.totalMinor)}</td>
                  <td>{money(invoice.paidMinor)}</td>
                  <td>{money(invoice.outstandingMinor)}</td>
                  <td>{formatDay(invoice.dueDate)}</td>
                  <td>
                    {invoice.outstandingMinor > 0 &&
                    invoice.status !== "cancelled" &&
                    invoice.status !== "draft" ? (
                      <PayNowButton
                        kind="school"
                        organizationId={organizationId}
                        schoolId={schoolId}
                        invoiceId={invoice.id}
                        amountMinor={invoice.outstandingMinor}
                        currency={data.totals.currency}
                        payeeName={data.studentName}
                        label="Pay now"
                      />
                    ) : (
                      <span className="muted-small">—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
