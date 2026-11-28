import { api } from "@/convex/_generated/api";
import { useQuery } from "convex/react";
import { PageLoading, formatDay, useSchoolContext } from "../../school/shared";
import { PortalEmpty, PortalHead, formatPercent } from "../shared";

export default function StudentResults() {
  const { organizationId, schoolId } = useSchoolContext();
  const data = useQuery(
    api.portals.studentResults,
    organizationId && schoolId ? { organizationId, schoolId } : "skip",
  );

  if (!organizationId || !schoolId || data === undefined) {
    return <PageLoading label="Loading your results…" />;
  }

  return (
    <>
      <PortalHead
        eyebrow="Student workspace"
        title="My results"
        lead="Published results only. Draft marks and internal review notes are never shown."
      />

      {data.items.length === 0 ? (
        <PortalEmpty
          title="No published results"
          body="Your results appear here after the school publishes them."
        />
      ) : (
        data.items.map((result) => (
          <section key={result.examId}>
            <h2>
              {result.examName}{" "}
              <span className="muted-small">
                ({result.examCode} · {result.academicYearName})
              </span>
            </h2>
            <div className="table-wrap">
              <table>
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
                        {result.rank ? ` · rank ${result.rank}` : ""}
                      </span>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p className="muted-small">
              Held from {formatDay(result.examStartDate)}.
            </p>
          </section>
        ))
      )}
    </>
  );
}
