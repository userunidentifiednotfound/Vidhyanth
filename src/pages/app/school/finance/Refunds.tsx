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
import { formatMinor, PAYMENT_METHOD_LABELS } from "./finance-shared";

const STATUS_OPTIONS = [
  { value: "", label: "All statuses" },
  { value: "pending", label: "Pending" },
  { value: "approved", label: "Approved" },
  { value: "rejected", label: "Rejected" },
];

export default function Refunds() {
  const { organizationId, schoolId, can } = useSchoolContext();
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [requesting, setRequesting] = useState(false);

  const data = useQuery(
    api.finance.refunds,
    organizationId && schoolId
      ? { organizationId, schoolId, ...(status ? { status } : {}), page, pageSize: 25 }
      : "skip",
  );

  if (!can("finance.read")) {
    return (
      <>
        <header className="page-head">
          <div>
            <p className="page-eyebrow">Finance</p>
            <h1 className="page-title">Refunds.</h1>
          </div>
        </header>
        <PermissionNotice action="view refunds" />
      </>
    );
  }

  if (data === undefined) return <PageLoading label="Loading refunds…" />;

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">Finance</p>
          <h1 className="page-title">Refunds & reversals.</h1>
          <p className="page-lead">
            Refund requests reference a real recorded payment and never exceed
            its refundable amount. Approval is restricted to authorized finance
            users; nothing here moves money by itself.
          </p>
        </div>
        {data.canRequest ? (
          <div className="page-head-actions">
            <button
              type="button"
              className="btn btn--primary btn--sm"
              onClick={() => setRequesting((value) => !value)}
            >
              {requesting ? "Close form" : "Request refund"}
            </button>
          </div>
        ) : null}
      </header>

      {requesting && data.canRequest && organizationId && schoolId ? (
        <RefundForm
          organizationId={organizationId}
          schoolId={schoolId}
          onDone={() => setRequesting(false)}
        />
      ) : null}

      <div className="table-tools">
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
          <h2>No refund requests</h2>
          <p>
            Refund requests appear here with their approval status and audit
            history.
          </p>
        </div>
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <caption className="sr-only">Refund requests</caption>
            <thead>
              <tr>
                <th scope="col">Payment</th>
                <th scope="col">Amount</th>
                <th scope="col">Reason</th>
                <th scope="col">Requested</th>
                <th scope="col">Status</th>
                {data.canApprove ? <th scope="col">Actions</th> : null}
              </tr>
            </thead>
            <tbody>
              {data.items.map((row) => (
                <tr key={row.id}>
                  <td>
                    <div className="cell-name">
                      {formatMinor(row.amountMinor)}
                    </div>
                    <div className="cell-sub">
                      {row.paymentMethod
                        ? (PAYMENT_METHOD_LABELS[row.paymentMethod] ??
                          row.paymentMethod)
                        : "payment"}
                    </div>
                  </td>
                  <td>{formatMinor(row.amountMinor)}</td>
                  <td className="cell-sub">{row.reason}</td>
                  <td>{formatDay(row.createdAt)}</td>
                  <td>
                    <StatusPill status={row.status} />
                  </td>
                  {data.canApprove ? (
                    <td>
                      {row.status === "pending" ? (
                        <RefundDecisionButtons
                          organizationId={organizationId!}
                          schoolId={schoolId!}
                          refundId={row.id}
                        />
                      ) : (
                        <span className="cell-sub">—</span>
                      )}
                    </td>
                  ) : null}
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

function RefundDecisionButtons({
  organizationId,
  schoolId,
  refundId,
}: {
  organizationId: Id<"organizations">;
  schoolId: Id<"schools">;
  refundId: Id<"refundRequests">;
}) {
  const decide = useMutation(api.finance.decideRefund);
  const [busy, setBusy] = useState(false);

  async function run(decision: "approved" | "rejected") {
    setBusy(true);
    try {
      await decide({ organizationId, schoolId, refundId, decision });
      toast.success(`Refund ${decision}.`);
    } catch (error) {
      toast.error(errorText(error, "The decision was not saved."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <span className="actions-row">
      <ConfirmButton
        label="Approve"
        confirmLabel="Confirm approve"
        busy={busy}
        onConfirm={() => run("approved")}
      />
      <ConfirmButton
        label="Reject"
        confirmLabel="Confirm reject"
        busy={busy}
        onConfirm={() => run("rejected")}
      />
    </span>
  );
}

function RefundForm({
  organizationId,
  schoolId,
  onDone,
}: {
  organizationId: Id<"organizations">;
  schoolId: Id<"schools">;
  onDone: () => void;
}) {
  const request = useMutation(api.finance.requestRefund);
  const payments = useQuery(api.finance.payments, {
    organizationId,
    schoolId,
    pageSize: 100,
  });

  const [paymentId, setPaymentId] = useState("");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  if (payments === undefined) return <PageLoading label="Loading payments…" />;

  const selected = payments.items.find((row) => row.id === paymentId);

  async function submit() {
    setBusy(true);
    setError(undefined);
    setFieldErrors({});
    try {
      const [whole, fraction = ""] = amount.trim().split(".");
      if (!/^\d+$/.test(whole)) {
        setError("Enter the refund amount as a valid figure, e.g. 500.00.");
        setBusy(false);
        return;
      }
      const minor = Number(whole) * 100 + Number((fraction + "00").slice(0, 2));
      await request({
        organizationId,
        schoolId,
        paymentId: paymentId as Id<"payments">,
        amountMinor: minor,
        reason,
      });
      toast.success("Refund requested. It awaits approval.");
      onDone();
    } catch (caught) {
      const fields = (caught as { data?: { fields?: Record<string, string> } })
        .data?.fields;
      if (fields) setFieldErrors(fields);
      setError(errorText(caught, "The refund was not requested."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel" aria-label="Request a refund" style={{ marginBottom: "1.5rem" }}>
      <div className="panel-head">
        <div>
          <h2 className="panel-title">Request a refund</h2>
          <p className="panel-sub">
            Pick a recorded payment and the amount to return. The server
            refuses amounts above what remains refundable on that payment.
          </p>
        </div>
      </div>
      <div className="form-grid">
        <div className="field">
          <label htmlFor="refund-payment">
            Payment <span className="required">*</span>
          </label>
          <select
            id="refund-payment"
            value={paymentId}
            onChange={(event) => setPaymentId(event.target.value)}
            aria-invalid={Boolean(fieldErrors.paymentId)}
          >
            <option value="">Select a payment…</option>
            {payments.items
              .filter((row) => row.status === "recorded")
              .map((row) => (
                <option key={row.id} value={row.id}>
                  {row.invoiceNumber} · {row.studentName} ·{" "}
                  {formatMinor(row.amountMinor)} ·{" "}
                  {PAYMENT_METHOD_LABELS[row.method] ?? row.method}
                </option>
              ))}
          </select>
          <FieldError message={fieldErrors.paymentId} />
        </div>
        <div className="field">
          <label htmlFor="refund-amount">
            Refund amount <span className="required">*</span>
          </label>
          <input
            id="refund-amount"
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
            placeholder={selected ? (selected.amountMinor / 100).toFixed(2) : "500.00"}
            aria-invalid={Boolean(fieldErrors.amountMinor)}
          />
          <FieldError message={fieldErrors.amountMinor} />
        </div>
        <div className="field field--full">
          <label htmlFor="refund-reason">
            Reason <span className="required">*</span>
          </label>
          <input
            id="refund-reason"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            placeholder="Excess fee collected; guardian requested return"
            aria-invalid={Boolean(fieldErrors.reason)}
          />
          <FieldError message={fieldErrors.reason} />
        </div>
      </div>
      <p className="cell-sub">
        Approving a refund records the reversal against the payment and the
        invoice balance is recalculated from remaining recorded payments.
      </p>
      {error ? (
        <p className="field-error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="actions-row">
        <button
          type="button"
          className="btn btn--primary btn--sm"
          disabled={busy || !paymentId || !amount || reason.trim().length < 3}
          onClick={submit}
        >
          {busy ? "Submitting…" : "Submit request"}
        </button>
        <button type="button" className="table-action" onClick={onDone}>
          Cancel
        </button>
      </div>
    </section>
  );
}
