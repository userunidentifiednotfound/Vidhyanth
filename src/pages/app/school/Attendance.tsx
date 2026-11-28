import { api } from "@/convex/_generated/api";
import { useQuery } from "convex/react";
import { Link } from "react-router";
import { PageLoading, PermissionNotice, useSchoolContext } from "./shared";

export default function AttendanceOverview() {
  const { organizationId, schoolId, can, href } = useSchoolContext();
  const today = new Date().toISOString().slice(0, 10);
  const data = useQuery(
    api.attendance.attendanceDashboard,
    organizationId && schoolId ? { organizationId, schoolId } : "skip",
  );
  const day = useQuery(
    api.attendance.attendanceDay,
    organizationId && schoolId
      ? { organizationId, schoolId, date: today }
      : "skip",
  );

  if (!can("attendance.read")) {
    return (
      <>
        <header className="page-head">
          <div>
            <p className="page-eyebrow">Attendance</p>
            <h1 className="page-title">Attendance.</h1>
          </div>
        </header>
        <PermissionNotice action="view attendance" />
      </>
    );
  }

  if (data === undefined || day === undefined || !organizationId || !schoolId) {
    return <PageLoading label="Loading attendance…" />;
  }

  const recordedToday = data.recordsToday;
  const unmarkedToday = day.sections.filter(
    (section) => section.sessionStatus === "none",
  ).length;

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">Attendance</p>
          <h1 className="page-title">Attendance.</h1>
          <p className="page-lead">
            Daily attendance recorded against real enrollment records. Every
            number below is counted from saved rows — nothing is estimated.
          </p>
        </div>
        <div className="actions-row">
          {can("attendance.entry") ? (
            <Link className="btn btn--primary btn--sm" to={href("/app/school/attendance/entry")}>
              Mark attendance
            </Link>
          ) : null}
          {can("attendance.report") ? (
            <Link className="btn btn--secondary btn--sm" to={href("/app/school/attendance/report")}>
              Attendance report
            </Link>
          ) : null}
        </div>
      </header>

      {!data.periodWiseAvailable && data.periodWiseNotice ? (
        <div className="notice" role="status">
          {data.periodWiseNotice}
        </div>
      ) : null}

      <div className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-head">
            <span className="kpi-title">Recorded today</span>
          </div>
          <p className="kpi-value">{recordedToday}</p>
          <p className="kpi-sub">
            {data.presentToday} present · {data.absentToday} absent ·{" "}
            {data.lateToday} late · {data.leaveToday} leave
          </p>
        </div>
        <div className="kpi-card">
          <div className="kpi-head">
            <span className="kpi-title">Sections today</span>
          </div>
          <p className="kpi-value">{day.sections.length}</p>
          <p className="kpi-sub">
            {data.sessionsToday} submitted · {data.sessionsFinalizedToday}{" "}
            finalized · {unmarkedToday} not marked yet
          </p>
        </div>
        <div className="kpi-card">
          <div className="kpi-head">
            <span className="kpi-title">Active sections</span>
          </div>
          <p className="kpi-value">{data.sectionsActive}</p>
          <p className="kpi-sub">Across the school's classes</p>
        </div>
        <div className="kpi-card">
          <div className="kpi-head">
            <span className="kpi-title">Today</span>
          </div>
          <p className="kpi-value" style={{ fontSize: "1.3rem" }}>
            {today}
          </p>
          <p className="kpi-sub">School-day attendance mode</p>
        </div>
      </div>

      <section className="panel" aria-label="Sections today" style={{ marginBottom: "1.5rem" }}>
        <h2 className="panel-title">Today's sections</h2>
        {day.sections.length === 0 ? (
          <p className="cell-sub">No active sections are visible to you.</p>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <caption className="sr-only">Attendance status by section today</caption>
              <thead>
                <tr>
                  <th scope="col">Class</th>
                  <th scope="col">Section</th>
                  <th scope="col">Recorded</th>
                  <th scope="col">Present</th>
                  <th scope="col">Absent</th>
                  <th scope="col">Status</th>
                  {can("attendance.entry") ? (
                    <th scope="col" aria-label="Actions" />
                  ) : null}
                </tr>
              </thead>
              <tbody>
                {day.sections.map((section) => (
                  <tr key={section.sectionId}>
                    <td>{section.className}</td>
                    <td>{section.sectionName}</td>
                    <td>{section.recordedCount}</td>
                    <td>{section.presentCount}</td>
                    <td>{section.absentCount}</td>
                    <td>
                      <span
                        className={`status-pill ${section.sessionStatus === "finalized" ? "active" : section.sessionStatus === "open" ? "success" : "new"}`}
                      >
                        {section.sessionStatus === "none"
                          ? "not marked"
                          : section.sessionStatus}
                      </span>
                    </td>
                    {can("attendance.entry") ? (
                      <td>
                        <Link
                          className="table-action"
                          to={href(
                            `/app/school/attendance/entry?section=${section.sectionId}`,
                          )}
                        >
                          Open
                        </Link>
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="panel" aria-label="Last seven days">
        <h2 className="panel-title">Last 7 days</h2>
        {data.trend.every((entry) => entry.recorded === 0) ? (
          <p className="cell-sub">
            No attendance has been recorded in the last seven days.
          </p>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <caption className="sr-only">Attendance recorded per day</caption>
              <thead>
                <tr>
                  <th scope="col">Day</th>
                  <th scope="col">Recorded</th>
                  <th scope="col">Present + late</th>
                  <th scope="col">Absent</th>
                </tr>
              </thead>
              <tbody>
                {data.trend.map((entry) => (
                  <tr key={entry.date}>
                    <td>{entry.date}</td>
                    <td>{entry.recorded}</td>
                    <td>{entry.present}</td>
                    <td>{entry.absent}</td>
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
