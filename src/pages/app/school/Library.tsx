import { api } from "@/convex/_generated/api";
import { useQuery } from "convex/react";
import { Link } from "react-router";
import { formatDay, PageLoading, PermissionNotice, useSchoolContext } from "./shared";

function money(minor: number): string {
  return `₹${(minor / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export default function LibraryOverview() {
  const { organizationId, schoolId, can, href } = useSchoolContext();
  const data = useQuery(
    api.library.libraryDashboard,
    organizationId && schoolId ? { organizationId, schoolId } : "skip",
  );

  if (!can("library.read")) {
    return (
      <>
        <header className="page-head">
          <div>
            <p className="page-eyebrow">Library</p>
            <h1 className="page-title">Library.</h1>
          </div>
        </header>
        <PermissionNotice action="view the library" />
      </>
    );
  }

  if (data === undefined || !organizationId || !schoolId) {
    return <PageLoading label="Loading library…" />;
  }

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">Library</p>
          <h1 className="page-title">Library.</h1>
          <p className="page-lead">
            Catalogue, physical copies, circulation and the fine ledger — all
            counted from saved records. Fines never touch school fee invoices.
          </p>
        </div>
        <div className="actions-row">
          <Link className="btn btn--primary btn--sm" to={href("/app/school/library/catalogue")}>
            Catalogue
          </Link>
          {can("library.circulate") ? (
            <Link className="btn btn--secondary btn--sm" to={href("/app/school/library/circulation")}>
              Circulation
            </Link>
          ) : null}
        </div>
      </header>

      <div className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-head">
            <span className="kpi-title">Titles</span>
          </div>
          <p className="kpi-value">{data.counts.titles}</p>
          <p className="kpi-sub">Active catalogue entries</p>
        </div>
        <div className="kpi-card">
          <div className="kpi-head">
            <span className="kpi-title">Copies</span>
          </div>
          <p className="kpi-value">{data.counts.copies}</p>
          <p className="kpi-sub">
            {data.counts.availableCopies} available ·{" "}
            {data.counts.activeLoans} on loan
          </p>
        </div>
        <div className="kpi-card">
          <div className="kpi-head">
            <span className="kpi-title">Active loans</span>
          </div>
          <p className="kpi-value">{data.counts.activeLoans}</p>
          <p className="kpi-sub">
            {data.counts.overdueLoans} overdue · {data.dueSoonCount} due within
            3 days
          </p>
        </div>
        <div className="kpi-card">
          <div className="kpi-head">
            <span className="kpi-title">Open fines</span>
          </div>
          <p className="kpi-value">{data.counts.openFines}</p>
          <p className="kpi-sub">{money(data.counts.openFinesMinor)} outstanding</p>
        </div>
      </div>

      <section className="panel" aria-label="Overdue loans" style={{ marginBottom: "1.5rem" }}>
        <div className="section-head" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <h2 className="panel-title" style={{ margin: 0 }}>
            Overdue loans
          </h2>
          <Link className="table-action" to={href("/app/school/library/circulation?status=overdue")}>
            View all
          </Link>
        </div>
        {data.overdue.length === 0 ? (
          <p className="cell-sub">Nothing is overdue. Every loan is within its due date.</p>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <caption className="sr-only">Overdue loans</caption>
              <thead>
                <tr>
                  <th scope="col">Title</th>
                  <th scope="col">Borrower</th>
                  <th scope="col">Due</th>
                  <th scope="col">Days overdue</th>
                </tr>
              </thead>
              <tbody>
                {data.overdue.map((row) => (
                  <tr key={row.loanId}>
                    <td>{row.title}</td>
                    <td>{row.borrowerName}</td>
                    <td>{formatDay(row.dueAt)}</td>
                    <td>
                      <span className="status-pill overdue">{row.daysOverdue}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="panel" aria-label="Loan policy">
        <h2 className="panel-title">Loan policy</h2>
        <p className="cell-sub">
          {data.settings.loanDays}-day loans · {data.settings.maxLoans} items
          at a time · {data.settings.maxRenewals} renewal
          {data.settings.maxRenewals === 1 ? "" : "s"} · overdue fine{" "}
          {money(data.settings.finePerDayMinor)} per day.
        </p>
      </section>
    </>
  );
}
