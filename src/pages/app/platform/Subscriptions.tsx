import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { downloadTextFile } from "@/lib/csv";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useState } from "react";
import { toast } from "sonner";
import {
  ConfirmButton,
  errorText,
  formatDateTime,
  formatDay,
  PageLoading,
  StatusPill,
} from "../school/shared";
import { formatMinor, parseMinor } from "../school/finance/finance-shared";

/**
 * Platform subscription billing control plane (Phase 12).
 *
 * Every number on this page is derived from persisted billing records.
 * Payments are manual and operator-recorded: no payment provider is
 * integrated, so nothing here claims online payment capability.
 */

const SUB_STATUSES = [
  { value: "all", label: "All statuses" },
  { value: "trial", label: "Trialing" },
  { value: "active", label: "Active" },
  { value: "paused", label: "Paused" },
  { value: "past_due", label: "Past due" },
  { value: "canceled", label: "Cancelled" },
  { value: "suspended", label: "Suspended" },
  { value: "expired", label: "Expired" },
];

const INVOICE_STATUSES = [
  { value: "all", label: "All statuses" },
  { value: "issued", label: "Issued" },
  { value: "paid", label: "Paid" },
  { value: "void", label: "Void" },
];

export default function Subscriptions() {
  const [days, setDays] = useState(30);
  const [subStatus, setSubStatus] = useState("all");
  const [subSearch, setSubSearch] = useState("");
  const [subPage, setSubPage] = useState(1);
  const [invStatus, setInvStatus] = useState("all");
  const [invPage, setInvPage] = useState(1);
  const [payPage, setPayPage] = useState(1);
  const [showPlanForm, setShowPlanForm] = useState(false);
  const [showAssignForm, setShowAssignForm] = useState(false);
  const [showInvoiceForm, setShowInvoiceForm] = useState(false);
  const [busy, setBusy] = useState(false);

  const dashboard = useQuery(api.billing.billingDashboard, { days });
  const plans = useQuery(api.billing.plans, {});
  const subscriptions = useQuery(api.billing.subscriptionsAdminList, {
    status: subStatus,
    search: subSearch,
    page: subPage,
    pageSize: 15,
  });
  const invoices = useQuery(api.billing.invoicesList, {
    status: invStatus,
    page: invPage,
    pageSize: 15,
  });
  const payments = useQuery(api.billing.paymentsList, {
    page: payPage,
    pageSize: 15,
  });
  const history = useQuery(api.billing.subscriptionHistory, { limit: 15 });
  const exportInvoices = useQuery(api.billing.exportInvoices, {});
  const processRenewals = useMutation(api.billing.processRenewals);

  async function runRenewals() {
    setBusy(true);
    try {
      const summary = await processRenewals();
      toast.success(
        `Processed: ${summary.trialsExpired} trial expiries, ` +
          `${summary.periodsRenewed} renewals, ` +
          `${summary.suspendedForGrace} grace actions, ` +
          `${summary.invoicesIssued} invoices issued.`,
      );
    } catch (caught) {
      toast.error(errorText(caught, "Renewal processing failed."));
    } finally {
      setBusy(false);
    }
  }

  function downloadExport() {
    if (!exportInvoices) return;
    downloadTextFile(
      `vidhyanth-saas-invoices-${new Date().toISOString().slice(0, 10)}.csv`,
      exportInvoices.csv,
    );
    toast.success(
      exportInvoices.truncated
        ? `Exported ${exportInvoices.count} invoices (truncated — narrow the range).`
        : `Exported ${exportInvoices.count} invoices.`,
    );
  }

  if (dashboard === undefined || plans === undefined) {
    return <PageLoading label="Loading billing dashboard…" />;
  }

  const revenue = dashboard.revenue;
  const statusOrder = [
    "trial",
    "active",
    "paused",
    "past_due",
    "suspended",
    "canceled",
    "expired",
  ];

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">Subscriptions</p>
          <h1 className="page-title">Subscription billing.</h1>
          <p className="page-lead">
            Platform-level SaaS billing for Vidhyanth customers — plans,
            subscriptions, invoices and payments. Separate from school fee
            collection and payroll. Payments are recorded manually; no online
            payment provider is connected.
          </p>
        </div>
        <div className="page-head-actions">
          <select
            className="table-filter"
            aria-label="Reporting period"
            value={days}
            onChange={(event) => {
              setDays(Number(event.target.value));
            }}
          >
            <option value={30}>Last 30 days</option>
            <option value={90}>Last 90 days</option>
            <option value={365}>Last 365 days</option>
          </select>
          <button
            type="button"
            className="btn btn--secondary btn--sm"
            disabled={busy}
            onClick={runRenewals}
          >
            {busy ? "Working…" : "Run renewals now"}
          </button>
          <button
            type="button"
            className="btn btn--secondary btn--sm"
            onClick={downloadExport}
          >
            Export invoices CSV
          </button>
        </div>
      </header>

      <div className="notice" role="status">
        <strong>Manual billing mode.</strong> Renewals, trial expiry and
        grace-period actions run on demand from this page — no scheduler is
        configured, so nothing happens automatically. Payments are
        operator-recorded and never confirmed by a payment provider.
      </div>

      <section className="panel" aria-label="Revenue summary" style={{ marginTop: "1.5rem" }}>
        <div className="panel-head">
          <div>
            <h2 className="panel-title">Money</h2>
            <p className="panel-sub">
              Lifetime values from persisted SaaS invoices and payments. The
              last two cards cover the selected {revenue.periodDays}-day window.
            </p>
          </div>
        </div>
        <div className="kpi-grid">
          <div className="kpi-card">
            <div className="kpi-head">
              <span className="kpi-title">Invoiced (lifetime)</span>
            </div>
            <p className="kpi-value">{formatMinor(revenue.invoicedMinor, "INR")}</p>
            <p className="kpi-sub">{revenue.invoiceCount} invoices issued</p>
          </div>
          <div className="kpi-card">
            <div className="kpi-head">
              <span className="kpi-title">Collected (lifetime)</span>
            </div>
            <p className="kpi-value">{formatMinor(revenue.collectedMinor, "INR")}</p>
            <p className="kpi-sub">
              {revenue.paymentCount} recorded payments — not provider-verified
            </p>
          </div>
          <div className="kpi-card">
            <div className="kpi-head">
              <span className="kpi-title">Outstanding</span>
            </div>
            <p className="kpi-value">{formatMinor(revenue.outstandingMinor, "INR")}</p>
            <p className="kpi-sub">Receivables: invoiced minus collected</p>
          </div>
          <div className="kpi-card">
            <div className="kpi-head">
              <span className="kpi-title">Refunded</span>
            </div>
            <p className="kpi-value">{formatMinor(revenue.refundedMinor, "INR")}</p>
            <p className="kpi-sub">Reported separately, never netted silently</p>
          </div>
          <div className="kpi-card">
            <div className="kpi-head">
              <span className="kpi-title">Invoiced in period</span>
            </div>
            <p className="kpi-value">
              {formatMinor(revenue.invoicedInPeriodMinor, "INR")}
            </p>
            <p className="kpi-sub">Last {revenue.periodDays} days</p>
          </div>
          <div className="kpi-card">
            <div className="kpi-head">
              <span className="kpi-title">Collected in period</span>
            </div>
            <p className="kpi-value">
              {formatMinor(revenue.collectedInPeriodMinor, "INR")}
            </p>
            <p className="kpi-sub">Last {revenue.periodDays} days</p>
          </div>
        </div>
      </section>

      <section className="panel" aria-label="Subscription status" style={{ marginTop: "1.5rem" }}>
        <div className="panel-head">
          <div>
            <h2 className="panel-title">Subscriptions at a glance</h2>
            <p className="panel-sub">
              {dashboard.organizationsWithSubscription} of{" "}
              {dashboard.organizationsTotal} organizations have a subscription
              record.
            </p>
          </div>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <caption className="sr-only">Subscription counts by status</caption>
            <thead>
              <tr>
                {statusOrder.map((status) => (
                  <th key={status} scope="col">
                    {status.replace(/_/g, " ")}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr>
                {statusOrder.map((status) => (
                  <td key={status}>
                    {dashboard.statusCounts[status] ?? 0}
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
        {dashboard.planDistribution.length > 0 ? (
          <div className="table-wrap" style={{ marginTop: "1rem" }}>
            <table className="data-table">
              <caption className="sr-only">Plan distribution</caption>
              <thead>
                <tr>
                  <th scope="col">Plan</th>
                  <th scope="col">Subscribers</th>
                  <th scope="col">Price</th>
                </tr>
              </thead>
              <tbody>
                {dashboard.planDistribution.map((row) => (
                  <tr key={row.plan}>
                    <td className="cell-name">{row.plan}</td>
                    <td>{row.subscriptions}</td>
                    <td>
                      {row.currency
                        ? formatMinor(row.priceMinor, row.currency)
                        : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </section>

      <div className="overview-grid" style={{ marginTop: "1.5rem" }}>
        <section className="panel" aria-label="Upcoming renewals">
          <div className="panel-head">
            <div>
              <h2 className="panel-title">Upcoming renewals</h2>
              <p className="panel-sub">Next 30 days.</p>
            </div>
          </div>
          {dashboard.upcomingRenewals.length === 0 ? (
            <p className="cell-sub">No renewals in the next 30 days.</p>
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <caption className="sr-only">Upcoming renewals</caption>
                <thead>
                  <tr>
                    <th scope="col">Organization</th>
                    <th scope="col">Plan</th>
                    <th scope="col">Renews</th>
                  </tr>
                </thead>
                <tbody>
                  {dashboard.upcomingRenewals.map((row) => (
                    <tr key={row.organizationId}>
                      <td className="cell-name">{row.organizationName}</td>
                      <td className="cell-sub">{row.plan}</td>
                      <td className="cell-sub">{formatDay(row.renewalDate)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="panel" aria-label="Entitlement violations">
          <div className="panel-head">
            <div>
              <h2 className="panel-title">Entitlement violations</h2>
              <p className="panel-sub">
                Tenants over a plan limit or running without granted access.
              </p>
            </div>
          </div>
          {dashboard.entitlementViolations.length === 0 ? (
            <p className="cell-sub">No entitlement violations right now.</p>
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <caption className="sr-only">Entitlement violations</caption>
                <thead>
                  <tr>
                    <th scope="col">Organization</th>
                    <th scope="col">Kind</th>
                    <th scope="col">Detail</th>
                  </tr>
                </thead>
                <tbody>
                  {dashboard.entitlementViolations.map((row, index) => (
                    <tr key={`${row.organizationId}-${index}`}>
                      <td className="cell-name">{row.organizationName}</td>
                      <td className="cell-sub">{row.kind}</td>
                      <td>{row.detail}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      {dashboard.failedPaymentEvents.length > 0 ? (
        <section
          className="panel"
          aria-label="Failed payment events"
          style={{ marginTop: "1.5rem" }}
        >
          <div className="panel-head">
            <div>
              <h2 className="panel-title">Failed payment events</h2>
              <p className="panel-sub">
                Provider events rejected or failed during intake.
              </p>
            </div>
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <caption className="sr-only">Failed payment events</caption>
              <thead>
                <tr>
                  <th scope="col">Provider</th>
                  <th scope="col">Event</th>
                  <th scope="col">Organization</th>
                  <th scope="col">Error</th>
                  <th scope="col">Received</th>
                </tr>
              </thead>
              <tbody>
                {dashboard.failedPaymentEvents.map((row) => (
                  <tr key={row.id}>
                    <td className="cell-name">{row.provider}</td>
                    <td className="cell-sub">{row.type}</td>
                    <td>{row.organizationName ?? "—"}</td>
                    <td>{row.error ?? "Unknown error"}</td>
                    <td className="cell-sub">{formatDateTime(row.receivedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      {/* Panels rendered by the components below. */}
      <PlanPanel
        plans={plans}
        showPlanForm={showPlanForm}
        setShowPlanForm={setShowPlanForm}
      />
      <AssignPanel
        showAssignForm={showAssignForm}
        setShowAssignForm={setShowAssignForm}
      />
      <ManualInvoicePanel
        showInvoiceForm={showInvoiceForm}
        setShowInvoiceForm={setShowInvoiceForm}
      />

      <section className="panel" aria-label="Subscriptions" style={{ marginTop: "1.5rem" }}>
        <div className="panel-head">
          <div>
            <h2 className="panel-title">Subscriptions</h2>
            <p className="panel-sub">
              Assign, override and cancel from the row actions. Every change is
              audited with your account.
            </p>
          </div>
        </div>
        <div className="table-tools">
          <select
            className="table-filter"
            aria-label="Filter subscriptions by status"
            value={subStatus}
            onChange={(event) => {
              setSubStatus(event.target.value);
              setSubPage(1);
            }}
          >
            {SUB_STATUSES.map((entry) => (
              <option key={entry.value} value={entry.value}>
                {entry.label}
              </option>
            ))}
          </select>
          <input
            className="table-filter"
            type="search"
            placeholder="Search organization or plan…"
            aria-label="Search subscriptions"
            value={subSearch}
            onChange={(event) => {
              setSubSearch(event.target.value);
              setSubPage(1);
            }}
          />
        </div>
        {subscriptions === undefined ? (
          <PageLoading label="Loading subscriptions…" />
        ) : subscriptions.items.length === 0 ? (
          <div className="empty-state">
            <h2>No subscriptions match</h2>
            <p>
              Assign a plan to an organization to create its subscription
              record. Nothing here is invented — only persisted records show.
            </p>
          </div>
        ) : (
          <>
            <div className="table-wrap">
              <table className="data-table">
                <caption className="sr-only">Organization subscriptions</caption>
                <thead>
                  <tr>
                    <th scope="col">Organization</th>
                    <th scope="col">Plan</th>
                    <th scope="col">Status</th>
                    <th scope="col">Interval</th>
                    <th scope="col">Price</th>
                    <th scope="col">Renewal</th>
                    <th scope="col">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {subscriptions.items.map((row) => (
                    <SubRow
                      key={row.id}
                      row={row}
                    />
                  ))}
                </tbody>
              </table>
            </div>
            {subscriptions.totalPages > 1 ? (
              <div className="actions-row">
                <button
                  type="button"
                  className="table-action"
                  disabled={subPage <= 1}
                  onClick={() => setSubPage((page) => Math.max(1, page - 1))}
                >
                  Previous
                </button>
                <span className="cell-sub">
                  Page {subscriptions.page} of {subscriptions.totalPages}
                </span>
                <button
                  type="button"
                  className="table-action"
                  disabled={subPage >= subscriptions.totalPages}
                  onClick={() => setSubPage((page) => page + 1)}
                >
                  Next
                </button>
              </div>
            ) : null}
          </>
        )}
      </section>

      <section className="panel" aria-label="SaaS invoices" style={{ marginTop: "1.5rem" }}>
        <div className="panel-head">
          <div>
            <h2 className="panel-title">Invoices</h2>
            <p className="panel-sub">
              Platform invoices with immutable issued terms. Corrections happen
              through voiding and reissue, never by editing a row.
            </p>
          </div>
        </div>
        <div className="table-tools">
          <select
            className="table-filter"
            aria-label="Filter invoices by status"
            value={invStatus}
            onChange={(event) => {
              setInvStatus(event.target.value);
              setInvPage(1);
            }}
          >
            {INVOICE_STATUSES.map((entry) => (
              <option key={entry.value} value={entry.value}>
                {entry.label}
              </option>
            ))}
          </select>
        </div>
        {invoices === undefined ? (
          <PageLoading label="Loading invoices…" />
        ) : invoices.items.length === 0 ? (
          <div className="empty-state">
            <h2>No invoices yet</h2>
            <p>
              Invoices are issued when plans are assigned, renewals run or an
              operator issues one manually.
            </p>
          </div>
        ) : (
          <>
            <div className="table-wrap">
              <table className="data-table">
                <caption className="sr-only">SaaS invoices</caption>
                <thead>
                  <tr>
                    <th scope="col">Invoice</th>
                    <th scope="col">Organization</th>
                    <th scope="col">Period</th>
                    <th scope="col">Total</th>
                    <th scope="col">Paid</th>
                    <th scope="col">Status</th>
                    <th scope="col">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {invoices.items.map((row) => (
                    <InvRow key={row.id} row={row} />
                  ))}
                </tbody>
              </table>
            </div>
            {invoices.totalPages > 1 ? (
              <div className="actions-row">
                <button
                  type="button"
                  className="table-action"
                  disabled={invPage <= 1}
                  onClick={() => setInvPage((page) => Math.max(1, page - 1))}
                >
                  Previous
                </button>
                <span className="cell-sub">
                  Page {invoices.page} of {invoices.totalPages}
                </span>
                <button
                  type="button"
                  className="table-action"
                  disabled={invPage >= invoices.totalPages}
                  onClick={() => setInvPage((page) => page + 1)}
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
            <h2 className="panel-title">Payments</h2>
            <p className="panel-sub">
              Operator-recorded payments only. Method and provider are both
              &quot;manual&quot; until a real provider is integrated.
            </p>
          </div>
        </div>
        {payments === undefined ? (
          <PageLoading label="Loading payments…" />
        ) : payments.items.length === 0 ? (
          <div className="empty-state">
            <h2>No payments recorded</h2>
            <p>Record payments from the invoice row actions above.</p>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <caption className="sr-only">Recorded payments</caption>
              <thead>
                <tr>
                  <th scope="col">Invoice</th>
                  <th scope="col">Organization</th>
                  <th scope="col">Amount</th>
                  <th scope="col">Method</th>
                  <th scope="col">Status</th>
                  <th scope="col">Recorded</th>
                </tr>
              </thead>
              <tbody>
                {payments.items.map((row) => (
                  <tr key={row.id}>
                    <td>
                      <code>{row.invoiceNumber}</code>
                    </td>
                    <td className="cell-name">{row.organizationName}</td>
                    <td>{formatMinor(row.amountMinor, row.currency)}</td>
                    <td className="cell-sub">{row.method}</td>
                    <td>
                      <StatusPill status={row.status} />
                    </td>
                    <td className="cell-sub">{formatDateTime(row.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {payments && payments.totalPages > 1 ? (
          <div className="actions-row">
            <button
              type="button"
              className="table-action"
              disabled={payPage <= 1}
              onClick={() => setPayPage((page) => Math.max(1, page - 1))}
            >
              Previous
            </button>
            <span className="cell-sub">
              Page {payments.page} of {payments.totalPages}
            </span>
            <button
              type="button"
              className="table-action"
              disabled={payPage >= payments.totalPages}
              onClick={() => setPayPage((page) => page + 1)}
            >
              Next
            </button>
          </div>
        ) : null}
      </section>

      <section
        className="panel"
        aria-label="Subscription audit history"
        style={{ marginTop: "1.5rem" }}
      >
        <div className="panel-head">
          <div>
            <h2 className="panel-title">Subscription audit history</h2>
            <p className="panel-sub">
              The latest subscription events across all tenants.
            </p>
          </div>
        </div>
        {(history ?? []).length === 0 ? (
          <p className="cell-sub">No subscription events recorded yet.</p>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <caption className="sr-only">Subscription events</caption>
              <thead>
                <tr>
                  <th scope="col">Organization</th>
                  <th scope="col">Event</th>
                  <th scope="col">Change</th>
                  <th scope="col">Actor</th>
                  <th scope="col">When</th>
                </tr>
              </thead>
              <tbody>
                {(history ?? []).map((row) => (
                  <tr key={row.id}>
                    <td className="cell-name">{row.organizationName}</td>
                    <td>
                      {row.type.replace(/_/g, " ")}
                      {row.reason ? (
                        <div className="cell-sub">{row.reason}</div>
                      ) : null}
                    </td>
                    <td className="cell-sub">
                      {row.fromStatus && row.toStatus
                        ? `${row.fromStatus} → ${row.toStatus}`
                        : (row.planCode ?? "—")}
                    </td>
                    <td className="cell-sub">{row.actorScope ?? "—"}</td>
                    <td className="cell-sub">{formatDateTime(row.effectiveAt)}</td>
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

/* ---------- Row-level and form components ---------- */

type PlansData = FunctionReturnType<typeof api.billing.plans>;
type SubListRow = FunctionReturnType<
  typeof api.billing.subscriptionsAdminList
>["items"][number];
type InvoiceListRow = FunctionReturnType<
  typeof api.billing.invoicesList
>["items"][number];

function PlanPanel({
  plans,
  showPlanForm,
  setShowPlanForm,
}: {
  plans: PlansData;
  showPlanForm: boolean;
  setShowPlanForm: (value: boolean) => void;
}) {
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [billingInterval, setInterval] = useState("monthly");
  const [price, setPrice] = useState("0");
  const [currency, setCurrency] = useState("INR");
  const [trialDays, setTrialDays] = useState("0");
  const [students, setStudents] = useState("");
  const [staff, setStaff] = useState("");
  const [branches, setBranches] = useState("");
  const [flags, setFlags] = useState({
    library: true,
    transport: true,
    examinations: true,
    hrPayroll: true,
    exports: false,
    advancedReports: false,
  });
  const [busy, setBusy] = useState(false);
  const createPlan = useMutation(api.billing.createPlan);
  const archivePlan = useMutation(api.billing.archivePlan);

  function limit(value: string): number | undefined {
    if (value.trim() === "") return undefined;
    const parsed = Number(value);
    return Number.isInteger(parsed) && parsed >= 0 ? parsed : undefined;
  }

  async function submit() {
    const priceMinor = parseMinor(price);
    if (priceMinor === null) {
      toast.error("Enter a price like 4999.00 (whole minor units).");
      return;
    }
    const trial = Number(trialDays);
    if (!Number.isInteger(trial) || trial < 0 || trial > 90) {
      toast.error("Trial days must be a whole number from 0 to 90.");
      return;
    }
    if (limit(students) === undefined && students.trim() !== "") {
      toast.error("Student limit must be a whole number.");
      return;
    }
    setBusy(true);
    try {
      await createPlan({
        code,
        name,
        ...(description.trim() ? { description: description.trim() } : {}),
        billingInterval: billingInterval as "monthly" | "yearly",
        priceMinor,
        currency: currency.trim().toUpperCase(),
        trialDays: trial,
        entitlements: {
          ...(limit(students) !== undefined
            ? { maxActiveStudents: limit(students) }
            : {}),
          ...(limit(staff) !== undefined ? { maxActiveStaff: limit(staff) } : {}),
          ...(limit(branches) !== undefined ? { maxBranches: limit(branches) } : {}),
          ...flags,
        },
      });
      toast.success("Plan created.");
      setShowPlanForm(false);
      setCode("");
      setName("");
      setDescription("");
      setPrice("0");
      setTrialDays("0");
      setStudents("");
      setStaff("");
      setBranches("");
    } catch (caught) {
      toast.error(errorText(caught, "The plan was not created."));
    } finally {
      setBusy(false);
    }
  }

  async function archive(planId: Id<"plans">) {
    setBusy(true);
    try {
      await archivePlan({ planId });
      toast.success("Plan archived. Existing subscriptions keep their snapshot.");
    } catch (caught) {
      toast.error(errorText(caught, "The plan was not archived."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel" aria-label="Plans" style={{ marginTop: "1.5rem" }}>
      <div className="panel-head">
        <div>
          <h2 className="panel-title">Plans</h2>
          <p className="panel-sub">
            Commercial terms live here, not in code. Editing a plan bumps its
            version — issued invoices and existing subscriptions keep their
            snapshot.
          </p>
        </div>
        <button
          type="button"
          className="btn btn--primary btn--sm"
          onClick={() => setShowPlanForm(!showPlanForm)}
        >
          {showPlanForm ? "Close form" : "New plan"}
        </button>
      </div>

      {showPlanForm ? (
        <section className="panel" aria-label="Create a plan">
          <div className="form-grid">
            <div className="field">
              <label htmlFor="plan-code">
                Code <span className="required">*</span>
              </label>
              <input
                id="plan-code"
                value={code}
                onChange={(event) => setCode(event.target.value)}
                placeholder="standard_monthly"
              />
            </div>
            <div className="field">
              <label htmlFor="plan-name">
                Name <span className="required">*</span>
              </label>
              <input
                id="plan-name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="Standard"
              />
            </div>
            <div className="field field--full">
              <label htmlFor="plan-description">Description</label>
              <input
                id="plan-description"
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                maxLength={400}
              />
            </div>
            <div className="field">
              <label htmlFor="plan-interval">Billing interval</label>
              <select
                id="plan-interval"
                value={billingInterval}
                onChange={(event) => setInterval(event.target.value)}
              >
                <option value="monthly">Monthly</option>
                <option value="yearly">Yearly</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="plan-price">
                Price ({currency || "INR"}) <span className="required">*</span>
              </label>
              <input
                id="plan-price"
                value={price}
                onChange={(event) => setPrice(event.target.value)}
                placeholder="4999.00"
              />
            </div>
            <div className="field">
              <label htmlFor="plan-currency">Currency</label>
              <input
                id="plan-currency"
                value={currency}
                onChange={(event) =>
                  setCurrency(event.target.value.toUpperCase().slice(0, 3))
                }
                maxLength={3}
              />
            </div>
            <div className="field">
              <label htmlFor="plan-trial">Trial days (0–90)</label>
              <input
                id="plan-trial"
                type="number"
                min={0}
                max={90}
                value={trialDays}
                onChange={(event) => setTrialDays(event.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="plan-students">Max active students</label>
              <input
                id="plan-students"
                type="number"
                min={0}
                placeholder="Unlimited if empty"
                value={students}
                onChange={(event) => setStudents(event.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="plan-staff">Max staff accounts</label>
              <input
                id="plan-staff"
                type="number"
                min={0}
                placeholder="Unlimited if empty"
                value={staff}
                onChange={(event) => setStaff(event.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="plan-branches">Max branches</label>
              <input
                id="plan-branches"
                type="number"
                min={0}
                placeholder="Unlimited if empty"
                value={branches}
                onChange={(event) => setBranches(event.target.value)}
              />
            </div>
          </div>
          <div className="actions-row" style={{ flexWrap: "wrap", gap: "1rem" }}>
            {(Object.keys(flags) as Array<keyof typeof flags>).map((key) => (
              <label key={key} htmlFor={`plan-flag-${key}`}>
                <input
                  id={`plan-flag-${key}`}
                  type="checkbox"
                  checked={flags[key]}
                  onChange={(event) =>
                    setFlags({ ...flags, [key]: event.target.checked })
                  }
                />{" "}
                {key.replace(/([A-Z])/g, " $1").toLowerCase()}
              </label>
            ))}
          </div>
          <div className="actions-row">
            <button
              type="button"
              className="btn btn--primary btn--sm"
              disabled={busy || !code.trim() || !name.trim()}
              onClick={submit}
            >
              {busy ? "Creating…" : "Create plan"}
            </button>
          </div>
        </section>
      ) : null}

      {plans.length === 0 ? (
        <div className="empty-state">
          <h2>No plans yet</h2>
          <p>Create your first plan to start assigning subscriptions.</p>
        </div>
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <caption className="sr-only">Subscription plans</caption>
            <thead>
              <tr>
                <th scope="col">Plan</th>
                <th scope="col">Interval</th>
                <th scope="col">Price</th>
                <th scope="col">Trial</th>
                <th scope="col">Subscribers</th>
                <th scope="col">Status</th>
                <th scope="col">Actions</th>
              </tr>
            </thead>
            <tbody>
              {plans.map((plan) => (
                <tr key={plan.id}>
                  <td>
                    <div className="cell-name">{plan.name}</div>
                    <div className="cell-sub">
                      <code>{plan.code}</code> · v{plan.version}
                    </div>
                  </td>
                  <td className="cell-sub">{plan.billingInterval}</td>
                  <td>{formatMinor(plan.priceMinor, plan.currency)}</td>
                  <td className="cell-sub">
                    {plan.trialDays > 0 ? `${plan.trialDays} days` : "None"}
                  </td>
                  <td>{plan.subscriberCount}</td>
                  <td>
                    <StatusPill status={plan.status} />
                  </td>
                  <td>
                    {plan.status === "active" ? (
                      <ConfirmButton
                        label="Archive"
                        confirmLabel="Confirm archive"
                        description="Subscribers keep their snapshot."
                        busy={busy}
                        onConfirm={() => archive(plan.id)}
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
      )}
    </section>
  );
}

function AssignPanel({
  showAssignForm,
  setShowAssignForm,
}: {
  showAssignForm: boolean;
  setShowAssignForm: (value: boolean) => void;
}) {
  const organizations = useQuery(api.platform.organizationsForPicker, {});
  const plans = useQuery(api.billing.plans, {});
  const assignPlan = useMutation(api.billing.assignPlan);
  const [organizationId, setOrganizationId] = useState("");
  const [planId, setPlanId] = useState("");
  const [startTrial, setStartTrial] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit() {
    if (!organizationId || !planId) return;
    setBusy(true);
    try {
      const result = await assignPlan({
        organizationId: organizationId as Id<"organizations">,
        planId: planId as Id<"plans">,
        ...(startTrial ? { startTrial: true } : {}),
        ...(reason.trim() ? { reason: reason.trim() } : {}),
      });
      toast.success(
        `Subscription ${result.status}${result.invoiceId ? " and invoice issued" : ""}.`,
      );
      setReason("");
      setStartTrial(false);
    } catch (caught) {
      toast.error(errorText(caught, "The plan was not assigned."));
    } finally {
      setBusy(false);
    }
  }

  if (!showAssignForm) {
    return (
      <section
        className="panel"
        aria-label="Assign a plan"
        style={{ marginTop: "1.5rem" }}
      >
        <div className="panel-head">
          <div>
            <h2 className="panel-title">Assign a plan</h2>
            <p className="panel-sub">
              Create or change an organization&apos;s subscription.
            </p>
          </div>
          <button
            type="button"
            className="btn btn--primary btn--sm"
            onClick={() => setShowAssignForm(true)}
          >
            Assign plan
          </button>
        </div>
      </section>
    );
  }

  return (
    <section className="panel" aria-label="Assign a plan" style={{ marginTop: "1.5rem" }}>
      <div className="panel-head">
        <div>
          <h2 className="panel-title">Assign a plan</h2>
          <p className="panel-sub">
            Assigning updates or creates the subscription, snapshots the plan
            terms and issues an invoice for paid plans.
          </p>
        </div>
        <button
          type="button"
          className="btn btn--secondary btn--sm"
          onClick={() => setShowAssignForm(false)}
        >
          Close
        </button>
      </div>
      <div className="form-grid">
        <div className="field">
          <label htmlFor="assign-org">
            Organization <span className="required">*</span>
          </label>
          <select
            id="assign-org"
            value={organizationId}
            onChange={(event) => setOrganizationId(event.target.value)}
          >
            <option value="">Select an organization…</option>
            {(organizations ?? []).map((org) => (
              <option key={org.id} value={org.id}>
                {org.name}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="assign-plan">
            Plan <span className="required">*</span>
          </label>
          <select
            id="assign-plan"
            value={planId}
            onChange={(event) => setPlanId(event.target.value)}
          >
            <option value="">Select a plan…</option>
            {(plans ?? [])
              .filter((plan) => plan.status === "active")
              .map((plan) => (
                <option key={plan.id} value={plan.id}>
                  {plan.name} · {formatMinor(plan.priceMinor, plan.currency)} /{" "}
                  {plan.billingInterval}
                </option>
              ))}
          </select>
        </div>
        <div className="field field--full">
          <label htmlFor="assign-reason">Reason (optional, audited)</label>
          <input
            id="assign-reason"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            maxLength={300}
            placeholder="New customer onboarding"
          />
        </div>
      </div>
      <div className="actions-row">
        <label htmlFor="assign-trial">
          <input
            id="assign-trial"
            type="checkbox"
            checked={startTrial}
            onChange={(event) => setStartTrial(event.target.checked)}
          />{" "}
          Start the plan&apos;s trial period
        </label>
        <button
          type="button"
          className="btn btn--primary btn--sm"
          disabled={busy || !organizationId || !planId}
          onClick={submit}
        >
          {busy ? "Assigning…" : "Assign plan"}
        </button>
      </div>
    </section>
  );
}

function ManualInvoicePanel({
  showInvoiceForm,
  setShowInvoiceForm,
}: {
  showInvoiceForm: boolean;
  setShowInvoiceForm: (value: boolean) => void;
}) {
  const organizations = useQuery(api.platform.organizationsForPicker, {});
  const issueInvoice = useMutation(api.billing.issueInvoice);
  const [organizationId, setOrganizationId] = useState("");
  const [periodStart, setPeriodStart] = useState("");
  const [periodEnd, setPeriodEnd] = useState("");
  const [dueInDays, setDueInDays] = useState("14");
  const [busy, setBusy] = useState(false);

  async function submit() {
    if (!organizationId || !periodStart || !periodEnd) return;
    const start = Date.parse(`${periodStart}T00:00:00Z`);
    const end = Date.parse(`${periodEnd}T00:00:00Z`);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
      toast.error("The billing period must end after it starts.");
      return;
    }
    setBusy(true);
    try {
      const result = await issueInvoice({
        organizationId: organizationId as Id<"organizations">,
        periodStart: start,
        periodEnd: end,
        dueInDays: Number(dueInDays) || 14,
      });
      toast.success(
        result.created ? "Invoice issued." : "An invoice for that period already exists.",
      );
      if (result.created) setShowInvoiceForm(false);
    } catch (caught) {
      toast.error(errorText(caught, "The invoice was not issued."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      className="panel"
      aria-label="Issue an invoice"
      style={{ marginTop: "1.5rem" }}
    >
      <div className="panel-head">
        <div>
          <h2 className="panel-title">Issue an invoice</h2>
          <p className="panel-sub">
            Manual billing periods. Duplicate periods are rejected by an
            idempotency key, so re-running is safe.
          </p>
        </div>
        <button
          type="button"
          className="btn btn--secondary btn--sm"
          onClick={() => setShowInvoiceForm(!showInvoiceForm)}
        >
          {showInvoiceForm ? "Close form" : "Issue invoice"}
        </button>
      </div>
      {showInvoiceForm ? (
        <div className="form-grid">
          <div className="field">
            <label htmlFor="inv-org">
              Organization <span className="required">*</span>
            </label>
            <select
              id="inv-org"
              value={organizationId}
              onChange={(event) => setOrganizationId(event.target.value)}
            >
              <option value="">Select an organization…</option>
              {(organizations ?? []).map((org) => (
                <option key={org.id} value={org.id}>
                  {org.name}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="inv-start">
              Period start <span className="required">*</span>
            </label>
            <input
              id="inv-start"
              type="date"
              value={periodStart}
              onChange={(event) => setPeriodStart(event.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="inv-end">
              Period end <span className="required">*</span>
            </label>
            <input
              id="inv-end"
              type="date"
              value={periodEnd}
              onChange={(event) => setPeriodEnd(event.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="inv-due">Due in days</label>
            <input
              id="inv-due"
              type="number"
              min={0}
              max={90}
              value={dueInDays}
              onChange={(event) => setDueInDays(event.target.value)}
            />
          </div>
        </div>
      ) : null}
      {showInvoiceForm ? (
        <div className="actions-row">
          <button
            type="button"
            className="btn btn--primary btn--sm"
            disabled={busy || !organizationId || !periodStart || !periodEnd}
            onClick={submit}
          >
            {busy ? "Issuing…" : "Issue invoice"}
          </button>
        </div>
      ) : null}
    </section>
  );
}

function SubRow({ row }: { row: SubListRow }) {
  const [open, setOpen] = useState(false);
  const [targetStatus, setTargetStatus] = useState<string>(row.status);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const overrideStatus = useMutation(api.billing.overrideSubscriptionStatus);
  const cancelSubscription = useMutation(api.billing.cancelSubscription);

  async function applyOverride() {
    setBusy(true);
    try {
      await overrideStatus({
        organizationId: row.organizationId,
        status: targetStatus as
          | "trial"
          | "active"
          | "paused"
          | "past_due"
          | "canceled"
          | "suspended"
          | "expired",
        reason,
      });
      toast.success(`Status changed to ${targetStatus.replace(/_/g, " ")}.`);
      setReason("");
      setOpen(false);
    } catch (caught) {
      toast.error(errorText(caught, "The status was not changed."));
    } finally {
      setBusy(false);
    }
  }

  async function cancel(atPeriodEnd: boolean) {
    setBusy(true);
    try {
      await cancelSubscription({
        organizationId: row.organizationId,
        atPeriodEnd,
        ...(reason.trim() ? { reason: reason.trim() } : {}),
      });
      toast.success(
        atPeriodEnd
          ? "Cancellation scheduled for the period end."
          : "Subscription cancelled.",
      );
      setReason("");
      setOpen(false);
    } catch (caught) {
      toast.error(errorText(caught, "The subscription was not cancelled."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <tr>
        <td>
          <div className="cell-name">{row.organizationName}</div>
          <div className="cell-sub">
            {row.cancelAtPeriodEnd
              ? `Cancels ${formatDay(row.endsAt)}`
              : row.graceUntil
                ? `Grace until ${formatDay(row.graceUntil)}`
                : `Started ${formatDay(row.startDate)}`}
          </div>
        </td>
        <td className="cell-sub">
          {row.plan}
          <div className="cell-sub">
            {row.priceMinor !== null && row.currency
              ? formatMinor(row.priceMinor, row.currency)
              : "—"}
          </div>
        </td>
        <td>
          <StatusPill status={row.status} />
        </td>
        <td className="cell-sub">{row.billingInterval}</td>
        <td className="cell-sub">{formatDay(row.renewalDate)}</td>
        <td>
          <button
            type="button"
            className="table-action"
            onClick={() => setOpen(!open)}
          >
            {open ? "Close" : "Manage"}
          </button>
        </td>
      </tr>
      {open ? (
        <tr>
          <td colSpan={6}>
            <div className="form-grid">
              <div className="field">
                <label htmlFor={`override-${row.id}`}>Override status</label>
                <select
                  id={`override-${row.id}`}
                  value={targetStatus}
                  onChange={(event) => setTargetStatus(event.target.value)}
                >
                  {SUB_STATUSES.filter((entry) => entry.value !== "all").map(
                    (entry) => (
                      <option key={entry.value} value={entry.value}>
                        {entry.label}
                      </option>
                    ),
                  )}
                </select>
              </div>
              <div className="field field--full">
                <label htmlFor={`override-reason-${row.id}`}>
                  Reason (required, audited)
                </label>
                <input
                  id={`override-reason-${row.id}`}
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  maxLength={300}
                  placeholder="Invoice settled after reminders"
                />
              </div>
            </div>
            <div className="actions-row">
              <button
                type="button"
                className="btn btn--secondary btn--sm"
                disabled={busy || targetStatus === row.status || reason.trim().length < 5}
                onClick={applyOverride}
              >
                {busy ? "Working…" : "Apply status override"}
              </button>
              {row.status !== "canceled" ? (
                <ConfirmButton
                  label="Cancel at period end"
                  confirmLabel="Confirm schedule"
                  description={`Ends ${formatDay(row.periodEnd ?? row.renewalDate)}.`}
                  busy={busy}
                  onConfirm={() => cancel(true)}
                />
              ) : null}
              {row.status !== "canceled" ? (
                <ConfirmButton
                  label="Cancel now"
                  confirmLabel="Confirm immediate cancel"
                  description="Immediate cancellation — audited."
                  busy={busy}
                  onConfirm={() => cancel(false)}
                />
              ) : null}
            </div>
          </td>
        </tr>
      ) : null}
    </>
  );
}

function InvRow({ row }: { row: InvoiceListRow }) {
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState(
    (row.outstandingMinor / 100).toFixed(2),
  );
  const [reference, setReference] = useState("");
  const [voidReason, setVoidReason] = useState("");
  const [busy, setBusy] = useState(false);
  const recordPayment = useMutation(api.billing.recordPayment);
  const voidInvoice = useMutation(api.billing.voidInvoice);

  async function pay() {
    const amountMinor = parseMinor(amount);
    if (amountMinor === null || amountMinor <= 0) {
      toast.error("Enter a payment amount like 4999.00.");
      return;
    }
    setBusy(true);
    try {
      const result = await recordPayment({
        invoiceId: row.id,
        amountMinor,
        ...(reference.trim() ? { reference: reference.trim() } : {}),
      });
      toast.success(
        result.duplicate
          ? "That reference was already recorded — no double posting."
          : `Payment recorded. Invoice is now ${String(result.invoiceStatus).replace(/_/g, " ")}.`,
      );
      setOpen(false);
    } catch (caught) {
      toast.error(errorText(caught, "The payment was not recorded."));
    } finally {
      setBusy(false);
    }
  }

  async function voidIt() {
    setBusy(true);
    try {
      await voidInvoice({ invoiceId: row.id, reason: voidReason });
      toast.success("Invoice voided.");
      setVoidReason("");
      setOpen(false);
    } catch (caught) {
      toast.error(errorText(caught, "The invoice was not voided."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <tr>
        <td>
          <code>{row.number}</code>
          <div className="cell-sub">{row.planName}</div>
        </td>
        <td className="cell-name">{row.organizationName}</td>
        <td className="cell-sub">
          {formatDay(row.periodStart)} – {formatDay(row.periodEnd)}
        </td>
        <td>{formatMinor(row.totalMinor, row.currency)}</td>
        <td>{formatMinor(row.paidMinor, row.currency)}</td>
        <td>
          <StatusPill status={row.status} />
          <div className="cell-sub">Due {formatDay(row.dueDate)}</div>
        </td>
        <td>
          <button
            type="button"
            className="table-action"
            onClick={() => setOpen(!open)}
          >
            {open ? "Close" : "Actions"}
          </button>
        </td>
      </tr>
      {open ? (
        <tr>
          <td colSpan={7}>
            <div className="form-grid">
              <div className="field">
                <label htmlFor={`pay-${row.id}`}>
                  Payment amount ({row.currency})
                </label>
                <input
                  id={`pay-${row.id}`}
                  value={amount}
                  onChange={(event) => setAmount(event.target.value)}
                  disabled={row.status === "void" || row.outstandingMinor <= 0}
                />
              </div>
              <div className="field">
                <label htmlFor={`pay-ref-${row.id}`}>Reference</label>
                <input
                  id={`pay-ref-${row.id}`}
                  value={reference}
                  onChange={(event) => setReference(event.target.value)}
                  maxLength={80}
                  placeholder="Bank transfer reference"
                  disabled={row.status === "void"}
                />
              </div>
              <div className="field">
                <label htmlFor={`void-${row.id}`}>Void reason</label>
                <input
                  id={`void-${row.id}`}
                  value={voidReason}
                  onChange={(event) => setVoidReason(event.target.value)}
                  maxLength={300}
                  placeholder="Wrong period — reissued"
                  disabled={row.status === "void" || row.paidMinor > 0}
                />
              </div>
            </div>
            <div className="actions-row">
              <button
                type="button"
                className="btn btn--primary btn--sm"
                disabled={
                  busy || row.status === "void" || row.outstandingMinor <= 0
                }
                onClick={pay}
              >
                {busy ? "Recording…" : "Record payment"}
              </button>
              <button
                type="button"
                className="btn btn--danger-outline btn--sm"
                disabled={
                  busy || row.status === "void" || row.paidMinor > 0 || voidReason.trim().length < 5
                }
                onClick={voidIt}
              >
                Void invoice
              </button>
              <span className="cell-sub">
                Outstanding {formatMinor(row.outstandingMinor, row.currency)}
                {row.paidMinor > 0
                  ? " — paid invoices cannot be voided; record a refund workflow instead."
                  : ""}
              </span>
            </div>
          </td>
        </tr>
      ) : null}
    </>
  );
}
