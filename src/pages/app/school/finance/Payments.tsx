import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useQuery } from "convex/react";
import { useState } from "react";
import {
  formatDay,
  formatDateTime,
  PageLoading,
  PermissionNotice,
  StatusPill,
  useSchoolContext,
} from "../shared";
import { formatMinor, PAYMENT_METHOD_LABELS } from "./finance-shared";

export default function Payments() {
  const { organizationId, schoolId, can } = useSchoolContext();
  const [method, setMethod] = useState("");
  const [receiptNumber, setReceiptNumber] = useState("");
  const [page, setPage] = useState(1);

  const data = useQuery(
    api.finance.payments,
    organizationId && schoolId
      ? {
          organizationId,
          schoolId,
          ...(method ? { method } : {}),
          page,
          pageSize: 25,
        }
      : "skip",
  );

  if (!can("finance.read")) {
    return (
      <>
        <header className="page-head">
          <div>
            <p className="page-eyebrow">Finance</p>
            <h1 className="page-title">Payments.</h1>
          </div>
        </header>
        <PermissionNotice action="view payments" />
      </>
    );
  }

  if (data === undefined) return <PageLoading label="Loading payments…" />;

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">Finance</p>
          <h1 className="page-title">Payments.</h1>
          <p className="page-lead">
            Manual fee payments recorded against issued invoices. Every
            recorded payment issues a unique receipt number.
          </p>
        </div>
      </header>

      {can("finance.receipt.read") ? (
        <section className="panel" aria-label="Find a receipt" style={{ marginBottom: "1.5rem" }}>
          <h2 className="panel-title">Find a receipt</h2>
          <div className="form-grid">
            <div className="field">
              <label htmlFor="receipt-number">Receipt number</label>
              <input
                id="receipt-number"
                value={receiptNumber}
                onChange={(event) =>
                  setReceiptNumber(event.target.value.toUpperCase())
                }
                placeholder="RCP-000001"
                autoCapitalize="characters"
              />
            </div>
          </div>
          {receiptNumber.trim() ? (
            <ReceiptView
              organizationId={organizationId!}
              schoolId={schoolId!}
              receiptNumber={receiptNumber.trim()}
            />
          ) : (
            <p className="cell-sub">
              Enter a receipt number to view and print it. Receipts are only
              generated for recorded payments.
            </p>
          )}
        </section>
      ) : null}

      <div className="table-tools">
        <select
          className="table-filter"
          aria-label="Filter by method"
          value={method}
          onChange={(event) => {
            setMethod(event.target.value);
            setPage(1);
          }}
        >
          <option value="">All methods</option>
          {Object.entries(PAYMENT_METHOD_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </div>

      {data.total === 0 ? (
        <div className="empty-state">
          <h2>No payments recorded</h2>
          <p>
            Payments are recorded from an invoice — open an issued invoice and
            choose “Record payment”.
          </p>
        </div>
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <caption className="sr-only">Recorded payments</caption>
            <thead>
              <tr>
                <th scope="col">Receipt</th>
                <th scope="col">Invoice</th>
                <th scope="col">Student</th>
                <th scope="col">Amount</th>
                <th scope="col">Method</th>
                <th scope="col">Date</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((payment) => (
                <tr key={payment.id}>
                  <td>
                    {payment.receiptNumber ? (
                      <button
                        type="button"
                        className="table-action"
                        onClick={() => setReceiptNumber(payment.receiptNumber!)}
                      >
                        <code>{payment.receiptNumber}</code>
                      </button>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td>
                    <code>{payment.invoiceNumber}</code>
                  </td>
                  <td>
                    <div className="cell-name">{payment.studentName}</div>
                  </td>
                  <td>{formatMinor(payment.amountMinor)}</td>
                  <td>
                    {PAYMENT_METHOD_LABELS[payment.method] ?? payment.method}
                  </td>
                  <td>{formatDay(payment.paymentDate)}</td>
                  <td>
                    <StatusPill status={payment.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {data.total > 25 ? (
        <div className="actions-row" style={{ marginTop: "1rem" }}>
          <button
            type="button"
            className="table-action"
            disabled={page <= 1}
            onClick={() => setPage((value) => Math.max(1, value - 1))}
          >
            Previous
          </button>
          <span className="cell-sub">
            Page {data.page} of {data.totalPages}
          </span>
          <button
            type="button"
            className="table-action"
            disabled={page >= data.totalPages}
            onClick={() => setPage((value) => value + 1)}
          >
            Next
          </button>
        </div>
      ) : null}
    </>
  );
}

function ReceiptView({
  organizationId,
  schoolId,
  receiptNumber,
}: {
  organizationId: Id<"organizations">;
  schoolId: Id<"schools">;
  receiptNumber: string;
}) {
  const data = useQuery(api.finance.receiptDetail, {
    organizationId,
    schoolId,
    receiptNumber,
  });

  if (data === undefined) return <PageLoading label="Loading receipt…" />;
  if (!data.receipt) {
    return (
      <p className="field-error" role="alert">
        No receipt with that number exists in this school.
      </p>
    );
  }

  return (
    <div className="panel" style={{ marginTop: "1rem", background: "#FFFDF8" }} aria-label="Receipt">
      <h3 className="panel-title">Fee receipt</h3>
      <div className="form-grid">
        <div className="field">
          <span className="field-hint">School</span>
          <p>{data.school?.name ?? "—"}</p>
        </div>
        <div className="field">
          <span className="field-hint">Receipt number</span>
          <p>
            <code>{data.receipt.number}</code>
          </p>
        </div>
        <div className="field">
          <span className="field-hint">Student</span>
          <p>
            {data.student?.name ?? "—"} ({data.student?.admissionNumber ?? "—"})
          </p>
        </div>
        <div className="field">
          <span className="field-hint">Invoice</span>
          <p>
            <code>{data.invoice?.number ?? "—"}</code>
          </p>
        </div>
        <div className="field">
          <span className="field-hint">Amount received</span>
          <p>
            <strong>{formatMinor(data.receipt.amountMinor)}</strong>
          </p>
        </div>
        <div className="field">
          <span className="field-hint">Method</span>
          <p>
            {data.payment
              ? (PAYMENT_METHOD_LABELS[data.payment.method] ??
                data.payment.method)
              : "—"}
            {data.payment?.reference ? ` · ${data.payment.reference}` : ""}
          </p>
        </div>
        <div className="field">
          <span className="field-hint">Payment date</span>
          <p>{data.payment ? formatDay(data.payment.paymentDate) : "—"}</p>
        </div>
        <div className="field">
          <span className="field-hint">Invoice balance after this payment</span>
          <p>
            {formatMinor(data.invoice?.outstandingMinor)} outstanding of{" "}
            {formatMinor(data.invoice?.totalMinor)}
          </p>
        </div>
        <div className="field">
          <span className="field-hint">Issued</span>
          <p>{formatDateTime(data.receipt.issuedAt)}</p>
        </div>
      </div>
      {data.payment?.status === "reversed" ? (
        <p className="notice" role="status">
          The underlying payment has been reversed. This receipt is preserved
          for history.
        </p>
      ) : null}
      <div className="actions-row">
        <button
          type="button"
          className="btn btn--primary btn--sm"
          onClick={() => window.print()}
        >
          Print receipt
        </button>
      </div>
    </div>
  );
}
