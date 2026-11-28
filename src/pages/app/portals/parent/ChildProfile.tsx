import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useQuery } from "convex/react";
import { useParams } from "react-router";
import { PageLoading, formatDay, useSchoolContext } from "../../school/shared";
import { PortalHead, TabsNav } from "../shared";
import { childTabItems } from "./childNav";

export default function ParentChildProfile() {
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

  if (!organizationId || !schoolId || data === undefined) {
    return <PageLoading label="Loading student profile…" />;
  }

  return (
    <>
      <PortalHead
        eyebrow="Parent workspace"
        title={data.student.name}
        lead="The student record held by the school. Changes are made by the school office; contact them to correct any detail."
      />

      <TabsNav items={childTabItems(href, data.student.id)} />

      <section>
        <h2>Student record</h2>
        <div className="table-wrap">
          <table>
            <tbody>
              <tr>
                <th scope="row">Full name</th>
                <td>{data.student.name}</td>
              </tr>
              <tr>
                <th scope="row">Preferred name</th>
                <td>{data.student.preferredName ?? "—"}</td>
              </tr>
              <tr>
                <th scope="row">Admission number</th>
                <td>{data.student.admissionNumber}</td>
              </tr>
              <tr>
                <th scope="row">Student number</th>
                <td>{data.student.studentNumber}</td>
              </tr>
              <tr>
                <th scope="row">Date of birth</th>
                <td>{formatDay(data.student.dateOfBirth)}</td>
              </tr>
              <tr>
                <th scope="row">Gender</th>
                <td>{data.student.gender ?? "—"}</td>
              </tr>
              <tr>
                <th scope="row">Status</th>
                <td>
                  <span className={`status-pill ${data.student.status}`}>
                    {data.student.status}
                  </span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section>
        <h2>Enrollment</h2>
        {data.enrollment ? (
          <div className="table-wrap">
            <table>
              <tbody>
                <tr>
                  <th scope="row">Academic year</th>
                  <td>{data.enrollment.academicYearName}</td>
                </tr>
                <tr>
                  <th scope="row">Class</th>
                  <td>{data.enrollment.className}</td>
                </tr>
                <tr>
                  <th scope="row">Section</th>
                  <td>{data.enrollment.sectionName}</td>
                </tr>
                <tr>
                  <th scope="row">Enrolled on</th>
                  <td>{formatDay(data.enrollment.enrollmentDate)}</td>
                </tr>
                <tr>
                  <th scope="row">Status</th>
                  <td>
                    <span className={`status-pill ${data.enrollment.status}`}>
                      {data.enrollment.status}
                    </span>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        ) : (
          <p className="muted-small">No active enrollment on record.</p>
        )}
      </section>
    </>
  );
}
