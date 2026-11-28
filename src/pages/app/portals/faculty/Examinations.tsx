import { api } from "@/convex/_generated/api";
import { useQuery } from "convex/react";
import { Link } from "react-router";
import { PageLoading, formatDay, useSchoolContext } from "../../school/shared";
import { PortalEmpty, PortalHead } from "../shared";

export default function FacultyExaminations() {
  const { organizationId, schoolId, href } = useSchoolContext();
  const data = useQuery(
    api.portals.facultyExaminations,
    organizationId && schoolId ? { organizationId, schoolId } : "skip",
  );

  if (!organizationId || !schoolId || data === undefined) {
    return <PageLoading label="Loading examinations…" />;
  }

  return (
    <>
      <PortalHead
        eyebrow="Faculty workspace"
        title="Examinations"
        lead="Examinations that include at least one of your assigned classes."
      />

      {!data.hasAssignments ? (
        <PortalEmpty
          title="No teaching assignments yet"
          body="Examinations appear here once your school records teaching assignments for you."
        />
      ) : data.exams.length === 0 ? (
        <PortalEmpty
          title="No examinations yet"
          body="No examinations currently cover your classes."
        />
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th scope="col">Examination</th>
                <th scope="col">Window</th>
                <th scope="col">Status</th>
                <th scope="col">Your papers</th>
                <th scope="col">Pending</th>
                <th scope="col">Published</th>
                <th scope="col" aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {data.exams.map((exam) => (
                <tr key={exam.id}>
                  <td>
                    {exam.name} <span className="muted-small">({exam.code})</span>
                  </td>
                  <td>
                    {formatDay(exam.startDate)} – {formatDay(exam.endDate)}
                  </td>
                  <td>
                    <span className={`status-pill ${exam.status}`}>
                      {exam.status}
                    </span>
                  </td>
                  <td>{exam.paperCount}</td>
                  <td>{exam.pendingPapers}</td>
                  <td>{exam.publishedPapers}</td>
                  <td>
                    <Link
                      className="table-action"
                      to={href(`/app/faculty/examinations/${exam.id}`)}
                    >
                      Papers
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
