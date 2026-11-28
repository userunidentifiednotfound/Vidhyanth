import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useState } from "react";
import { Link, useParams } from "react-router";
import { toast } from "sonner";
import {
  ConfirmButton,
  PageLoading,
  PermissionNotice,
  errorText,
  useSchoolContext,
} from "../../school/shared";
import { PortalEmpty, PortalHead } from "../shared";
import QuizDraftEditor from "./QuizDraftEditor";
import {
  QUIZ_CATEGORIES,
  QUIZ_STATUS_LABELS,
  formatQuizWhen,
  quizStatusClass,
} from "../quizShared";

type DetailData = FunctionReturnType<typeof api.quizzes.facultyQuizDetail>;

export default function FacultyQuizDetail() {
  const params = useParams<{ id: string }>();
  const { organizationId, schoolId, href, can } = useSchoolContext();
  const quizId = params.id as Id<"quizzes"> | undefined;

  const options = useQuery(
    api.quizzes.quizOptions,
    organizationId && schoolId ? { organizationId, schoolId } : "skip",
  );
  const data = useQuery(
    api.quizzes.facultyQuizDetail,
    organizationId && schoolId && quizId
      ? { organizationId, schoolId, quizId }
      : "skip",
  );

  if (!can("quiz.read")) {
    return (
      <>
        <PortalHead eyebrow="Faculty workspace" title="Quiz" />
        <PermissionNotice action="view quizzes" />
      </>
    );
  }
  if (!quizId || data === undefined || options === undefined) {
    return <PageLoading label="Loading quiz…" />;
  }

  const timezone = options.timezone ?? "UTC";
  const quiz = data.quiz;
  const isDraft = quiz.status === "draft";

  return (
    <>
      <div className="page-head">
        <div>
          <p className="page-eyebrow">
            <Link className="breadcrumb-link" to={href("/app/faculty/quizzes")}>
              Quizzes
            </Link>{" "}
            · {QUIZ_CATEGORIES[quiz.category]}
          </p>
          <h1 className="page-title">{quiz.title}</h1>
          <p className="page-lead">
            {quiz.className} · {quiz.sectionName} · {quiz.subjectName} ·{" "}
            {quiz.academicYearName}
            {quiz.termName ? ` · ${quiz.termName}` : ""}
          </p>
        </div>
        <div className="page-head-actions">
          <span className={quizStatusClass(quiz.status)}>
            {quiz.status === "published"
              ? quiz.windowState === "open"
                ? "Open now"
                : quiz.windowState === "upcoming"
                  ? "Scheduled"
                  : "Ended"
              : QUIZ_STATUS_LABELS[quiz.status] ?? quiz.status}
          </span>
        </div>
      </div>

      {quiz.status === "cancelled" ? (
        <div className="notice notice--error" role="alert">
          <strong>Cancelled:</strong> {quiz.cancelReason} Existing attempts and
          results were preserved.
        </div>
      ) : null}

      <div className="kpi-grid" style={{ marginBottom: "1.5rem" }}>
        <div className="kpi-card">
          <p className="kpi-title">Window</p>
          <p className="kpi-value" style={{ fontSize: "1rem" }}>
            {formatQuizWhen(quiz.startsAt, timezone)}
          </p>
          <p className="kpi-sub">to {formatQuizWhen(quiz.endsAt, timezone)}</p>
        </div>
        <div className="kpi-card">
          <p className="kpi-title">Duration</p>
          <p className="kpi-value">{quiz.durationMinutes}m</p>
          <p className="kpi-sub">
            {quiz.maxAttempts} attempt{quiz.maxAttempts === 1 ? "" : "s"} ·{" "}
            {quiz.graceMinutes}m grace
          </p>
        </div>
        <div className="kpi-card">
          <p className="kpi-title">Submissions</p>
          <p className="kpi-value">
            {data.counts.submitted} / {data.counts.eligible}
          </p>
          <p className="kpi-sub">
            {data.counts.started} started · {data.counts.inProgress} in progress
          </p>
        </div>
        <div className="kpi-card">
          <p className="kpi-title">Grading</p>
          <p className="kpi-value">{data.counts.pendingGrading}</p>
          <p className="kpi-sub">
            {data.counts.pendingGrading > 0 ? "awaiting manual grading" : "all graded"}
          </p>
        </div>
      </div>

      <div className="actions-row" style={{ marginBottom: "1.25rem" }}>
        {data.permissions.canGrade ? (
          <Link className="btn btn--primary btn--sm" to={href(`/app/faculty/quizzes/${quiz.id}/grade`)}>
            Grading queue
          </Link>
        ) : null}
        {data.permissions.canReport ? (
          <Link className="btn btn--sm" to={href(`/app/faculty/quizzes/${quiz.id}/report`)}>
            Report & export
          </Link>
        ) : null}
      </div>

      {isDraft ? (
        <QuizDraftEditor
          organizationId={organizationId!}
          schoolId={schoolId!}
          quizId={quiz.id}
          detail={data}
          timezone={timezone}
        />
      ) : (
        <PublishedView
          organizationId={organizationId!}
          schoolId={schoolId!}
          detail={data}
          timezone={timezone}
          canPublish={data.permissions.canPublish}
          canRelease={data.permissions.canRelease}
        />
      )}
    </>
  );
}

/* -------------------------------------------------------------------------- */
/* Published quizzes: read-only questions, lifecycle actions, submissions      */
/* -------------------------------------------------------------------------- */

function PublishedView({
  organizationId,
  schoolId,
  detail,
  timezone,
  canPublish,
  canRelease,
}: {
  organizationId: Id<"organizations">;
  schoolId: Id<"schools">;
  detail: DetailData;
  timezone: string;
  canPublish: boolean;
  canRelease: boolean;
}) {
  const quiz = detail.quiz;
  const closeQuiz = useMutation(api.quizzes.closeQuiz);
  const cancelQuiz = useMutation(api.quizzes.cancelQuiz);
  const releaseResults = useMutation(api.quizzes.releaseResults);
  const [cancelReason, setCancelReason] = useState("");
  const [showCancel, setShowCancel] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();

  async function run(action: () => Promise<unknown>, success: string) {
    setBusy(true);
    setError(undefined);
    try {
      await action();
      toast.success(success);
    } catch (err) {
      setError(errorText(err, "That action could not be completed."));
    } finally {
      setBusy(false);
    }
  }

  const canReleaseNow =
    canRelease &&
    quiz.releaseMode === "after_review" &&
    quiz.resultsPublishedAt === null &&
    detail.counts.pendingGrading === 0 &&
    detail.counts.submitted > 0;

  return (
    <>
      {error ? (
        <div className="notice notice--error" role="alert">
          {error}
        </div>
      ) : null}

      {canPublish && quiz.status === "published" ? (
        <div className="actions-row" style={{ marginBottom: "1rem" }}>
          {canReleaseNow ? (
            <button
              type="button"
              className="btn btn--primary btn--sm"
              disabled={busy}
              onClick={() =>
                void run(
                  () => releaseResults({ organizationId, schoolId, quizId: quiz.id }),
                  "Results released to students.",
                )
              }
            >
              Release results
            </button>
          ) : null}
          {quiz.releaseMode === "after_review" && quiz.resultsPublishedAt !== null ? (
            <span className="status-pill success">Results released</span>
          ) : null}
          <ConfirmButton
            label="Close quiz"
            confirmLabel="Close now"
            description="Stops further attempts. Existing submissions are kept."
            onConfirm={() =>
              void run(
                () => closeQuiz({ organizationId, schoolId, quizId: quiz.id }),
                "Quiz closed.",
              )
            }
          />
          {!showCancel ? (
            <button
              type="button"
              className="btn btn--danger-outline btn--sm"
              onClick={() => setShowCancel(true)}
            >
              Cancel quiz
            </button>
          ) : (
            <span className="check-inline">
              <input
                className="setting-input"
                placeholder="Cancellation reason"
                value={cancelReason}
                onChange={(event) => setCancelReason(event.target.value)}
              />
              <button
                type="button"
                className="btn btn--danger-outline btn--sm"
                disabled={busy || cancelReason.trim().length < 3}
                onClick={() =>
                  void run(async () => {
                    await cancelQuiz({
                      organizationId,
                      schoolId,
                      quizId: quiz.id,
                      reason: cancelReason,
                    });
                    setShowCancel(false);
                  }, "Quiz cancelled; attempts preserved.")
                }
              >
                Confirm cancel
              </button>
            </span>
          )}
        </div>
      ) : null}

      {quiz.instructions ? (
        <div className="notice">
          <strong>Instructions:</strong> {quiz.instructions}
        </div>
      ) : null}

      <div className="panel" style={{ marginBottom: "1.5rem" }}>
        <div className="panel-head">
          <div>
            <p className="page-eyebrow">Frozen snapshot</p>
            <h2 className="panel-title">
              Questions ({detail.questions.length} · {quiz.totalMarks} marks)
            </h2>
          </div>
          <p className="panel-sub">
            Published questions are immutable. To correct them, cancel this quiz
            and create a replacement — existing attempts stay intact.
          </p>
        </div>
        {detail.questions.length === 0 ? (
          <p className="muted-small">No questions.</p>
        ) : (
          <ol className="stack" style={{ paddingLeft: "1.25rem" }}>
            {detail.questions.map((question, index) => (
              <li key={question.id} style={{ marginBottom: "0.75rem" }}>
                <div>
                  <strong>
                    {index + 1}. {question.text}
                  </strong>{" "}
                  <span className="chip chip--muted">{question.marks} mark{question.marks === 1 ? "" : "s"}</span>
                </div>
                <div className="muted-small">
                  {question.type === "true_false"
                    ? "True / false"
                    : question.type === "short_answer"
                      ? "Manually graded"
                      : question.type === "fill_blank"
                        ? `Accepted: ${question.acceptedAnswers.join(", ")}`
                        : question.options
                            .map(
                              (option) =>
                                `${question.correctOptionIds.includes(option.id) ? "✓ " : ""}${option.text}`,
                            )
                            .join("   ")}
                </div>
              </li>
            ))}
          </ol>
        )}
      </div>

      <div className="panel">
        <div className="panel-head">
          <div>
            <p className="page-eyebrow">Submissions</p>
            <h2 className="panel-title">Attempts ({detail.attempts.length})</h2>
          </div>
        </div>
        {detail.attempts.length === 0 ? (
          <PortalEmpty title="No attempts yet" body="Students have not started this quiz." />
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th scope="col">Student</th>
                  <th scope="col">Attempt</th>
                  <th scope="col">Started</th>
                  <th scope="col">Submitted</th>
                  <th scope="col">Status</th>
                  <th scope="col">Marks</th>
                </tr>
              </thead>
              <tbody>
                {detail.attempts.map((attempt) => (
                  <tr key={attempt.id}>
                    <td>{attempt.studentName}</td>
                    <td>#{attempt.attemptNumber}</td>
                    <td>{formatQuizWhen(attempt.startedAt, timezone)}</td>
                    <td>
                      {attempt.submittedAt
                        ? formatQuizWhen(attempt.submittedAt, timezone)
                        : "—"}
                    </td>
                    <td>
                      <span className={quizStatusClass(attempt.status === "submitted" ? (attempt.gradingStatus === "pending" ? "grading_pending" : "submitted") : attempt.status)}>
                        {attempt.status === "submitted"
                          ? attempt.gradingStatus === "pending"
                            ? "Grading"
                            : "Submitted"
                          : attempt.status}
                      </span>
                    </td>
                    <td>
                      {attempt.status !== "submitted" ? (
                        "—"
                      ) : attempt.totalAwarded !== null ? (
                        `${attempt.totalAwarded} / ${quiz.totalMarks}`
                      ) : (
                        <span className="muted-small">pending grading</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}


