import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useQuery } from "convex/react";
import { useParams } from "react-router";
import { PageLoading, useSchoolContext } from "../../school/shared";
import { formatMinor } from "../../school/finance/finance-shared";
import { PortalEmpty, PortalHead, TabsNav, formatPercent } from "../shared";
import { childTabItems } from "./childNav";

export default function ParentChildDetail() {
  const { organizationId, schoolId, href } = useSchoolContext();
  const { studentId } = useParams();

  const data = useQuery(
    api.portals.parentChild,
    organizationId && schoolId && studentId
      ? {
          organizationId,
          schoolId,
          studentId: studentId as Id<"students">,
        }
      : "skip",
  );
  const overview = useQuery(
    api.portals.parentOverview,
    organizationId && schoolId ? { organizationId, schoolId } : "skip",
  );

  if (!organizationId || !schoolId || data === undefined || overview === undefined) {
    return <PageLoading label="Loading your child's profile…" />;
  }

  const summary = overview.children.find(
    (child) => child.studentId === data.student.id,
  );

  return (
    <>
      <PortalHead
        eyebrow="Parent workspace"
        title={data.student.name}
        lead={`${data.student.admissionNumber} · ${data.schoolName}`}
      />

      <TabsNav items={childTabItems(href, data.student.id)} />

      <div className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-head">
            <span className="kpi-title">Enrollment</span>
          </div>
          <p className="kpi-value" style={{ fontSize: "1.2rem" }}>
            {data.enrollment
              ? `${data.enrollment.className} — ${data.enrollment.sectionName}`
              : "Not enrolled"}
          </p>
          <p className="kpi-sub">
            {data.enrollment
              ? `${data.enrollment.academicYearName} · ${data.enrollment.status}`
              : "No active enrollment in the current academic year"}
          </p>
        </div>
        <div className="kpi-card">
          <div className="kpi-head">
            <span className="kpi-title">Published results</span>
          </div>
          <p className="kpi-value">{summary?.publishedResultCount ?? 0}</p>
          <p className="kpi-sub">
            {summary?.latestResult
              ? `Latest: ${summary.latestResult.examName} · ${formatPercent(summary.latestResult.percentage)} (${summary.latestResult.grade})`
              : "No published results yet"}
          </p>
        </div>
        <div className="kpi-card">
          <div className="kpi-head">
            <span className="kpi-title">Report cards</span>
          </div>
          <p className="kpi-value">{summary?.reportCardCount ?? 0}</p>
          <p className="kpi-sub">Published report cards available</p>
        </div>
        {summary?.fees ? (
          <div className="kpi-card">
            <div className="kpi-head">
              <span className="kpi-title">Outstanding fees</span>
            </div>
            <p className="kpi-value" style={{ fontSize: "1.4rem" }}>
              {formatMinor(summary.fees.outstandingMinor, summary.fees.currency)}
            </p>
            <p className="kpi-sub">
              {summary.fees.overdueCount > 0
                ? `${summary.fees.overdueCount} invoice${summary.fees.overdueCount === 1 ? "" : "s"} past the due date`
                : "Nothing overdue"}
            </p>
          </div>
        ) : null}
      </div>

      <section>
        <h2>Guardian contact on record</h2>
        {data.guardian ? (
          <div className="table-wrap">
            <table>
              <tbody>
                <tr>
                  <th scope="row">Name</th>
                  <td>{data.guardian.fullName}</td>
                </tr>
                <tr>
                  <th scope="row">Relationship</th>
                  <td>{data.guardian.relationship}</td>
                </tr>
                <tr>
                  <th scope="row">Primary guardian</th>
                  <td>{data.guardian.isPrimary ? "Yes" : "No"}</td>
                </tr>
              </tbody>
            </table>
          </div>
        ) : (
          <PortalEmpty
            title="No guardian record"
            body="This link is not connected to a guardian record."
          />
        )}
        <p className="muted-small">
          Contact details are kept by the school. Ask the school office to
          update them.
        </p>
      </section>
    </>
  );
}
