import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { toast } from "sonner";
import { errorText, formatDay, PageLoading } from "../school/shared";
import { formatMinor, parseMinor } from "../school/finance/finance-shared";

const STATUSES = [
  "submitted",
  "under_review",
  "information_required",
  "approved",
  "rejected",
  "converted",
  "expired",
];

export default function PlatformQuotations() {
  const [status, setStatus] = useState("");
  const list = useQuery(api.quotations.quotationRequestsList, {
    status: status || undefined,
  });
  const [selected, setSelected] = useState<Id<"quotationRequests"> | null>(null);

  if (list === undefined) {
    return <PageLoading label="Loading quotation requests…" />;
  }

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">Platform</p>
          <h1 className="page-title">Custom quotations.</h1>
          <p className="page-lead">
            Review requested terms, prepare commercial quotations and convert an
            accepted quotation into an immutable SaaS invoice.
          </p>
        </div>
      </header>

      <section className="panel" aria-label="Requests" style={{ marginBottom: "1.5rem" }}>
        <div className="field" style={{ maxWidth: "18rem" }}>
          <label htmlFor="quote-status">Filter by status</label>
          <select
            id="quote-status"
            value={status}
            onChange={(event) => setStatus(event.target.value)}
          >
            <option value="">All statuses</option>
            {STATUSES.map((key) => (
              <option key={key} value={key}>
                {key.replace(/_/g, " ")} ({list.statusCounts[key] ?? 0})
              </option>
            ))}
          </select>
        </div>

        {list.items.length === 0 ? (
          <p className="cell-sub">No quotation requests yet.</p>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">Organization</th>
                  <th scope="col">Contact</th>
                  <th scope="col">Service</th>
                  <th scope="col">Students</th>
                  <th scope="col">Status</th>
                  <th scope="col">Latest quote</th>
                  <th scope="col" />
                </tr>
              </thead>
              <tbody>
                {list.items.map((row) => (
                  <tr key={row.id}>
                    <td>{row.organizationName}</td>
                    <td>{row.contactName}</td>
                    <td>{row.serviceInterest}</td>
                    <td>{row.studentCount}</td>
                    <td>{row.status.replace(/_/g, " ")}</td>
                    <td>
                      {row.latestVersion
                        ? `${formatMinor(row.latestVersion.totalMinor, row.latestVersion.currency)} (${row.latestVersion.status})`
                        : "—"}
                    </td>
                    <td>
                      <button
                        type="button"
                        className="btn btn--secondary btn--sm"
                        onClick={() => setSelected(row.id)}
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
      </section>

      {selected ? (
        <QuotationDetail requestId={selected} onClose={() => setSelected(null)} />
      ) : null}
    </>
  );
}

function QuotationDetail({
  requestId,
  onClose,
}: {
  requestId: Id<"quotationRequests">;
  onClose: () => void;
}) {
  const detail = useQuery(api.quotations.quotationDetail, { requestId });
  const review = useMutation(api.quotations.reviewQuotationRequest);
  const saveDraft = useMutation(api.quotations.saveQuotationDraft);
  const send = useMutation(api.quotations.sendQuotationVersion);
  const convert = useMutation(api.quotations.convertQuotationToInvoice);

  const [notes, setNotes] = useState("");
  const [reason, setReason] = useState("");
  const [currency, setCurrency] = useState("INR");
  const [interval, setInterval] = useState<"monthly" | "yearly" | "one_time">(
    "yearly",
  );
  const [subscription, setSubscription] = useState("");
  const [oneTime, setOneTime] = useState("");
  const [recurring, setRecurring] = useState("");
  const [discount, setDiscount] = useState("");
  const [taxPercent, setTaxPercent] = useState("");
  const [validUntil, setValidUntil] = useState("");
  const [paymentTerms, setPaymentTerms] = useState(
    "Due within 14 days of the invoice date.",
  );
  const [modules, setModules] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | undefined>();

  if (detail === undefined) {
    return <PageLoading label="Loading request…" />;
  }

  function minorOf(input: string, label: string): number | null {
    if (!input.trim()) return 0;
    const parsed = parseMinor(input);
    if (parsed === null) {
      setError(`${label} must be a valid amount, e.g. 125000.00.`);
      return null;
    }
    return parsed;
  }

  async function act(label: string, run: () => Promise<unknown>) {
    setBusy(label);
    setError(undefined);
    try {
      await run();
      toast.success("Done.");
    } catch (caught) {
      setError(errorText(caught, "That action failed."));
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="panel" aria-label="Quotation detail">
      <div className="panel-head">
        <div>
          <h2 className="panel-title">{detail.request.organizationName}</h2>
          <p className="panel-sub">
            {detail.request.contactName} · {detail.request.contactEmail} ·{" "}
            {detail.request.contactPhone}
          </p>
        </div>
        <button type="button" className="btn btn--secondary btn--sm" onClick={onClose}>
          Close
        </button>
      </div>

      <dl className="detail-grid">
        <div>
          <dt>Requested service</dt>
          <dd>{detail.request.serviceInterest}</dd>
        </div>
        <div>
          <dt>Billing period</dt>
          <dd>{detail.request.billingPeriod}</dd>
        </div>
        <div>
          <dt>Students / staff / branches</dt>
          <dd>
            {detail.request.studentCount} / {detail.request.staffCount} /{" "}
            {detail.request.branchCount}
          </dd>
        </div>
        <div>
          <dt>Expected budget</dt>
          <dd>
            {detail.request.expectedBudgetMinor === null
              ? "Not stated"
              : formatMinor(detail.request.expectedBudgetMinor, currency)}
          </dd>
        </div>
        <div>
          <dt>Status</dt>
          <dd>{detail.request.status.replace(/_/g, " ")}</dd>
        </div>
        <div>
          <dt>Submitted</dt>
          <dd>{formatDay(detail.request.createdAt)}</dd>
        </div>
      </dl>

      <p className="cell-sub">{detail.request.specialRequirements}</p>
      {detail.request.modules.length > 0 ? (
        <p className="cell-sub">
          Modules: {detail.request.modules.join(", ")}
        </p>
      ) : null}
      {detail.request.supportingInfo ? (
        <p className="cell-sub">{detail.request.supportingInfo}</p>
      ) : null}

      <div className="actions-row">
        <button
          type="button"
          className="btn btn--secondary btn--sm"
          disabled={busy !== null}
          onClick={() =>
            act("review", () =>
              review({ requestId, status: "under_review", internalNotes: notes }),
            )
          }
        >
          Mark under review
        </button>
        <button
          type="button"
          className="btn btn--secondary btn--sm"
          disabled={busy !== null}
          onClick={() =>
            act("info", () =>
              review({
                requestId,
                status: "information_required",
                internalNotes: notes,
                reason,
              }),
            )
          }
        >
          Request more information
        </button>
        <button
          type="button"
          className="btn btn--secondary btn--sm"
          disabled={busy !== null || !reason.trim()}
          onClick={() =>
            act("reject", () =>
              review({
                requestId,
                status: "rejected",
                internalNotes: notes,
                reason,
              }),
            )
          }
        >
          Reject request
        </button>
      </div>

      <div className="form-grid" style={{ marginTop: "1rem" }}>
        <div className="field">
          <label htmlFor="quote-notes">Internal notes (never shown to the school)</label>
          <input
            id="quote-notes"
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
            maxLength={2000}
          />
        </div>
        <div className="field">
          <label htmlFor="quote-reason">Reason shown to the school</label>
          <input
            id="quote-reason"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            maxLength={500}
          />
        </div>
      </div>

      <h2 className="panel-title" style={{ marginTop: "1.5rem" }}>
        Issue a quotation
      </h2>
      <p className="cell-sub">
        Totals are recomputed on the server in integer minor units. Once sent, a
        version cannot be edited — issue a new version instead.
      </p>
      <div className="form-grid">
        <div className="field">
          <label htmlFor="quote-currency">Currency</label>
          <input
            id="quote-currency"
            value={currency}
            onChange={(event) => setCurrency(event.target.value.toUpperCase())}
            maxLength={3}
          />
        </div>
        <div className="field">
          <label htmlFor="quote-interval">Billing interval</label>
          <select
            id="quote-interval"
            value={interval}
            onChange={(event) =>
              setInterval(event.target.value as "monthly" | "yearly" | "one_time")
            }
          >
            <option value="monthly">Monthly</option>
            <option value="yearly">Yearly</option>
            <option value="one_time">One-time</option>
          </select>
        </div>
        <div className="field">
          <label htmlFor="quote-subscription">Subscription amount</label>
          <input
            id="quote-subscription"
            value={subscription}
            onChange={(event) => setSubscription(event.target.value)}
            placeholder="150000.00"
          />
        </div>
        <div className="field">
          <label htmlFor="quote-one-time">One-time charges</label>
          <input
            id="quote-one-time"
            value={oneTime}
            onChange={(event) => setOneTime(event.target.value)}
            placeholder="25000.00"
          />
        </div>
        <div className="field">
          <label htmlFor="quote-recurring">Additional recurring charges</label>
          <input
            id="quote-recurring"
            value={recurring}
            onChange={(event) => setRecurring(event.target.value)}
            placeholder="0.00"
          />
        </div>
        <div className="field">
          <label htmlFor="quote-discount">Discount</label>
          <input
            id="quote-discount"
            value={discount}
            onChange={(event) => setDiscount(event.target.value)}
            placeholder="0.00"
          />
        </div>
        <div className="field">
          <label htmlFor="quote-tax">Tax rate (%) — leave blank if not configured</label>
          <input
            id="quote-tax"
            value={taxPercent}
            onChange={(event) => setTaxPercent(event.target.value)}
            placeholder="18"
          />
        </div>
        <div className="field">
          <label htmlFor="quote-valid">Valid until</label>
          <input
            id="quote-valid"
            type="date"
            value={validUntil}
            onChange={(event) => setValidUntil(event.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="quote-terms">Payment terms</label>
          <input
            id="quote-terms"
            value={paymentTerms}
            onChange={(event) => setPaymentTerms(event.target.value)}
            maxLength={200}
          />
        </div>
        <div className="field">
          <label htmlFor="quote-modules">Included modules (comma separated)</label>
          <input
            id="quote-modules"
            value={modules}
            onChange={(event) => setModules(event.target.value)}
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
          disabled={busy !== null || !validUntil}
          onClick={() => {
            const sub = minorOf(subscription, "Subscription amount");
            const one = minorOf(oneTime, "One-time charges");
            const rec = minorOf(recurring, "Recurring charges");
            const disc = minorOf(discount, "Discount");
            if (sub === null || one === null || rec === null || disc === null) {
              return;
            }
            const taxBp = taxPercent.trim()
              ? Math.round(Number(taxPercent) * 100)
              : undefined;
            if (taxBp !== undefined && (!Number.isFinite(taxBp) || taxBp < 0)) {
              setError("Tax rate must be a percentage between 0 and 100.");
              return;
            }
            void act("draft", async () => {
              const result = await saveDraft({
                requestId,
                currency,
                interval,
                subscriptionAmountMinor: sub,
                oneTimeAmountMinor: one,
                recurringAmountMinor: rec,
                discountMinor: disc,
                ...(taxBp === undefined ? {} : { taxRateBp: taxBp }),
                validUntil: Date.parse(`${validUntil}T23:59:59.000Z`),
                paymentTerms,
                includedModules: modules
                  .split(",")
                  .map((item) => item.trim())
                  .filter(Boolean),
              });
              toast.success(
                `Draft v${result.version} prepared: ${formatMinor(result.totals.totalMinor, currency)}.`,
              );
            });
          }}
        >
          {busy === "draft" ? "Preparing…" : "Save draft version"}
        </button>
      </div>

      <h2 className="panel-title" style={{ marginTop: "1.5rem" }}>
        Versions
      </h2>
      {detail.versions.length === 0 ? (
        <p className="cell-sub">No quotation has been prepared yet.</p>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th scope="col">Version</th>
                <th scope="col">Total</th>
                <th scope="col">Valid until</th>
                <th scope="col">Status</th>
                <th scope="col">Invoice</th>
                <th scope="col" />
              </tr>
            </thead>
            <tbody>
              {detail.versions.map((version) => (
                <tr key={version.id}>
                  <td>v{version.version}</td>
                  <td>{formatMinor(version.totalMinor, version.currency)}</td>
                  <td>{formatDay(version.validUntil)}</td>
                  <td>{version.status}</td>
                  <td>{version.invoiceId ? "Issued" : "—"}</td>
                  <td>
                    {version.status === "draft" ? (
                      <button
                        type="button"
                        className="btn btn--primary btn--sm"
                        disabled={busy !== null}
                        onClick={() =>
                          act("send", () => send({ versionId: version.id }))
                        }
                      >
                        Send to school
                      </button>
                    ) : version.status === "accepted" ? (
                      <button
                        type="button"
                        className="btn btn--primary btn--sm"
                        disabled={busy !== null}
                        onClick={() =>
                          act("convert", async () => {
                            const result = await convert({ versionId: version.id });
                            toast.success(`Invoice ${result.number} issued.`);
                          })
                        }
                      >
                        Convert to invoice
                      </button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
