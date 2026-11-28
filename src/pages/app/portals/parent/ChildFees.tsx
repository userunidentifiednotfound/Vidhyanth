import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import PayNowButton from "@/components/PayNowButton";
import { useQuery } from "convex/react";
import { useParams } from "react-router";
import { PageLoading, formatDay, useSchoolContext } from "../../school/shared";
import {
  INVOICE_STATUS_LABELS,
  PAYMENT_METHOD_LABELS,
  formatMinor,
} from "../../school/finance/finance-shared";
import { PortalEmpty, PortalHead, TabsNav } from "../shared";
import { childTabItems } from "./childNav";

export default function ParentChildFees() {
  const { organizationId, schoolId, href } = useSchoolContext();
  const { studentId } = useParams();

  const data = useQuery(
    api.portals.parentChildFees,
    organizationId && schoolId && studentId
      ? {
          organizationId,
          schoolId,
          studentId: studentId as Id<"students">,
        }
      : "skip",
  );

  if (!organizationId || !schoolId || data === undefined) {
    return <PageLoading label="Loading fee information…" />;
  }

  const money = (value: number) => formatMinor(value, data.totals.currency);

  return (
    <>
      <PortalHead
        eyebrow="Parent workspace"
        title={`School fees — ${data.studentName}`}
        lead="Read-only fee information calculated by the school's finance system. Payments are recorded by the school office; this page cannot change any amount."
      />

      <TabsNav items={childTabItems(href, studentId ?? "")} />

      <div className="notice" role="status">
        Payment happens through the school office. Vidhyanth does not process
        online payments for this school, so use the receipts below to verify
        amounts recorded by the office.
      </div>

      <div className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-head">
            <span className="kpi-title">Invoiced</span>
          </div>
          <p className="kpi-value" style={{ fontSize: "1.4rem" }}>
            {money(data.totals.invoicedMinor)}
          </p>
          <p className="kpi-sub">Across {data.invoices.length} invoices</p>
        </div>
        <div className="kpi-card">
          <div className="kpi-head">
            <span className="kpi-title">Paid</span>
          </div>
          <p className="kpi-value" style={{ fontSize: "1.4rem" }}>
            {money(data.totals.paidMinor)}
          </p>
          <p className="kpi-sub">Recorded by the school</p>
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

      <section>
        <h2>Invoices</h2>
        {data.invoices.length === 0 ? (
          <PortalEmpty
            title="No invoices yet"
            body="Issued fee invoices for this student appear here."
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
                    <td>
                      {invoice.number}
                      <div className="muted-small">
                        {invoice.lines.map((line) => line.name).join(", ")}
                      </div>
                    </td>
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
      </section>

      <section>
        <h2>Payments &amp; receipts</h2>
        {data.payments.length === 0 ? (
          <PortalEmpty
            title="No payments recorded"
            body="Payments recorded by the school office appear here with their receipts."
          />
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th scope="col">Date</th>
                  <th scope="col">Amount</th>
                  <th scope="col">Method</th>
                  <th scope="col">Receipt</th>
                  <th scope="col">Status</th>
                </tr>
              </thead>
              <tbody>
                {data.payments.map((payment) => (
                  <tr key={payment.id}>
                    <td>{formatDay(payment.paymentDate)}</td>
                    <td>{money(payment.amountMinor)}</td>
                    <td>
                      {PAYMENT_METHOD_LABELS[payment.method] ?? payment.method}
                    </td>
                    <td>{payment.receiptNumber ?? "—"}</td>
                    <td>
                      <span className={`status-pill ${payment.status}`}>
                        {payment.status}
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
