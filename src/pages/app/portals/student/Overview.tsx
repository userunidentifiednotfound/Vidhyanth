import { api } from "@/convex/_generated/api";
import { useQuery } from "convex/react";
import { Link } from "react-router";
import { PageLoading, formatDay, useSchoolContext } from "../../school/shared";
import { formatMinor } from "../../school/finance/finance-shared";
import { PortalEmpty, PortalHead, formatPercent } from "../shared";

export default function StudentOverview() {
  const { organizationId, schoolId, href } = useSchoolContext();
  const data = useQuery(
    api.portals.studentOverview,
    organizationId && schoolId ? { organizationId, schoolId } : "skip",
  );

  if (!organizationId || !schoolId || data === undefined) {
    return <PageLoading label="Loading your workspace…" />;
  }

  return (
    <>
      <PortalHead
        eyebrow="Student workspace"
        title={data.student.name}
        lead={`${data.student.admissionNumber} · ${data.schoolName}`}
      />

      <div className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-head">
            <span className="kpi-title">Class</span>
          </div>
          <p className="kpi-value" style={{ fontSize: "1.3rem" }}>
            {data.enrollment
              ? `${data.enrollment.className} — ${data.enrollment.sectionName}`
              : "Not enrolled"}
          </p>
          <p className="kpi-sub">
            {data.enrollment
              ? `${data.enrollment.academicYearName} · ${data.enrollment.status}`
              : "No active enrollment"}
          </p>
        </div>
        <div className="kpi-card">
          <div className="kpi-head">
            <span className="kpi-title">Published results</span>
          </div>
          <p className="kpi-value">{data.publishedResultCount}</p>
          <p className="kpi-sub">
            {data.latestResult
              ? `Latest: ${data.latestResult.examName} · ${formatPercent(data.latestResult.percentage)} (${data.latestResult.grade})`
              : "No published results yet"}
          </p>
        </div>
        <div className="kpi-card">
          <div className="kpi-head">
            <span className="kpi-title">Report cards</span>
          </div>
          <p className="kpi-value">{data.reportCardCount}</p>
          <p className="kpi-sub">Published report cards</p>
        </div>
        {data.fees ? (
          <div className="kpi-card">
            <div className="kpi-head">
              <span className="kpi-title">Outstanding fees</span>
            </div>
            <p className="kpi-value" style={{ fontSize: "1.4rem" }}>
              {formatMinor(data.fees.outstandingMinor, data.fees.currency)}
            </p>
            <p className="kpi-sub">
              {data.fees.overdueCount > 0
                ? `${data.fees.overdueCount} past the due date`
                : "Nothing overdue"}
            </p>
          </div>
        ) : null}
      </div>

      {data.publishedResultCount === 0 ? (
        <PortalEmpty
          title="No published results yet"
          body="Your examination results appear here after the school publishes them."
        />
      ) : (
        <div className="actions-row">
          <Link
            className="btn btn--primary btn--sm"
            to={href("/app/student/results")}
          >
            View my results
          </Link>
          <Link
            className="btn btn--secondary btn--sm"
            to={href("/app/student/report-cards")}
          >
            Report cards
          </Link>
        </div>
      )}

      {data.enrollment ? (
        <p className="muted-small">
          Enrolled on {formatDay(data.enrollment.enrollmentDate)}.
        </p>
      ) : null}
    </>
  );
}
