import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useQuery } from "convex/react";
import { Link, useParams, useSearchParams } from "react-router";
import { PageLoading, useSchoolContext } from "../../school/shared";
import { PortalEmpty, PortalHead } from "../shared";

export default function FacultyClassDetail() {
  const { organizationId, schoolId, href } = useSchoolContext();
  const { classId } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();

  const classes = useQuery(
    api.portals.facultyClasses,
    organizationId && schoolId ? { organizationId, schoolId } : "skip",
  );

  const entry =
    classes?.classes.find((row) => row.classId === classId) ?? null;
  const requestedSection = searchParams.get("section");
  const section =
    entry?.sections.find((row) => row.sectionId === requestedSection) ??
    entry?.sections[0] ??
    null;

  const roster = useQuery(
    api.portals.facultyClassStudents,
    organizationId && schoolId && section
      ? {
          organizationId,
          schoolId,
          sectionId: section.sectionId as Id<"sections">,
        }
      : "skip",
  );

  if (!organizationId || !schoolId || classes === undefined) {
    return <PageLoading label="Loading this class…" />;
  }

  if (!entry) {
    return (
      <>
        <PortalHead eyebrow="Faculty workspace" title="Class not available" />
        <PortalEmpty
          title="Class not found"
          body="This class is not among your recorded teaching assignments."
        />
        <div className="actions-row">
          <Link className="btn btn--secondary btn--sm" to={href("/app/faculty/classes")}>
            Back to my classes
          </Link>
        </div>
      </>
    );
  }

  return (
    <>
      <PortalHead
        eyebrow="Faculty workspace"
        title={entry.className}
        lead={
          entry.subjects.length > 0
            ? `You teach ${entry.subjects.join(", ")} in this class.`
            : "You hold a teaching assignment in this class."
        }
      />

      {entry.sections.length > 1 ? (
        <div className="chip-row" role="group" aria-label="Choose a section">
          {entry.sections.map((row) => (
            <button
              key={row.sectionId}
              type="button"
              className={`chip${row.sectionId === section?.sectionId ? " chip--accent" : ""}`}
              onClick={() =>
                setSearchParams((current) => {
                  const next = new URLSearchParams(current);
                  next.set("section", row.sectionId);
                  return next;
                })
              }
            >
              Section {row.sectionName}
            </button>
          ))}
        </div>
      ) : null}

      {roster === undefined ? (
        <PageLoading label="Loading the roster…" />
      ) : roster.students.length === 0 ? (
        <PortalEmpty
          title="No students enrolled"
          body="No active enrollments were found for this section in the current academic year."
        />
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th scope="col">Student</th>
                <th scope="col">Admission number</th>
                <th scope="col">Status</th>
                <th scope="col" aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {roster.students.map((student) => (
                <tr key={student.studentId}>
                  <td>{student.name}</td>
                  <td>{student.admissionNumber}</td>
                  <td>
                    <span className={`status-pill ${student.status}`}>
                      {student.status}
                    </span>
                  </td>
                  <td>
                    <Link
                      className="table-action"
                      to={href(`/app/faculty/students/${student.studentId}`)}
                    >
                      Profile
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
