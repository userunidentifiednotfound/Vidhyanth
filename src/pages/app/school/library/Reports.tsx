import { api } from "@/convex/_generated/api";
import { useQuery } from "convex/react";
import { formatDay, PageLoading, PermissionNotice, useSchoolContext } from "../shared";

function money(minor: number): string {
  return `₹${(minor / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export default function LibraryReports() {
  const { organizationId, schoolId, can } = useSchoolContext();
  const data = useQuery(
    api.library.libraryReport,
    organizationId && schoolId ? { organizationId, schoolId } : "skip",
  );

  if (!can("library.read")) {
    return (
      <>
        <header className="page-head">
          <div>
            <p className="page-eyebrow">Library</p>
            <h1 className="page-title">Library reports.</h1>
          </div>
        </header>
        <PermissionNotice action="view library reports" />
      </>
    );
  }

  if (data === undefined || !organizationId || !schoolId) {
    return <PageLoading label="Loading reports…" />;
  }

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">Library</p>
          <h1 className="page-title">Library reports.</h1>
          <p className="page-lead">
            Circulation counts, most-borrowed titles, overdue loans and the
            fine ledger — counted from saved records only.
          </p>
        </div>
      </header>

      <div className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-head">
            <span className="kpi-title">Active loans</span>
          </div>
          <p className="kpi-value">{data.statusCounts.active}</p>
          <p className="kpi-sub">{data.statusCounts.overdue} overdue right now</p>
        </div>
        <div className="kpi-card">
          <div className="kpi-head">
            <span className="kpi-title">Returned</span>
          </div>
          <p className="kpi-value">{data.statusCounts.returned}</p>
          <p className="kpi-sub">All-time completed loans</p>
        </div>
        <div className="kpi-card">
          <div className="kpi-head">
            <span className="kpi-title">Lost</span>
          </div>
          <p className="kpi-value">{data.statusCounts.lost}</p>
          <p className="kpi-sub">Copies recorded as lost</p>
        </div>
        <div className="kpi-card">
          <div className="kpi-head">
            <span className="kpi-title">Fine ledger</span>
          </div>
          <p className="kpi-value">{money(data.fineTotals.openMinor)}</p>
          <p className="kpi-sub">
            open · {money(data.fineTotals.settledMinor)} settled ·{" "}
            {money(data.fineTotals.waivedMinor)} waived
          </p>
        </div>
      </div>

      <div className="overview-grid">
        <section className="panel" aria-label="Most borrowed titles">
          <h2 className="panel-title">Most borrowed titles</h2>
          {data.topBorrowed.length === 0 ? (
            <p className="cell-sub">No circulation history yet.</p>
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <caption className="sr-only">Most borrowed titles</caption>
                <thead>
                  <tr>
                    <th scope="col">Title</th>
                    <th scope="col">Times borrowed</th>
                  </tr>
                </thead>
                <tbody>
                  {data.topBorrowed.map((row) => (
                    <tr key={row.bookId}>
                      <td>{row.title}</td>
                      <td>{row.timesBorrowed}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="panel" aria-label="Overdue loans">
          <h2 className="panel-title">Overdue loans</h2>
          {data.overdue.length === 0 ? (
            <p className="cell-sub">Nothing is overdue.</p>
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <caption className="sr-only">Overdue loans</caption>
                <thead>
                  <tr>
                    <th scope="col">Title</th>
                    <th scope="col">Borrower</th>
                    <th scope="col">Due</th>
                    <th scope="col">Days</th>
                  </tr>
                </thead>
                <tbody>
                  {data.overdue.map((row) => (
                    <tr key={row.loanId}>
                      <td>{row.title}</td>
                      <td>{row.borrowerName}</td>
                      <td>{formatDay(row.dueAt)}</td>
                      <td>{row.daysOverdue}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </>
  );
}
