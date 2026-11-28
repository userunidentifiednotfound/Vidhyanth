import { api } from "@/convex/_generated/api";
import { useQuery } from "convex/react";
import { Link } from "react-router";
import { PageLoading, useSchoolContext } from "../../school/shared";
import { formatMinor } from "../../school/finance/finance-shared";
import { PortalEmpty, PortalHead, formatPercent } from "../shared";

export default function ParentChildren() {
  const { organizationId, schoolId, href } = useSchoolContext();
  const data = useQuery(
    api.portals.parentOverview,
    organizationId && schoolId ? { organizationId, schoolId } : "skip",
  );

  if (!organizationId || !schoolId || data === undefined) {
    return <PageLoading label="Loading your children…" />;
  }

  return (
    <>
      <PortalHead
        eyebrow="Parent workspace"
        title="My children"
        lead={`Only students linked to your account at ${data.schoolName} are listed. Link changes are made by the school and recorded in the audit trail.`}
      />

      {data.children.length === 0 ? (
        <PortalEmpty
          title="No children linked yet"
          body="Your school has not linked your account to a student record yet."
        />
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th scope="col">Student</th>
                <th scope="col">Admission number</th>
                <th scope="col">Class</th>
                <th scope="col">Academic year</th>
                <th scope="col">Latest result</th>
                {data.canViewFees ? <th scope="col">Outstanding</th> : null}
                <th scope="col" aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {data.children.map((child) => (
                <tr key={child.linkId}>
                  <td>
                    <Link to={href(`/app/parent/children/${child.studentId}`)}>
                      {child.studentName}
                    </Link>
                  </td>
                  <td>{child.admissionNumber}</td>
                  <td>
                    {child.enrollment
                      ? `${child.enrollment.className} — ${child.enrollment.sectionName}`
                      : "—"}
                  </td>
                  <td>{child.enrollment?.academicYearName ?? "—"}</td>
                  <td>
                    {child.latestResult
                      ? `${formatPercent(child.latestResult.percentage)} (${child.latestResult.grade})`
                      : "—"}
                  </td>
                  {data.canViewFees ? (
                    <td>
                      {child.fees
                        ? formatMinor(
                            child.fees.outstandingMinor,
                            child.fees.currency,
                          )
                        : "—"}
                    </td>
                  ) : null}
                  <td>
                    <Link
                      className="table-action"
                      to={href(`/app/parent/children/${child.studentId}`)}
                    >
                      Open
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
