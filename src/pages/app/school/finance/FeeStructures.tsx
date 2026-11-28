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
  StatusPill,
  useSchoolContext,
} from "../shared";
import { formatMinor, parseMinor } from "./finance-shared";

const FREQUENCY_LABELS: Record<string, string> = {
  one_time: "One time",
  annual: "Annual",
  termly: "Per term",
  monthly: "Monthly",
};

export default function FeeStructures() {
  const { organizationId, schoolId, can, search } = useSchoolContext();
  const [tab, setTab] = useState<"structures" | "components">("structures");

  if (!can("finance.read")) {
    return (
      <>
        <header className="page-head">
          <div>
            <p className="page-eyebrow">Finance</p>
            <h1 className="page-title">Fees & structures.</h1>
          </div>
        </header>
        <PermissionNotice action="manage school fees" />
      </>
    );
  }

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">Finance</p>
          <h1 className="page-title">Fees & structures.</h1>
          <p className="page-lead">
            Configure the components your school charges, group them into
            structures per academic year and class, then generate invoices for
            enrolled students.
          </p>
        </div>
      </header>

      <div className="tab-strip" role="tablist" aria-label="Fee management">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "structures"}
          className={tab === "structures" ? "tab-btn is-active" : "tab-btn"}
          onClick={() => setTab("structures")}
        >
          Fee structures
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "components"}
          className={tab === "components" ? "tab-btn is-active" : "tab-btn"}
          onClick={() => setTab("components")}
        >
          Fee components
        </button>
      </div>

      {tab === "structures" ? (
        <StructuresPanel organizationId={organizationId} schoolId={schoolId} canManage={can("finance.fee_structure.manage")} search={search} />
      ) : (
        <ComponentsPanel organizationId={organizationId} schoolId={schoolId} canManage={can("finance.fee_structure.manage")} />
      )}
    </>
  );
}

/* -------------------------------------------------------------------------- */
/* Fee structures                                                             */
/* -------------------------------------------------------------------------- */

function StructuresPanel({
  organizationId,
  schoolId,
  canManage,
  search,
}: {
  organizationId: Id<"organizations"> | null;
  schoolId: Id<"schools"> | null;
  canManage: boolean;
  search: string;
}) {
  const [creating, setCreating] = useState(false);
  const data = useQuery(
    api.finance.feeStructures,
    organizationId && schoolId ? { organizationId, schoolId, pageSize: 50 } : "skip",
  );

  if (data === undefined) return <PageLoading label="Loading fee structures…" />;

  return (
    <>
      {creating ? (
        <StructureForm
          organizationId={organizationId!}
          schoolId={schoolId!}
          onDone={() => setCreating(false)}
        />
      ) : null}

      {data.total === 0 ? (
        <div className="empty-state">
          <h2>No fee structures yet</h2>
          <p>
            A fee structure groups fee components with amounts for an academic
            year, optionally scoped to a class. Generate invoices from a
            structure to bill enrolled students.
          </p>
          {canManage ? (
            <div className="actions-row">
              <button
                type="button"
                className="btn btn--primary btn--sm"
                onClick={() => setCreating(true)}
              >
                Create the first structure
              </button>
            </div>
          ) : null}
        </div>
      ) : (
        <>
          {canManage ? (
            <div className="actions-row" style={{ marginBottom: "1rem" }}>
              <button
                type="button"
                className="btn btn--primary btn--sm"
                onClick={() => setCreating((value) => !value)}
              >
                {creating ? "Close form" : "New structure"}
              </button>
            </div>
          ) : null}
          <div className="table-wrap">
            <table className="data-table">
              <caption className="sr-only">Fee structures</caption>
              <thead>
                <tr>
                  <th scope="col">Structure</th>
                  <th scope="col">Scope</th>
                  <th scope="col">Components</th>
                  <th scope="col">Total</th>
                  <th scope="col">Status</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((structure) => (
                  <tr key={structure.id}>
                    <td>
                      <div className="cell-name">{structure.name}</div>
                      {structure.dueDate ? (
                        <div className="cell-sub">
                          Due {new Date(structure.dueDate).toLocaleDateString("en-IN", { timeZone: "UTC" })}
                        </div>
                      ) : null}
                    </td>
                    <td className="cell-sub">
                      {structure.className ?? "All classes"}
                    </td>
                    <td>
                      <div className="chip-row">
                        {structure.components.map((component) => (
                          <span className="chip" key={component.feeComponentId}>
                            {component.name} · {formatMinor(component.amountMinor)}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td>{formatMinor(structure.totalMinor)}</td>
                    <td>
                      <StatusPill status={structure.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <GeneratePanel
            organizationId={organizationId!}
            schoolId={schoolId!}
            structures={data.items}
            search={search}
          />
        </>
      )}
    </>
  );
}

function StructureForm({
  organizationId,
  schoolId,
  onDone,
}: {
  organizationId: Id<"organizations">;
  schoolId: Id<"schools">;
  onDone: () => void;
}) {
  const create = useMutation(api.finance.createFeeStructure);
  const components = useQuery(api.finance.feeComponents, {
    organizationId,
    schoolId,
    status: "active",
    pageSize: 100,
  });
  const academics = useQuery(
    api.academics.academicYears,
    organizationId && schoolId ? { organizationId, schoolId } : "skip",
  );

  const [name, setName] = useState("");
  const [yearChoice, setYearChoice] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  if (components === undefined || academics === undefined) {
    return <PageLoading label="Loading fee components…" />;
  }

  const years = academics.years ?? [];

  async function submit() {
    setBusy(true);
    setError(undefined);
    setFieldErrors({});
    try {
      const entries = Object.entries(picked)
        .filter(([, amount]) => amount.trim() !== "")
        .map(([componentId, amount]) => ({
          feeComponentId: componentId as Id<"feeComponents">,
          amountMinor: parseMinor(amount) ?? NaN,
        }));
      if (entries.some((entry) => !Number.isInteger(entry.amountMinor))) {
        setError("Every selected component needs a valid amount.");
        setBusy(false);
        return;
      }
      const parts: Record<string, number | string> = {};
      if (dueDate) {
        const [year, month, day] = dueDate.split("-").map(Number);
        parts.dueDate = Date.UTC(year, month - 1, day);
      }
      await create({
        organizationId,
        schoolId,
        academicYearId: yearChoice as Id<"academicYears">,
        name,
        components: entries,
        ...parts,
      });
      toast.success("Fee structure created.");
      onDone();
    } catch (caught) {
      const fields = (caught as { data?: { fields?: Record<string, string> } })
        .data?.fields;
      if (fields) setFieldErrors(fields);
      setError(errorText(caught, "Could not create the fee structure."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel" aria-label="New fee structure" style={{ marginBottom: "1.5rem" }}>
      <div className="panel-head">
        <div>
          <h2 className="panel-title">New fee structure</h2>
          <p className="panel-sub">
            Group fee components with amounts for one academic year, optionally
            scoped to a class.
          </p>
        </div>
      </div>
      <div className="form-grid">
        <div className="field">
          <label htmlFor="structure-name">
            Name <span className="required">*</span>
          </label>
          <input
            id="structure-name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Grade 5 · Annual 2026"
            aria-invalid={Boolean(fieldErrors.name)}
          />
          <FieldError message={fieldErrors.name} />
        </div>
        <div className="field">
          <label htmlFor="structure-year">
            Academic year <span className="required">*</span>
          </label>
          <select
            id="structure-year"
            value={yearChoice}
            onChange={(event) => setYearChoice(event.target.value)}
            aria-invalid={Boolean(fieldErrors.academicYearId)}
          >
            <option value="">Select a year…</option>
            {years.map((year) => (
              <option key={year.id} value={year.id}>
                {year.name}
              </option>
            ))}
          </select>
          <FieldError message={fieldErrors.academicYearId} />
        </div>
        <div className="field">
          <label htmlFor="structure-due">Due date (optional)</label>
          <input
            id="structure-due"
            type="date"
            value={dueDate}
            onChange={(event) => setDueDate(event.target.value)}
          />
        </div>
      </div>

      <fieldset className="form-section">
        <legend>Components</legend>
      {components.items.length === 0 ? (
        <p className="cell-sub">
          No active fee components yet. Switch to the components tab to add
          tuition, transport or other charges first.
        </p>
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <caption className="sr-only">Select fee components</caption>
            <thead>
              <tr>
                <th scope="col">Include</th>
                <th scope="col">Component</th>
                <th scope="col">Amount</th>
              </tr>
            </thead>
            <tbody>
              {components.items.map((component) => {
                const on = component.id in picked;
                return (
                  <tr key={component.id}>
                    <td>
                      <input
                        type="checkbox"
                        aria-label={`Include ${component.name}`}
                        checked={on}
                        onChange={(event) =>
                          setPicked((current) => {
                            const next = { ...current };
                            if (event.target.checked) {
                              next[component.id] = component.defaultAmountMinor
                                ? (component.defaultAmountMinor / 100).toString()
                                : "";
                            } else {
                              delete next[component.id];
                            }
                            return next;
                          })
                        }
                      />
                    </td>
                    <td>
                      <div className="cell-name">{component.name}</div>
                      <div className="cell-sub">
                        <code>{component.code}</code> ·{" "}
                        {FREQUENCY_LABELS[component.frequency] ?? component.frequency}
                      </div>
                    </td>
                    <td>
                      {on ? (
                        <input
                          className="input input--sm"
                          aria-label={`Amount for ${component.name}`}
                          value={picked[component.id] ?? ""}
                          onChange={(event) =>
                            setPicked((current) => ({
                              ...current,
                              [component.id]: event.target.value,
                            }))
                          }
                          placeholder="0.00"
                        />
                      ) : (
                        <span className="cell-sub">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      </fieldset>
      <FieldError message={fieldErrors.components} />
      {error ? (
        <p className="field-error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="actions-row">
        <button
          type="button"
          className="btn btn--primary btn--sm"
          disabled={busy || !name || !yearChoice}
          onClick={submit}
        >
          {busy ? "Creating…" : "Create structure"}
        </button>
        <button type="button" className="table-action" onClick={onDone}>
          Cancel
        </button>
      </div>
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/* Invoice generation                                                         */
/* -------------------------------------------------------------------------- */

function GeneratePanel({
  organizationId,
  schoolId,
  structures,
  search,
}: {
  organizationId: Id<"organizations">;
  schoolId: Id<"schools">;
  structures: {
    id: Id<"feeStructures">;
    name: string;
    academicYearId: Id<"academicYears">;
    totalMinor: number;
    status: string;
  }[];
  search: string;
}) {
  const generate = useMutation(api.finance.generateInvoices);
  const [structureChoice, setStructureChoice] = useState("");
  const [issue, setIssue] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | undefined>();

  const active = structures.filter((structure) => structure.status === "active");

  async function run() {
    const structure = active.find((row) => row.id === structureChoice);
    if (!structure) return;
    setBusy(true);
    setError(undefined);
    setMessage(null);
    try {
      const result = await generate({
        organizationId,
        schoolId,
        feeStructureId: structure.id,
        academicYearId: structure.academicYearId,
        issue,
      });
      if (result.preview) {
        setMessage(null);
      } else {
        setMessage(
          `Created ${result.created} invoice${result.created === 1 ? "" : "s"}; skipped ${result.skipped} already billed.`,
        );
        toast.success(
          `Generated ${result.created} invoice${result.created === 1 ? "" : "s"}.`,
        );
      }
    } catch (caught) {
      setError(errorText(caught, "Could not generate invoices."));
    } finally {
      setBusy(false);
    }
  }

  if (active.length === 0) return null;

  return (
    <section className="panel" aria-label="Generate invoices" style={{ marginTop: "1.5rem" }}>
      <h2 className="panel-title">Generate invoices</h2>
      <p className="cell-sub">
        Creates one invoice per actively enrolled student for the selected
        structure. Students already billed for this structure are skipped, so
        running it twice never duplicates invoices.
      </p>
      <div className="form-grid">
        <div className="field">
          <label htmlFor="generate-structure">Fee structure</label>
          <select
            id="generate-structure"
            value={structureChoice}
            onChange={(event) => setStructureChoice(event.target.value)}
          >
            <option value="">Select a structure…</option>
            {active.map((structure) => (
              <option key={structure.id} value={structure.id}>
                {structure.name} · {formatMinor(structure.totalMinor)}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label>
            <input
              type="checkbox"
              checked={issue}
              onChange={(event) => setIssue(event.target.checked)}
              style={{ marginRight: "0.5rem" }}
            />
            Issue immediately (otherwise save as drafts)
          </label>
        </div>
      </div>
      {message ? (
        <p className="notice" role="status">
          {message}{" "}
          <a className="kpi-link" href={`/app/school/finance/invoices${search}`}>
            Open invoices →
          </a>
        </p>
      ) : null}
      {error ? (
        <p className="field-error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="actions-row">
        <button
          type="button"
          className="btn btn--primary btn--sm"
          disabled={busy || !structureChoice}
          onClick={run}
        >
          {busy ? "Generating…" : "Generate invoices"}
        </button>
      </div>
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/* Fee components                                                             */
/* -------------------------------------------------------------------------- */

function ComponentsPanel({
  organizationId,
  schoolId,
  canManage,
}: {
  organizationId: Id<"organizations"> | null;
  schoolId: Id<"schools"> | null;
  canManage: boolean;
}) {
  const [creating, setCreating] = useState(false);
  const data = useQuery(
    api.finance.feeComponents,
    organizationId && schoolId ? { organizationId, schoolId, pageSize: 100 } : "skip",
  );

  if (data === undefined) return <PageLoading label="Loading fee components…" />;

  return (
    <>
      {creating ? (
        <ComponentForm
          organizationId={organizationId!}
          schoolId={schoolId!}
          onDone={() => setCreating(false)}
        />
      ) : null}

      {data.total === 0 ? (
        <div className="empty-state">
          <h2>No fee components yet</h2>
          <p>
            Components are the individual charges your school collects —
            tuition, transport, examinations. Add them here, then group them
            into fee structures.
          </p>
          {canManage ? (
            <div className="actions-row">
              <button
                type="button"
                className="btn btn--primary btn--sm"
                onClick={() => setCreating(true)}
              >
                Add the first component
              </button>
            </div>
          ) : null}
        </div>
      ) : (
        <>
          {canManage ? (
            <div className="actions-row" style={{ marginBottom: "1rem" }}>
              <button
                type="button"
                className="btn btn--primary btn--sm"
                onClick={() => setCreating((value) => !value)}
              >
                {creating ? "Close form" : "Add component"}
              </button>
            </div>
          ) : null}
          <div className="table-wrap">
            <table className="data-table">
              <caption className="sr-only">Fee components</caption>
              <thead>
                <tr>
                  <th scope="col">Component</th>
                  <th scope="col">Category</th>
                  <th scope="col">Frequency</th>
                  <th scope="col">Default</th>
                  <th scope="col">Status</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((component) => (
                  <tr key={component.id}>
                    <td>
                      <div className="cell-name">{component.name}</div>
                      <div className="cell-sub">
                        <code>{component.code}</code>
                      </div>
                    </td>
                    <td className="cell-sub">{component.category}</td>
                    <td className="cell-sub">
                      {FREQUENCY_LABELS[component.frequency] ?? component.frequency}
                    </td>
                    <td>
                      {component.defaultAmountMinor === null
                        ? "—"
                        : formatMinor(component.defaultAmountMinor)}
                    </td>
                    <td>
                      <StatusPill status={component.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
  );
}

function ComponentForm({
  organizationId,
  schoolId,
  onDone,
}: {
  organizationId: Id<"organizations">;
  schoolId: Id<"schools">;
  onDone: () => void;
}) {
  const create = useMutation(api.finance.createFeeComponent);
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [category, setCategory] = useState("");
  const [frequency, setFrequency] = useState("termly");
  const [defaultAmount, setDefaultAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  async function submit() {
    setBusy(true);
    setError(undefined);
    setFieldErrors({});
    try {
      let minor: number | undefined;
      if (defaultAmount.trim()) {
        const parsed = parseMinor(defaultAmount);
        if (parsed === null) {
          setError("Enter the default amount as a valid amount, e.g. 1500.00.");
          setBusy(false);
          return;
        }
        minor = parsed;
      }
      await create({
        organizationId,
        schoolId,
        name,
        code,
        category,
        frequency,
        ...(minor !== undefined ? { defaultAmountMinor: minor } : {}),
      });
      toast.success("Fee component added.");
      onDone();
    } catch (caught) {
      const fields = (caught as { data?: { fields?: Record<string, string> } })
        .data?.fields;
      if (fields) setFieldErrors(fields);
      setError(errorText(caught, "Could not create the fee component."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel" aria-label="New fee component" style={{ marginBottom: "1.5rem" }}>
      <div className="panel-head">
        <div>
          <h2 className="panel-title">New fee component</h2>
          <p className="panel-sub">
            A component is one charge your school collects, such as tuition or
            transport.
          </p>
        </div>
      </div>
      <div className="form-grid">
        <div className="field">
          <label htmlFor="component-name">
            Name <span className="required">*</span>
          </label>
          <input
            id="component-name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Tuition fee"
            aria-invalid={Boolean(fieldErrors.name)}
          />
          <FieldError message={fieldErrors.name} />
        </div>
        <div className="field">
          <label htmlFor="component-code">
            Code <span className="required">*</span>
          </label>
          <input
            id="component-code"
            value={code}
            onChange={(event) => setCode(event.target.value.toUpperCase())}
            placeholder="TUITION"
            aria-invalid={Boolean(fieldErrors.code)}
            autoCapitalize="characters"
          />
          <FieldError message={fieldErrors.code} />
        </div>
        <div className="field">
          <label htmlFor="component-category">
            Category <span className="required">*</span>
          </label>
          <input
            id="component-category"
            value={category}
            onChange={(event) => setCategory(event.target.value)}
            placeholder="Tuition"
            aria-invalid={Boolean(fieldErrors.category)}
          />
          <FieldError message={fieldErrors.category} />
        </div>
        <div className="field">
          <label htmlFor="component-frequency">Frequency</label>
          <select
            id="component-frequency"
            value={frequency}
            onChange={(event) => setFrequency(event.target.value)}
          >
            {Object.entries(FREQUENCY_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="component-amount">Default amount (optional)</label>
          <input
            id="component-amount"
            value={defaultAmount}
            onChange={(event) => setDefaultAmount(event.target.value)}
            placeholder="1500.00"
            aria-invalid={Boolean(fieldErrors.defaultAmountMinor)}
          />
          <FieldError message={fieldErrors.defaultAmountMinor} />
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
          disabled={busy || !name || !code || !category}
          onClick={submit}
        >
          {busy ? "Adding…" : "Add component"}
        </button>
        <button type="button" className="table-action" onClick={onDone}>
          Cancel
        </button>
      </div>
    </section>
  );
}
