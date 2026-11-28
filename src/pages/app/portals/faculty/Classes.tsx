import { api } from "@/convex/_generated/api";
import { useQuery } from "convex/react";
import { Link } from "react-router";
import { PageLoading, useSchoolContext } from "../../school/shared";
import { PortalEmpty, PortalHead } from "../shared";

export default function FacultyClasses() {
  const { organizationId, schoolId, href } = useSchoolContext();
  const data = useQuery(
    api.portals.facultyClasses,
    organizationId && schoolId ? { organizationId, schoolId } : "skip",
  );

  if (!organizationId || !schoolId || data === undefined) {
    return <PageLoading label="Loading your classes…" />;
  }

  return (
    <>
      <PortalHead
        eyebrow="Faculty workspace"
        title="My classes"
        lead="Only classes and sections where you hold a recorded teaching assignment are listed. The server enforces this scope on every request."
      />

      {!data.hasAssignments ? (
        <PortalEmpty
          title="No teaching assignments yet"
          body="Your school has not recorded class-teacher or subject assignments for you yet. Your classes appear here once an academic coordinator records them."
        />
      ) : data.classes.length === 0 ? (
        <PortalEmpty
          title="No classes found"
          body="There are no classes matching your assignments in the current academic year."
        />
      ) : (
        data.classes.map((entry) => (
          <section key={entry.classId}>
            <h2>
              {entry.className}
              {entry.isClassTeacher ? (
                <span className="muted-small"> · Class teacher</span>
              ) : null}
              {entry.subjects.length > 0 ? (
                <span className="muted-small">
                  {" "}
                  · {entry.subjects.join(", ")}
                </span>
              ) : null}
            </h2>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th scope="col">Section</th>
                    <th scope="col">Students</th>
                    <th scope="col" aria-label="Actions" />
                  </tr>
                </thead>
                <tbody>
                  {entry.sections.map((section) => (
                    <tr key={section.sectionId}>
                      <td>Section {section.sectionName}</td>
                      <td>{section.studentCount}</td>
                      <td>
                        <Link
                          className="table-action"
                          to={href(
                            `/app/faculty/classes/${entry.classId}?section=${section.sectionId}`,
                          )}
                        >
                          Open roster
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        ))
      )}
    </>
  );
}
