import { api } from "@/convex/_generated/api";
import { useQuery } from "convex/react";
import { PageLoading, formatDay, useSchoolContext } from "../../school/shared";
import { PortalEmpty, PortalHead, formatPercent } from "../shared";

export default function StudentReportCards() {
  const { organizationId, schoolId } = useSchoolContext();
  const data = useQuery(
    api.portals.studentReportCards,
    organizationId && schoolId ? { organizationId, schoolId } : "skip",
  );

  if (!organizationId || !schoolId || data === undefined) {
    return <PageLoading label="Loading report cards…" />;
  }

  return (
    <>
      <PortalHead
        eyebrow="Student workspace"
        title="My report cards"
        lead="Report cards published by the school. Each one is a fixed snapshot from the time it was issued."
      />

      {data.items.length === 0 ? (
        <PortalEmpty
          title="No published report cards"
          body="Report cards appear here after the school generates and publishes them."
        />
      ) : (
        data.items.map((card) => (
          <section key={card.id}>
            <h2>
              {card.examName} <span className="muted-small">({card.number})</span>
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
                  {card.subjectResults.map((subject) => (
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
                      <strong>Total</strong>
                    </td>
                    <td>
                      <strong>
                        {card.totalMarks} / {card.totalMax}
                      </strong>
                    </td>
                    <td>
                      <strong>{formatPercent(card.percentage)}</strong>
                    </td>
                    <td>
                      <strong>{card.grade}</strong>
                    </td>
                    <td>
                      <span className={`status-pill ${card.resultStatus}`}>
                        {card.resultStatus}
                        {card.rank ? ` · rank ${card.rank}` : ""}
                      </span>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            {card.remarks ? (
              <p className="muted-small">Remarks: {card.remarks}</p>
            ) : null}
            <p className="muted-small">Published {formatDay(card.publishedAt)}</p>
            <div className="actions-row">
              <button
                type="button"
                className="btn btn--secondary btn--sm"
                onClick={() => window.print()}
              >
                Print this report card
              </button>
            </div>
          </section>
        ))
      )}
    </>
  );
}
