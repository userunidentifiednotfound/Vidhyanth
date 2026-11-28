import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useMutation, useQuery } from "convex/react";
import { useRef, useState } from "react";
import { Link, useParams } from "react-router";
import { toast } from "sonner";
import {
  PageLoading,
  PermissionNotice,
  errorText,
  useSchoolContext,
} from "../../school/shared";
import { PortalEmpty, PortalHead, formatPercent } from "../shared";
import {
  QUIZ_CATEGORIES,
  formatQuizWhen,
  formatRemaining,
  quizStatusClass,
  useCountdown,
} from "../quizShared";

type Question = {
  id: string;
  order: number;
  type: "single" | "multiple" | "true_false" | "short_answer" | "fill_blank";
  text: string;
  options: { id: string; text: string }[];
  marks: number;
  correctOptionIds: string[];
  acceptedAnswers: string[];
  explanation: string | null;
};

type Answers = Record<string, string | string[]>;

export default function StudentQuizAttempt() {
  const params = useParams<{ id: string }>();
  const { organizationId, schoolId, href, can } = useSchoolContext();
  const quizId = params.id as Id<"quizzes"> | undefined;

  const data = useQuery(
    api.quizzes.studentQuizDetail,
    organizationId && schoolId && quizId
      ? { organizationId, schoolId, quizId }
      : "skip",
  );

  if (!can("quiz.attempt")) {
    return (
      <>
        <PortalHead eyebrow="Student workspace" title="Quiz" />
        <PermissionNotice action="attempt quizzes" />
      </>
    );
  }
  if (!quizId || data === undefined) {
    return <PageLoading label="Loading quiz…" />;
  }

  const quiz = data.quiz;

  return (
    <>
      <div className="page-head">
        <div>
          <p className="page-eyebrow">
            <Link className="breadcrumb-link" to={href("/app/student/quizzes")}>
              Quizzes
            </Link>{" "}
            · {QUIZ_CATEGORIES[quiz.category]}
          </p>
          <h1 className="page-title">{quiz.title}</h1>
          <p className="page-lead">
            {quiz.subjectName} · {quiz.className} · {quiz.sectionName} ·{" "}
            {quiz.totalMarks} marks · {quiz.questionCount} questions
          </p>
        </div>
        <div className="page-head-actions">
          <span className={quizStatusClass(quiz.windowState)}>
            {quiz.windowState === "open"
              ? "Open now"
              : quiz.windowState === "upcoming"
                ? "Not open yet"
                : "Closed"}
          </span>
        </div>
      </div>

      {quiz.description ? <p className="page-lead">{quiz.description}</p> : null}

      {data.activeAttempt ? (
        <AttemptRunner
          organizationId={organizationId!}
          schoolId={schoolId!}
          quizId={quizId}
          questions={data.questions as Question[]}
          attempt={data.activeAttempt}
          instructions={quiz.instructions}
        />
      ) : data.result ? (
        <ResultView result={data.result} timezone={data.timezone} quiz={quiz} />
      ) : data.canStart ? (
        <StartScreen
          organizationId={organizationId!}
          schoolId={schoolId!}
          quizId={quizId}
          quiz={quiz}
          attemptsUsed={data.attemptsUsed}
          attemptsRemaining={data.attemptsRemaining}
          instructions={quiz.instructions}
        />
      ) : (
        <PortalEmpty
          title={
            data.attemptsRemaining === 0
              ? "No attempts remaining"
              : quiz.windowState === "upcoming"
                ? "Not open yet"
                : "Submissions closed"
          }
          body={
            data.attemptsRemaining === 0
              ? "You have used every attempt allowed for this quiz. Results appear here once your teacher releases them."
              : quiz.windowState === "upcoming"
                ? `Opens ${formatQuizWhen(quiz.startsAt, data.timezone)}.`
                : "The deadline for this quiz has passed. Results appear here once your teacher releases them."
          }
        />
      )}

      {data.result && data.activeAttempt ? (
        <div className="notice" role="status">
          <strong>A previous attempt has been released.</strong> Your current
          attempt is in progress below.
        </div>
      ) : null}
    </>
  );
}

/* -------------------------------------------------------------------------- */
/* Start screen                                                               */
/* -------------------------------------------------------------------------- */

function StartScreen({
  organizationId,
  schoolId,
  quizId,
  quiz,
  attemptsUsed,
  attemptsRemaining,
  instructions,
}: {
  organizationId: Id<"organizations">;
  schoolId: Id<"schools">;
  quizId: Id<"quizzes">;
  quiz: {
    durationMinutes: number;
    totalMarks: number;
    maxAttempts: number;
    startsAt: number;
    endsAt: number;
  };
  attemptsUsed: number;
  attemptsRemaining: number;
  instructions: string | null;
}) {
  const startAttempt = useMutation(api.quizzes.studentStartAttempt);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();

  return (
    <div className="panel" style={{ marginBottom: "1.5rem" }}>
      <div className="panel-head">
        <div>
          <p className="page-eyebrow">Before you begin</p>
          <h2 className="panel-title">Attempt rules</h2>
        </div>
      </div>
      {error ? (
        <div className="notice notice--error" role="alert">
          {error}
        </div>
      ) : null}
      <ul className="checklist">
        <li className="checklist-item">
          <span className="checklist-mark" aria-hidden="true" />
          <span className="checklist-copy">
            <strong>{quiz.durationMinutes} minutes</strong> from the moment you
            start. The deadline is enforced by the server.
          </span>
        </li>
        <li className="checklist-item">
          <span className="checklist-mark" aria-hidden="true" />
          <span className="checklist-copy">
            <strong>{quiz.totalMarks} marks</strong> across all questions.
          </span>
        </li>
        <li className="checklist-item">
          <span className="checklist-mark" aria-hidden="true" />
          <span className="checklist-copy">
            <strong>
              {attemptsRemaining} of {quiz.maxAttempts}
            </strong>{" "}
            attempts remaining ({attemptsUsed} used).
          </span>
        </li>
        <li className="checklist-item">
          <span className="checklist-mark" aria-hidden="true" />
          <span className="checklist-copy">
            Answers are saved on the server as you go — refreshing or switching
            devices resumes the same attempt.
          </span>
        </li>
      </ul>
      {instructions ? (
        <div className="notice">
          <strong>Instructions:</strong> {instructions}
        </div>
      ) : null}
      <div className="form-actions">
        <button
          type="button"
          className="btn btn--primary"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            setError(undefined);
            try {
              await startAttempt({ organizationId, schoolId, quizId });
              toast.success("Attempt started. Good luck!");
            } catch (err) {
              setError(errorText(err, "Could not start the attempt."));
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? "Starting…" : "Start attempt"}
        </button>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Attempt runner                                                             */
/* -------------------------------------------------------------------------- */

function AttemptRunner({
  organizationId,
  schoolId,
  quizId,
  questions,
  attempt,
  instructions,
}: {
  organizationId: Id<"organizations">;
  schoolId: Id<"schools">;
  quizId: Id<"quizzes">;
  questions: Question[];
  attempt: {
    id: string;
    startedAt: number;
    expiresAt: number;
    answers: Answers;
  };
  instructions: string | null;
}) {
  const saveAnswer = useMutation(api.quizzes.studentSaveAnswer);
  const submitAttempt = useMutation(api.quizzes.studentSubmitAttempt);

  const [answers, setAnswers] = useState<Answers>(() => ({ ...attempt.answers }));
  const [index, setIndex] = useState(0);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">(
    "idle",
  );
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const timer = useRef<number | null>(null);

  const remaining = useCountdown(attempt.expiresAt, true);
  // Display-only expiry signal: the server still decides whether a late
  // submission is accepted (there is no background auto-submit job).
  const expired = remaining !== null && remaining <= 0;
  const question = questions[index];
  const answeredCount = questions.filter((entry) => answers[entry.id] !== undefined)
    .length;

  function persist(questionId: string, value: string | string[]) {
    setSaveState("saving");
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      void saveAnswer({
        organizationId,
        schoolId,
        quizId,
        attemptId: attempt.id as Id<"quizAttempts">,
        questionId,
        answer: value,
      })
        .then(() => setSaveState("saved"))
        .catch((err) => {
          setSaveState("error");
          setError(errorText(err, "Could not save your answer."));
        });
    }, 500);
  }

  function update(value: string | string[]) {
    if (!question) return;
    setAnswers((current) => ({ ...current, [question.id]: value }));
    persist(question.id, value);
  }

  async function submit() {
    setBusy(true);
    setError(undefined);
    try {
      const result = await submitAttempt({
        organizationId,
        schoolId,
        quizId,
        attemptId: attempt.id as Id<"quizAttempts">,
      });
      toast.success(
        result.gradingStatus === "complete"
          ? "Submitted — your answers are graded."
          : "Submitted — your teacher will grade the written answers.",
      );
    } catch (err) {
      setError(errorText(err, "Could not submit your attempt."));
    } finally {
      setBusy(false);
      setConfirming(false);
    }
  }

  if (questions.length === 0) {
    return (
      <div className="notice" role="status">
        Loading your questions…
      </div>
    );
  }

  return (
    <>
      <div
        className="panel"
        style={{
          marginBottom: "1rem",
          position: "sticky",
          top: 0,
          zIndex: 5,
        }}
      >
        <div className="panel-head" style={{ alignItems: "center" }}>
          <div>
            <p className="page-eyebrow">
              Attempt · question {index + 1} of {questions.length}
            </p>
            <h2 className="panel-title">
              <span
                aria-live="polite"
                style={{
                  fontVariantNumeric: "tabular-nums",
                  color: (remaining ?? 0) < 60000 ? "#FF6115" : undefined,
                }}
              >
                {remaining !== null ? formatRemaining(remaining) : "—"}
              </span>{" "}
              <span className="muted-small">remaining</span>
            </h2>
          </div>
          <div className="panel-sub" aria-live="polite">
            {saveState === "saving"
              ? "Saving…"
              : saveState === "saved"
                ? "All changes saved"
                : saveState === "error"
                  ? "Save failed — retry by changing the answer"
                  : `${answeredCount}/${questions.length} answered`}
          </div>
        </div>

        <div className="chip-row" role="navigation" aria-label="Questions">
          {questions.map((entry, position) => (
            <button
              key={entry.id}
              type="button"
              className={`chip ${position === index ? "chip--accent" : ""} ${
                answers[entry.id] !== undefined ? "" : "chip--muted"
              }`}
              onClick={() => setIndex(position)}
              aria-label={`Question ${position + 1}${
                answers[entry.id] !== undefined ? " (answered)" : " (unanswered)"
              }`}
            >
              {position + 1}
            </button>
          ))}
        </div>

        {instructions ? (
          <p className="muted-small" style={{ marginTop: "0.5rem" }}>
            {instructions}
          </p>
        ) : null}
      </div>

      {error ? (
        <div className="notice notice--error" role="alert">
          {error}
        </div>
      ) : null}

      {expired ? (
        <div className="notice notice--error" role="alert">
          <strong>Time is up.</strong> Editing is disabled. Press “Submit
          attempt” — the server decides whether your saved answers are accepted.
        </div>
      ) : null}

      <div className="panel" style={{ marginBottom: "1rem" }}>
        <div className="panel-head">
          <div>
            <h2 className="panel-title">{question.text}</h2>
          </div>
          <p className="panel-sub">{question.marks} mark{question.marks === 1 ? "" : "s"}</p>
        </div>

        {question.type === "single" || question.type === "true_false" ? (
          <div className="check-list">
            {question.options.map((option) => (
              <label key={option.id} className="check-item">
                <input
                  type="radio"
                  name={question.id}
                  checked={answers[question.id] === option.id}
                  disabled={expired}
                  onChange={() => update(option.id)}
                />
                <span>{option.text}</span>
              </label>
            ))}
          </div>
        ) : question.type === "multiple" ? (
          <div className="check-list">
            <p className="muted-small">
              Select every correct option — scored all-or-nothing.
            </p>
            {question.options.map((option) => {
              const selected = (answers[question.id] as string[] | undefined) ?? [];
              return (
                <label key={option.id} className="check-item">
                  <input
                    type="checkbox"
                    checked={selected.includes(option.id)}
                    disabled={expired}
                    onChange={(event) => {
                      const next = event.target.checked
                        ? [...selected, option.id]
                        : selected.filter((id) => id !== option.id);
                      update(next);
                    }}
                  />
                  <span>{option.text}</span>
                </label>
              );
            })}
          </div>
        ) : (
          <label className="field">
            <span>
              {question.type === "fill_blank"
                ? "Type the answer"
                : "Write your answer"}
            </span>
            {question.type === "short_answer" ? (
              <textarea
                className="setting-input"
                rows={5}
                value={(answers[question.id] as string | undefined) ?? ""}
                disabled={expired}
                onChange={(event) => update(event.target.value)}
                placeholder="Your answer…"
              />
            ) : (
              <input
                className="setting-input"
                value={(answers[question.id] as string | undefined) ?? ""}
                disabled={expired}
                onChange={(event) => update(event.target.value)}
                placeholder="Your answer…"
              />
            )}
          </label>
        )}
      </div>

      <div className="form-actions">
        <button
          type="button"
          className="btn btn--sm"
          onClick={() => setIndex((value) => Math.max(0, value - 1))}
          disabled={index === 0}
        >
          Previous
        </button>
        <button
          type="button"
          className="btn btn--sm"
          onClick={() => setIndex((value) => Math.min(questions.length - 1, value + 1))}
          disabled={index === questions.length - 1}
        >
          Next
        </button>
        {!confirming ? (
          <button
            type="button"
            className="btn btn--primary btn--sm"
            onClick={() => setConfirming(true)}
          >
            Submit attempt
          </button>
        ) : (
          <span className="confirm-inline">
            <span className="confirm-copy">
              Submit now? {questions.length - answeredCount} question
              {questions.length - answeredCount === 1 ? " is" : "s are"} still
              unanswered. You cannot change answers after submitting.
            </span>
            <button
              type="button"
              className="btn btn--primary btn--sm"
              disabled={busy}
              onClick={() => void submit()}
            >
              {busy ? "Submitting…" : "Yes, submit"}
            </button>
            <button
              type="button"
              className="btn btn--text btn--sm"
              disabled={busy}
              onClick={() => setConfirming(false)}
            >
              Keep working
            </button>
          </span>
        )}
      </div>
    </>
  );
}

/* -------------------------------------------------------------------------- */
/* Released result                                                            */
/* -------------------------------------------------------------------------- */

function ResultView({
  result,
  quiz,
  timezone,
}: {
  result: {
    totalAwarded: number | null;
    totalMarks: number;
    percentageBps: number | null;
    correctCount: number;
    wrongCount: number;
    pendingManualCount: number;
    feedback: string | null;
    submittedAt: number | null;
    review: {
      questionId: string;
      order: number;
      type: string;
      text: string;
      options: { id: string; text: string }[];
      answer: string | string[] | null;
      awarded: number | null;
      marks: number;
      feedback: string | null;
      correctAnswer: string[] | null;
      explanation: string | null;
    }[];
  };
  timezone: string;
  quiz: { title: string; reviewAllowed: boolean };
}) {
  return (
    <>
      <div className="kpi-grid" style={{ marginBottom: "1.5rem" }}>
        <div className="kpi-card">
          <p className="kpi-title">Score</p>
          <p className="kpi-value">
            {result.totalAwarded !== null ? result.totalAwarded : "—"}
            <span className="muted-small"> / {result.totalMarks}</span>
          </p>
          <p className="kpi-sub">
            {result.percentageBps !== null
              ? formatPercent(result.percentageBps)
              : "grading in progress"}
          </p>
        </div>
        <div className="kpi-card">
          <p className="kpi-title">Correct</p>
          <p className="kpi-value">{result.correctCount}</p>
          <p className="kpi-sub">{result.wrongCount} incorrect</p>
        </div>
        <div className="kpi-card">
          <p className="kpi-title">Awaiting grading</p>
          <p className="kpi-value">{result.pendingManualCount}</p>
          <p className="kpi-sub">written answers pending</p>
        </div>
        <div className="kpi-card">
          <p className="kpi-title">Submitted</p>
          <p className="kpi-value" style={{ fontSize: "1rem" }}>
            {result.submittedAt ? formatQuizWhen(result.submittedAt, timezone) : "—"}
          </p>
          <p className="kpi-sub">{quiz.title}</p>
        </div>
      </div>

      {result.feedback ? (
        <div className="notice">
          <strong>Teacher feedback:</strong> {result.feedback}
        </div>
      ) : null}

      {result.review.length > 0 ? (
        <div className="panel">
          <div className="panel-head">
            <div>
              <p className="page-eyebrow">Review</p>
              <h2 className="panel-title">Your answers</h2>
            </div>
            {!quiz.reviewAllowed ? (
              <p className="panel-sub">
                Answer review is disabled for this quiz; only your score is
                shown.
              </p>
            ) : null}
          </div>
          <ol className="stack" style={{ paddingLeft: "1.25rem" }}>
            {result.review.map((item, index) => {
              const answerText = Array.isArray(item.answer)
                ? item.options
                    .filter((option) => item.answer!.includes(option.id))
                    .map((option) => option.text)
                    .join(", ")
                : item.answer === null
                  ? "— not answered —"
                  : item.options.find((option) => option.id === item.answer)?.text ??
                    String(item.answer);
              return (
                <li key={item.questionId} style={{ marginBottom: "0.75rem" }}>
                  <div>
                    <strong>
                      {index + 1}. {item.text}
                    </strong>{" "}
                    <span className="chip chip--muted">
                      {item.awarded !== null
                        ? `${item.awarded}/${item.marks}`
                        : `pending / ${item.marks}`}
                    </span>
                  </div>
                  <div className="muted-small">
                    Your answer: {answerText}
                    {item.correctAnswer && item.correctAnswer.length > 0 ? (
                      <>
                        {" "}
                        · Correct:{" "}
                        {item.options.length > 0
                          ? item.options
                              .filter((option) =>
                                item.correctAnswer!.includes(option.id),
                              )
                              .map((option) => option.text)
                              .join(", ") || item.correctAnswer.join(", ")
                          : item.correctAnswer.join(", ")}
                      </>
                    ) : null}
                    {item.feedback ? <> · {item.feedback}</> : null}
                    {item.explanation ? <> · {item.explanation}</> : null}
                  </div>
                </li>
              );
            })}
          </ol>
        </div>
      ) : null}
    </>
  );
}
