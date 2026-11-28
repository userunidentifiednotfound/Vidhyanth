import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { fieldErrorsOf } from "@/lib/errors";
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { toast } from "sonner";
import {
  FieldError,
  PageLoading,
  PermissionNotice,
  errorText,
  useSchoolContext,
} from "../../school/shared";
import { PortalEmpty, PortalHead } from "../shared";
import { QUIZ_QUESTION_TYPES } from "../quizShared";
import {
  QuestionEditor,
  draftFromRow,
  emptyDraft,
  toPayload,
  type DraftQuestion,
} from "./QuizQuestionEditor";

export default function FacultyQuizBank() {
  const { organizationId, schoolId, can } = useSchoolContext();
  const [search, setSearch] = useState("");
  const [subjectFilter, setSubjectFilter] = useState("");
  const [includeArchived, setIncludeArchived] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);

  const options = useQuery(
    api.quizzes.quizOptions,
    organizationId && schoolId ? { organizationId, schoolId } : "skip",
  );
  const data = useQuery(
    api.quizzes.bankList,
    organizationId && schoolId
      ? {
          organizationId,
          schoolId,
          search: search.trim() || undefined,
          ...(subjectFilter ? { subjectId: subjectFilter as Id<"subjects"> } : {}),
          includeArchived,
          limit: 100,
        }
      : "skip",
  );

  if (!can("quiz.read")) {
    return (
      <>
        <PortalHead eyebrow="Faculty workspace" title="Question bank" />
        <PermissionNotice action="use the question bank" />
      </>
    );
  }
  if (data === undefined || options === undefined) {
    return <PageLoading label="Loading question bank…" />;
  }

  return (
    <>
      <PortalHead
        eyebrow="Faculty workspace"
        title="Question bank"
        lead="Reusable questions scoped to your school. Questions used in a quiz are copied into an immutable snapshot, so editing a bank question later never changes a published quiz or its historical grading."
      />

      <div className="table-tools table-tools--wrap" style={{ marginBottom: "1rem" }}>
        <input
          className="table-search"
          placeholder="Search question text or topic…"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <select
          className="select-input"
          value={subjectFilter}
          onChange={(event) => setSubjectFilter(event.target.value)}
        >
          <option value="">All subjects</option>
          {options.subjects.map((subject) => (
            <option key={subject.id} value={subject.id}>
              {subject.name}
            </option>
          ))}
        </select>
        <label className="check-inline">
          <input
            type="checkbox"
            checked={includeArchived}
            onChange={(event) => setIncludeArchived(event.target.checked)}
          />
          <span className="muted-small">Include archived</span>
        </label>
        {data.canManage ? (
          <button
            type="button"
            className="btn btn--primary btn--sm"
            onClick={() => setEditing(editing === "new" ? null : "new")}
          >
            {editing === "new" ? "Close form" : "Add question"}
          </button>
        ) : null}
      </div>

      {editing !== null && data.canManage ? (
        <BankQuestionForm
          organizationId={organizationId!}
          schoolId={schoolId!}
          subjects={options.subjects}
          subjectId={subjectFilter}
          initial={
            editing === "new"
              ? null
              : data.items.find((item) => item.id === editing) ?? null
          }
          onDone={() => setEditing(null)}
        />
      ) : null}

      {data.items.length === 0 ? (
        <PortalEmpty
          title="No questions yet"
          body={
            data.canManage
              ? "Add reusable questions to build your bank over time."
              : "No saved questions for these filters."
          }
        />
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th scope="col">Question</th>
                <th scope="col">Subject</th>
                <th scope="col">Type</th>
                <th scope="col">Marks</th>
                <th scope="col">Status</th>
                <th scope="col" aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {data.items.map((item) => (
                <tr key={item.id}>
                  <td>
                    {item.text}
                    {item.topic ? <div className="muted-small">{item.topic}</div> : null}
                  </td>
                  <td>{item.subjectName}</td>
                  <td>
                    {QUIZ_QUESTION_TYPES.find((entry) => entry.value === item.type)
                      ?.label ?? item.type}
                  </td>
                  <td>{item.marks}</td>
                  <td>
                    <span
                      className={`status-pill ${item.status === "active" ? "active" : "archived"}`}
                    >
                      {item.status}
                    </span>
                  </td>
                  <td>
                    {data.canManage ? (
                      <span className="row-actions">
                        <button
                          type="button"
                          className="table-action"
                          onClick={() => setEditing(item.id)}
                        >
                          Edit
                        </button>
                        <BankArchiveButton
                          organizationId={organizationId!}
                          schoolId={schoolId!}
                          bankQuestionId={item.id}
                          archived={item.status === "archived"}
                        />
                      </span>
                    ) : (
                      <span className="muted-small">Read-only</span>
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

function BankArchiveButton({
  organizationId,
  schoolId,
  bankQuestionId,
  archived,
}: {
  organizationId: Id<"organizations">;
  schoolId: Id<"schools">;
  bankQuestionId: string;
  archived: boolean;
}) {
  const bankArchive = useMutation(api.quizzes.bankArchive);
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      className="table-action"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        try {
          await bankArchive({
            organizationId,
            schoolId,
            bankQuestionId: bankQuestionId as Id<"quizBankQuestions">,
            restore: archived || undefined,
          });
          toast.success(archived ? "Question restored." : "Question archived.");
        } catch (err) {
          toast.error(errorText(err, "Could not update the question."));
        } finally {
          setBusy(false);
        }
      }}
    >
      {archived ? "Restore" : "Archive"}
    </button>
  );
}

function BankQuestionForm({
  organizationId,
  schoolId,
  subjects,
  subjectId,
  initial,
  onDone,
}: {
  organizationId: Id<"organizations">;
  schoolId: Id<"schools">;
  subjects: { id: string; name: string }[];
  subjectId: string;
  initial: {
    id: string;
    subjectId: string;
    topic: string | null;
    type: DraftQuestion["type"];
    text: string;
    marks: number;
    options: { id: string; text: string }[];
    correctOptionIds: string[];
    acceptedAnswers: string[];
  } | null;
  onDone: () => void;
}) {
  const bankCreate = useMutation(api.quizzes.bankCreate);
  const bankUpdate = useMutation(api.quizzes.bankUpdate);

  const [selectedSubject, setSelectedSubject] = useState(
    initial?.subjectId ?? subjectId ?? "",
  );
  const [topic, setTopic] = useState(initial?.topic ?? "");
  const [draft, setDraft] = useState<DraftQuestion>(() =>
    initial
      ? draftFromRow({
          id: initial.id,
          type: initial.type,
          text: initial.text,
          options: initial.options,
          correctOptionIds: initial.correctOptionIds,
          acceptedAnswers: initial.acceptedAnswers,
          marks: initial.marks,
          explanation: null,
          sourceBankQuestionId: null,
        })
      : emptyDraft("single"),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  async function save() {
    setBusy(true);
    setError(undefined);
    setFieldErrors({});
    try {
      const payload = toPayload(draft);
      if (initial) {
        await bankUpdate({
          organizationId,
          schoolId,
          bankQuestionId: initial.id as Id<"quizBankQuestions">,
          question: payload,
          topic: topic || undefined,
        });
        toast.success("Question updated.");
      } else {
        if (!selectedSubject) {
          setFieldErrors({ subjectId: "Choose a subject." });
          setBusy(false);
          return;
        }
        await bankCreate({
          organizationId,
          schoolId,
          subjectId: selectedSubject as Id<"subjects">,
          topic: topic || undefined,
          question: payload,
        });
        toast.success("Question added to the bank.");
      }
      onDone();
    } catch (err) {
      setFieldErrors(fieldErrorsOf(err));
      setError(errorText(err, "Could not save the question."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="panel" style={{ marginBottom: "1.5rem" }}>
      <div className="panel-head">
        <div>
          <p className="page-eyebrow">{initial ? "Edit question" : "New question"}</p>
          <h2 className="panel-title">Bank entry</h2>
        </div>
      </div>

      {error ? (
        <div className="notice notice--error" role="alert">
          {error}
        </div>
      ) : null}

      <div className="form-grid">
        <label className="field">
          <span>Subject</span>
          <select
            className="select-input"
            value={selectedSubject}
            disabled={Boolean(initial)}
            onChange={(event) => setSelectedSubject(event.target.value)}
          >
            <option value="">Choose a subject…</option>
            {subjects.map((subject) => (
              <option key={subject.id} value={subject.id}>
                {subject.name}
              </option>
            ))}
          </select>
          <FieldError message={fieldErrors.subjectId} />
        </label>
        <label className="field">
          <span>Topic / chapter (optional)</span>
          <input
            className="setting-input"
            value={topic}
            onChange={(event) => setTopic(event.target.value)}
            maxLength={120}
          />
        </label>
      </div>

      <QuestionEditor questions={[draft]} onChange={(next) => setDraft(next[0] ?? draft)} />

      <div className="form-actions">
        <button
          type="button"
          className="btn btn--primary btn--sm"
          disabled={busy}
          onClick={() => void save()}
        >
          {busy ? "Saving…" : initial ? "Save changes" : "Add to bank"}
        </button>
        <button
          type="button"
          className="btn btn--text btn--sm"
          onClick={onDone}
          disabled={busy}
        >
          Cancel
        </button>
      </div>
    </div>
  );
}
