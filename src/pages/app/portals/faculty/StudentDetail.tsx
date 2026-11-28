import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useQuery } from "convex/react";
import { Link, useParams } from "react-router";
import { PageLoading, useSchoolContext } from "../../school/shared";
import { PortalEmpty, PortalHead, formatPercent } from "../shared";

export default function FacultyStudentDetail() {
  const { organizationId, schoolId, href } = useSchoolContext();
  const { studentId } = useParams();

  const data = useQuery(
    api.portals.facultyStudent,
    organizationId && schoolId && studentId
      ? {
          organizationId,
          schoolId,
          studentId: studentId as Id<"students">,
        }
      : "skip",
  );

  if (!organizationId || !schoolId || data === undefined) {
    return <PageLoading label="Loading student record…" />;
  }

  return (
    <>
      <PortalHead
        eyebrow="Faculty workspace"
        title={data.student.name}
        lead={`${data.student.admissionNumber} · ${
          data.enrollment
            ? `${data.enrollment.className} — Section ${data.enrollment.sectionName}`
            : "No active enrollment"
        }`}
      />

      <div className="notice" role="status">
        You are seeing the minimum student detail required for teaching.
        Guardian contacts, financial records and administrative fields are not
        part of the faculty workspace.
      </div>

      <section>
        <h2>Published results</h2>
        {data.results.length === 0 ? (
          <PortalEmpty
            title="No published results"
            body="Results for this student appear here once examinations are published by the school."
          />
        ) : (
          data.results.map((result) => (
            <div key={result.examId} className="table-wrap">
              <table>
                <caption style={{ textAlign: "left", padding: "0.5rem 0" }}>
                  {result.examName} ({result.examCode})
                </caption>
                <thead>
                  <tr>
                    <th scope="col">Subject</th>
                    <th scope="col">Marks</th>
                    <th scope="col">%</th>
                    <th scope="col">Grade</th>
                    <th scope="col">Result</th>
                  </tr>
                </thead>
                <tbody>
                  {result.subjectResults.map((subject) => (
                    <tr key={subject.subjectName}>
                      <td>{subject.subjectName}</td>
                      <td>
                        {subject.marks} / {subject.maxMarks}
                      </td>
                      <td>{formatPercent(subject.percentage)}</td>
                      <td>{subject.grade}</td>
                      <td>
                        <span
                          className={`status-pill ${subject.passed ? "pass" : "fail"}`}
                        >
                          {subject.passed ? "pass" : "fail"}
                        </span>
                      </td>
                    </tr>
                  ))}
                  <tr>
                    <td>
                      <strong>Overall</strong>
                    </td>
                    <td>
                      <strong>
                        {result.totalMarks} / {result.totalMax}
                      </strong>
                    </td>
                    <td>
                      <strong>{formatPercent(result.percentage)}</strong>
                    </td>
                    <td>
                      <strong>{result.grade}</strong>
                    </td>
                    <td>
                      <span className={`status-pill ${result.resultStatus}`}>
                        {result.resultStatus}
                      </span>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          ))
        )}
      </section>

      <div className="actions-row">
        <Link
          className="btn btn--secondary btn--sm"
          to={href("/app/faculty/classes")}
        >
          Back to my classes
        </Link>
      </div>
    </>
  );
}
