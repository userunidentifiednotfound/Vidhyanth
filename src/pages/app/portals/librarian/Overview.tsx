import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { toast } from "sonner";
import { Link } from "react-router";
import { fieldErrorsOf } from "@/lib/errors";
import {
  errorText,
  FieldError,
  PageLoading,
  useSchoolContext,
} from "../../school/shared";
import { PortalHead, PortalEmpty } from "../shared";

const MATERIAL_TYPES = [
  "book",
  "periodical",
  "reference",
  "digital",
  "other",
] as const;

const EMPTY_FORM = {
  title: "",
  authors: "",
  isbn: "",
  materialType: "book",
  initialCopies: "1",
};

/**
 * Librarian workspace: the desk view of the library.
 *
 * Adding a title with its first copies happens here; everything about existing
 * copies — condition, accession numbers, status, circulation — stays on the
 * catalogue and circulation screens, so there is one implementation of each.
 * The server re-checks library.manage on every write regardless of this page.
 */
export default function LibrarianOverview() {
  const { organizationId, schoolId, can, href } = useSchoolContext();

  if (!can("library.read")) {
    return (
      <div className="notice" role="status">
        <strong>Your roles do not include library access.</strong> Ask a school
        administrator to give you the Librarian role.
      </div>
    );
  }

  if (!organizationId || !schoolId) {
    return <PageLoading label="Opening the librarian workspace…" />;
  }

  return (
    <LibrarianBody
      organizationId={organizationId}
      schoolId={schoolId}
      canManage={can("library.manage")}
      canCirculate={can("library.circulate")}
      circulationHref={href("/app/school/library/circulation")}
      catalogueHref={href("/app/school/library/catalogue")}
    />
  );
}

function LibrarianBody({
  organizationId,
  schoolId,
  canManage,
  canCirculate,
  circulationHref,
  catalogueHref,
}: {
  organizationId: Id<"organizations">;
  schoolId: Id<"schools">;
  canManage: boolean;
  canCirculate: boolean;
  circulationHref: string;
  catalogueHref: string;
}) {
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [form, setForm] = useState(EMPTY_FORM);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const dashboard = useQuery(api.library.libraryDashboard, {
    organizationId,
    schoolId,
  });
  const books = useQuery(api.library.libraryBooks, {
    organizationId,
    schoolId,
    search,
    status: "active",
    page,
    pageSize: 10,
  });

  const createBook = useMutation(api.library.createLibraryBook);

  if (dashboard === undefined || books === undefined) {
    return <PageLoading label="Loading the library ledger…" />;
  }

  async function submitTitle() {
    setBusy(true);
    setFieldErrors({});
    try {
      const result = await createBook({
        organizationId,
        schoolId,
        title: form.title,
        materialType: form.materialType,
        isbn: form.isbn || undefined,
        authors: form.authors || undefined,
        initialCopies: Number(form.initialCopies || "0"),
      });
      toast.success(
        `"${form.title.trim()}" added${result.copiesCreated ? ` with ${result.copiesCreated} ${result.copiesCreated === 1 ? "copy" : "copies"}` : ""}.`,
      );
      setForm(EMPTY_FORM);
      setPage(1);
    } catch (error) {
      setFieldErrors(fieldErrorsOf(error));
      toast.error(errorText(error, "The title was not saved."));
    } finally {
      setBusy(false);
    }
  }

  const counts = dashboard.counts;

  return (
    <>
      <PortalHead
        eyebrow="Librarian workspace"
        title="Library desk."
        lead="Catalogue new titles and keep an eye on circulation. Copies, condition and issuing stay on the catalogue and circulation screens."
      />

      <div className="page-head-actions" style={{ marginBottom: "1.5rem" }}>
        <Link className="btn btn--secondary btn--sm" to={catalogueHref}>
          Open full catalogue
        </Link>
        {canCirculate ? (
          <Link className="btn btn--secondary btn--sm" to={circulationHref}>
            Issue &amp; return
          </Link>
        ) : null}
      </div>

      <section className="metric-grid" aria-label="Library totals">
        <div className="metric-card">
          <span className="metric-label">Titles</span>
          <span className="metric-value">{counts.titles}</span>
          <span className="metric-note">active catalogue entries</span>
        </div>
        <div className="metric-card">
          <span className="metric-label">Copies</span>
          <span className="metric-value">{counts.copies}</span>
          <span className="metric-note">{counts.availableCopies} on the shelf</span>
        </div>
        <div className="metric-card">
          <span className="metric-label">On loan</span>
          <span className="metric-value">{counts.activeLoans}</span>
          <span className="metric-note">{dashboard.dueSoonCount} due this week</span>
        </div>
        <div className="metric-card">
          <span className="metric-label">Overdue</span>
          <span className="metric-value">{counts.overdueLoans}</span>
          <span className="metric-note">needs follow-up</span>
        </div>
        <div className="metric-card">
          <span className="metric-label">Open fines</span>
          <span className="metric-value">{counts.openFines}</span>
          <span className="metric-note">
            ₹{(counts.openFinesMinor / 100).toFixed(2)} outstanding
          </span>
        </div>
      </section>

      {canManage ? (
        <section
          className="panel"
          aria-label="Add a title"
          style={{ marginBottom: "1.5rem" }}
        >
          <div className="panel-head">
            <div>
              <h2 className="panel-title">Add a title</h2>
              <p className="panel-sub">
                The title and its first copies are created together. Richer
                metadata and per-copy details are on the catalogue screen.
              </p>
            </div>
          </div>
          <div className="form-grid">
            <div className="field">
              <label htmlFor="lib-title">Title</label>
              <input
                id="lib-title"
                value={form.title}
                maxLength={300}
                onChange={(event) =>
                  setForm({ ...form, title: event.target.value })
                }
              />
              <FieldError message={fieldErrors.title} />
            </div>
            <div className="field">
              <label htmlFor="lib-authors">Authors</label>
              <input
                id="lib-authors"
                value={form.authors}
                onChange={(event) =>
                  setForm({ ...form, authors: event.target.value })
                }
              />
            </div>
            <div className="field">
              <label htmlFor="lib-isbn">ISBN</label>
              <input
                id="lib-isbn"
                value={form.isbn}
                onChange={(event) =>
                  setForm({ ...form, isbn: event.target.value })
                }
              />
            </div>
            <div className="field">
              <label htmlFor="lib-type">Material type</label>
              <select
                id="lib-type"
                value={form.materialType}
                onChange={(event) =>
                  setForm({ ...form, materialType: event.target.value })
                }
              >
                {MATERIAL_TYPES.map((type) => (
                  <option key={type} value={type}>
                    {type}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="lib-copies">Copies</label>
              <input
                id="lib-copies"
                type="number"
                min={0}
                max={500}
                value={form.initialCopies}
                onChange={(event) =>
                  setForm({ ...form, initialCopies: event.target.value })
                }
              />
              <FieldError message={fieldErrors.initialCopies} />
            </div>
            <div className="actions-row" style={{ alignSelf: "end" }}>
              <button
                type="button"
                className="btn btn--primary btn--sm"
                disabled={busy || form.title.trim().length < 2}
                onClick={() => void submitTitle()}
              >
                {busy ? "Saving…" : "Add title"}
              </button>
            </div>
          </div>
        </section>
      ) : null}

      <section className="panel" aria-label="Inventory" style={{ marginBottom: "1.5rem" }}>
        <div className="panel-head">
          <div>
            <h2 className="panel-title">Inventory</h2>
            <p className="panel-sub">
              {books.total} active title{books.total === 1 ? "" : "s"}.
            </p>
          </div>
          <div className="field" style={{ minWidth: "16rem" }}>
            <label htmlFor="lib-search" className="sr-only">
              Search titles
            </label>
            <input
              id="lib-search"
              value={search}
              placeholder="Search title, author, ISBN…"
              onChange={(event) => {
                setSearch(event.target.value);
                setPage(1);
              }}
            />
          </div>
        </div>

        {books.items.length === 0 ? (
          <PortalEmpty
            title="No titles match"
            body="Add a title above, or clear the search to see the whole catalogue."
          />
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <caption className="sr-only">Library inventory</caption>
              <thead>
                <tr>
                  <th scope="col">Title</th>
                  <th scope="col">Type</th>
                  <th scope="col">Copies</th>
                  <th scope="col">Available</th>
                  <th scope="col">On loan</th>
                  <th scope="col"> </th>
                </tr>
              </thead>
              <tbody>
                {books.items.map((book) => (
                  <tr key={book.id}>
                    <td>
                      <div className="cell-name">{book.title}</div>
                      <div className="cell-sub">
                        {[book.authors, book.isbn].filter(Boolean).join(" · ") ||
                          "No author recorded"}
                      </div>
                    </td>
                    <td>{book.materialType}</td>
                    <td>{book.totalCopies}</td>
                    <td>{book.availableCopies}</td>
                    <td>{book.onLoanCopies}</td>
                    <td>
                      <Link className="table-action" to={catalogueHref}>
                        Copies
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {books.totalPages > 1 ? (
          <div className="actions-row" style={{ marginTop: "1rem" }}>
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              disabled={page <= 1}
              onClick={() => setPage(Math.max(1, page - 1))}
            >
              Previous
            </button>
            <span className="cell-sub">
              Page {books.page} of {books.totalPages}
            </span>
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              disabled={page >= books.totalPages}
              onClick={() => setPage(page + 1)}
            >
              Next
            </button>
          </div>
        ) : null}
      </section>

      <section className="panel" aria-label="Overdue loans">
        <h2 className="panel-title">Overdue loans</h2>
        {dashboard.overdue.length === 0 ? (
          <p className="cell-sub">Nothing is overdue right now.</p>
        ) : (
          <ul className="stat-list">
            {dashboard.overdue.map((row) => (
              <li key={row.loanId}>
                <span>
                  {row.title} — {row.borrowerName}
                </span>
                <span>
                  {row.daysOverdue} day{row.daysOverdue === 1 ? "" : "s"} late
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
