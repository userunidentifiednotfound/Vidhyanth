import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useQuery } from "convex/react";
import { useParams } from "react-router";
import { PageLoading, useSchoolContext } from "../../school/shared";
import { PortalEmpty, PortalHead, TabsNav, formatPercent } from "../shared";
import { childTabItems } from "./childNav";
import { QUIZ_CATEGORIES, formatQuizWhen } from "../quizShared";

/**
 * Read-only quiz summary for one verified linked child. Only released results
 * are ever returned by the backend: no in-progress answers, no answer keys,
 * no draft grades and no other student's data.
 */
export default function ParentChildQuizzes() {
  const { organizationId, schoolId, href } = useSchoolContext();
  const { studentId } = useParams();

  const options = useQuery(
    api.quizzes.quizOptions,
    organizationId && schoolId ? { organizationId, schoolId } : "skip",
  );
  const data = useQuery(
    api.quizzes.parentChildQuizzes,
    organizationId && schoolId && studentId
      ? {
          organizationId,
          schoolId,
          studentId: studentId as Id<"students">,
        }
      : "skip",
  );

  if (!organizationId || !schoolId || data === undefined || options === undefined) {
    return <PageLoading label="Loading quiz results…" />;
  }
  const timezone = options.timezone ?? "UTC";

  return (
    <>
      <PortalHead
        eyebrow="Parent workspace"
        title="Quizzes & class tests"
        lead={`Released quiz results for ${data.studentName}. In-progress attempts, answer keys and unpublished grades are never shown to parents.`}
      />

      <TabsNav items={childTabItems(href, studentId ?? "")} />

      {data.items.length === 0 ? (
        <PortalEmpty
          title="No released quiz results"
          body="Quiz results appear here after your child's teacher releases them."
        />
      ) : (
        <div className="table-wrap" style={{ marginTop: "1rem" }}>
          <table>
            <thead>
              <tr>
                <th scope="col">Quiz</th>
                <th scope="col">Subject</th>
                <th scope="col">Class</th>
                <th scope="col">Date</th>
                <th scope="col">Marks</th>
                <th scope="col">Feedback</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((item) => (
                <tr key={item.quizId}>
                  <td>
                    {item.title}
                    <div className="muted-small">{QUIZ_CATEGORIES[item.category]}</div>
                  </td>
                  <td>{item.subjectName}</td>
                  <td>
                    {item.className} · {item.sectionName}
                  </td>
                  <td>{formatQuizWhen(item.quizDate, timezone)}</td>
                  <td>
                    {item.totalAwarded !== null ? (
                      <>
                        <strong>
                          {item.totalAwarded} / {item.totalMarks}
                        </strong>{" "}
                        <span className="muted-small">
                          {item.percentageBps !== null
                            ? formatPercent(item.percentageBps)
                            : ""}
                        </span>
                      </>
                    ) : (
                      <span className="muted-small">grading</span>
                    )}
                  </td>
                  <td>
                    {item.feedback ? (
                      <span className="record-note">{item.feedback}</span>
                    ) : (
                      <span className="muted-small">—</span>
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
