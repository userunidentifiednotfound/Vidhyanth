import { api } from "@/convex/_generated/api";
import { useQuery } from "convex/react";
import { Link } from "react-router";
import { PageLoading, formatDay, useSchoolContext } from "../../school/shared";
import { PortalEmpty, PortalHead } from "../shared";

export default function FacultyMarks() {
  const { organizationId, schoolId, href } = useSchoolContext();
  const data = useQuery(
    api.portals.facultyMarksTasks,
    organizationId && schoolId ? { organizationId, schoolId } : "skip",
  );

  if (!organizationId || !schoolId || data === undefined) {
    return <PageLoading label="Loading marks tasks…" />;
  }

  return (
    <>
      <PortalHead
        eyebrow="Faculty workspace"
        title="Marks entry"
        lead="Papers in your assigned classes that are awaiting entry or submission. Marks are saved through the school examination workflow, which checks your permissions on the server."
      />

      {!data.hasAssignments ? (
        <PortalEmpty
          title="No teaching assignments yet"
          body="Marks-entry tasks appear here once your school records teaching assignments for you."
        />
      ) : data.tasks.length === 0 ? (
        <PortalEmpty
          title="Nothing pending"
          body="No papers in your classes are awaiting marks entry or submission."
        />
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th scope="col">Examination</th>
                <th scope="col">Class</th>
                <th scope="col">Subject</th>
                <th scope="col">Date</th>
                <th scope="col">Max marks</th>
                <th scope="col">Status</th>
                <th scope="col" aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {data.tasks.map((task) => (
                <tr key={task.examSubjectId}>
                  <td>{task.examName}</td>
                  <td>{task.className}</td>
                  <td>{task.subjectName}</td>
                  <td>{formatDay(task.examDate)}</td>
                  <td>{task.maxMarks}</td>
                  <td>
                    <span className={`status-pill ${task.marksStatus}`}>
                      {task.marksStatus.replace(/_/g, " ")}
                    </span>
                  </td>
                  <td>
                    {data.canEnterMarks ? (
                      <Link
                        className="table-action"
                        to={href(`/app/faculty/marks/${task.examSubjectId}`)}
                      >
                        {task.marksStatus === "draft" ? "Enter marks" : "View"}
                      </Link>
                    ) : (
                      <span className="muted-small">Read-only</span>
                    )}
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
