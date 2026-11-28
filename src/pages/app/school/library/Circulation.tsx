import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { useSearchParams } from "react-router";
import { toast } from "sonner";
import {
  ConfirmButton,
  errorText,
  FieldError,
  formatDay,
  PageLoading,
  PermissionNotice,
  useSchoolContext,
} from "../shared";

const STATUS_TABS = [
  { value: "all", label: "All" },
  { value: "active", label: "Active" },
  { value: "overdue", label: "Overdue" },
  { value: "returned", label: "Returned" },
  { value: "lost", label: "Lost" },
];

export default function LibraryCirculation() {
  const { organizationId, schoolId, can } = useSchoolContext();

  if (!can("library.read")) {
    return (
      <>
        <header className="page-head">
          <div>
            <p className="page-eyebrow">Library</p>
            <h1 className="page-title">Circulation.</h1>
          </div>
        </header>
        <PermissionNotice action="view library circulation" />
      </>
    );
  }

  if (!organizationId || !schoolId) {
    return <PageLoading label="Opening circulation…" />;
  }

  return (
    <CirculationBody
      organizationId={organizationId}
      schoolId={schoolId}
      canCirculate={can("library.circulate")}
    />
  );
}

function CirculationBody({
  organizationId,
  schoolId,
  canCirculate,
}: {
  organizationId: Id<"organizations">;
  schoolId: Id<"schools">;
  canCirculate: boolean;
}) {
  const [searchParams] = useSearchParams();
  const [status, setStatus] = useState(searchParams.get("status") ?? "all");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [showIssue, setShowIssue] = useState(false);
  const [busy, setBusy] = useState(false);

  const loans = useQuery(api.library.libraryLoans, {
    organizationId,
    schoolId,
    status,
    search,
    page,
  });

  const returnLoan = useMutation(api.library.returnLoan);
  const renewLoan = useMutation(api.library.renewLoan);

  if (loans === undefined) {
    return <PageLoading label="Loading loans…" />;
  }

  async function handleReturn(loanId: Id<"libraryLoans">) {
    setBusy(true);
    try {
      const result = await returnLoan({ organizationId, schoolId, loanId });
      if (result.fineAmountMinor > 0) {
        toast.success(
          `Item returned. An overdue fine of ₹${(result.fineAmountMinor / 100).toFixed(2)} was recorded (${result.daysOverdue} day${result.daysOverdue === 1 ? "" : "s"} late).`,
        );
      } else {
        toast.success("Item returned.");
      }
    } catch (caught) {
      toast.error(errorText(caught, "The item was not returned."));
    } finally {
      setBusy(false);
    }
  }

  async function handleRenew(loanId: Id<"libraryLoans">) {
    setBusy(true);
    try {
      const result = await renewLoan({ organizationId, schoolId, loanId });
      toast.success(`Renewed — now due ${formatDay(result.dueAt)}.`);
    } catch (caught) {
      toast.error(errorText(caught, "The loan could not be renewed."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">Library</p>
          <h1 className="page-title">Circulation.</h1>
          <p className="page-lead">
            Issue, return and renew physical copies. Every state change is
            validated atomically — the same copy can never be issued to two
            borrowers at once.
          </p>
        </div>
        {canCirculate ? (
          <div className="actions-row">
            <button
              type="button"
              className="btn btn--primary btn--sm"
              onClick={() => setShowIssue((value) => !value)}
            >
              {showIssue ? "Close" : "Issue an item"}
            </button>
          </div>
        ) : null}
      </header>

      {showIssue && canCirculate ? (
        <IssuePanel
          organizationId={organizationId}
          schoolId={schoolId}
          onDone={() => setShowIssue(false)}
        />
      ) : null}

      <section className="panel" aria-label="Filters" style={{ marginBottom: "1.5rem" }}>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="loans-status">Status</label>
            <select
              id="loans-status"
              value={status}
              onChange={(event) => {
                setStatus(event.target.value);
                setPage(1);
              }}
            >
              {STATUS_TABS.map((tab) => (
                <option key={tab.value} value={tab.value}>
                  {tab.label}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="loans-search">Search</label>
            <input
              id="loans-search"
              value={search}
              placeholder="Borrower, title or accession"
              onChange={(event) => {
                setSearch(event.target.value);
                setPage(1);
              }}
            />
          </div>
        </div>
      </section>

      {loans.items.length === 0 ? (
        <div className="empty-state">
          <h2>No loans found</h2>
          <p>
            {canCirculate
              ? "Issue an item to start the circulation history."
              : "No loans match this filter."}
          </p>
        </div>
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <caption className="sr-only">Library loans</caption>
            <thead>
              <tr>
                <th scope="col">Title</th>
                <th scope="col">Accession</th>
                <th scope="col">Borrower</th>
                <th scope="col">Issued</th>
                <th scope="col">Due</th>
                <th scope="col">Status</th>
                <th scope="col" aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {loans.items.map((loan) => (
                <tr key={loan.id}>
                  <td>{loan.title}</td>
                  <td>
                    <code>{loan.accessionNumber}</code>
                  </td>
                  <td>
                    <div className="cell-name">{loan.borrowerName}</div>
                    <div className="muted-small">{loan.borrowerKind}</div>
                  </td>
                  <td>{formatDay(loan.issuedAt)}</td>
                  <td>{formatDay(loan.dueAt)}</td>
                  <td>
                    <span
                      className={`status-pill ${loan.status === "active" ? (loan.overdue > 0 ? "past_due" : "active") : loan.status === "returned" ? "success" : "failure"}`}
                    >
                      {loan.overdue > 0
                        ? `${loan.overdue}d overdue`
                        : loan.status.replace(/_/g, " ")}
                    </span>
                    {loan.renewedCount > 0 ? (
                      <div className="muted-small">
                        renewed {loan.renewedCount}×
                      </div>
                    ) : null}
                  </td>
                  <td>
                    {canCirculate && loan.status === "active" ? (
                      <span className="confirm-inline">
                        <ConfirmButton
                          label="Return"
                          confirmLabel="Confirm return"
                          busy={busy}
                          onConfirm={() => handleReturn(loan.id)}
                        />
                        <button
                          type="button"
                          className="table-action"
                          disabled={busy || loan.overdue > 0}
                          title={
                            loan.overdue > 0
                              ? "Overdue items must be returned and settled first."
                              : "Renew this loan"
                          }
                          onClick={() => handleRenew(loan.id)}
                        >
                          Renew
                        </button>
                      </span>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {loans.totalPages > 1 ? (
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
            Page {page} of {loans.totalPages}
          </p>
          <button
            type="button"
            className="btn btn--secondary btn--sm"
            disabled={page >= loans.totalPages}
            onClick={() => setPage((value) => value + 1)}
          >
            Next
          </button>
        </div>
      ) : null}
    </>
  );
}

function IssuePanel({
  organizationId,
  schoolId,
  onDone,
}: {
  organizationId: Id<"organizations">;
  schoolId: Id<"schools">;
  onDone: () => void;
}) {
  const issue = useMutation(api.library.issueLoan);
  const [kind, setKind] = useState<"student" | "staff">("student");
  const [studentSearch, setStudentSearch] = useState("");
  const [staffSearch, setStaffSearch] = useState("");
  const [studentId, setStudentId] = useState("");
  const [membershipId, setMembershipId] = useState("");
  const [copySearch, setCopySearch] = useState("");
  const [copyId, setCopyId] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const students = useQuery(
    api.library.libraryStudentPicker,
    studentSearch ? { organizationId, schoolId, search: studentSearch } : "skip",
  );
  const staff = useQuery(
    api.library.libraryStaffPicker,
    staffSearch ? { organizationId, schoolId, search: staffSearch } : "skip",
  );
  const copies = useQuery(
    api.library.libraryAvailableCopies,
    copySearch ? { organizationId, schoolId, search: copySearch } : "skip",
  );

  async function submit() {
    setBusy(true);
    setError(undefined);
    setFieldErrors({});
    try {
      await issue({
        organizationId,
        schoolId,
        copyId: copyId as Id<"libraryCopies">,
        borrowerKind: kind,
        ...(kind === "student"
          ? { borrowerStudentId: studentId as Id<"students"> }
          : { borrowerMembershipId: membershipId as Id<"memberships"> }),
        notes: notes || undefined,
      });
      toast.success("Item issued.");
      setCopyId("");
      setCopySearch("");
      setNotes("");
      onDone();
    } catch (caught) {
      const fields = (caught as { data?: { fields?: Record<string, string> } })
        .data?.fields;
      if (fields) setFieldErrors(fields);
      setError(errorText(caught, "The item was not issued."));
    } finally {
      setBusy(false);
    }
  }

  const ready =
    copyId.length > 0 &&
    (kind === "student" ? studentId.length > 0 : membershipId.length > 0);

  return (
    <section className="panel" aria-label="Issue an item" style={{ marginBottom: "1.5rem" }}>
      <h2 className="panel-title">Issue an item</h2>
      <div className="form-grid">
        <div className="field">
          <label htmlFor="issue-kind">Borrower type</label>
          <select
            id="issue-kind"
            value={kind}
            onChange={(event) => {
              setKind(event.target.value as "student" | "staff");
              setStudentId("");
              setMembershipId("");
            }}
          >
            <option value="student">Student</option>
            <option value="staff">Staff member</option>
          </select>
        </div>

        {kind === "student" ? (
          <div className="field">
            <label htmlFor="issue-student">Student</label>
            <input
              id="issue-student"
              value={studentSearch}
              placeholder="Search name or admission number"
              onChange={(event) => {
                setStudentSearch(event.target.value);
                setStudentId("");
              }}
            />
            {studentSearch && students && students.students.length > 0 ? (
              <select
                aria-label="Choose student"
                value={studentId}
                onChange={(event) => setStudentId(event.target.value)}
              >
                <option value="">Choose…</option>
                {students.students.map((student) => (
                  <option key={student.studentId} value={student.studentId}>
                    {student.name} ({student.admissionNumber})
                  </option>
                ))}
              </select>
            ) : null}
            {studentSearch && students && students.students.length === 0 ? (
              <p className="cell-sub">No active student matches that search.</p>
            ) : null}
            <FieldError message={fieldErrors.borrowerStudentId} />
          </div>
        ) : (
          <div className="field">
            <label htmlFor="issue-staff">Staff member</label>
            <input
              id="issue-staff"
              value={staffSearch}
              placeholder="Search staff name"
              onChange={(event) => {
                setStaffSearch(event.target.value);
                setMembershipId("");
              }}
            />
            {staffSearch && staff && staff.staff.length > 0 ? (
              <select
                aria-label="Choose staff member"
                value={membershipId}
                onChange={(event) => setMembershipId(event.target.value)}
              >
                <option value="">Choose…</option>
                {staff.staff.map((member) => (
                  <option key={member.membershipId} value={member.membershipId}>
                    {member.name}
                    {member.jobTitle ? ` · ${member.jobTitle}` : ""}
                  </option>
                ))}
              </select>
            ) : null}
            {staffSearch && staff && staff.staff.length === 0 ? (
              <p className="cell-sub">No active staff member matches.</p>
            ) : null}
            <FieldError message={fieldErrors.borrowerMembershipId} />
          </div>
        )}

        <div className="field">
          <label htmlFor="issue-copy">Copy</label>
          <input
            id="issue-copy"
            value={copySearch}
            placeholder="Search accession number or title"
            onChange={(event) => {
              setCopySearch(event.target.value);
              setCopyId("");
            }}
          />
          {copySearch && copies && copies.copies.length > 0 ? (
            <select
              aria-label="Choose copy"
              value={copyId}
              onChange={(event) => setCopyId(event.target.value)}
            >
              <option value="">Choose…</option>
              {copies.copies.map((copy) => (
                <option key={copy.copyId} value={copy.copyId}>
                  {copy.accessionNumber} — {copy.title}
                </option>
              ))}
            </select>
          ) : null}
          {copySearch && copies && copies.copies.length === 0 ? (
            <p className="cell-sub">No available copy matches that search.</p>
          ) : null}
        </div>

        <div className="field">
          <label htmlFor="issue-notes">Notes (optional)</label>
          <input
            id="issue-notes"
            value={notes}
            maxLength={300}
            onChange={(event) => setNotes(event.target.value)}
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
          disabled={busy || !ready}
          onClick={submit}
        >
          {busy ? "Issuing…" : "Issue item"}
        </button>
        <p className="cell-sub" style={{ margin: 0 }}>
          Only available copies of active titles can be issued; the loan period
          comes from library settings.
        </p>
      </div>
    </section>
  );
}
