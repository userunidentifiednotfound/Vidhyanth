import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { toast } from "sonner";
import {
  ConfirmButton,
  errorText,
  formatDay,
  PageLoading,
  PermissionNotice,
  useSchoolContext,
} from "../shared";

function money(minor: number): string {
  return `₹${(minor / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export default function LibraryFines() {
  const { organizationId, schoolId, can } = useSchoolContext();

  if (!can("library.read")) {
    return (
      <>
        <header className="page-head">
          <div>
            <p className="page-eyebrow">Library</p>
            <h1 className="page-title">Fines.</h1>
          </div>
        </header>
        <PermissionNotice action="view library fines" />
      </>
    );
  }

  if (!organizationId || !schoolId) {
    return <PageLoading label="Opening fines…" />;
  }

  return (
    <FinesBody
      organizationId={organizationId}
      schoolId={schoolId}
      canManage={can("library.manage")}
    />
  );
}

function FinesBody({
  organizationId,
  schoolId,
  canManage,
}: {
  organizationId: Id<"organizations">;
  schoolId: Id<"schools">;
  canManage: boolean;
}) {
  const [status, setStatus] = useState("all");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState(false);

  const fines = useQuery(api.library.libraryFines, {
    organizationId,
    schoolId,
    status,
    search,
    page,
  });
  const resolve = useMutation(api.library.resolveLibraryFine);

  if (fines === undefined) {
    return <PageLoading label="Loading fines…" />;
  }

  async function handleResolve(
    fineId: Id<"libraryFines">,
    action: "waived" | "settled",
  ) {
    setBusy(true);
    try {
      await resolve({ organizationId, schoolId, fineId, action });
      toast.success(action === "waived" ? "Fine waived." : "Fine marked settled.");
    } catch (caught) {
      toast.error(errorText(caught, "The fine was not resolved."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">Library</p>
          <h1 className="page-title">Fines.</h1>
          <p className="page-lead">
            An auditable library ledger, kept separate from school fees. These
            amounts are never posted to invoices and are never collected
            through finance.
          </p>
        </div>
      </header>

      <div className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-head">
            <span className="kpi-title">Open</span>
          </div>
          <p className="kpi-value">{money(fines.totals.openMinor)}</p>
          <p className="kpi-sub">Awaiting settlement or waiver</p>
        </div>
        <div className="kpi-card">
          <div className="kpi-head">
            <span className="kpi-title">Settled</span>
          </div>
          <p className="kpi-value">{money(fines.totals.settledMinor)}</p>
          <p className="kpi-sub">Recorded as settled at the desk</p>
        </div>
        <div className="kpi-card">
          <div className="kpi-head">
            <span className="kpi-title">Waived</span>
          </div>
          <p className="kpi-value">{money(fines.totals.waivedMinor)}</p>
          <p className="kpi-sub">Adjusted with an audit trail</p>
        </div>
      </div>

      <section className="panel" aria-label="Filters" style={{ marginBottom: "1.5rem" }}>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="fines-status">Status</label>
            <select
              id="fines-status"
              value={status}
              onChange={(event) => {
                setStatus(event.target.value);
                setPage(1);
              }}
            >
              <option value="all">All</option>
              <option value="open">Open</option>
              <option value="settled">Settled</option>
              <option value="waived">Waived</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="fines-search">Search borrower</label>
            <input
              id="fines-search"
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                setPage(1);
              }}
            />
          </div>
        </div>
      </section>

      {fines.items.length === 0 ? (
        <div className="empty-state">
          <h2>No fines recorded</h2>
          <p>
            Fines appear here automatically when overdue items are returned, or
            when a lost item is recorded with a replacement amount.
          </p>
        </div>
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <caption className="sr-only">Library fines</caption>
            <thead>
              <tr>
                <th scope="col">Borrower</th>
                <th scope="col">Type</th>
                <th scope="col">Amount</th>
                <th scope="col">Reason</th>
                <th scope="col">Created</th>
                <th scope="col">Status</th>
                {canManage ? <th scope="col" aria-label="Actions" /> : null}
              </tr>
            </thead>
            <tbody>
              {fines.items.map((fine) => (
                <tr key={fine.id}>
                  <td>
                    <div className="cell-name">{fine.borrowerName}</div>
                    <div className="muted-small">{fine.borrowerKind}</div>
                  </td>
                  <td>{fine.type}</td>
                  <td>{money(fine.amountMinor)}</td>
                  <td>{fine.reason ?? "—"}</td>
                  <td>{formatDay(fine.createdAt)}</td>
                  <td>
                    <span
                      className={`status-pill ${fine.status === "open" ? "past_due" : fine.status === "settled" ? "success" : "archived"}`}
                    >
                      {fine.status}
                    </span>
                    {fine.resolvedAt ? (
                      <div className="muted-small">{formatDay(fine.resolvedAt)}</div>
                    ) : null}
                  </td>
                  {canManage ? (
                    <td>
                      {fine.status === "open" ? (
                        <span className="confirm-inline">
                          <ConfirmButton
                            label="Settle"
                            confirmLabel="Confirm settled"
                            busy={busy}
                            onConfirm={() => handleResolve(fine.id, "settled")}
                          />
                          <ConfirmButton
                            label="Waive"
                            confirmLabel="Confirm waiver"
                            busy={busy}
                            onConfirm={() => handleResolve(fine.id, "waived")}
                          />
                        </span>
                      ) : null}
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {fines.totalPages > 1 ? (
        <div className="actions-row" style={{ marginTop: "1rem" }}>
          <button
            type="button"
            className="btn btn--secondary btn--sm"
            disabled={page <= 1}
            onClick={() => setPage((value) => Math.max(1, value - 1))}
          >
            Previous
          </button>
          <p className="cell-sub" style={{ margin: 0 }}>
            Page {page} of {fines.totalPages}
          </p>
          <button
            type="button"
            className="btn btn--secondary btn--sm"
            disabled={page >= fines.totalPages}
            onClick={() => setPage((value) => value + 1)}
          >
            Next
          </button>
        </div>
      ) : null}
    </>
  );
}
