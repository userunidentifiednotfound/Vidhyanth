import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useQuery } from "convex/react";
import { Link, useParams } from "react-router";
import { PageLoading, formatDay, useSchoolContext } from "../../school/shared";
import { PortalEmpty, PortalHead } from "../shared";

export default function FacultyExamDetail() {
  const { organizationId, schoolId, href } = useSchoolContext();
  const { id } = useParams();

  const data = useQuery(
    api.portals.facultyExamDetail,
    organizationId && schoolId && id
      ? { organizationId, schoolId, examId: id as Id<"exams"> }
      : "skip",
  );

  if (!organizationId || !schoolId || data === undefined) {
    return <PageLoading label="Loading examination…" />;
  }

  return (
    <>
      <PortalHead
        eyebrow="Faculty workspace"
        title={data.exam.name}
        lead={`${data.exam.code} · ${formatDay(data.exam.startDate)} – ${formatDay(data.exam.endDate)} · ${data.exam.status.replace(/_/g, " ")}`}
      />

      {!data.hasAssignments ? (
        <PortalEmpty
          title="No teaching assignments yet"
          body="Papers appear here once your school records teaching assignments for you."
        />
      ) : data.papers.length === 0 ? (
        <PortalEmpty
          title="No papers in your classes"
          body="This examination does not include any of your assigned classes."
        />
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th scope="col">Class</th>
                <th scope="col">Subject</th>
                <th scope="col">Date</th>
                <th scope="col">Max marks</th>
                <th scope="col">Marks status</th>
                <th scope="col" aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {data.papers.map((paper) => (
                <tr key={paper.examSubjectId}>
                  <td>{paper.className}</td>
                  <td>{paper.subjectName}</td>
                  <td>{formatDay(paper.examDate)}</td>
                  <td>{paper.maxMarks}</td>
                  <td>
                    <span className={`status-pill ${paper.marksStatus}`}>
                      {paper.marksStatus.replace(/_/g, " ")}
                    </span>
                  </td>
                  <td>
                    <Link
                      className="table-action"
                      to={href(`/app/faculty/marks/${paper.examSubjectId}`)}
                    >
                      Marks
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
