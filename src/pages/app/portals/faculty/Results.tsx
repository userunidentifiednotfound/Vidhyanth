import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useQuery } from "convex/react";
import { useState } from "react";
import { PageLoading, useSchoolContext } from "../../school/shared";
import { PortalEmpty, PortalHead, formatPercent } from "../shared";

export default function FacultyResults() {
  const { organizationId, schoolId } = useSchoolContext();
  const [examId, setExamId] = useState("");

  const data = useQuery(
    api.portals.facultyResults,
    organizationId && schoolId
      ? {
          organizationId,
          schoolId,
          ...(examId ? { examId: examId as Id<"exams"> } : {}),
        }
      : "skip",
  );

  if (!organizationId || !schoolId || data === undefined) {
    return <PageLoading label="Loading results…" />;
  }

  return (
    <>
      <PortalHead
        eyebrow="Faculty workspace"
        title="Published results"
        lead="Results are shown only for your assigned classes, and only after the school publishes them."
      />

      {!data.hasAssignments ? (
        <PortalEmpty
          title="No teaching assignments yet"
          body="Results for your classes appear here once your school records teaching assignments for you."
        />
      ) : (
        <>
          {data.examList && data.examList.length > 1 ? (
            <div className="field" style={{ maxWidth: "24rem" }}>
              <label htmlFor="faculty-exam-filter">Examination</label>
              <select
                id="faculty-exam-filter"
                value={examId}
                onChange={(event) => setExamId(event.target.value)}
              >
                <option value="">All published examinations</option>
                {data.examList?.map((exam) => (
                  <option key={exam.id} value={exam.id}>
                    {exam.name} ({exam.code})
                  </option>
                ))}
              </select>
            </div>
          ) : null}

          {data.items.length === 0 ? (
            <PortalEmpty
              title="No published results"
              body="Results for your classes appear here once examinations are published."
            />
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th scope="col">Examination</th>
                    <th scope="col">Student</th>
                    <th scope="col">Class</th>
                    <th scope="col">Marks</th>
                    <th scope="col">%</th>
                    <th scope="col">Grade</th>
                    <th scope="col">Rank</th>
                    <th scope="col">Result</th>
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((row, index) => (
                    <tr key={`${row.examId}-${row.studentName}-${index}`}>
                      <td>{row.examName}</td>
                      <td>{row.studentId === undefined ? "Unknown student" : row.studentName}</td>
                      <td>
                        {row.className}
                        {row.sectionId && row.className !== row.sectionId
                          ? ` — ${row.sectionName}`
                          : null}
                      </td>
                      <td>
                        {row.totalMarks} / {row.totalMax}
                      </td>
                      <td>{formatPercent(row.percentage)}</td>
                      <td>{row.grade}</td>
                      <td>{row.rank ?? "—"}</td>
                      <td>
                        <span className={`status-pill ${String(row.resultStatus)}`}>
                          {row.resultStatus}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </>
  );
}

