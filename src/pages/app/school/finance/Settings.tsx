import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { toast } from "sonner";
import {
  errorText,
  FieldError,
  PageLoading,
  PermissionNotice,
  useSchoolContext,
} from "../shared";
import { formatMinor, parseMinor } from "./finance-shared";

interface SettingsData {
  currency: string;
  invoicePrefix: string;
  receiptPrefix: string;
  lateFeeEnabled: boolean;
  lateFeeGraceDays: number;
  lateFeeFlatMinor: number;
  canManage: boolean;
}

export default function FinanceSettings() {
  const { organizationId, schoolId, can } = useSchoolContext();
  const data = useQuery(
    api.finance.financeSettings,
    organizationId && schoolId ? { organizationId, schoolId } : "skip",
  );

  if (!can("finance.read")) {
    return (
      <>
        <header className="page-head">
          <div>
            <p className="page-eyebrow">Finance</p>
            <h1 className="page-title">Finance settings.</h1>
          </div>
        </header>
        <PermissionNotice action="manage finance settings" />
      </>
    );
  }

  if (data === undefined || !organizationId || !schoolId) {
    return <PageLoading label="Loading finance settings…" />;
  }

  return (
    <SettingsForm
      organizationId={organizationId}
      schoolId={schoolId}
      data={data}
    />
  );
}

function SettingsForm({
  organizationId,
  schoolId,
  data,
}: {
  organizationId: Id<"organizations">;
  schoolId: Id<"schools">;
  data: SettingsData;
}) {
  const update = useMutation(api.finance.updateFinanceSettings);
  const applyLateFees = useMutation(api.finance.applyLateFees);

  const [currency, setCurrency] = useState(data.currency);
  const [invoicePrefix, setInvoicePrefix] = useState(data.invoicePrefix);
  const [receiptPrefix, setReceiptPrefix] = useState(data.receiptPrefix);
  const [lateFeeEnabled, setLateFeeEnabled] = useState(data.lateFeeEnabled);
  const [lateFeeGraceDays, setLateFeeGraceDays] = useState(
    String(data.lateFeeGraceDays),
  );
  const [lateFeeFlat, setLateFeeFlat] = useState(
    (data.lateFeeFlatMinor / 100).toString(),
  );
  const [busy, setBusy] = useState(false);
  const [batchBusy, setBatchBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  async function save() {
    setBusy(true);
    setError(undefined);
    setFieldErrors({});
    try {
      const flatMinor = lateFeeFlat.trim() ? parseMinor(lateFeeFlat) : 0;
      if (lateFeeFlat.trim() && flatMinor === null) {
        setError("Enter the late fee as a valid amount, e.g. 100.00.");
        setBusy(false);
        return;
      }
      await update({
        organizationId,
        schoolId,
        currency,
        invoicePrefix,
        receiptPrefix,
        lateFeeEnabled,
        lateFeeGraceDays: Number(lateFeeGraceDays),
        lateFeeFlatMinor: flatMinor ?? 0,
      });
      toast.success("Finance settings saved.");
    } catch (caught) {
      const fields = (caught as { data?: { fields?: Record<string, string> } })
        .data?.fields;
      if (fields) setFieldErrors(fields);
      setError(errorText(caught, "Settings were not saved."));
    } finally {
      setBusy(false);
    }
  }

  const currentMonth = new Date().toISOString().slice(0, 7);

  async function runLateFees() {
    setBatchBusy(true);
    try {
      const result = await applyLateFees({
        organizationId,
        schoolId,
        asOfMonth: currentMonth,
      });
      toast.success(
        `Late fees applied to ${result.applied} invoice${result.applied === 1 ? "" : "s"} this month.`,
      );
    } catch (caught) {
      toast.error(errorText(caught, "Late fees were not applied."));
    } finally {
      setBatchBusy(false);
    }
  }

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">Finance</p>
          <h1 className="page-title">Finance settings.</h1>
          <p className="page-lead">
            Currency, document numbering and the school's late-fee policy.
            Changes are audited.
          </p>
        </div>
      </header>

      <section className="panel" aria-label="Finance settings" style={{ marginBottom: "1.5rem" }}>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="finance-currency">Currency</label>
            <input
              id="finance-currency"
              value={currency}
              onChange={(event) => setCurrency(event.target.value.toUpperCase())}
              disabled={!data.canManage}
              maxLength={8}
              aria-invalid={Boolean(fieldErrors.currency)}
            />
            <FieldError message={fieldErrors.currency} />
          </div>
          <div className="field">
            <label htmlFor="finance-invoice-prefix">Invoice prefix</label>
            <input
              id="finance-invoice-prefix"
              value={invoicePrefix}
              onChange={(event) => setInvoicePrefix(event.target.value)}
              disabled={!data.canManage}
              maxLength={12}
              aria-invalid={Boolean(fieldErrors.invoicePrefix)}
            />
            <FieldError message={fieldErrors.invoicePrefix} />
          </div>
          <div className="field">
            <label htmlFor="finance-receipt-prefix">Receipt prefix</label>
            <input
              id="finance-receipt-prefix"
              value={receiptPrefix}
              onChange={(event) => setReceiptPrefix(event.target.value)}
              disabled={!data.canManage}
              maxLength={12}
              aria-invalid={Boolean(fieldErrors.receiptPrefix)}
            />
            <FieldError message={fieldErrors.receiptPrefix} />
          </div>
        </div>

        <h2 className="panel-title" style={{ marginTop: "1.25rem" }}>
          Late fees
        </h2>
        <div className="form-grid">
          <div className="field">
            <label>
              <input
                type="checkbox"
                checked={lateFeeEnabled}
                onChange={(event) => setLateFeeEnabled(event.target.checked)}
                disabled={!data.canManage}
                style={{ marginRight: "0.5rem" }}
              />
              Enable late fees
            </label>
          </div>
          <div className="field">
            <label htmlFor="finance-grace-days">Grace period (days)</label>
            <input
              id="finance-grace-days"
              type="number"
              min={0}
              max={365}
              value={lateFeeGraceDays}
              onChange={(event) => setLateFeeGraceDays(event.target.value)}
              disabled={!data.canManage || !lateFeeEnabled}
              aria-invalid={Boolean(fieldErrors.lateFeeGraceDays)}
            />
            <FieldError message={fieldErrors.lateFeeGraceDays} />
          </div>
          <div className="field">
            <label htmlFor="finance-late-fee">Flat late fee per month</label>
            <input
              id="finance-late-fee"
              value={lateFeeFlat}
              onChange={(event) => setLateFeeFlat(event.target.value)}
              disabled={!data.canManage || !lateFeeEnabled}
              placeholder="100.00"
              aria-invalid={Boolean(fieldErrors.lateFeeFlatMinor)}
            />
            <FieldError message={fieldErrors.lateFeeFlatMinor} />
          </div>
        </div>
        <p className="cell-sub">
          Late fees are applied by an explicit, audited operation — never
          automatically. Running it for a month never charges the same invoice
          twice.
        </p>

        {error ? (
          <p className="field-error" role="alert">
            {error}
          </p>
        ) : null}

        <div className="actions-row">
          {data.canManage ? (
            <>
              <button
                type="button"
                className="btn btn--primary btn--sm"
                disabled={busy}
                onClick={save}
              >
                {busy ? "Saving…" : "Save settings"}
              </button>
              {lateFeeEnabled ? (
                <button
                  type="button"
                  className="btn btn--secondary btn--sm"
                  disabled={batchBusy}
                  onClick={runLateFees}
                >
                  {batchBusy
                    ? "Applying…"
                    : `Apply late fees for ${currentMonth}`}
                </button>
              ) : null}
            </>
          ) : (
            <p className="cell-sub">
              You have read-only access to finance settings.
            </p>
          )}
        </div>
      </section>

      <section className="panel" aria-label="Numbering preview">
        <h2 className="panel-title">Numbering</h2>
        <p className="cell-sub">
          Invoice numbers look like <code>{data.invoicePrefix}-000001</code> and
          receipts like <code>{data.receiptPrefix}-000001</code>. Numbers come
          from a concurrency-safe per-school sequence, so two users recording
          payments at the same moment never share a number.
        </p>
        <p className="cell-sub">
          Current late fee:{" "}
          {data.lateFeeEnabled
            ? `${formatMinor(data.lateFeeFlatMinor)} after ${data.lateFeeGraceDays} days`
            : "disabled"}
          .
        </p>
      </section>
    </>
  );
}
