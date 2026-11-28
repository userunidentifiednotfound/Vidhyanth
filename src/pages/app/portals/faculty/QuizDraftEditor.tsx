import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { fieldErrorsOf } from "@/lib/errors";
import { useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useState } from "react";
import { toast } from "sonner";
import { FieldError, errorText } from "../../school/shared";
import {
  BankImport,
  QuestionEditor,
  draftFromRow,
  toDateInput,
  toTimeInput,
  toPayload,
  type DraftQuestion,
} from "./QuizQuestionEditor";

type DetailData = FunctionReturnType<typeof api.quizzes.facultyQuizDetail>;

/**
 * Draft lifecycle for a quiz: author questions, tune the schedule and rules,
 * then save and publish. The server re-validates every field, question and the
 * total mark sum before a quiz can be published.
 */
export default function QuizDraftEditor({
  organizationId,
  schoolId,
  quizId,
  detail,
  timezone,
}: {
  organizationId: Id<"organizations">;
  schoolId: Id<"schools">;
  quizId: Id<"quizzes">;
  detail: DetailData;
  timezone: string;
}) {
  const quiz = detail.quiz;
  const updateQuiz = useMutation(api.quizzes.updateQuiz);
  const setQuizQuestions = useMutation(api.quizzes.setQuizQuestions);
  const publishQuiz = useMutation(api.quizzes.publishQuiz);

  const [questions, setQuestions] = useState<DraftQuestion[]>(() =>
    detail.questions.map(draftFromRow),
  );
  const [settings, setSettings] = useState({
    title: quiz.title,
    description: quiz.description ?? "",
    instructions: quiz.instructions ?? "",
    startDate: toDateInput(quiz.startsAt, timezone),
    startTime: toTimeInput(quiz.startsAt, timezone),
    endDate: toDateInput(quiz.endsAt, timezone),
    endTime: toTimeInput(quiz.endsAt, timezone),
    durationMinutes: String(quiz.durationMinutes),
    maxAttempts: String(quiz.maxAttempts),
    graceMinutes: String(quiz.graceMinutes),
    releaseMode: quiz.releaseMode,
    reviewAllowed: quiz.reviewAllowed,
    shuffleQuestions: quiz.shuffleQuestions,
    shuffleOptions: quiz.shuffleOptions,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const totalMarks = questions.reduce((sum, question) => sum + question.marks, 0);

  async function saveQuestions(): Promise<boolean> {
    setFieldErrors({});
    try {
      await setQuizQuestions({
        organizationId,
        schoolId,
        quizId,
        questions: questions.map((question) => toPayload(question)),
      });
      toast.success("Questions saved.");
      return true;
    } catch (err) {
      setFieldErrors(fieldErrorsOf(err));
      setError(errorText(err, "Could not save the questions."));
      return false;
    }
  }

  async function saveSettings(): Promise<boolean> {
    setFieldErrors({});
    try {
      await updateQuiz({
        organizationId,
        schoolId,
        quizId,
        title: settings.title,
        description: settings.description || undefined,
        instructions: settings.instructions || undefined,
        startDate: settings.startDate,
        startTime: settings.startTime,
        endDate: settings.endDate,
        endTime: settings.endTime,
        durationMinutes: Number(settings.durationMinutes),
        maxAttempts: Number(settings.maxAttempts),
        graceMinutes: Number(settings.graceMinutes),
        releaseMode: settings.releaseMode,
        reviewAllowed: settings.reviewAllowed,
        shuffleQuestions: settings.shuffleQuestions,
        shuffleOptions: settings.shuffleOptions,
      });
      toast.success("Quiz settings saved.");
      return true;
    } catch (err) {
      setFieldErrors(fieldErrorsOf(err));
      setError(errorText(err, "Could not save the settings."));
      return false;
    }
  }

  async function publish() {
    setBusy(true);
    setError(undefined);
    const questionsSaved = await saveQuestions();
    if (!questionsSaved) {
      setBusy(false);
      return;
    }
    const settingsSaved = await saveSettings();
    if (!settingsSaved) {
      setBusy(false);
      return;
    }
    try {
      const result = await publishQuiz({ organizationId, schoolId, quizId });
      toast.success(`Quiz published · ${result.totalMarks} marks`);
    } catch (err) {
      setError(errorText(err, "Could not publish this quiz."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {error ? (
        <div className="notice notice--error" role="alert">
          {error}
        </div>
      ) : null}

      <div className="panel" style={{ marginBottom: "1.5rem" }}>
        <div className="panel-head">
          <div>
            <p className="page-eyebrow">Step 1</p>
            <h2 className="panel-title">Questions ({questions.length})</h2>
          </div>
          <p className="panel-sub">Total: {totalMarks} marks</p>
        </div>
        <QuestionEditor questions={questions} onChange={setQuestions} />
        <BankImport
          organizationId={organizationId}
          schoolId={schoolId}
          subjectId={quiz.subjectId}
          onPick={(question) => setQuestions((current) => [...current, question])}
        />
        <div className="form-actions">
          <button
            type="button"
            className="btn btn--sm"
            disabled={busy}
            onClick={() => void saveQuestions()}
          >
            {busy ? "Saving…" : "Save questions"}
          </button>
        </div>
      </div>

      <div className="panel" style={{ marginBottom: "1.5rem" }}>
        <div className="panel-head">
          <div>
            <p className="page-eyebrow">Step 2</p>
            <h2 className="panel-title">Schedule & rules</h2>
          </div>
          <p className="panel-sub">
            Times are school-local ({timezone}).
          </p>
        </div>

        <div className="form-grid">
          <label className="field">
            <span>Opens</span>
            <input
              className="setting-input"
              type="date"
              value={settings.startDate}
              onChange={(event) =>
                setSettings({ ...settings, startDate: event.target.value })
              }
            />
            <input
              className="setting-input"
              type="time"
              value={settings.startTime}
              onChange={(event) =>
                setSettings({ ...settings, startTime: event.target.value })
              }
            />
            <FieldError message={fieldErrors.startDate} />
          </label>
          <label className="field">
            <span>Closes</span>
            <input
              className="setting-input"
              type="date"
              value={settings.endDate}
              onChange={(event) =>
                setSettings({ ...settings, endDate: event.target.value })
              }
            />
            <input
              className="setting-input"
              type="time"
              value={settings.endTime}
              onChange={(event) =>
                setSettings({ ...settings, endTime: event.target.value })
              }
            />
            <FieldError message={fieldErrors.endDate} />
          </label>
          <label className="field">
            <span>Duration (min)</span>
            <input
              className="setting-input"
              type="number"
              min={1}
              max={480}
              value={settings.durationMinutes}
              onChange={(event) =>
                setSettings({ ...settings, durationMinutes: event.target.value })
              }
            />
          </label>
          <label className="field">
            <span>Allowed attempts</span>
            <input
              className="setting-input"
              type="number"
              min={1}
              max={5}
              value={settings.maxAttempts}
              onChange={(event) =>
                setSettings({ ...settings, maxAttempts: event.target.value })
              }
            />
          </label>
          <label className="field">
            <span>Grace (min)</span>
            <input
              className="setting-input"
              type="number"
              min={0}
              max={30}
              value={settings.graceMinutes}
              onChange={(event) =>
                setSettings({ ...settings, graceMinutes: event.target.value })
              }
            />
          </label>
          <label className="field">
            <span>Results release</span>
            <select
              className="select-input"
              value={settings.releaseMode}
              onChange={(event) =>
                setSettings({
                  ...settings,
                  releaseMode: event.target.value as "immediate" | "after_review",
                })
              }
            >
              <option value="after_review">After teacher review</option>
              <option value="immediate">Automatically when grading completes</option>
            </select>
          </label>
        </div>

        <div className="check-list">
          <label className="check-item">
            <input
              type="checkbox"
              checked={settings.shuffleQuestions}
              onChange={(event) =>
                setSettings({ ...settings, shuffleQuestions: event.target.checked })
              }
            />
            <span>Shuffle question order per attempt</span>
          </label>
          <label className="check-item">
            <input
              type="checkbox"
              checked={settings.shuffleOptions}
              onChange={(event) =>
                setSettings({ ...settings, shuffleOptions: event.target.checked })
              }
            />
            <span>Shuffle options within questions</span>
          </label>
          <label className="check-item">
            <input
              type="checkbox"
              checked={settings.reviewAllowed}
              onChange={(event) =>
                setSettings({ ...settings, reviewAllowed: event.target.checked })
              }
            />
            <span>Allow answer review after results are released</span>
          </label>
        </div>

        <label className="field" style={{ marginTop: "0.75rem" }}>
          <span>Title</span>
          <input
            className="setting-input"
            value={settings.title}
            onChange={(event) => setSettings({ ...settings, title: event.target.value })}
          />
          <FieldError message={fieldErrors.title} />
        </label>
        <label className="field">
          <span>Description</span>
          <textarea
            className="setting-input"
            rows={2}
            value={settings.description}
            onChange={(event) =>
              setSettings({ ...settings, description: event.target.value })
            }
          />
        </label>
        <label className="field">
          <span>Instructions</span>
          <textarea
            className="setting-input"
            rows={2}
            value={settings.instructions}
            onChange={(event) =>
              setSettings({ ...settings, instructions: event.target.value })
            }
          />
        </label>

        <div className="form-actions">
          <button
            type="button"
            className="btn btn--sm"
            disabled={busy}
            onClick={() => void saveSettings()}
          >
            Save settings
          </button>
          <button
            type="button"
            className="btn btn--primary btn--sm"
            disabled={busy || questions.length === 0}
            onClick={() => void publish()}
          >
            Save & publish
          </button>
        </div>
        {questions.length === 0 ? (
          <p className="muted-small">Add at least one question before publishing.</p>
        ) : null}
      </div>
    </>
  );
}
