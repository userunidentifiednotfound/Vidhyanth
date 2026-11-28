import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useQuery } from "convex/react";
import { useState } from "react";
import { downloadTextFile, toCsv } from "@/lib/csv";
import { toast } from "sonner";
import {
  errorText,
  PageLoading,
  PermissionNotice,
  useSchoolContext,
} from "../shared";

function daysAgo(days: number): string {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10);
}

export default function AttendanceReport() {
  const { organizationId, schoolId, can } = useSchoolContext();
  const [from, setFrom] = useState(daysAgo(30));
  const [to, setTo] = useState(new Date().toISOString().slice(0, 10));
  const [classId, setClassId] = useState("");
  const [sectionId, setSectionId] = useState("");

  const report = useQuery(
    api.attendance.attendanceReport,
    organizationId && schoolId && from && to
      ?      {
          organizationId,
          schoolId,
          from,
          to,
          ...(classId ? { classId: classId as Id<"classes"> } : {}),
          ...(sectionId ? { sectionId: sectionId as Id<"sections"> } : {}),
        }
      : "skip",
  );
  // Filter options reuse the day view's real class/section lists.
  const options = useQuery(
    api.attendance.attendanceDay,
    organizationId && schoolId && to
      ? { organizationId, schoolId, date: to }
      : "skip",
  );

  if (!can("attendance.report")) {
    return (
      <>
        <header className="page-head">
          <div>
            <p className="page-eyebrow">Attendance</p>
            <h1 className="page-title">Attendance report.</h1>
          </div>
        </header>
        <PermissionNotice action="view attendance reports" />
      </>
    );
  }

  if (report === undefined || options === undefined || !organizationId || !schoolId) {
    return <PageLoading label="Loading report…" />;
  }

  const sectionsForClass = options.sections.filter(
    (section) => !classId || section.classId === classId,
  );

  function exportCsv() {
    if (!report) return;
    try {
      const rows = report.rows.map((row) => ({
        student: row.studentName,
        admission_number: row.admissionNumber,
        section: row.sectionName,
        recorded_days: row.totalDays,
        present_days: row.presentDays,
        absent_days: row.absentDays,
        late_days: row.lateDays,
        leave_days: row.leaveDays,
        attendance_percent: (row.attendanceBp / 100).toFixed(1),
      }));
      downloadTextFile(
        `attendance-${from}-to-${to}.csv`,
        toCsv(
          [
            "student",
            "admission_number",
            "section",
            "recorded_days",
            "present_days",
            "absent_days",
            "late_days",
            "leave_days",
            "attendance_percent",
          ],
          rows,
        ),
      );
      toast.success("Attendance report exported.");
    } catch {
      toast.error(errorText(new Error(), "The report could not be exported."));
    }
  }

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">Attendance</p>
          <h1 className="page-title">Attendance report.</h1>
          <p className="page-lead">
            Percentages are calculated over recorded days only: the denominator
            for each student is the number of distinct days with at least one
            attendance record in the selected range. Days without records are
            never counted as attended or missed.
          </p>
        </div>
      </header>

      <section className="panel" aria-label="Filters" style={{ marginBottom: "1.5rem" }}>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="report-from">From</label>
            <input
              id="report-from"
              type="date"
              value={from}
              onChange={(event) => setFrom(event.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="report-to">To</label>
            <input
              id="report-to"
              type="date"
              value={to}
              onChange={(event) => setTo(event.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="report-class">Class</label>
            <select
              id="report-class"
              value={classId}
              onChange={(event) => {
                setClassId(event.target.value);
                setSectionId("");
              }}
            >
              <option value="">All classes</option>
              {options.classes.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.name}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="report-section">Section</label>
            <select
              id="report-section"
              value={sectionId}
              onChange={(event) => setSectionId(event.target.value)}
            >
              <option value="">All sections</option>
              {sectionsForClass.map((entry) => (
                <option key={entry.sectionId} value={entry.sectionId}>
                  {entry.className} — {entry.sectionName}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="actions-row" style={{ justifyContent: "flex-end" }}>
          <button
            type="button"
            className="btn btn--primary btn--sm"
            disabled={report.rows.length === 0}
            onClick={exportCsv}
          >
            Export CSV
          </button>
        </div>
      </section>

      <div className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-head">
            <span className="kpi-title">Students</span>
          </div>
          <p className="kpi-value">{report.totals.students}</p>
          <p className="kpi-sub">With records in this range</p>
        </div>
        <div className="kpi-card">
          <div className="kpi-head">
            <span className="kpi-title">Recorded entries</span>
          </div>
          <p className="kpi-value">{report.totals.recordedEntries}</p>
          <p className="kpi-sub">Saved attendance rows in scope</p>
        </div>
      </div>

      {report.truncated ? (
        <div className="notice" role="status">
          Showing the first 2,000 students. Narrow the range or filters for the
          rest.
        </div>
      ) : null}

      {report.rows.length === 0 ? (
        <div className="empty-state">
          <h2>No attendance recorded</h2>
          <p>
            No attendance records exist for this filter combination. Record
            attendance first, then the report appears here.
          </p>
        </div>
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <caption className="sr-only">Attendance percentages by student</caption>
            <thead>
              <tr>
                <th scope="col">Student</th>
                <th scope="col">Section</th>
                <th scope="col">Recorded days</th>
                <th scope="col">Present</th>
                <th scope="col">Late</th>
                <th scope="col">Absent</th>
                <th scope="col">Leave</th>
                <th scope="col">Attendance %</th>
              </tr>
            </thead>
            <tbody>
              {report.rows.map((row) => (
                <tr key={row.studentId}>
                  <td>
                    <div className="cell-name">{row.studentName}</div>
                    <div className="muted-small">{row.admissionNumber}</div>
                  </td>
                  <td>{row.sectionName}</td>
                  <td>{row.totalDays}</td>
                  <td>{row.presentDays}</td>
                  <td>{row.lateDays}</td>
                  <td>{row.absentDays}</td>
                  <td>{row.leaveDays}</td>
                  <td>{(row.attendanceBp / 100).toFixed(1)}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
