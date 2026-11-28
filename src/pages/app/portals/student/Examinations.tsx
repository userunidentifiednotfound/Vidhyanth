import { api } from "@/convex/_generated/api";
import { useQuery } from "convex/react";
import { PageLoading, formatDay, useSchoolContext } from "../../school/shared";
import { PortalEmpty, PortalHead, formatPercent } from "../shared";

export default function StudentExaminations() {
  const { organizationId, schoolId } = useSchoolContext();
  const data = useQuery(
    api.portals.studentResults,
    organizationId && schoolId ? { organizationId, schoolId } : "skip",
  );

  if (!organizationId || !schoolId || data === undefined) {
    return <PageLoading label="Loading examinations…" />;
  }

  return (
    <>
      <PortalHead
        eyebrow="Student workspace"
        title="My examinations"
        lead="Examinations whose results have been published to you. Upcoming examination schedules are published by your school; nothing here is simulated."
      />

      {data.items.length === 0 ? (
        <PortalEmpty
          title="No published examinations"
          body="Examinations appear here once the school publishes their results."
        />
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th scope="col">Examination</th>
                <th scope="col">Held from</th>
                <th scope="col">Marks</th>
                <th scope="col">%</th>
                <th scope="col">Grade</th>
                <th scope="col">Result</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((exam) => (
                <tr key={exam.examId}>
                  <td>
                    {exam.examName}{" "}
                    <span className="muted-small">({exam.examCode})</span>
                  </td>
                  <td>{formatDay(exam.examStartDate)}</td>
                  <td>
                    {exam.totalMarks} / {exam.totalMax}
                  </td>
                  <td>{formatPercent(exam.percentage)}</td>
                  <td>{exam.grade}</td>
                  <td>
                    <span className={`status-pill ${exam.resultStatus}`}>
                      {exam.resultStatus}
                      {exam.rank ? ` · rank ${exam.rank}` : ""}
                    </span>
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
