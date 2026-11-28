import { api } from "@/convex/_generated/api";
import { useQuery } from "convex/react";
import { Link } from "react-router";
import {
  formatDay,
  formatDayRange,
  formatDateTime,
  PageLoading,
  StatusPill,
  useSchoolContext,
} from "./shared";

const CHECKLIST_PATHS: Record<string, string> = {
  profile: "/app/school/profile",
  "academic-year": "/app/school/academic-years",
  classes: "/app/school/classes",
  subjects: "/app/school/subjects",
  staff: "/app/school/staff",
  settings: "/app/school/settings",
};

export default function SchoolOverview() {
  const { organizationId, schoolId, search } = useSchoolContext();

  const data = useQuery(
    api.school.overview,
    organizationId && schoolId ? { organizationId, schoolId } : "skip",
  );

  if (data === undefined) {
    return <PageLoading label="Loading your school workspace…" />;
  }

  const completed = data.checklist.filter((item) => item.done).length;
  const nextTask = data.checklist.find((item) => !item.done);

  const metrics = [
    {
      label: "Profile completion",
      value: `${data.profile.percent}%`,
      note: data.profile.complete
        ? "all required details saved"
        : `${data.profile.missing.length} fields remaining`,
      href: "/app/school/profile",
    },
    {
      label: "Branches",
      value: String(data.counts.branches.active),
      note:
        data.counts.branches.total === 0
          ? "single-campus setup"
          : `${data.counts.branches.total} configured`,
      href: "/app/school/branches",
    },
    {
      label: "Active classes",
      value: String(data.counts.classes.active),
      note: data.activeYear
        ? data.activeYear.name
        : "no active academic year",
      href: "/app/school/classes",
    },
    {
      label: "Sections",
      value: String(data.counts.sections.active),
      note: "in the active year",
      href: "/app/school/classes",
    },
    {
      label: "School staff",
      value: String(data.counts.staff.active),
      note:
        data.counts.staff.pendingInvitations > 0
          ? `${data.counts.staff.pendingInvitations} invitation pending`
          : "active memberships",
      href: "/app/school/staff",
    },
    {
      label: "Subjects",
      value: String(data.counts.subjects.active),
      note: "in the catalogue",
      href: "/app/school/subjects",
    },
  ];

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">School administration</p>
          <h1 className="page-title">Your school. One organized workspace.</h1>
          <p className="page-lead">
            Configure your institution, organize your academic structure, and
            prepare your school for everyday operations.
          </p>
        </div>
        <div className="school-head-meta">
          <div className="school-head-name">
            <span className="school-head-label">Current school</span>
            <span className="school-head-value">
              {data.school.displayName || data.school.name}
            </span>
          </div>
          <StatusPill status={data.school.status} />
        </div>
      </header>

      <section className="school-year-strip" aria-label="Current academic year">
        <div>
          <span className="school-strip-label">Academic year</span>
          <strong>
            {data.activeYear
              ? `${data.activeYear.name} · ${formatDayRange(data.activeYear.startDate, data.activeYear.endDate)}`
              : "Not configured yet"}
          </strong>
        </div>
        <div>
          <span className="school-strip-label">Current term</span>
          <strong>
            {data.activeTerm
              ? `${data.activeTerm.name} · ${formatDayRange(data.activeTerm.startDate, data.activeTerm.endDate)}`
              : data.activeYear
                ? "No active term"
                : "—"}
          </strong>
        </div>
        <div>
          <span className="school-strip-label">Upcoming calendar</span>
          <strong>
            {data.counts.events.upcoming === 0
              ? "No upcoming events"
              : `${data.counts.events.upcoming} scheduled`}
          </strong>
        </div>
        <Link className="panel-link" to={`/app/school/calendar${search}`}>
          Manage calendar
        </Link>
      </section>

      <div className="metric-grid">
        {metrics.map((metric) => (
          <Link
            key={metric.label}
            to={`${metric.href}${search}`}
            className="metric-card"
          >
            <span className="metric-label">{metric.label}</span>
            <span className="metric-value">{metric.value}</span>
            <span className="metric-note">{metric.note}</span>
          </Link>
        ))}
      </div>

      <div className="overview-grid">
        <section className="panel" aria-labelledby="setup-title">
          <div className="panel-head">
            <div>
              <h2 className="panel-title" id="setup-title">
                Setup checklist
              </h2>
              <p className="panel-sub">
                {completed} of {data.checklist.length} configuration steps
                complete. Status is read from your school records, not a fixed
                list.
              </p>
            </div>
            <span className="chip chip--muted">
              {Math.round((completed / data.checklist.length) * 100)}%
            </span>
          </div>

          <div
            className="setup-progress"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round((completed / data.checklist.length) * 100)}
            aria-label="Configuration progress"
          >
            <span
              style={{
                width: `${(completed / data.checklist.length) * 100}%`,
              }}
            />
          </div>

          <ul className="checklist">
            {data.checklist.map((item, index) => (
              <li
                key={item.key}
                className={`checklist-item${item.done ? " is-done" : ""}`}
              >
                <span className="checklist-mark" aria-hidden="true">
                  {item.done ? "✓" : String(index + 1).padStart(2, "0")}
                </span>
                <div className="checklist-copy">
                  <Link to={`${CHECKLIST_PATHS[item.key]}${search}`}>
                    {item.label}
                  </Link>
                  <p>{item.detail}</p>
                </div>
                <Link
                  className="checklist-action"
                  to={`${CHECKLIST_PATHS[item.key]}${search}`}
                  aria-label={`Open ${item.label}`}
                >
                  {item.done ? "Review" : "Set up"}
                </Link>
              </li>
            ))}
          </ul>
        </section>

        <section className="panel" aria-labelledby="year-title">
          <div className="panel-head">
            <div>
              <h2 className="panel-title" id="year-title">
                Academic structure
              </h2>
              <p className="panel-sub">
                Classes and sections belong to a specific academic year, so past
                years stay intact.
              </p>
            </div>
          </div>

          <dl className="meta-grid">
            <div className="meta-item">
              <dt>Active year</dt>
              <dd>{data.activeYear?.name ?? "Not configured"}</dd>
            </div>
            <div className="meta-item">
              <dt>Active term</dt>
              <dd>{data.activeTerm?.name ?? "No active term"}</dd>
            </div>
            <div className="meta-item">
              <dt>Classes in this year</dt>
              <dd>{data.counts.classes.active}</dd>
            </div>
            <div className="meta-item">
              <dt>Sections in this year</dt>
              <dd>{data.counts.sections.active}</dd>
            </div>
            <div className="meta-item">
              <dt>Branches</dt>
              <dd>{data.counts.branches.active}</dd>
            </div>
            <div className="meta-item">
              <dt>Subjects</dt>
              <dd>{data.counts.subjects.active}</dd>
            </div>
          </dl>

          <div className="actions-row" style={{ marginTop: "1.25rem" }}>
            <Link
              className="btn btn--secondary btn--sm"
              to={`/app/school/academic-years${search}`}
            >
              Academic years
            </Link>
            <Link
              className="btn btn--secondary btn--sm"
              to={`/app/school/classes${search}`}
            >
              Classes and sections
            </Link>
          </div>

          {nextTask ? (
            <div className="notice" style={{ marginTop: "1.25rem" }}>
              <strong>Next step:</strong> {nextTask.label}.{" "}
              <Link to={`${CHECKLIST_PATHS[nextTask.key]}${search}`}>
                Open {nextTask.label.toLowerCase()}
              </Link>
              .
            </div>
          ) : (
            <div className="notice notice--accent" style={{ marginTop: "1.25rem" }}>
              <strong>Configuration complete.</strong> Your school is ready for
              admissions and operational modules in later phases.
            </div>
          )}
        </section>
      </div>

      <section className="panel" aria-labelledby="activity-title">
        <div className="panel-head">
          <div>
            <h2 className="panel-title" id="activity-title">
              Recent administrative activity
            </h2>
            <p className="panel-sub">
              Audited changes recorded for this school only.
            </p>
          </div>
          <Link className="panel-link" to={`/app/school/audit-logs${search}`}>
            Full audit log
          </Link>
        </div>

        {data.recentActivity.length === 0 ? (
          <div className="empty-table">
            <p>
              No administrative activity recorded yet. Profile, branch and
              academic changes will appear here as you make them.
            </p>
          </div>
        ) : (
          <div className="audit-list">
            {data.recentActivity.map((event) => (
              <div key={event.id} className="audit-entry">
                <div className="audit-time">
                  {formatDateTime(event.createdAt)}
                </div>
                <div className="audit-body">
                  <div className="audit-action">{event.action}</div>
                  <div className="audit-meta">
                    {event.resourceType}
                    {event.actorName ? ` · ${event.actorName}` : ""}
                  </div>
                </div>
                <span className={`status-pill ${event.outcome}`}>
                  {event.outcome}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      <p className="muted-small" style={{ marginTop: "1.5rem" }}>
        Student records, attendance, fees and examinations belong to later
        phases. This workspace does not display numbers it cannot verify.
        {data.activeYear
          ? ` Academic year started ${formatDay(data.activeYear.startDate)}.`
          : ""}
      </p>
    </>
  );
}
