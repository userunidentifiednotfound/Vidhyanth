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

export default function LibrarySettings() {
  const { organizationId, schoolId, can } = useSchoolContext();
  const data = useQuery(
    api.library.librarySettingsQuery,
    organizationId && schoolId ? { organizationId, schoolId } : "skip",
  );

  if (!can("library.read")) {
    return (
      <>
        <header className="page-head">
          <div>
            <p className="page-eyebrow">Library</p>
            <h1 className="page-title">Library settings.</h1>
          </div>
        </header>
        <PermissionNotice action="view library settings" />
      </>
    );
  }

  if (data === undefined || !organizationId || !schoolId) {
    return <PageLoading label="Loading library settings…" />;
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
  data: {
    settings: {
      loanDays: number;
      maxLoans: number;
      maxRenewals: number;
      finePerDayMinor: number;
    };
    canManage: boolean;
  };
}) {
  const update = useMutation(api.library.updateLibrarySettings);
  const [loanDays, setLoanDays] = useState(String(data.settings.loanDays));
  const [maxLoans, setMaxLoans] = useState(String(data.settings.maxLoans));
  const [maxRenewals, setMaxRenewals] = useState(
    String(data.settings.maxRenewals),
  );
  const [finePerDay, setFinePerDay] = useState(
    (data.settings.finePerDayMinor / 100).toString(),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  async function save() {
    setBusy(true);
    setError(undefined);
    setFieldErrors({});
    try {
      await update({
        organizationId,
        schoolId,
        loanDays: Number(loanDays),
        maxLoans: Number(maxLoans),
        maxRenewals: Number(maxRenewals),
        finePerDayMinor: Math.round(Number(finePerDay || "0") * 100),
      });
      toast.success("Library settings saved.");
    } catch (caught) {
      const fields = (caught as { data?: { fields?: Record<string, string> } })
        .data?.fields;
      if (fields) setFieldErrors(fields);
      setError(errorText(caught, "Settings were not saved."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">Library</p>
          <h1 className="page-title">Library settings.</h1>
          <p className="page-lead">
            Loan period, borrowing and renewal limits, and the daily overdue
            fine. Fines stay in the library ledger — never school fees.
          </p>
        </div>
      </header>

      <section className="panel" aria-label="Library settings" style={{ marginBottom: "1.5rem" }}>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="lib-loan-days">Loan period (days)</label>
            <input
              id="lib-loan-days"
              type="number"
              min={1}
              max={365}
              value={loanDays}
              disabled={!data.canManage}
              onChange={(event) => setLoanDays(event.target.value)}
              aria-invalid={Boolean(fieldErrors.loanDays)}
            />
            <FieldError message={fieldErrors.loanDays} />
          </div>
          <div className="field">
            <label htmlFor="lib-max-loans">Borrowing limit (items)</label>
            <input
              id="lib-max-loans"
              type="number"
              min={1}
              max={50}
              value={maxLoans}
              disabled={!data.canManage}
              onChange={(event) => setMaxLoans(event.target.value)}
              aria-invalid={Boolean(fieldErrors.maxLoans)}
            />
            <FieldError message={fieldErrors.maxLoans} />
          </div>
          <div className="field">
            <label htmlFor="lib-max-renewals">Renewal limit</label>
            <input
              id="lib-max-renewals"
              type="number"
              min={0}
              max={10}
              value={maxRenewals}
              disabled={!data.canManage}
              onChange={(event) => setMaxRenewals(event.target.value)}
              aria-invalid={Boolean(fieldErrors.maxRenewals)}
            />
            <FieldError message={fieldErrors.maxRenewals} />
          </div>
          <div className="field">
            <label htmlFor="lib-fine">Overdue fine per day (₹)</label>
            <input
              id="lib-fine"
              value={finePerDay}
              placeholder="0.00"
              disabled={!data.canManage}
              onChange={(event) => setFinePerDay(event.target.value)}
              aria-invalid={Boolean(fieldErrors.finePerDayMinor)}
            />
            <FieldError message={fieldErrors.finePerDayMinor} />
          </div>
        </div>

        <p className="cell-sub">
          Overdue fines are calculated on return from these settings and only
          for the days an item was actually overdue. Renewals are blocked while
          an item is overdue or after the renewal limit.
        </p>

        {error ? (
          <p className="field-error" role="alert">
            {error}
          </p>
        ) : null}

        <div className="actions-row">
          {data.canManage ? (
            <button
              type="button"
              className="btn btn--primary btn--sm"
              disabled={busy}
              onClick={save}
            >
              {busy ? "Saving…" : "Save settings"}
            </button>
          ) : (
            <p className="cell-sub">You have read-only access to these settings.</p>
          )}
        </div>
      </section>
    </>
  );
}
