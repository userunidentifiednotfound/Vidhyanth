import { api } from "@/convex/_generated/api";
import { useQuery } from "convex/react";
import { Link } from "react-router";
import { PageLoading, formatDay, useSchoolContext } from "../../school/shared";
import { formatMinor } from "../../school/finance/finance-shared";
import { PortalEmpty, PortalHead, formatPercent } from "../shared";

export default function ParentOverview() {
  const { organizationId, schoolId, href } = useSchoolContext();
  const data = useQuery(
    api.portals.parentOverview,
    organizationId && schoolId ? { organizationId, schoolId } : "skip",
  );

  if (!organizationId || !schoolId || data === undefined) {
    return <PageLoading label="Loading your family overview…" />;
  }

  return (
    <>
      <PortalHead
        eyebrow="Parent workspace"
        title={
          data.children.length === 1
            ? data.children[0].studentName
            : "Your children"
        }
        lead={`Welcome${data.userName ? `, ${data.userName.split(" ")[0]}` : ""}. Everything here is limited to the children linked to your account at ${data.schoolName}.`}
      />

      {data.children.length === 0 ? (
        <PortalEmpty
          title="No children linked yet"
          body="Your account is not linked to any student at this school. Your school administrator sends a portal invitation that links your account to your child's record."
        />
      ) : (
        <div className="kpi-grid">
          {data.children.map((child) => (
            <div className="kpi-card" key={child.linkId}>
              <div className="kpi-head">
                <span className="kpi-title">
                  {child.relationship ?? "Student"}
                </span>
                <span className="kpi-trend">{child.admissionNumber}</span>
              </div>
              <p className="kpi-value" style={{ fontSize: "1.4rem" }}>
                {child.studentName}
              </p>
              <p className="kpi-sub">
                {child.enrollment
                  ? `${child.enrollment.className} — Section ${child.enrollment.sectionName} · ${child.enrollment.academicYearName}`
                  : "No active enrollment"}
              </p>

              {child.latestResult ? (
                <p className="kpi-sub">
                  Latest result: {child.latestResult.examName} ·{" "}
                  {formatPercent(child.latestResult.percentage)} (
                  {child.latestResult.grade})
                </p>
              ) : (
                <p className="kpi-sub">No published results yet</p>
              )}

              {child.fees ? (
                <p className="kpi-sub">
                  Outstanding fees: {formatMinor(child.fees.outstandingMinor, child.fees.currency)}
                  {child.fees.overdueCount > 0
                    ? ` · ${child.fees.overdueCount} overdue`
                    : ""}
                </p>
              ) : null}

              <div className="actions-row">
                <Link
                  className="btn btn--primary btn--sm"
                  to={href(`/app/parent/children/${child.studentId}`)}
                >
                  Open
                </Link>
                <Link
                  className="btn btn--secondary btn--sm"
                  to={href(`/app/parent/children/${child.studentId}/results`)}
                >
                  Results
                </Link>
                <Link
                  className="btn btn--secondary btn--sm"
                  to={href(`/app/parent/children/${child.studentId}/fees`)}
                >
                  Fees
                </Link>
              </div>
            </div>
          ))}
        </div>
      )}

      {data.children.length > 0 ? (
        <section>
          <h2>Recent published results</h2>
          {data.children.every((child) => child.latestResult === null) ? (
            <PortalEmpty
              title="Nothing published yet"
              body="Your children's examination results appear here after the school publishes them."
            />
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th scope="col">Student</th>
                    <th scope="col">Examination</th>
                    <th scope="col">%</th>
                    <th scope="col">Grade</th>
                    <th scope="col">Result</th>
                    <th scope="col">Published</th>
                  </tr>
                </thead>
                <tbody>
                  {data.children
                    .filter((child) => child.latestResult !== null)
                    .map((child) => (
                      <tr key={child.linkId}>
                        <td>{child.studentName}</td>
                        <td>{child.latestResult?.examName}</td>
                        <td>
                          {formatPercent(child.latestResult?.percentage ?? null)}
                        </td>
                        <td>{child.latestResult?.grade}</td>
                        <td>
                          <span
                            className={`status-pill ${child.latestResult?.resultStatus ?? ""}`}
                          >
                            {child.latestResult?.resultStatus}
                          </span>
                        </td>
                        <td>
                          {formatDay(child.latestResult?.computedAt ?? null)}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : null}
    </>
  );
}
