import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { toast } from "sonner";
import {
  ConfirmButton,
  errorText,
  FieldError,
  PageLoading,
  PermissionNotice,
  useSchoolContext,
} from "../shared";

const MATERIAL_TYPES = ["book", "periodical", "reference", "digital", "other"];
const CONDITIONS = ["new", "good", "fair", "poor", "damaged"];

interface BookFormState {
  title: string;
  materialType: string;
  isbn: string;
  authors: string;
  publisher: string;
  subjectCategory: string;
  language: string;
  edition: string;
  description: string;
  initialCopies: string;
  accessionPrefix: string;
}

const EMPTY_FORM: BookFormState = {
  title: "",
  materialType: "book",
  isbn: "",
  authors: "",
  publisher: "",
  subjectCategory: "",
  language: "",
  edition: "",
  description: "",
  initialCopies: "1",
  accessionPrefix: "",
};

export default function LibraryCatalogue() {
  const { organizationId, schoolId, can } = useSchoolContext();

  if (!can("library.read")) {
    return (
      <>
        <header className="page-head">
          <div>
            <p className="page-eyebrow">Library</p>
            <h1 className="page-title">Catalogue.</h1>
          </div>
        </header>
        <PermissionNotice action="view the library catalogue" />
      </>
    );
  }

  if (!organizationId || !schoolId) {
    return <PageLoading label="Opening catalogue…" />;
  }

  return (
    <CatalogueBody
      organizationId={organizationId}
      schoolId={schoolId}
      canManage={can("library.manage")}
    />
  );
}

function CatalogueBody({
  organizationId,
  schoolId,
  canManage,
}: {
  organizationId: Id<"organizations">;
  schoolId: Id<"schools">;
  canManage: boolean;
}) {
  const [search, setSearch] = useState("");
  const [materialType, setMaterialType] = useState("all");
  const [status, setStatus] = useState("active");
  const [page, setPage] = useState(1);
  const [mode, setMode] = useState<"list" | "create" | "edit">("list");
  const [form, setForm] = useState<BookFormState>(EMPTY_FORM);
  const [selectedBookId, setSelectedBookId] = useState<Id<"libraryBooks"> | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const books = useQuery(api.library.libraryBooks, {
    organizationId,
    schoolId,
    search,
    materialType,
    status,
    page,
  });
  const detail = useQuery(
    api.library.libraryBook,
    selectedBookId
      ? { organizationId, schoolId, bookId: selectedBookId }
      : "skip",
  );

  const createBook = useMutation(api.library.createLibraryBook);
  const updateBook = useMutation(api.library.updateLibraryBook);
  const setBookStatus = useMutation(api.library.setLibraryBookStatus);

  function openCreate() {
    setForm(EMPTY_FORM);
    setFieldErrors({});
    setError(undefined);
    setMode("create");
  }

  function openEdit() {
    if (!detail) return;
    setForm({
      title: detail.book.title,
      materialType: detail.book.materialType,
      isbn: detail.book.isbn ?? "",
      authors: detail.book.authors ?? "",
      publisher: detail.book.publisher ?? "",
      subjectCategory: detail.book.subjectCategory ?? "",
      language: detail.book.language ?? "",
      edition: detail.book.edition ?? "",
      description: detail.book.description ?? "",
      initialCopies: "0",
      accessionPrefix: "",
    });
    setFieldErrors({});
    setError(undefined);
    setMode("edit");
  }

  async function submitForm() {
    setBusy(true);
    setError(undefined);
    setFieldErrors({});
    try {
      if (mode === "create") {
        const result = await createBook({
          organizationId,
          schoolId,
          title: form.title,
          materialType: form.materialType,
          isbn: form.isbn || undefined,
          authors: form.authors || undefined,
          publisher: form.publisher || undefined,
          subjectCategory: form.subjectCategory || undefined,
          language: form.language || undefined,
          edition: form.edition || undefined,
          description: form.description || undefined,
          initialCopies: Number(form.initialCopies || "0"),
          accessionPrefix: form.accessionPrefix || undefined,
        });
        toast.success(
          `Title added${result.copiesCreated ? ` with ${result.copiesCreated} cop${result.copiesCreated === 1 ? "y" : "ies"}` : ""}.`,
        );
        setSelectedBookId(result.bookId);
      } else if (mode === "edit" && selectedBookId) {
        await updateBook({
          organizationId,
          schoolId,
          bookId: selectedBookId,
          title: form.title,
          materialType: form.materialType,
          isbn: form.isbn || undefined,
          authors: form.authors || undefined,
          publisher: form.publisher || undefined,
          subjectCategory: form.subjectCategory || undefined,
          language: form.language || undefined,
          edition: form.edition || undefined,
          description: form.description || undefined,
        });
        toast.success("Catalogue entry updated.");
      }
      setMode("list");
    } catch (caught) {
      const fields = (caught as { data?: { fields?: Record<string, string> } })
        .data?.fields;
      if (fields) setFieldErrors(fields);
      setError(errorText(caught, "The catalogue entry was not saved."));
    } finally {
      setBusy(false);
    }
  }

  async function toggleStatus(next: "active" | "archived") {
    if (!selectedBookId) return;
    try {
      await setBookStatus({ organizationId, schoolId, bookId: selectedBookId, status: next });
      toast.success(next === "archived" ? "Title archived." : "Title restored.");
    } catch (caught) {
      toast.error(errorText(caught, "Status was not changed."));
    }
  }

  if (books === undefined) {
    return <PageLoading label="Loading catalogue…" />;
  }

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">Library</p>
          <h1 className="page-title">Catalogue.</h1>
          <p className="page-lead">
            One record per title, separate physical copies with their own
            accession numbers, condition and availability.
          </p>
        </div>
        {canManage ? (
          <div className="actions-row">
            {mode === "list" ? (
              <button type="button" className="btn btn--primary btn--sm" onClick={openCreate}>
                Add title
              </button>
            ) : (
              <button
                type="button"
                className="btn btn--secondary btn--sm"
                onClick={() => setMode("list")}
              >
                Cancel
              </button>
            )}
          </div>
        ) : null}
      </header>

      {mode !== "list" ? (
        <section className="panel" aria-label="Catalogue form" style={{ marginBottom: "1.5rem" }}>
          <h2 className="panel-title">
            {mode === "create" ? "Add a title" : "Edit title"}
          </h2>
          <div className="form-grid">
            <div className="field">
              <label htmlFor="book-title">Title</label>
              <input
                id="book-title"
                value={form.title}
                maxLength={300}
                onChange={(event) => setForm({ ...form, title: event.target.value })}
                aria-invalid={Boolean(fieldErrors.title)}
              />
              <FieldError message={fieldErrors.title} />
            </div>
            <div className="field">
              <label htmlFor="book-type">Material type</label>
              <select
                id="book-type"
                value={form.materialType}
                onChange={(event) => setForm({ ...form, materialType: event.target.value })}
              >
                {MATERIAL_TYPES.map((type) => (
                  <option key={type} value={type}>
                    {type}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="book-isbn">ISBN</label>
              <input
                id="book-isbn"
                value={form.isbn}
                maxLength={40}
                onChange={(event) => setForm({ ...form, isbn: event.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor="book-authors">Authors</label>
              <input
                id="book-authors"
                value={form.authors}
                maxLength={300}
                onChange={(event) => setForm({ ...form, authors: event.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor="book-publisher">Publisher</label>
              <input
                id="book-publisher"
                value={form.publisher}
                maxLength={200}
                onChange={(event) => setForm({ ...form, publisher: event.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor="book-subject">Subject / category</label>
              <input
                id="book-subject"
                value={form.subjectCategory}
                maxLength={120}
                onChange={(event) =>
                  setForm({ ...form, subjectCategory: event.target.value })
                }
              />
            </div>
            <div className="field">
              <label htmlFor="book-language">Language</label>
              <input
                id="book-language"
                value={form.language}
                maxLength={60}
                onChange={(event) => setForm({ ...form, language: event.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor="book-edition">Edition</label>
              <input
                id="book-edition"
                value={form.edition}
                maxLength={60}
                onChange={(event) => setForm({ ...form, edition: event.target.value })}
              />
            </div>
            {mode === "create" ? (
              <>
                <div className="field">
                  <label htmlFor="book-copies">Initial copies</label>
                  <input
                    id="book-copies"
                    type="number"
                    min={0}
                    max={500}
                    value={form.initialCopies}
                    onChange={(event) =>
                      setForm({ ...form, initialCopies: event.target.value })
                    }
                    aria-invalid={Boolean(fieldErrors.initialCopies)}
                  />
                  <FieldError message={fieldErrors.initialCopies} />
                </div>
                <div className="field">
                  <label htmlFor="book-prefix">Accession prefix</label>
                  <input
                    id="book-prefix"
                    value={form.accessionPrefix}
                    maxLength={12}
                    placeholder="ACC"
                    onChange={(event) =>
                      setForm({ ...form, accessionPrefix: event.target.value })
                    }
                  />
                </div>
              </>
            ) : null}
            <div className="field" style={{ gridColumn: "1 / -1" }}>
              <label htmlFor="book-description">Description</label>
              <textarea
                id="book-description"
                value={form.description}
                maxLength={1000}
                rows={2}
                onChange={(event) =>
                  setForm({ ...form, description: event.target.value })
                }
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
              disabled={busy}
              onClick={submitForm}
            >
              {busy ? "Saving…" : mode === "create" ? "Add title" : "Save changes"}
            </button>
          </div>
        </section>
      ) : null}

      <section className="panel" aria-label="Filters" style={{ marginBottom: "1.5rem" }}>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="catalogue-search">Search</label>
            <input
              id="catalogue-search"
              value={search}
              placeholder="Title, author, ISBN or subject"
              onChange={(event) => {
                setSearch(event.target.value);
                setPage(1);
              }}
            />
          </div>
          <div className="field">
            <label htmlFor="catalogue-type">Material type</label>
            <select
              id="catalogue-type"
              value={materialType}
              onChange={(event) => {
                setMaterialType(event.target.value);
                setPage(1);
              }}
            >
              <option value="all">All types</option>
              {MATERIAL_TYPES.map((type) => (
                <option key={type} value={type}>
                  {type}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="catalogue-status">Status</label>
            <select
              id="catalogue-status"
              value={status}
              onChange={(event) => {
                setStatus(event.target.value);
                setPage(1);
              }}
            >
              <option value="all">All</option>
              <option value="active">Active</option>
              <option value="archived">Archived</option>
            </select>
          </div>
        </div>
      </section>

      {books.items.length === 0 ? (
        <div className="empty-state">
          <h2>No titles found</h2>
          <p>
            {canManage
              ? "Add your first title to start building the catalogue."
              : "Nothing matches these filters yet."}
          </p>
        </div>
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <caption className="sr-only">Library catalogue</caption>
            <thead>
              <tr>
                <th scope="col">Title</th>
                <th scope="col">Type</th>
                <th scope="col">Authors</th>
                <th scope="col">Copies</th>
                <th scope="col">Available</th>
                <th scope="col">Status</th>
                <th scope="col" aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {books.items.map((book) => (
                <tr key={book.id}>
                  <td>
                    <div className="cell-name">{book.title}</div>
                    {book.isbn ? <div className="muted-small">ISBN {book.isbn}</div> : null}
                  </td>
                  <td>{book.materialType}</td>
                  <td>{book.authors ?? "—"}</td>
                  <td>{book.totalCopies}</td>
                  <td>{book.availableCopies}</td>
                  <td>
                    <span className={`status-pill ${book.status === "active" ? "active" : "archived"}`}>
                      {book.status}
                    </span>
                  </td>
                  <td>
                    <button
                      type="button"
                      className="table-action"
                      onClick={() => {
                        setSelectedBookId(book.id);
                        setMode("list");
                      }}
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

      {books.totalPages > 1 ? (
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
            Page {page} of {books.totalPages}
          </p>
          <button
            type="button"
            className="btn btn--secondary btn--sm"
            disabled={page >= books.totalPages}
            onClick={() => setPage((value) => value + 1)}
          >
            Next
          </button>
        </div>
      ) : null}

      {selectedBookId ? (
        detail === undefined ? (
          <PageLoading label="Loading title…" />
        ) : (
          <CopyDetail
            organizationId={organizationId}
            schoolId={schoolId}
            detail={detail}
            canManage={canManage}
            onEdit={openEdit}
            onToggleStatus={toggleStatus}
          />
        )
      ) : null}
    </>
  );
}

function CopyDetail({
  organizationId,
  schoolId,
  detail,
  canManage,
  onEdit,
  onToggleStatus,
}: {
  organizationId: Id<"organizations">;
  schoolId: Id<"schools">;
  detail: {
    book: {
      id: Id<"libraryBooks">;
      title: string;
      status: string;
      materialType: string;
      isbn: string | null;
      authors: string | null;
      publisher: string | null;
      subjectCategory: string | null;
      language: string | null;
      edition: string | null;
      description: string | null;
    };
    copies: {
      id: Id<"libraryCopies">;
      accessionNumber: string;
      barcode: string | null;
      condition: string;
      status: string;
      borrowerName: string | null;
      dueAt: number | null;
      notes: string | null;
    }[];
    can: { circulate: boolean; manage: boolean };
  };
  canManage: boolean;
  onEdit: () => void;
  onToggleStatus: (next: "active" | "archived") => void | Promise<void>;
}) {
  const addCopy = useMutation(api.library.addLibraryCopy);
  const updateCopy = useMutation(api.library.updateLibraryCopy);
  const [accession, setAccession] = useState("");
  const [condition, setCondition] = useState("new");
  const [source, setSource] = useState("");
  // Local edits are stored as per-copy overrides; the server record stays the
  // base value, so no effect is needed to resync after refetches.
  const [copyConditionEdits, setCopyConditionEdits] = useState<
    Record<string, string>
  >({});
  const [busy, setBusy] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  async function handleAddCopy() {
    setBusy(true);
    setFieldErrors({});
    try {
      await addCopy({
        organizationId,
        schoolId,
        bookId: detail.book.id,
        accessionNumber: accession,
        condition,
        source: source || undefined,
      });
      toast.success("Copy added.");
      setAccession("");
      setSource("");
    } catch (caught) {
      const fields = (caught as { data?: { fields?: Record<string, string> } })
        .data?.fields;
      if (fields) setFieldErrors(fields);
      toast.error(errorText(caught, "The copy was not added."));
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveCopy(copyId: Id<"libraryCopies">) {
    const copy = detail.copies.find((row) => row.id === copyId);
    if (!copy) return;
    const draft = {
      condition: copyConditionEdits[copyId] ?? copy.condition,
      status: copy.status,
      notes: copy.notes ?? "",
    };
    setBusy(true);
    try {
      await updateCopy({
        organizationId,
        schoolId,
        copyId,
        condition: draft.condition,
        status: draft.status,
        notes: draft.notes || undefined,
      });
      toast.success("Copy updated.");
    } catch (caught) {
      toast.error(errorText(caught, "The copy was not updated."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel" aria-label="Title detail" style={{ marginTop: "1.5rem" }}>
      <div className="section-head" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <div>
          <h2 className="panel-title" style={{ margin: 0 }}>
            {detail.book.title}
          </h2>
          <p className="cell-sub" style={{ margin: 0 }}>
            {detail.book.authors ?? "Unknown authors"}
            {detail.book.publisher ? ` · ${detail.book.publisher}` : ""} ·{" "}
            <span className={`status-pill ${detail.book.status === "active" ? "active" : "archived"}`}>
              {detail.book.status}
            </span>
          </p>
        </div>
        {canManage ? (
          <div className="actions-row">
            <button type="button" className="btn btn--secondary btn--sm" onClick={onEdit}>
              Edit title
            </button>
            {detail.book.status === "active" ? (
              <ConfirmButton
                variant="button"
                label="Archive title"
                confirmLabel="Yes, archive"
                description="Archived titles cannot be borrowed until restored."
                onConfirm={() => onToggleStatus("archived")}
              />
            ) : (
              <button
                type="button"
                className="btn btn--secondary btn--sm"
                onClick={() => onToggleStatus("active")}
              >
                Restore title
              </button>
            )}
          </div>
        ) : null}
      </div>

      {detail.book.description ? (
        <p className="cell-sub">{detail.book.description}</p>
      ) : null}

      <h3 className="panel-title" style={{ marginTop: "1.25rem" }}>
        Physical copies ({detail.copies.length})
      </h3>
      {detail.copies.length === 0 ? (
        <p className="cell-sub">No physical copies yet.</p>
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <caption className="sr-only">Physical copies</caption>
            <thead>
              <tr>
                <th scope="col">Accession</th>
                <th scope="col">Status</th>
                <th scope="col">Borrower</th>
                <th scope="col">Condition</th>
                {canManage ? <th scope="col" aria-label="Actions" /> : null}
              </tr>
            </thead>
            <tbody>
              {detail.copies.map((copy) => {
                const draft = {
                  condition: copyConditionEdits[copy.id] ?? copy.condition,
                  status: copy.status,
                  notes: copy.notes ?? "",
                };
                return (
                  <tr key={copy.id}>
                    <td>
                      <code>{copy.accessionNumber}</code>
                      {copy.barcode ? (
                        <div className="muted-small">{copy.barcode}</div>
                      ) : null}
                    </td>
                    <td>
                      <span
                        className={`status-pill ${copy.status === "available" ? "active" : copy.status === "on_loan" ? "in_progress" : copy.status === "lost" ? "failure" : "archived"}`}
                      >
                        {copy.status.replace(/_/g, " ")}
                      </span>
                    </td>
                    <td>{copy.borrowerName ?? "—"}</td>
                    <td>
                      {canManage ? (
                        <select
                          aria-label={`Condition for ${copy.accessionNumber}`}
                          value={draft.condition}
                          onChange={(event) =>
                            setCopyConditionEdits((current) => ({
                              ...current,
                              [copy.id]: event.target.value,
                            }))
                          }
                        >
                          {CONDITIONS.map((value) => (
                            <option key={value} value={value}>
                              {value}
                            </option>
                          ))}
                        </select>
                      ) : (
                        copy.condition
                      )}
                    </td>
                    {canManage ? (
                      <td>
                        <button
                          type="button"
                          className="table-action"
                          disabled={busy}
                          onClick={() => handleSaveCopy(copy.id)}
                        >
                          Save
                        </button>
                      </td>
                    ) : null}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {canManage ? (
        <div style={{ marginTop: "1.25rem" }}>
          <h3 className="panel-title">Add a copy</h3>
          <div className="form-grid">
            <div className="field">
              <label htmlFor="copy-accession">Accession number</label>
              <input
                id="copy-accession"
                value={accession}
                maxLength={40}
                onChange={(event) => setAccession(event.target.value)}
                aria-invalid={Boolean(fieldErrors.accessionNumber)}
              />
              <FieldError message={fieldErrors.accessionNumber} />
            </div>
            <div className="field">
              <label htmlFor="copy-condition">Condition</label>
              <select
                id="copy-condition"
                value={condition}
                onChange={(event) => setCondition(event.target.value)}
              >
                {CONDITIONS.map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="copy-source">Source</label>
              <input
                id="copy-source"
                value={source}
                maxLength={120}
                placeholder="Donation, purchase…"
                onChange={(event) => setSource(event.target.value)}
              />
            </div>
          </div>
          <div className="actions-row">
            <button
              type="button"
              className="btn btn--primary btn--sm"
              disabled={busy || !accession.trim()}
              onClick={handleAddCopy}
            >
              {busy ? "Adding…" : "Add copy"}
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
