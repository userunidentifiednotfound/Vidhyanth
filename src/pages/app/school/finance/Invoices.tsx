import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { toast } from "sonner";
import {
  ConfirmButton,
  errorText,
  FieldError,
  formatDay,
  PageLoading,
  PermissionNotice,
  StatusPill,
  useSchoolContext,
} from "../shared";
import {
  formatMinor,
  INVOICE_STATUS_LABELS,
  PAYMENT_METHOD_LABELS,
  parseMinor,
} from "./finance-shared";

const STATUS_OPTIONS = [
  { value: "", label: "All statuses" },
  { value: "draft", label: "Draft" },
  { value: "issued", label: "Issued" },
  { value: "partially_paid", label: "Partly paid" },
  { value: "paid", label: "Paid" },
  { value: "cancelled", label: "Cancelled" },
];

export default function Invoices() {
  const { organizationId, schoolId, can, search } = useSchoolContext();
  const [status, setStatus] = useState("");
  const [term, setTerm] = useState("");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Id<"invoices"> | null>(null);

  const data = useQuery(
    api.finance.invoices,
    organizationId && schoolId
      ? {
          organizationId,
          schoolId,
          ...(status ? { status } : {}),
          ...(term.trim() ? { search: term.trim() } : {}),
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
            <h1 className="page-title">Invoices.</h1>
          </div>
        </header>
        <PermissionNotice action="view invoices" />
      </>
    );
  }

  if (data === undefined) return <PageLoading label="Loading invoices…" />;

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">Finance</p>
          <h1 className="page-title">Invoices.</h1>
          <p className="page-lead">
            Every invoice below was generated from a fee structure. Balances
            are recalculated on the server from recorded payments — the browser
            never sets them.
          </p>
        </div>
      </header>

      {selected ? (
        <InvoiceDetailPanel
          key={selected}
          organizationId={organizationId!}
          schoolId={schoolId!}
          invoiceId={selected}
          onClose={() => setSelected(null)}
        />
      ) : null}

      <div className="table-tools">
        <input
          type="search"
          className="table-search"
          placeholder="Search invoice number or student…"
          aria-label="Search invoices"
          value={term}
          onChange={(event) => {
            setTerm(event.target.value);
            setPage(1);
          }}
        />
        <select
          className="table-filter"
          aria-label="Filter by status"
          value={status}
          onChange={(event) => {
            setStatus(event.target.value);
            setPage(1);
          }}
        >
          {STATUS_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </div>

      {data.total === 0 ? (
        <div className="empty-state">
          <h2>No invoices match</h2>
          <p>
            {term || status
              ? "Clear the search or filters to see all invoices."
              : "Generate invoices from a fee structure to start collecting fees."}
          </p>
          {!term && !status ? (
            <div className="actions-row">
              <a
                className="btn btn--primary btn--sm"
                href={`/app/school/finance/fee-structures${search}`}
              >
                Open fee structures
              </a>
            </div>
          ) : null}
        </div>
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <caption className="sr-only">Invoices</caption>
            <thead>
              <tr>
                <th scope="col">Invoice</th>
                <th scope="col">Student</th>
                <th scope="col">Total</th>
                <th scope="col">Paid</th>
                <th scope="col">Outstanding</th>
                <th scope="col">Due</th>
                <th scope="col">Status</th>
                <th scope="col">Actions</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((invoice) => (
                <tr key={invoice.id}>
                  <td>
                    <div className="cell-name">
                      <code>{invoice.number}</code>
                    </div>
                    {invoice.overdue ? (
                      <div className="cell-sub">Overdue</div>
                    ) : null}
                  </td>
                  <td>
                    <div className="cell-name">{invoice.studentName}</div>
                    <div className="cell-sub">{invoice.admissionNumber}</div>
                  </td>
                  <td>{formatMinor(invoice.totalMinor)}</td>
                  <td>{formatMinor(invoice.paidMinor)}</td>
                  <td>{formatMinor(invoice.outstandingMinor)}</td>
                  <td>{formatDay(invoice.dueDate)}</td>
                  <td>
                    <StatusPill status={invoice.status} />
                  </td>
                  <td>
                    <button
                      type="button"
                      className="table-action"
                      onClick={() => setSelected(invoice.id)}
                    >
                      Open
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {data.total > 20 ? (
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

/* -------------------------------------------------------------------------- */
/* Invoice detail                                                             */
/* -------------------------------------------------------------------------- */

function InvoiceDetailPanel({
  organizationId,
  schoolId,
  invoiceId,
  onClose,
}: {
  organizationId: Id<"organizations">;
  schoolId: Id<"schools">;
  invoiceId: Id<"invoices">;
  onClose: () => void;
}) {
  const data = useQuery(api.finance.invoiceDetail, {
    organizationId,
    schoolId,
    invoiceId,
  });
  const issue = useMutation(api.finance.issueInvoice);
  const cancel = useMutation(api.finance.cancelInvoice);
  const [showPayment, setShowPayment] = useState(false);
  const [busy, setBusy] = useState(false);

  if (data === undefined) return <PageLoading label="Loading invoice…" />;

  const { invoice, student, payments, refunds } = data;

  return (
    <section className="panel" aria-label={`Invoice ${invoice.number}`} style={{ marginBottom: "1.5rem" }}>
      <div className="panel-head">
        <div>
          <h2 className="panel-title">
            Invoice <code>{invoice.number}</code>
          </h2>
          <p className="panel-sub">
            {student ? `${student.name} · ${student.admissionNumber}` : "Unknown student"} ·{" "}
            {INVOICE_STATUS_LABELS[invoice.status] ?? invoice.status}
            {invoice.overdue ? " · Overdue" : ""}
          </p>
        </div>
        <div className="actions-row">
          {invoice.status === "draft" && data.canIssue ? (
            <button
              type="button"
              className="btn btn--primary btn--sm"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await issue({ organizationId, schoolId, invoiceId });
                  toast.success("Invoice issued.");
                } catch (error) {
                  toast.error(errorText(error, "The invoice was not issued."));
                } finally {
                  setBusy(false);
                }
              }}
            >
              Issue invoice
            </button>
          ) : null}
          {invoice.status !== "draft" &&
          invoice.status !== "paid" &&
          invoice.status !== "cancelled" &&
          data.canRecordPayment ? (
            <button
              type="button"
              className="btn btn--primary btn--sm"
              onClick={() => setShowPayment((value) => !value)}
            >
              {showPayment ? "Close" : "Record payment"}
            </button>
          ) : null}
          {invoice.status !== "cancelled" &&
          invoice.status !== "paid" &&
          invoice.paidMinor === 0 &&
          data.canIssue ? (
            <ConfirmButton
              label="Cancel invoice"
              confirmLabel="Confirm cancel"
              description="Cancelling is permanent and audited."
              variant="button"
              busy={busy}
              onConfirm={async () => {
                setBusy(true);
                try {
                  await cancel({
                    organizationId,
                    schoolId,
                    invoiceId,
                    reason: "Cancelled from the finance console",
                  });
                  toast.success("Invoice cancelled.");
                } catch (error) {
                  toast.error(errorText(error, "The invoice was not cancelled."));
                } finally {
                  setBusy(false);
                }
              }}
            />
          ) : null}
          <button type="button" className="table-action" onClick={onClose}>
            Close
          </button>
        </div>
      </div>

      <div className="table-wrap">
        <table className="data-table">
          <caption className="sr-only">Invoice lines</caption>
          <thead>
            <tr>
              <th scope="col">Line</th>
              <th scope="col">Code</th>
              <th scope="col">Amount</th>
            </tr>
          </thead>
          <tbody>
            {invoice.lines.map((line, index) => (
              <tr key={`${line.code}-${index}`}>
                <td>{line.name}</td>
                <td>
                  <code>{line.code}</code>
                </td>
                <td>{formatMinor(line.amountMinor)}</td>
              </tr>
            ))}
            {invoice.lateFeeMinor > 0 ? (
              <tr>
                <td>Late fees</td>
                <td>
                  <code>LATE</code>
                </td>
                <td>{formatMinor(invoice.lateFeeMinor)}</td>
              </tr>
            ) : null}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={2}>Gross</td>
              <td>{formatMinor(invoice.grossMinor)}</td>
            </tr>
            {invoice.concessionMinor > 0 ? (
              <tr>
                <td colSpan={2}>Concessions</td>
                <td>−{formatMinor(invoice.concessionMinor)}</td>
              </tr>
            ) : null}
            <tr>
              <td colSpan={2}>
                <strong>Total</strong>
              </td>
              <td>
                <strong>{formatMinor(invoice.totalMinor)}</strong>
              </td>
            </tr>
            <tr>
              <td colSpan={2}>Paid</td>
              <td>{formatMinor(invoice.paidMinor)}</td>
            </tr>
            <tr>
              <td colSpan={2}>Outstanding</td>
              <td>{formatMinor(invoice.outstandingMinor)}</td>
            </tr>
          </tfoot>
        </table>
      </div>

      {showPayment ? (
        <RecordPaymentForm
          organizationId={organizationId}
          schoolId={schoolId}
          invoiceId={invoiceId}
          outstandingMinor={invoice.outstandingMinor}
          onDone={() => setShowPayment(false)}
        />
      ) : null}

      <h3 className="panel-title" style={{ marginTop: "1.25rem" }}>
        Payments
      </h3>
      {payments.length === 0 ? (
        <p className="cell-sub">No payments recorded against this invoice.</p>
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <caption className="sr-only">Payments</caption>
            <thead>
              <tr>
                <th scope="col">Amount</th>
                <th scope="col">Method</th>
                <th scope="col">Reference</th>
                <th scope="col">Date</th>
                <th scope="col">Receipt</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {payments.map((payment) => (
                <tr key={payment.id}>
                  <td>{formatMinor(payment.amountMinor)}</td>
                  <td>
                    {PAYMENT_METHOD_LABELS[payment.method] ?? payment.method}
                  </td>
                  <td className="cell-sub">{payment.reference ?? "—"}</td>
                  <td>{formatDay(payment.paymentDate)}</td>
                  <td>
                    {payment.receiptNumber ? (
                      <code>{payment.receiptNumber}</code>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td>
                    <StatusPill status={payment.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {refunds.length > 0 ? (
        <>
          <h3 className="panel-title" style={{ marginTop: "1.25rem" }}>
            Refund requests
          </h3>
          <div className="table-wrap">
            <table className="data-table">
              <caption className="sr-only">Refund requests</caption>
              <thead>
                <tr>
                  <th scope="col">Amount</th>
                  <th scope="col">Reason</th>
                  <th scope="col">Status</th>
                  <th scope="col">Requested</th>
                </tr>
              </thead>
              <tbody>
                {refunds.map((refund) => (
                  <tr key={refund.id}>
                    <td>{formatMinor(refund.amountMinor)}</td>
                    <td className="cell-sub">{refund.reason}</td>
                    <td>
                      <StatusPill status={refund.status} />
                    </td>
                    <td>{formatDay(refund.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : null}

    </section>
  );
}

/* -------------------------------------------------------------------------- */
/* Record payment                                                             */
/* -------------------------------------------------------------------------- */

function RecordPaymentForm({
  organizationId,
  schoolId,
  invoiceId,
  outstandingMinor,
  onDone,
}: {
  organizationId: Id<"organizations">;
  schoolId: Id<"schools">;
  invoiceId: Id<"invoices">;
  outstandingMinor: number;
  onDone: () => void;
}) {
  const record = useMutation(api.finance.recordPayment);
  const [amount, setAmount] = useState((outstandingMinor / 100).toString());
  const [method, setMethod] = useState("cash");
  const [reference, setReference] = useState("");
  const [paymentDate, setPaymentDate] = useState(
    new Date().toISOString().slice(0, 10),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  async function submit() {
    setBusy(true);
    setError(undefined);
    setFieldErrors({});
    try {
      const minor = parseMinor(amount);
      if (minor === null) {
        setError("Enter the amount as a valid figure, e.g. 1500.00.");
        setBusy(false);
        return;
      }
      const [year, month, day] = paymentDate.split("-").map(Number);
      await record({
        organizationId,
        schoolId,
        invoiceId,
        amountMinor: minor,
        method,
        ...(reference.trim() ? { reference: reference.trim() } : {}),
        paymentDate: Date.UTC(year, month - 1, day),
      });
      toast.success("Payment recorded and receipt issued.");
      onDone();
    } catch (caught) {
      const fields = (caught as { data?: { fields?: Record<string, string> } })
        .data?.fields;
      if (fields) setFieldErrors(fields);
      setError(errorText(caught, "The payment was not recorded."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="panel" style={{ marginTop: "1rem", background: "#FFFDF8" }}>
      <h3 className="panel-title">Record a payment</h3>
      <p className="cell-sub">
        Record payments you have actually received (cash, transfer, cheque,
        card or UPI at the counter). This console does not connect to a payment
        gateway — it records manual collections with an audit trail and issues a
        receipt number.
      </p>
      <div className="form-grid">
        <div className="field">
          <label htmlFor="payment-amount">
            Amount <span className="required">*</span>
          </label>
          <input
            id="payment-amount"
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
            aria-invalid={Boolean(fieldErrors.amountMinor)}
          />
          <FieldError message={fieldErrors.amountMinor} />
        </div>
        <div className="field">
          <label htmlFor="payment-method">Method</label>
          <select
            id="payment-method"
            value={method}
            onChange={(event) => setMethod(event.target.value)}
          >
            {Object.entries(PAYMENT_METHOD_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="payment-reference">Reference (optional)</label>
          <input
            id="payment-reference"
            value={reference}
            onChange={(event) => setReference(event.target.value)}
            placeholder="UTR, cheque number…"
          />
        </div>
        <div className="field">
          <label htmlFor="payment-date">
            Payment date <span className="required">*</span>
          </label>
          <input
            id="payment-date"
            type="date"
            value={paymentDate}
            onChange={(event) => setPaymentDate(event.target.value)}
          />
        </div>
      </div>
      {error ? (
        <p className="field-error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="actions-row">
        <button
          type="button"
          className="btn btn--primary btn--sm"
          disabled={busy}
          onClick={submit}
        >
          {busy ? "Recording…" : "Record payment"}
        </button>
        <button type="button" className="table-action" onClick={onDone}>
          Cancel
        </button>
      </div>
    </div>
  );
}
