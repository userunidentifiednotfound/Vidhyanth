import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import {
  downloadTextFile,
  parseStudentCsv,
  STUDENT_CSV_HEADERS,
  STUDENT_TEMPLATE_ROWS,
  toCsv,
  type ParsedStudentRow,
} from "@/lib/csv";
import { errorText, PageLoading, PermissionNotice, useSchoolContext } from "../shared";

interface ResultRow {
  rowNumber: number;
  studentName: string;
  status: string;
  message: string | null;
  admissionNumber: string | null;
}

interface JobResult {
  jobId: Id<"importJobs">;
  mode?: string;
  alreadyCompleted?: boolean;
  summary: {
    total: number;
    ready?: number;
    success?: number;
    errors: number;
    maxRows?: number;
  };
  rows: ResultRow[];
}

export default function ImportStudents() {
  const { organizationId, schoolId, can, href } = useSchoolContext();
  const options = useQuery(
    api.enrollments.enrollmentOptions,
    organizationId && schoolId ? { organizationId, schoolId } : "skip",
  );
  const validate = useMutation(api.students.validateImport);
  const commit = useMutation(api.students.commitImport);

  const [mode, setMode] = useState<"validate_only" | "create_students" | "create_and_enroll">(
    "create_students",
  );
  const [fileName, setFileName] = useState("");
  const [rows, setRows] = useState<ParsedStudentRow[]>([]);
  const [parseErrors, setParseErrors] = useState<string[]>([]);
  const [placement, setPlacement] = useState({
    academicYearId: "",
    classId: "",
    sectionId: "",
  });
  const [validation, setValidation] = useState<JobResult | null>(null);
  const [result, setResult] = useState<JobResult | null>(null);
  const [busy, setBusy] = useState(false);

  if (!can("student.import")) {
    return (
      <>
        <header className="page-head">
          <div>
            <p className="page-eyebrow">Students</p>
            <h1 className="page-title">Import students.</h1>
          </div>
        </header>
        <PermissionNotice action="import student records" />
      </>
    );
  }
  if (options === undefined) {
    return <PageLoading label="Preparing the import workspace…" />;
  }

  const classOptions = options.classes.filter(
    (entry) => entry.academicYearId === placement.academicYearId,
  );
  const sectionOptions = options.sections.filter(
    (entry) => entry.classId === placement.classId,
  );

  function downloadTemplate() {
    downloadTextFile(
      "vidhyanth-student-import-template.csv",
      toCsv(STUDENT_CSV_HEADERS, STUDENT_TEMPLATE_ROWS),
    );
  }

  async function handleFile(file: File | null) {
    setValidation(null);
    setResult(null);
    setRows([]);
    setParseErrors([]);
    setFileName(file?.name ?? "");
    if (!file) return;
    if (!file.name.toLowerCase().endsWith(".csv")) {
      setParseErrors([
        "Only CSV files are supported in this environment. Export Excel sheets as CSV.",
      ]);
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setParseErrors(["The file is larger than the 2 MB limit."]);
      return;
    }
    const text = await file.text();
    const parsed = parseStudentCsv(text);
    setRows(parsed.rows);
    setParseErrors(parsed.errors);
  }

  async function handleValidate() {
    if (!organizationId || !schoolId || busy) return;
    if (rows.length === 0) {
      toast.error("Choose a CSV file with data rows first.");
      return;
    }
    setBusy(true);
    try {
      const result = await validate({
        organizationId,
        schoolId,
        mode,
        ...(mode === "create_and_enroll"
          ? {
              academicYearId: placement.academicYearId as Id<"academicYears">,
              classId: placement.classId as Id<"classes">,
              sectionId: placement.sectionId as Id<"sections">,
            }
          : {}),
        rows,
      });
      setValidation(result as JobResult);
      setResult(null);
      toast.success(
        `Validated ${result.summary.total} rows · ${result.summary.errors} need attention`,
      );
    } catch (error) {
      toast.error(errorText(error, "Could not validate the file."));
    } finally {
      setBusy(false);
    }
  }

  async function handleCommit() {
    if (!organizationId || !schoolId || !validation || busy) return;
    setBusy(true);
    try {
      const result = await commit({
        organizationId,
        schoolId,
        jobId: validation.jobId,
      });
      setResult(result as JobResult);
      toast.success(
        `Import completed · ${result.summary.success ?? 0} students created`,
      );
    } catch (error) {
      toast.error(errorText(error, "Could not complete the import."));
    } finally {
      setBusy(false);
    }
  }

  function downloadReport(job: JobResult) {
    downloadTextFile(
      "vidhyanth-import-result.csv",
      toCsv(
        ["row_number", "student_name", "status", "message", "admission_number"],
        job.rows.map((row) => ({
          row_number: row.rowNumber,
          student_name: row.studentName,
          status: row.status,
          message: row.message ?? "",
          admission_number: row.admissionNumber ?? "",
        })),
      ),
    );
  }

  const displayRows = result?.rows ?? validation?.rows ?? [];
  const canCommit =
    Boolean(validation) &&
    !result &&
    mode !== "validate_only" &&
    validation?.summary.errors === 0;

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">Students</p>
          <h1 className="page-title">Import students.</h1>
          <p className="page-lead">
            Validate a CSV, correct every row-level error, then commit once. The
            server re-checks permissions, school ownership, duplicates, capacity and
            every value before writing.
          </p>
        </div>
        <div className="page-head-actions">
          <Link className="btn btn--secondary btn--sm" to={href("/app/school/students")}>
            Student directory
          </Link>
        </div>
      </header>

      <section className="panel">
        <div className="panel-head">
          <div>
            <h2 className="panel-title">1. Download the template</h2>
            <p className="panel-sub">
              CSV only in this environment (no Excel parser is installed). Keep the
              header row unchanged.
            </p>
          </div>
          <button
            type="button"
            className="btn btn--secondary btn--sm"
            onClick={downloadTemplate}
          >
            Download CSV template
          </button>
        </div>
        <p className="muted-small">
          Required: first_name, last_name, date_of_birth, guardian_name,
          guardian_relationship, guardian_phone. Optional: middle_name,
          preferred_name, gender, primary_language, guardian_email, address_line1,
          city, state, postal_code, admission_number. Leave admission_number blank
          to let the server allocate one safely. Maximum 100 rows per batch.
        </p>
      </section>

      <section className="panel" style={{ marginTop: "1.5rem" }}>
        <div className="panel-head">
          <div>
            <h2 className="panel-title">2. Choose the file and mode</h2>
            <p className="panel-sub">
              Validation creates an import job. Nothing is written to student
              records until you confirm.
            </p>
          </div>
        </div>

        <div className="form-grid">
          <label className="field field--full">
            <span>CSV file (max 2 MB)</span>
            <input
              type="file"
              accept=".csv,text/csv"
              onChange={(event) => handleFile(event.target.files?.[0] ?? null)}
            />
            {fileName ? <span className="field-hint">{fileName}</span> : null}
          </label>
          <label className="field">
            <span>Mode</span>
            <select
              value={mode}
              onChange={(event) => {
                setMode(
                  event.target.value as
                    | "validate_only"
                    | "create_students"
                    | "create_and_enroll",
                );
                setValidation(null);
                setResult(null);
              }}
            >
              <option value="validate_only">Validate only</option>
              <option value="create_students">Create students</option>
              <option value="create_and_enroll">Create students and enroll</option>
            </select>
          </label>
          {mode === "create_and_enroll" ? (
            <>
              <label className="field">
                <span>Academic year</span>
                <select
                  value={placement.academicYearId}
                  onChange={(event) =>
                    setPlacement((current) => ({
                      ...current,
                      academicYearId: event.target.value,
                      classId: "",
                      sectionId: "",
                    }))
                  }
                >
                  <option value="">Choose a year</option>
                  {options.years.map((year) => (
                    <option key={year.id} value={year.id}>
                      {year.name}
                      {year.isActive ? " (active)" : ""}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Class</span>
                <select
                  value={placement.classId}
                  onChange={(event) =>
                    setPlacement((current) => ({
                      ...current,
                      classId: event.target.value,
                      sectionId: "",
                    }))
                  }
                >
                  <option value="">Choose a class</option>
                  {classOptions.map((entry) => (
                    <option key={entry.id} value={entry.id}>
                      {entry.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Section</span>
                <select
                  value={placement.sectionId}
                  onChange={(event) =>
                    setPlacement((current) => ({
                      ...current,
                      sectionId: event.target.value,
                    }))
                  }
                >
                  <option value="">Choose a section</option>
                  {sectionOptions.map((entry) => (
                    <option key={entry.id} value={entry.id}>
                      {entry.name}
                      {entry.capacity !== null
                        ? ` · ${entry.occupied}/${entry.capacity}`
                        : ""}
                    </option>
                  ))}
                </select>
              </label>
            </>
          ) : null}
        </div>

        {parseErrors.length > 0 ? (
          <div className="notice notice--error" role="alert">
            <strong>The file was not accepted.</strong>
            <ul className="plain-list">
              {parseErrors.map((message) => (
                <li key={message}>{message}</li>
              ))}
            </ul>
          </div>
        ) : null}

        {rows.length > 0 && parseErrors.length === 0 ? (
          <p className="muted-small">
            Parsed {rows.length} data row{rows.length === 1 ? "" : "s"}. Validation
            happens on the server before anything is saved.
          </p>
        ) : null}

        <div className="form-actions">
          <button
            type="button"
            className="btn btn--primary btn--sm"
            onClick={handleValidate}
            disabled={busy || rows.length === 0 || parseErrors.length > 0}
          >
            {busy ? "Validating…" : "Validate file"}
          </button>
          <button
            type="button"
            className="btn btn--secondary btn--sm"
            onClick={() => {
              setRows([]);
              setFileName("");
              setParseErrors([]);
              setValidation(null);
              setResult(null);
            }}
            disabled={busy}
          >
            Start over
          </button>
        </div>
      </section>

      {validation ? (
        <section className="panel" style={{ marginTop: "1.5rem" }}>
          <div className="panel-head">
            <div>
              <h2 className="panel-title">3. Review row results</h2>
              <p className="panel-sub">
                {validation.summary.total} rows ·{" "}
                {validation.summary.ready ?? 0} ready ·{" "}
                {validation.summary.errors} with errors.
                {validation.summary.errors > 0
                  ? " Correct the file and validate again; nothing was created."
                  : ""}
              </p>
            </div>
          </div>

          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">Row</th>
                  <th scope="col">Student</th>
                  <th scope="col">Admission number</th>
                  <th scope="col">Status</th>
                  <th scope="col">Message</th>
                </tr>
              </thead>
              <tbody>
                {displayRows.map((row) => (
                  <tr key={row.rowNumber}>
                    <td className="cell-sub">{row.rowNumber}</td>
                    <td className="cell-name">{row.studentName}</td>
                    <td className="cell-sub">{row.admissionNumber ?? "—"}</td>
                    <td>
                      <span className={`status-pill ${row.status}`}>
                        {row.status.replace(/_/g, " ")}
                      </span>
                    </td>
                    <td className="cell-sub">{row.message ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="form-actions">
            {result ? (
              <button
                type="button"
                className="btn btn--primary btn--sm"
                onClick={() => downloadReport(result)}
              >
                Download result report
              </button>
            ) : (
              <button
                type="button"
                className="btn btn--primary btn--sm"
                onClick={handleCommit}
                disabled={busy || !canCommit}
              >
                {busy ? "Importing…" : "Confirm import"}
              </button>
            )}
            {!result && !canCommit ? (
              <span className="muted-small">
                {mode === "validate_only"
                  ? "Validation-only mode never creates records."
                  : "Resolve every row error before importing."}
              </span>
            ) : null}
          </div>
        </section>
      ) : null}

      {result ? (
        <div className="notice notice--accent" style={{ marginTop: "1.5rem" }}>
          <strong>Import complete.</strong>{" "}
          {result.summary.success ?? 0} students created
          {result.alreadyCompleted ? " (this job was already completed)" : ""}. The
          result report lists every row and any failure. Audit history records the
          job.
        </div>
      ) : null}
    </>
  );
}
