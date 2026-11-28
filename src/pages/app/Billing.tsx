import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import PayNowButton from "@/components/PayNowButton";
import type { AppOutletContext } from "@/hooks/use-workspace";
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { useOutletContext } from "react-router";
import { toast } from "sonner";
import { ConfirmButton, errorText, PageLoading, PermissionNotice, StatusPill, formatDay, formatDateTime } from "./school/shared";
import { formatMinor } from "./school/finance/finance-shared";

const ENTITLEMENT_LABELS: Array<{ key: string; label: string }> = [
  { key: "maxActiveStudents", label: "Active students" },
  { key: "maxActiveStaff", label: "Staff accounts" },
  { key: "maxBranches", label: "School branches" },
  { key: "library", label: "Library module" },
  { key: "transport", label: "Transport module" },
  { key: "examinations", label: "Examinations" },
  { key: "hrPayroll", label: "HR & payroll" },
  { key: "exports", label: "Data exports" },
  { key: "advancedReports", label: "Advanced reports" },
];

function entitlementValue(value: unknown): string {
  if (typeof value === "boolean") return value ? "Included" : "Not included";
  if (typeof value === "number") return value.toLocaleString("en-IN");
  return "—";
}

function usageRow(
  label: string,
  used: number,
  limit: number | undefined,
): { label: string; text: string; over: boolean } {
  if (typeof limit !== "number") {
    return { label, text: `${used.toLocaleString("en-IN")} used`, over: false };
  }
  const percent = limit === 0 ? 100 : Math.round((used / limit) * 100);
  return {
    label,
    text: `${used.toLocaleString("en-IN")} of ${limit.toLocaleString("en-IN")} (${percent}%)`,
    over: used > limit,
  };
}

export default function Billing() {
  const { access } = useOutletContext<AppOutletContext>();
  const organization = access.context.organization;
  const canRead = access.permissions.includes("billing.read");
  const canManage = access.permissions.includes("billing.manage");
  const organizationId = organization?.id as Id<"organizations"> | undefined;

  const [invoicePage, setInvoicePage] = useState(1);
  const [paymentPage, setPaymentPage] = useState(1);
  const [targetPlan, setTargetPlan] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  const sub = useQuery(
    api.billing.mySubscription,
    organizationId && canRead ? { organizationId } : "skip",
  );
  const invoices = useQuery(
    api.billing.myInvoices,
    organizationId && canRead
      ? { organizationId, page: invoicePage, pageSize: 15 }
      : "skip",
  );
  const payments = useQuery(
    api.billing.myPayments,
    organizationId && canRead
      ? { organizationId, page: paymentPage, pageSize: 15 }
      : "skip",
  );
  const events = useQuery(
    api.billing.mySubscriptionEvents,
    organizationId && canRead ? { organizationId, limit: 15 } : "skip",
  );
  const availablePlans = useQuery(
    api.billing.myAvailablePlans,
    organizationId && canRead ? { organizationId } : "skip",
  );
  const requestPlanChange = useMutation(api.billing.requestPlanChange);
  const cancelSubscription = useMutation(api.billing.cancelMySubscription);

  if (!organization || !canRead) {
    return (
      <>
        <header className="page-head">
          <div>
            <p className="page-eyebrow">Billing</p>
            <h1 className="page-title">Subscription &amp; billing.</h1>
          </div>
        </header>
        <PermissionNotice action="view subscription and billing details" />
      </>
    );
  }

  if (sub === undefined || invoices === undefined || payments === undefined) {
    return <PageLoading label="Loading billing details…" />;
  }

  async function submitPlanChange() {
    if (!organizationId || !targetPlan) return;
    setBusy(true);
    try {
      await requestPlanChange({
        organizationId,
        targetPlanId: targetPlan as Id<"plans">,
        ...(reason.trim() ? { reason: reason.trim() } : {}),
      });
      toast.success("Plan change requested. Platform billing will review it.");
      setTargetPlan("");
      setReason("");
    } catch (caught) {
      toast.error(errorText(caught, "The plan change was not requested."));
    } finally {
      setBusy(false);
    }
  }

  async function cancel(atPeriodEnd: boolean) {
    if (!organizationId) return;
    setBusy(true);
    try {
      await cancelSubscription({
        organizationId,
        atPeriodEnd,
        ...(reason.trim() ? { reason: reason.trim() } : {}),
      });
      toast.success(
        atPeriodEnd
          ? "Cancellation scheduled for the end of the current period."
          : "Subscription cancelled.",
      );
    } catch (caught) {
      toast.error(errorText(caught, "The subscription was not cancelled."));
    } finally {
      setBusy(false);
    }
  }

  const plan = sub.plan;
  const usage = sub.usage;
  const entitlements = sub.entitlements as unknown as Record<string, unknown>;
  const usageRows = usage
    ? [
        usageRow(
          "Active students",
          usage.students,
          typeof entitlements.maxActiveStudents === "number"
            ? entitlements.maxActiveStudents
            : undefined,
        ),
        usageRow(
          "Staff accounts",
          usage.staff,
          typeof entitlements.maxActiveStaff === "number"
            ? entitlements.maxActiveStaff
            : undefined,
        ),
        usageRow(
          "Branches",
          usage.branches,
          typeof entitlements.maxBranches === "number"
            ? entitlements.maxBranches
            : undefined,
        ),
      ]
    : [];

  const changeablePlans = (availablePlans ?? []).filter(
    (candidate) => !candidate.isCurrent,
  );

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">Billing</p>
          <h1 className="page-title">Subscription &amp; billing.</h1>
          <p className="page-lead">
            Your organization&apos;s Vidhyanth subscription: plan, limits,
            invoices and payment history. This is platform billing — separate
            from student fee collection.
          </p>
        </div>
      </header>

      {!sub.accessGranted && sub.blockedReason ? (
        <div className="notice" role="alert">
          <strong>Access restricted.</strong> {sub.blockedReason}
        </div>
      ) : null}

      <section className="panel" aria-label="Current subscription">
        <div className="panel-head">
          <div>
            <h2 className="panel-title">Current subscription</h2>
            <p className="panel-sub">
              {plan
                ? `${plan.name} · ${plan.billingInterval} billing`
                : "No plan is assigned to this organization yet."}
            </p>
          </div>
          {sub.status ? <StatusPill status={sub.status} /> : null}
        </div>

        {plan ? (
          <div className="kpi-grid">
            <div className="kpi-card">
              <div className="kpi-head">
                <span className="kpi-title">Plan price</span>
              </div>
              <p className="kpi-value">
                {formatMinor(plan.priceMinor, plan.currency)}
              </p>
              <p className="kpi-sub">per {plan.billingInterval} period</p>
            </div>
            <div className="kpi-card">
              <div className="kpi-head">
                <span className="kpi-title">Renews</span>
              </div>
              <p className="kpi-value">{formatDay(sub.renewalDate)}</p>
              <p className="kpi-sub">
                {sub.periodStart !== null && sub.periodEnd !== null
                  ? `Period ${formatDay(sub.periodStart)} – ${formatDay(sub.periodEnd)}`
                  : "No active billing period"}
              </p>
            </div>
            <div className="kpi-card">
              <div className="kpi-head">
                <span className="kpi-title">Started</span>
              </div>
              <p className="kpi-value">{formatDay(sub.startDate)}</p>
              <p className="kpi-sub">
                {sub.trialEndsAt
                  ? `Trial ends ${formatDay(sub.trialEndsAt)}`
                  : plan.trialDays > 0
                    ? `${plan.trialDays}-day trial on this plan`
                    : "No trial on this plan"}
              </p>
            </div>
            <div className="kpi-card">
              <div className="kpi-head">
                <span className="kpi-title">Payments</span>
              </div>
              <p className="kpi-value">
                {sub.paymentProvider === "manual"
                  ? "Manual"
                  : sub.paymentProvider}
              </p>
              <p className="kpi-sub">
                No online payment provider is connected yet.
              </p>
            </div>
          </div>
        ) : (
          <div className="empty-state">
            <h2>No subscription yet</h2>
            <p>
              Vidhyanth&apos;s platform team assigns plans to organizations.
              Contact your account manager to get started.
            </p>
          </div>
        )}

        {sub.cancelAtPeriodEnd ? (
          <div className="notice" role="status">
            <strong>Cancellation scheduled.</strong> This subscription ends on{" "}
            {formatDay(sub.endsAt)} unless it is reactivated first.
          </div>
        ) : null}
      </section>

      {usageRows.length > 0 || Object.keys(entitlements).length > 0 ? (
        <section className="panel" aria-label="Features and limits">
          <div className="panel-head">
            <div>
              <h2 className="panel-title">Features &amp; limits</h2>
              <p className="panel-sub">
                Measured against your plan from live records — not estimates.
              </p>
            </div>
          </div>
          {usageRows.length > 0 ? (
            <div className="table-wrap">
              <table className="data-table">
                <caption className="sr-only">Current usage</caption>
                <thead>
                  <tr>
                    <th scope="col">Usage</th>
                    <th scope="col">Consumed</th>
                  </tr>
                </thead>
                <tbody>
                  {usageRows.map((row) => (
                    <tr key={row.label}>
                      <td className="cell-name">{row.label}</td>
                      <td className={row.over ? "field-error" : undefined}>
                        {row.text}
                        {row.over ? " — over the plan limit" : ""}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
          <div className="table-wrap" style={{ marginTop: "1rem" }}>
            <table className="data-table">
              <caption className="sr-only">Plan entitlements</caption>
              <thead>
                <tr>
                  <th scope="col">Entitlement</th>
                  <th scope="col">Your plan</th>
                </tr>
              </thead>
              <tbody>
                {ENTITLEMENT_LABELS.map((entry) => (
                  <tr key={entry.key}>
                    <td className="cell-name">{entry.label}</td>
                    <td>{entitlementValue(entitlements[entry.key])}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      <section className="panel" aria-label="Invoices" style={{ marginTop: "1.5rem" }}>
        <div className="panel-head">
          <div>
            <h2 className="panel-title">Invoices</h2>
            <p className="panel-sub">
              Platform invoices for this subscription. Amounts are in whole
              minor units of the plan currency.
            </p>
          </div>
        </div>
        {invoices.items.length === 0 ? (
          <div className="empty-state">
            <h2>No invoices yet</h2>
            <p>
              Invoices appear here once platform billing issues them for your
              billing periods.
            </p>
          </div>
        ) : (
          <>
            <div className="table-wrap">
              <table className="data-table">
                <caption className="sr-only">Subscription invoices</caption>
                <thead>
                  <tr>
                    <th scope="col">Invoice</th>
                    <th scope="col">Period</th>
                    <th scope="col">Total</th>
                    <th scope="col">Outstanding</th>
                    <th scope="col">Due</th>
                    <th scope="col">Status</th>
                    <th scope="col">Payment</th>
                  </tr>
                </thead>
                <tbody>
                  {invoices.items.map((invoice) => (
                    <tr key={invoice.id}>
                      <td>
                        <code>{invoice.number}</code>
                        <div className="cell-sub">{invoice.planName}</div>
                      </td>
                      <td className="cell-sub">
                        {formatDay(invoice.periodStart)} –{" "}
                        {formatDay(invoice.periodEnd)}
                      </td>
                      <td>{formatMinor(invoice.totalMinor, invoice.currency)}</td>
                      <td>
                        {formatMinor(invoice.outstandingMinor, invoice.currency)}
                      </td>
                      <td className="cell-sub">{formatDay(invoice.dueDate)}</td>
                      <td>
                        <StatusPill status={invoice.status} />
                      </td>
                      <td>
                        {canManage &&
                        invoice.outstandingMinor > 0 &&
                        invoice.status !== "void" &&
                        invoice.status !== "draft" &&
                        organizationId ? (
                          <PayNowButton
                            kind="platform"
                            organizationId={organizationId}
                            subscriptionInvoiceId={invoice.id}
                            amountMinor={invoice.outstandingMinor}
                            currency={invoice.currency}
                            payeeName={organization?.name ?? "Organization"}
                            label="Pay now"
                          />
                        ) : (
                          <span className="cell-sub">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {invoices.totalPages > 1 ? (
              <div className="actions-row">
                <button
                  type="button"
                  className="table-action"
                  disabled={invoicePage <= 1}
                  onClick={() => setInvoicePage((page) => Math.max(1, page - 1))}
                >
                  Previous
                </button>
                <span className="cell-sub">
                  Page {invoices.page} of {invoices.totalPages}
                </span>
                <button
                  type="button"
                  className="table-action"
                  disabled={invoicePage >= invoices.totalPages}
                  onClick={() => setInvoicePage((page) => page + 1)}
                >
                  Next
                </button>
              </div>
            ) : null}
          </>
        )}
      </section>

      <section className="panel" aria-label="Payments" style={{ marginTop: "1.5rem" }}>
        <div className="panel-head">
          <div>
            <h2 className="panel-title">Payment history</h2>
            <p className="panel-sub">
              Operator-recorded payments. Online payment verification is not
              connected — nothing here is confirmed by a payment provider.
            </p>
          </div>
        </div>
        {payments.items.length === 0 ? (
          <div className="empty-state">
            <h2>No payments recorded</h2>
            <p>Recorded payments for your invoices will appear here.</p>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <caption className="sr-only">Recorded payments</caption>
              <thead>
                <tr>
                  <th scope="col">Invoice</th>
                  <th scope="col">Amount</th>
                  <th scope="col">Method</th>
                  <th scope="col">Status</th>
                  <th scope="col">Recorded</th>
                </tr>
              </thead>
              <tbody>
                {payments.items.map((payment) => (
                  <tr key={payment.id}>
                    <td>
                      <code>{payment.invoiceNumber}</code>
                    </td>
                    <td>
                      {formatMinor(payment.amountMinor, payment.currency)}
                    </td>
                    <td className="cell-sub">{payment.method}</td>
                    <td>
                      <StatusPill status={payment.status} />
                    </td>
                    <td className="cell-sub">
                      {formatDateTime(payment.createdAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {payments.totalPages > 1 ? (
          <div className="actions-row">
            <button
              type="button"
              className="table-action"
              disabled={paymentPage <= 1}
              onClick={() => setPaymentPage((page) => Math.max(1, page - 1))}
            >
              Previous
            </button>
            <span className="cell-sub">
              Page {payments.page} of {payments.totalPages}
            </span>
            <button
              type="button"
              className="table-action"
              disabled={paymentPage >= payments.totalPages}
              onClick={() => setPaymentPage((page) => page + 1)}
            >
              Next
            </button>
          </div>
        ) : null}
      </section>

      {canManage ? (
        <section
          className="panel"
          aria-label="Manage subscription"
          style={{ marginTop: "1.5rem" }}
        >
          <div className="panel-head">
            <div>
              <h2 className="panel-title">Manage subscription</h2>
              <p className="panel-sub">
                Plan changes are requested here and approved by platform
                billing. Cancellation follows your plan&apos;s cancellation
                policy.
              </p>
            </div>
          </div>

          {changeablePlans.length > 0 ? (
            <div className="form-grid">
              <div className="field">
                <label htmlFor="billing-plan">Request a different plan</label>
                <select
                  id="billing-plan"
                  value={targetPlan}
                  onChange={(event) => setTargetPlan(event.target.value)}
                >
                  <option value="">Select a plan…</option>
                  {changeablePlans.map((candidate) => (
                    <option key={candidate.id} value={candidate.id}>
                      {candidate.name} ·{" "}
                      {formatMinor(candidate.priceMinor, candidate.currency)} /{" "}
                      {candidate.billingInterval}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field field--full">
                <label htmlFor="billing-reason">Reason (optional)</label>
                <input
                  id="billing-reason"
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  maxLength={300}
                  placeholder="Recorded with your account manager"
                />
              </div>
            </div>
          ) : null}

          <div className="actions-row">
            {changeablePlans.length > 0 ? (
              <button
                type="button"
                className="btn btn--secondary btn--sm"
                disabled={busy || !targetPlan}
                onClick={submitPlanChange}
              >
                {busy ? "Submitting…" : "Request plan change"}
              </button>
            ) : null}
            {sub.canCancel ? (
              <ConfirmButton
                label="Cancel at period end"
                confirmLabel="Confirm cancellation"
                description={`Your subscription stays active until ${formatDay(sub.periodEnd ?? sub.renewalDate)}.`}
                busy={busy}
                variant="button"
                onConfirm={() => cancel(true)}
              />
            ) : null}
          </div>
          <p className="cell-sub" style={{ marginTop: "0.75rem" }}>
            Immediate cancellation requires platform authorization — contact
            your account manager. Renewals are processed on demand by platform
            billing; no automatic renewal runs in this deployment.
          </p>
        </section>
      ) : null}

      <section
        className="panel"
        aria-label="Subscription history"
        style={{ marginTop: "1.5rem" }}
      >
        <div className="panel-head">
          <div>
            <h2 className="panel-title">Subscription history</h2>
            <p className="panel-sub">
              Every plan, status and billing change recorded for your
              organization.
            </p>
          </div>
        </div>
        {(events ?? []).length === 0 ? (
          <p className="cell-sub">No subscription events recorded yet.</p>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <caption className="sr-only">Subscription event history</caption>
              <thead>
                <tr>
                  <th scope="col">Event</th>
                  <th scope="col">Change</th>
                  <th scope="col">When</th>
                </tr>
              </thead>
              <tbody>
                {(events ?? []).map((event) => (
                  <tr key={event.id}>
                    <td className="cell-name">
                      {event.type.replace(/_/g, " ")}
                      {event.reason ? (
                        <div className="cell-sub">{event.reason}</div>
                      ) : null}
                    </td>
                    <td className="cell-sub">
                      {event.fromStatus && event.toStatus
                        ? `${event.fromStatus} → ${event.toStatus}`
                        : event.planCode ?? "—"}
                    </td>
                    <td className="cell-sub">
                      {formatDateTime(event.effectiveAt)}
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
