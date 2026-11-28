import { api } from "@/convex/_generated/api";
import { useQuery } from "convex/react";
import { Link } from "react-router";
import { PageLoading, PermissionNotice, useSchoolContext } from "../../school/shared";
import { PortalEmpty, PortalHead } from "../shared";
import {
  QUIZ_CATEGORIES,
  QUIZ_STATUS_LABELS,
  formatQuizWhen,
  quizStatusClass,
} from "../quizShared";

export default function StudentQuizzes() {
  const { organizationId, schoolId, href, can } = useSchoolContext();
  const options = useQuery(
    api.quizzes.quizOptions,
    organizationId && schoolId ? { organizationId, schoolId } : "skip",
  );
  const data = useQuery(
    api.quizzes.studentQuizList,
    organizationId && schoolId ? { organizationId, schoolId } : "skip",
  );

  if (!can("quiz.attempt")) {
    return (
      <>
        <PortalHead eyebrow="Student workspace" title="Quizzes" />
        <PermissionNotice action="view quizzes" />
      </>
    );
  }
  if (data === undefined || options === undefined) {
    return <PageLoading label="Loading quizzes…" />;
  }
  const timezone = options.timezone ?? "UTC";

  return (
    <>
      <PortalHead
        eyebrow="Student workspace"
        title="Quizzes & weekly tests"
        lead="Short assessments published for your classes. Attempt limits and deadlines are enforced by your school's server clock — a refreshed page never loses saved answers."
      />

      {data.items.length === 0 ? (
        <PortalEmpty
          title="No quizzes yet"
          body="Quizzes and weekly tests appear here once your teachers publish them for your class."
        />
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th scope="col">Quiz</th>
                <th scope="col">Subject</th>
                <th scope="col">Window</th>
                <th scope="col">Duration</th>
                <th scope="col">Marks</th>
                <th scope="col">Status</th>
                <th scope="col">Result</th>
                <th scope="col" aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {data.items.map((quiz) => (
                <tr key={quiz.id}>
                  <td>
                    {quiz.title}
                    <div className="muted-small">
                      {QUIZ_CATEGORIES[quiz.category]} · {quiz.questionCount} questions ·{" "}
                      {quiz.className} · {quiz.sectionName}
                    </div>
                  </td>
                  <td>{quiz.subjectName}</td>
                  <td>
                    <div>{formatQuizWhen(quiz.startsAt, timezone)}</div>
                    <div className="muted-small">
                      to {formatQuizWhen(quiz.endsAt, timezone)}
                    </div>
                  </td>
                  <td>{quiz.durationMinutes}m</td>
                  <td>{quiz.totalMarks}</td>
                  <td>
                    <span className={quizStatusClass(quiz.latestState !== "not_started" ? quiz.latestState : quiz.windowState)}>
                      {quiz.hasActiveAttempt
                        ? "In progress"
                        : QUIZ_STATUS_LABELS[
                            quiz.latestState !== "not_started"
                              ? quiz.latestState
                              : quiz.windowState
                          ] ?? quiz.windowState}
                    </span>
                    <div className="muted-small">
                      {quiz.attemptsUsed} of {quiz.maxAttempts} used
                    </div>
                  </td>
                  <td>
                    {quiz.result ? (
                      <strong>
                        {quiz.result.totalAwarded ?? "—"}/{quiz.result.totalMarks}
                      </strong>
                    ) : (
                      <span className="muted-small">
                        {quiz.released ? "Released" : "Not released"}
                      </span>
                    )}
                  </td>
                  <td>
                    <Link className="table-action" to={href(`/app/student/quizzes/${quiz.id}`)}>
                      {quiz.hasActiveAttempt
                        ? "Resume"
                        : quiz.windowState === "upcoming"
                          ? "View"
                          : quiz.attemptsRemaining > 0 && quiz.status === "published"
                            ? "Open"
                            : "View"}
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
