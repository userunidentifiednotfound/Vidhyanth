import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { fieldErrorsOf } from "@/lib/errors";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useState } from "react";
import { Link, useParams } from "react-router";
import { toast } from "sonner";
import {
  FieldError,
  PageLoading,
  PermissionNotice,
  errorText,
  useSchoolContext,
} from "../../school/shared";
import { PortalEmpty, PortalHead } from "../shared";
import { formatQuizWhen, quizStatusClass } from "../quizShared";

type QueueData = FunctionReturnType<typeof api.quizzes.gradingQueue>;
type DetailData = FunctionReturnType<typeof api.quizzes.gradingDetail>;
type GradingAttempt = QueueData["items"][number]["attempts"][number];
type GradingQuestion = DetailData["questions"][number];

function answerText(
  question: GradingQuestion,
  answer: string | string[] | undefined,
): string {
  if (answer === undefined) return "— not answered —";
  if (Array.isArray(answer)) {
    return question.options
      .filter((option) => answer.includes(option.id))
      .map((option) => option.text)
      .join(", ");
  }
  const option = question.options.find((entry) => entry.id === answer);
  return option ? option.text : answer;
}

export default function FacultyQuizGrading() {
  const params = useParams<{ id: string }>();
  const { organizationId, schoolId, href, can } = useSchoolContext();
  const quizId = params.id as Id<"quizzes"> | undefined;
  const [selected, setSelected] = useState<string | null>(null);

  const options = useQuery(
    api.quizzes.quizOptions,
    organizationId && schoolId ? { organizationId, schoolId } : "skip",
  );
  const queue = useQuery(
    api.quizzes.gradingQueue,
    organizationId && schoolId && quizId
      ? { organizationId, schoolId, quizId }
      : "skip",
  );
  const detail = useQuery(
    api.quizzes.gradingDetail,
    organizationId && schoolId && quizId && selected
      ? { organizationId, schoolId, quizId, attemptId: selected as Id<"quizAttempts"> }
      : "skip",
  );

  if (!can("quiz.grade")) {
    return (
      <>
        <PortalHead eyebrow="Faculty workspace" title="Grading" />
        <PermissionNotice action="grade quizzes" />
      </>
    );
  }
  if (!quizId || queue === undefined || options === undefined) {
    return <PageLoading label="Loading grading queue…" />;
  }
  const timezone = options.timezone ?? "UTC";

  const attempts: GradingAttempt[] = queue.items.flatMap((item) => item.attempts);

  return (
    <>
      <div className="page-head">
        <div>
          <p className="page-eyebrow">
            <Link className="breadcrumb-link" to={href("/app/faculty/quizzes")}>
              Quizzes
            </Link>{" "}
            · Grading queue
          </p>
          <h1 className="page-title">Manual grading</h1>
          <p className="page-lead">
            Submissions with short-answer questions awaiting marks. Objective
            questions are graded by the server the moment a student submits;
            ungraded answers are reported as pending, never as zero.
          </p>
        </div>
      </div>

      {attempts.length === 0 ? (
        <PortalEmpty
          title="Nothing awaiting grading"
          body="Submissions with manually graded questions appear here."
        />
      ) : (
        <div className="table-wrap" style={{ marginBottom: "1.5rem" }}>
          <table>
            <thead>
              <tr>
                <th scope="col">Student</th>
                <th scope="col">Submitted</th>
                <th scope="col">Objective score</th>
                <th scope="col" aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {attempts.map((attempt) => (
                <tr key={attempt.id}>
                  <td>{attempt.studentName}</td>
                  <td>{formatQuizWhen(attempt.submittedAt, timezone)}</td>
                  <td>{attempt.autoScore}</td>
                  <td>
                    <button
                      type="button"
                      className="table-action"
                      onClick={() => setSelected(attempt.id)}
                    >
                      Grade
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {selected && detail === undefined ? (
        <PageLoading label="Loading submission…" />
      ) : null}

      {selected && detail ? (
        <GradeAttemptForm
          organizationId={organizationId!}
          schoolId={schoolId!}
          quizId={quizId}
          detail={detail}
          onDone={() => setSelected(null)}
        />
      ) : null}
    </>
  );
}

function GradeAttemptForm({
  organizationId,
  schoolId,
  quizId,
  detail,
  onDone,
}: {
  organizationId: Id<"organizations">;
  schoolId: Id<"schools">;
  quizId: Id<"quizzes">;
  detail: DetailData;
  onDone: () => void;
}) {
  const gradeAttempt = useMutation(api.quizzes.gradeAttempt);
  const manualQuestions = detail.questions.filter(
    (question) => question.type === "short_answer",
  );
  const [marks, setMarks] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      manualQuestions.map((question) => [
        question.id,
        question.awarded !== null ? String(question.awarded) : "",
      ]),
    ),
  );
  const [feedback, setFeedback] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      manualQuestions.map((question) => [
        question.id,
        question.answerFeedback ?? "",
      ]),
    ),
  );
  const [overall, setOverall] = useState(detail.attempt.feedback ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const objectiveScore = detail.questions
    .filter((question) => question.type !== "short_answer")
    .reduce((sum, question) => {
      const answer = detail.attempt.answers[question.id];
      if (question.type === "multiple") {
        const submitted = Array.isArray(answer) ? [...answer].sort() : [];
        const correct = [...question.correctOptionIds].sort();
        const right =
          submitted.length === correct.length &&
          submitted.every((value, index) => value === correct[index]);
        return sum + (right ? question.marks : 0);
      }
      const right =
        answer !== undefined &&
        !Array.isArray(answer) &&
        answer === question.correctOptionIds[0];
      if (question.type === "fill_blank") {
        const normalized = String(answer ?? "")
          .trim()
          .replace(/\s+/g, " ")
          .toLowerCase();
        const rightBlank = question.acceptedAnswers.some(
          (entry) =>
            entry.trim().replace(/\s+/g, " ").toLowerCase() === normalized,
        );
        return sum + (rightBlank ? question.marks : 0);
      }
      return sum + (right ? question.marks : 0);
    }, 0);

  async function save() {
    setBusy(true);
    setError(undefined);
    setFieldErrors({});
    try {
      await gradeAttempt({
        organizationId,
        schoolId,
        quizId,
        attemptId: detail.attempt.id as Id<"quizAttempts">,
        grades: manualQuestions.map((question) => ({
          questionId: question.id,
          awarded: Number(marks[question.id] ?? "0"),
          ...(feedback[question.id]?.trim()
            ? { feedback: feedback[question.id] }
            : {}),
        })),
        ...(overall.trim() ? { overallFeedback: overall } : {}),
      });
      toast.success("Grading saved.");
      onDone();
    } catch (err) {
      setFieldErrors(fieldErrorsOf(err));
      setError(errorText(err, "Could not save the grades."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="panel">
      <div className="panel-head">
        <div>
          <p className="page-eyebrow">Grading</p>
          <h2 className="panel-title">
            {detail.attempt.studentName} · attempt #{detail.attempt.attemptNumber}
          </h2>
        </div>
        <p className="panel-sub">
          Server objective score: {objectiveScore} · submitted{" "}
          {detail.attempt.submittedAt
            ? formatQuizWhen(detail.attempt.submittedAt, "UTC")
            : "—"}
        </p>
      </div>

      {error ? (
        <div className="notice notice--error" role="alert">
          {error}
        </div>
      ) : null}

      {detail.questions.map((question, index) => {
        const isManual = question.type === "short_answer";
        const answer = detail.attempt.answers[question.id];
        return (
          <div
            key={question.id}
            className="record-panel"
            style={{ marginBottom: "0.75rem" }}
          >
            <div className="section-head">
              <h3 className="section-title">
                {index + 1}. {question.text}
              </h3>
              <span className="chip chip--muted">{question.marks} marks</span>
            </div>
            {!isManual ? (
              <p className="muted-small">
                Answer: <strong>{answerText(question, answer)}</strong> · graded
                automatically on submission.
              </p>
            ) : (
              <>
                <p className="record-value" style={{ whiteSpace: "pre-wrap" }}>
                  {answerText(question, answer)}
                </p>
                <div className="form-grid" style={{ marginTop: "0.5rem" }}>
                  <label className="field">
                    <span>Marks awarded (0–{question.marks})</span>
                    <input
                      className="setting-input"
                      type="number"
                      min={0}
                      max={question.marks}
                      value={marks[question.id] ?? ""}
                      onChange={(event) =>
                        setMarks({ ...marks, [question.id]: event.target.value })
                      }
                    />
                    <FieldError message={fieldErrors.grades} />
                  </label>
                  <label className="field">
                    <span>Feedback for this answer</span>
                    <input
                      className="setting-input"
                      value={feedback[question.id] ?? ""}
                      onChange={(event) =>
                        setFeedback({ ...feedback, [question.id]: event.target.value })
                      }
                    />
                  </label>
                </div>
              </>
            )}
          </div>
        );
      })}

      <label className="field">
        <span>Overall feedback (optional)</span>
        <textarea
          className="setting-input"
          rows={2}
          value={overall}
          onChange={(event) => setOverall(event.target.value)}
        />
      </label>

      <div className="form-actions">
        <button
          type="button"
          className="btn btn--primary btn--sm"
          disabled={busy}
          onClick={() => void save()}
        >
          {busy ? "Saving…" : "Save grading"}
        </button>
        <button
          type="button"
          className="btn btn--text btn--sm"
          onClick={onDone}
          disabled={busy}
        >
          Close
        </button>
        <span className={quizStatusClass(detail.attempt.gradingStatus)}>
          {detail.attempt.gradingStatus === "pending" ? "grading pending" : "graded"}
        </span>
      </div>
    </div>
  );
}
