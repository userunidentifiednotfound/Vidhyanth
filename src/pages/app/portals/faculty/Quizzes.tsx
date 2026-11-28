import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { fieldErrorsOf } from "@/lib/errors";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useState } from "react";
import { useNavigate } from "react-router";
import { toast } from "sonner";
import {
  PageLoading,
  PermissionNotice,
  errorText,
  FieldError,
  useSchoolContext,
} from "../../school/shared";
import { PortalEmpty, PortalHead } from "../shared";
import {
  QUIZ_CATEGORIES,
  formatQuizWhen,
  quizStatusClass,
} from "../quizShared";

type OptionsData = FunctionReturnType<typeof api.quizzes.quizOptions>;

const CATEGORY_OPTIONS = Object.entries(QUIZ_CATEGORIES).map(([value, label]) => ({
  value,
  label,
}));

export default function FacultyQuizzes() {
  const { organizationId, schoolId, href, can } = useSchoolContext();
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);

  const options = useQuery(
    api.quizzes.quizOptions,
    organizationId && schoolId ? { organizationId, schoolId } : "skip",
  );
  const data = useQuery(
    api.quizzes.facultyQuizList,
    organizationId && schoolId ? { organizationId, schoolId } : "skip",
  );

  if (!can("quiz.read")) {
    return (
      <>
        <PortalHead
          eyebrow="Faculty workspace"
          title="Quizzes & weekly tests"
        />
        <PermissionNotice action="view quizzes" />
      </>
    );
  }
  if (data === undefined || options === undefined) {
    return <PageLoading label="Loading quizzes…" />;
  }

  const totals = data.items.reduce(
    (acc, item) => ({
      submitted: acc.submitted + item.counts.submitted,
      eligible: acc.eligible + item.counts.eligible,
      pendingGrading: acc.pendingGrading + item.counts.pendingGrading,
      open: acc.open + (item.windowState === "open" && item.status === "published" ? 1 : 0),
    }),
    { submitted: 0, eligible: 0, pendingGrading: 0, open: 0 },
  );

  return (
    <>
      <PortalHead
        eyebrow="Faculty workspace"
        title="Quizzes & weekly tests"
        lead="Short assessments you author for your classes and subjects. Publication, deadlines, attempt limits and grading are all enforced on the server; formal examinations stay in the examinations area."
      />

      <div className="kpi-grid" style={{ marginBottom: "1.5rem" }}>
        <div className="kpi-card">
          <p className="kpi-title">Quizzes</p>
          <p className="kpi-value">{data.items.length}</p>
          <p className="kpi-sub">in your scope</p>
        </div>
        <div className="kpi-card">
          <p className="kpi-title">Open now</p>
          <p className="kpi-value">{totals.open}</p>
          <p className="kpi-sub">accepting attempts</p>
        </div>
        <div className="kpi-card">
          <p className="kpi-title">Submissions</p>
          <p className="kpi-value">{totals.submitted}</p>
          <p className="kpi-sub">of {totals.eligible} eligible students</p>
        </div>
        <div className="kpi-card">
          <p className="kpi-title">Awaiting grading</p>
          <p className="kpi-value">{totals.pendingGrading}</p>
          <p className="kpi-sub">manual answers pending</p>
        </div>
      </div>

      {data.canManage ? (
        <div className="page-head-actions" style={{ marginBottom: "1rem" }}>
          <button
            type="button"
            className={`btn ${creating ? "" : "btn--primary"} btn--sm`}
            onClick={() => setCreating((value) => !value)}
            aria-expanded={creating}
          >
            {creating ? "Close form" : "New quiz"}
          </button>
        </div>
      ) : null}

      {creating && data.canManage ? (
        <CreateQuizForm
          organizationId={organizationId!}
          schoolId={schoolId!}
          options={options}
          onDone={(quizId) => {
            setCreating(false);
            if (quizId) navigate(href(`/app/faculty/quizzes/${quizId}`));
          }}
        />
      ) : null}

      {!data.hasScope ? (
        <PortalEmpty
          title="No teaching assignments yet"
          body="Quizzes appear here once your school records class-teaching or subject assignments for you."
        />
      ) : data.items.length === 0 ? (
        <PortalEmpty
          title="No quizzes yet"
          body={
            data.canManage
              ? "Create your first weekly test or practice quiz to get started."
              : "Quizzes for your classes will appear here."
          }
        />
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th scope="col">Quiz</th>
                <th scope="col">Class</th>
                <th scope="col">Subject</th>
                <th scope="col">Window</th>
                <th scope="col">Status</th>
                <th scope="col">Submissions</th>
                <th scope="col">Grading</th>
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
                      {quiz.totalMarks} marks
                    </div>
                  </td>
                  <td>
                    {quiz.className} · {quiz.sectionName}
                  </td>
                  <td>{quiz.subjectName}</td>
                  <td>
                    <div>{formatQuizWhen(quiz.startsAt, options.timezone ?? "UTC")}</div>
                    <div className="muted-small">
                      to {formatQuizWhen(quiz.endsAt, options.timezone ?? "UTC")}
                    </div>
                  </td>
                  <td>
                    <span className={quizStatusClass(quiz.status)}>
                      {quiz.status === "published"
                        ? quiz.windowState === "open"
                          ? "Open now"
                          : quiz.windowState === "upcoming"
                            ? "Scheduled"
                            : "Ended"
                        : quiz.status}
                    </span>
                  </td>
                  <td>
                    {quiz.counts.submitted} / {quiz.counts.eligible}
                    <div className="muted-small">{quiz.counts.started} started</div>
                  </td>
                  <td>
                    {quiz.counts.pendingGrading > 0 ? (
                      <span className="status-pill awaiting">
                        {quiz.counts.pendingGrading} pending
                      </span>
                    ) : (
                      <span className="muted-small">—</span>
                    )}
                  </td>
                  <td>
                    <a className="table-action" href={href(`/app/faculty/quizzes/${quiz.id}`)}>
                      Open
                    </a>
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

/* -------------------------------------------------------------------------- */
/* Create form                                                                */
/* -------------------------------------------------------------------------- */

function defaultDate(offsetDays = 0): string {
  const now = new Date();
  now.setUTCDate(now.getUTCDate() + offsetDays);
  return now.toISOString().slice(0, 10);
}

function CreateQuizForm({
  organizationId,
  schoolId,
  options,
  onDone,
}: {
  organizationId: Id<"organizations">;
  schoolId: Id<"schools">;
  options: OptionsData;
  onDone: (quizId: string | null) => void;
}) {
  const createQuiz = useMutation(api.quizzes.createQuiz);

  const [classId, setClassId] = useState("");
  const [sectionId, setSectionId] = useState("");
  const [subjectId, setSubjectId] = useState("");
  const [termId, setTermId] = useState("");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [instructions, setInstructions] = useState("");
  const [category, setCategory] = useState("weekly_test");
  const [startDate, setStartDate] = useState(defaultDate());
  const [startTime, setStartTime] = useState("09:00");
  const [endDate, setEndDate] = useState(defaultDate());
  const [endTime, setEndTime] = useState("09:45");
  const [durationMinutes, setDurationMinutes] = useState("30");
  const [maxAttempts, setMaxAttempts] = useState("1");
  const [graceMinutes, setGraceMinutes] = useState("0");
  const [shuffleQuestions, setShuffleQuestions] = useState(false);
  const [shuffleOptions, setShuffleOptions] = useState(false);
  const [reviewAllowed, setReviewAllowed] = useState(true);
  const [releaseMode, setReleaseMode] = useState<"immediate" | "after_review">(
    "after_review",
  );

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  if (!options.ready) {
    return (
      <div className="notice" role="status">
        <strong>No active academic year.</strong> Your school must configure an
        academic year and classes before quizzes can be created.
      </div>
    );
  }

  const selectedClass = options.classes.find((entry) => entry.id === classId) ?? null;
  const allowedSubjectIds = new Set(
    (selectedClass?.subjectIds ?? []).map((id) => id as string),
  );
  const visibleSubjects = options.subjects.filter((subject) =>
    allowedSubjectIds.has(subject.id as string),
  );

  async function submit() {
    setBusy(true);
    setError(undefined);
    setFieldErrors({});
    try {
      const result = await createQuiz({
        organizationId,
        schoolId,
        academicYearId: options.yearId as Id<"academicYears">,
        ...(termId ? { termId: termId as Id<"terms"> } : {}),
        classId: classId as Id<"classes">,
        sectionId: sectionId as Id<"sections">,
        subjectId: subjectId as Id<"subjects">,
        title,
        description: description || undefined,
        instructions: instructions || undefined,
        category: category as "weekly_test" | "practice" | "chapter_test" | "class_test",
        startDate,
        startTime,
        endDate,
        endTime,
        durationMinutes: Number(durationMinutes),
        maxAttempts: Number(maxAttempts),
        graceMinutes: Number(graceMinutes),
        shuffleQuestions,
        shuffleOptions,
        reviewAllowed,
        releaseMode,
      });
      toast.success("Quiz created as a draft.");
      onDone(result.quizId);
    } catch (err) {
      setFieldErrors(fieldErrorsOf(err));
      setError(errorText(err, "Could not create the quiz."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="panel"
      style={{ marginBottom: "1.5rem" }}
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <div className="panel-head">
        <div>
          <p className="page-eyebrow">New quiz</p>
          <h2 className="panel-title">Quiz details</h2>
        </div>
      </div>

      {error ? (
        <div className="notice notice--error" role="alert">
          {error}
        </div>
      ) : null}

      <div className="form-grid">
        <label className="field">
          <span>Title</span>
          <input
            className="setting-input"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder="Week 4 — Algebra practice"
            maxLength={200}
          />
          <FieldError message={fieldErrors.title} />
        </label>

        <label className="field">
          <span>Category</span>
          <select
            className="select-input"
            value={category}
            onChange={(event) => setCategory(event.target.value)}
          >
            {CATEGORY_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>

        <label className="field">
          <span>Class</span>
          <select
            className="select-input"
            value={classId}
            onChange={(event) => {
              setClassId(event.target.value);
              setSectionId("");
              setSubjectId("");
            }}
          >
            <option value="">Choose a class…</option>
            {(options.classes ?? []).map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.name}
              </option>
            ))}
          </select>
          <FieldError message={fieldErrors.classId} />
        </label>

        <label className="field">
          <span>Section</span>
          <select
            className="select-input"
            value={sectionId}
            onChange={(event) => setSectionId(event.target.value)}
            disabled={!selectedClass}
          >
            <option value="">Choose a section…</option>
            {(selectedClass?.sections ?? []).map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.name}
              </option>
            ))}
          </select>
          <FieldError message={fieldErrors.sectionId} />
        </label>

        <label className="field">
          <span>Subject</span>
          <select
            className="select-input"
            value={subjectId}
            onChange={(event) => setSubjectId(event.target.value)}
            disabled={!selectedClass}
          >
            <option value="">Choose a subject…</option>
            {visibleSubjects.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.name}
              </option>
            ))}
          </select>
          <FieldError message={fieldErrors.subjectId} />
        </label>

        <label className="field">
          <span>Term (optional)</span>
          <select
            className="select-input"
            value={termId}
            onChange={(event) => setTermId(event.target.value)}
          >
            <option value="">Whole year</option>
            {(options.terms ?? []).map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.name}
              </option>
            ))}
          </select>
        </label>

        <label className="field">
          <span>Opens (date, school time)</span>
          <input
            className="setting-input"
            type="date"
            value={startDate}
            onChange={(event) => setStartDate(event.target.value)}
          />
          <input
            className="setting-input"
            type="time"
            value={startTime}
            onChange={(event) => setStartTime(event.target.value)}
          />
          <FieldError message={fieldErrors.startDate} />
        </label>

        <label className="field">
          <span>Closes (date, school time)</span>
          <input
            className="setting-input"
            type="date"
            value={endDate}
            onChange={(event) => setEndDate(event.target.value)}
          />
          <input
            className="setting-input"
            type="time"
            value={endTime}
            onChange={(event) => setEndTime(event.target.value)}
          />
          <FieldError message={fieldErrors.endDate} />
        </label>

        <label className="field">
          <span>Duration (minutes)</span>
          <input
            className="setting-input"
            type="number"
            min={1}
            max={480}
            value={durationMinutes}
            onChange={(event) => setDurationMinutes(event.target.value)}
          />
          <FieldError message={fieldErrors.durationMinutes} />
        </label>

        <label className="field">
          <span>Allowed attempts</span>
          <input
            className="setting-input"
            type="number"
            min={1}
            max={5}
            value={maxAttempts}
            onChange={(event) => setMaxAttempts(event.target.value)}
          />
          <FieldError message={fieldErrors.maxAttempts} />
        </label>

        <label className="field">
          <span>Grace period (minutes)</span>
          <input
            className="setting-input"
            type="number"
            min={0}
            max={30}
            value={graceMinutes}
            onChange={(event) => setGraceMinutes(event.target.value)}
          />
          <span className="field-hint">
            Extra time past the closing time before the server rejects a submission.
          </span>
          <FieldError message={fieldErrors.graceMinutes} />
        </label>

        <label className="field">
          <span>Results release</span>
          <select
            className="select-input"
            value={releaseMode}
            onChange={(event) =>
              setReleaseMode(event.target.value as "immediate" | "after_review")
            }
          >
            <option value="after_review">After teacher review</option>
            <option value="immediate">Automatically when grading completes</option>
          </select>
        </label>
      </div>

      <div className="check-list" style={{ marginTop: "0.75rem" }}>
        <label className="check-item">
          <input
            type="checkbox"
            checked={shuffleQuestions}
            onChange={(event) => setShuffleQuestions(event.target.checked)}
          />
          <span>Shuffle question order per attempt</span>
        </label>
        <label className="check-item">
          <input
            type="checkbox"
            checked={shuffleOptions}
            onChange={(event) => setShuffleOptions(event.target.checked)}
          />
          <span>Shuffle options within questions</span>
        </label>
        <label className="check-item">
          <input
            type="checkbox"
            checked={reviewAllowed}
            onChange={(event) => setReviewAllowed(event.target.checked)}
          />
          <span>Allow students to review answers after results are released</span>
        </label>
      </div>

      <label className="field" style={{ marginTop: "0.75rem" }}>
        <span>Description (optional)</span>
        <textarea
          className="setting-input"
          rows={2}
          value={description}
          onChange={(event) => setDescription(event.target.value)}
          maxLength={2000}
        />
      </label>
      <label className="field">
        <span>Instructions for students (optional)</span>
        <textarea
          className="setting-input"
          rows={2}
          value={instructions}
          onChange={(event) => setInstructions(event.target.value)}
          maxLength={4000}
        />
      </label>

      <div className="form-actions">
        <button type="submit" className="btn btn--primary btn--sm" disabled={busy}>
          {busy ? "Creating…" : "Create draft quiz"}
        </button>
        <button
          type="button"
          className="btn btn--text btn--sm"
          onClick={() => onDone(null)}
          disabled={busy}
        >
          Cancel
        </button>
      </div>
    </form>
  );
}
