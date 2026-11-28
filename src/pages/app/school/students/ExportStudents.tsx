import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import { downloadTextFile, toCsv } from "@/lib/csv";
import { errorText, PageLoading, PermissionNotice, useSchoolContext } from "../shared";

const BASE_HEADERS = [
  "admission_number",
  "student_number",
  "first_name",
  "middle_name",
  "last_name",
  "date_of_birth",
  "gender",
  "primary_language",
  "status",
  "academic_year",
  "class",
  "section",
  "registration_date",
] as const;

const GUARDIAN_HEADERS = [
  "primary_guardian",
  "guardian_phone",
  "guardian_email",
] as const;

export default function ExportStudents() {
  const { organizationId, schoolId, can, href } = useSchoolContext();
  const options = useQuery(
    api.enrollments.enrollmentOptions,
    organizationId && schoolId ? { organizationId, schoolId } : "skip",
  );
  const recordExport = useMutation(api.students.recordExport);
  const [term, setTerm] = useState("");
  const [status, setStatus] = useState("all");
  const [yearChoice, setYearChoice] = useState("");
  const [classChoice, setClassChoice] = useState("");
  const [sectionChoice, setSectionChoice] = useState("");
  const [includeGuardians, setIncludeGuardians] = useState(false);
  const [busy, setBusy] = useState(false);

  const data = useQuery(
    api.students.studentExport,
    organizationId && schoolId
      ? {
          organizationId,
          schoolId,
          ...(yearChoice
            ? { academicYearId: yearChoice as Id<"academicYears"> }
            : {}),
          ...(classChoice ? { classId: classChoice as Id<"classes"> } : {}),
          ...(sectionChoice ? { sectionId: sectionChoice as Id<"sections"> } : {}),
          status,
          search: term.trim() || undefined,
          includeGuardians,
        }
      : "skip",
  );

  if (!can("student.export")) {
    return (
      <>
        <header className="page-head">
          <div>
            <p className="page-eyebrow">Students</p>
            <h1 className="page-title">Export students.</h1>
          </div>
        </header>
        <PermissionNotice action="export student records" />
      </>
    );
  }
  if (data === undefined || options === undefined) {
    return <PageLoading label="Preparing the export…" />;
  }

  const exportData = data;
  const classOptions = options.classes.filter(
    (entry) => !yearChoice || entry.academicYearId === yearChoice,
  );
  const sectionOptions = options.sections.filter(
    (entry) =>
      (!yearChoice || entry.academicYearId === yearChoice) &&
      (!classChoice || entry.classId === classChoice),
  );

  async function handleDownload() {
    if (!organizationId || !schoolId || busy) return;
    setBusy(true);
    try {
      const headers = includeGuardians
        ? [...BASE_HEADERS, ...GUARDIAN_HEADERS]
        : [...BASE_HEADERS];
      const csv = toCsv(
        headers,
        exportData.rows.map((row) => ({
          admission_number: row.admissionNumber,
          student_number: row.studentNumber,
          first_name: row.firstName,
          middle_name: row.middleName,
          last_name: row.lastName,
          date_of_birth: row.dateOfBirth,
          gender: row.gender,
          primary_language: row.primaryLanguage,
          status: row.status,
          academic_year: row.academicYear,
          class: row.className,
          section: row.section,
          registration_date: row.registrationDate,
          primary_guardian: row.primaryGuardian,
          guardian_phone: row.guardianPhone,
          guardian_email: row.guardianEmail,
        })),
      );
      downloadTextFile(
        `vidhyanth-students-${new Date().toISOString().slice(0, 10)}.csv`,
        csv,
      );
      await recordExport({
        organizationId,
        schoolId,
        rowCount: exportData.total,
        includeGuardians,
        filters: JSON.stringify({
          academicYearId: yearChoice || null,
          classId: classChoice || null,
          sectionId: sectionChoice || null,
          status,
          search: term.trim() || null,
        }),
      });
      toast.success("Export downloaded and recorded in the audit trail");
    } catch (error) {
      toast.error(errorText(error, "Could not complete the export."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">Students</p>
          <h1 className="page-title">Export students.</h1>
          <p className="page-lead">
            Exports are authorized on the server, limited to this school and capped
            at 2,000 rows. Spreadsheet formula injection is neutralized in every
            cell.
          </p>
        </div>
        <div className="page-head-actions">
          <Link className="btn btn--secondary btn--sm" to={href("/app/school/students")}>
            Student directory
          </Link>
        </div>
      </header>

      <div className="table-tools table-tools--wrap">
        <input
          type="search"
          className="table-search"
          placeholder="Search admission number or name…"
          aria-label="Search students to export"
          value={term}
          onChange={(event) => setTerm(event.target.value)}
        />
        <select
          className="table-filter"
          aria-label="Filter by academic year"
          value={yearChoice}
          onChange={(event) => {
            setYearChoice(event.target.value);
            setClassChoice("");
            setSectionChoice("");
          }}
        >
          <option value="">All years</option>
          {options.years.map((year) => (
            <option key={year.id} value={year.id}>
              {year.name}
              {year.isActive ? " (active)" : ""}
            </option>
          ))}
        </select>
        <select
          className="table-filter"
          aria-label="Filter by class"
          value={classChoice}
          onChange={(event) => {
            setClassChoice(event.target.value);
            setSectionChoice("");
          }}
        >
          <option value="">All classes</option>
          {classOptions.map((entry) => (
            <option key={entry.id} value={entry.id}>
              {entry.name}
            </option>
          ))}
        </select>
        <select
          className="table-filter"
          aria-label="Filter by section"
          value={sectionChoice}
          onChange={(event) => setSectionChoice(event.target.value)}
        >
          <option value="">All sections</option>
          {sectionOptions.map((entry) => (
            <option key={entry.id} value={entry.id}>
              {entry.name}
            </option>
          ))}
        </select>
        <select
          className="table-filter"
          aria-label="Filter by status"
          value={status}
          onChange={(event) => setStatus(event.target.value)}
        >
          <option value="all">All statuses</option>
          <option value="active">Active</option>
          <option value="inactive">Inactive</option>
          <option value="graduated">Graduated</option>
          <option value="transferred">Transferred</option>
          <option value="archived">Archived</option>
        </select>
      </div>

      <div className="panel stack-form" style={{ marginTop: "1rem" }}>
        <label className="check-inline">
          <input
            type="checkbox"
            checked={includeGuardians}
            onChange={(event) => setIncludeGuardians(event.target.checked)}
          />
          <span>
            Include primary guardian name, phone and email — sensitive personal
            data, only when the purpose requires it
          </span>
        </label>
        <p className="muted-small">
          Leave this off for ordinary directory exports. Guardian columns are
          omitted entirely, not blanked.
        </p>
        <div className="actions-row">
          <button
            type="button"
            className="btn btn--primary btn--sm"
            onClick={handleDownload}
            disabled={busy || exportData.total === 0}
          >
            {busy ? "Preparing…" : `Download CSV · ${exportData.total} rows`}
          </button>
          {exportData.truncated ? (
            <span className="muted-small">
              The export hit the 2,000-row limit. Narrow the filters to include every
              student.
            </span>
          ) : null}
        </div>
      </div>

      <section className="panel" style={{ marginTop: "1.5rem" }}>
        <div className="panel-head">
          <div>
            <h2 className="panel-title">Preview</h2>
            <p className="panel-sub">
              The first ten rows of the export. Sensitive guardian fields appear only
              when selected.
            </p>
          </div>
        </div>
        {exportData.rows.length === 0 ? (
          <div className="empty-state empty-state--compact">
            <h2>No students match these filters</h2>
            <p>Widen the filters to include students in the export.</p>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">Admission number</th>
                  <th scope="col">Student</th>
                  <th scope="col">Year</th>
                  <th scope="col">Class / section</th>
                  <th scope="col">Status</th>
                  {includeGuardians ? <th scope="col">Primary guardian</th> : null}
                </tr>
              </thead>
              <tbody>
                {exportData.rows.slice(0, 10).map((row) => (
                  <tr key={row.admissionNumber}>
                    <td className="cell-sub">{row.admissionNumber}</td>
                    <td className="cell-name">
                      {row.firstName} {row.lastName}
                    </td>
                    <td className="cell-sub">{row.academicYear || "—"}</td>
                    <td className="cell-sub">
                      {row.className || "—"}
                      {row.section ? ` · ${row.section}` : ""}
                    </td>
                    <td className="cell-sub">{row.status}</td>
                    {includeGuardians ? (
                      <td className="cell-sub">
                        {row.primaryGuardian || "—"}
                        {row.guardianPhone ? (
                          <div>{row.guardianPhone}</div>
                        ) : null}
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
