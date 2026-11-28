import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useQuery } from "convex/react";
import { useState } from "react";
import { QUIZ_QUESTION_TYPES } from "../quizShared";

/**
 * Question authoring shared by the faculty quiz pages: the draft question
 * model, the editor UI, question-bank import and the payload mapping sent to
 * `setQuizQuestions` (which validates everything again on the server).
 */

export type DraftQuestionType =
  | "single"
  | "multiple"
  | "true_false"
  | "short_answer"
  | "fill_blank";

export type DraftQuestion = {
  key: string;
  type: DraftQuestionType;
  text: string;
  marks: number;
  options: { id: string; text: string }[];
  correct: string[];
  accepted: string;
  explanation: string;
  sourceBankQuestionId?: string;
};

export type QuestionLike = {
  id: string;
  type: DraftQuestionType;
  text: string;
  options: { id: string; text: string }[];
  correctOptionIds: string[];
  acceptedAnswers: string[];
  marks: number;
  explanation: string | null;
  sourceBankQuestionId: string | null;
};

let draftKey = 0;
function nextKey() {
  draftKey += 1;
  return `q${draftKey}`;
}

export function draftFromRow(row: QuestionLike): DraftQuestion {
  return {
    key: nextKey(),
    type: row.type,
    text: row.text,
    marks: row.marks,
    options: row.options.map((option) => ({ ...option })),
    correct: [...row.correctOptionIds],
    accepted: row.acceptedAnswers.join("\n"),
    explanation: row.explanation ?? "",
    ...(row.sourceBankQuestionId
      ? { sourceBankQuestionId: row.sourceBankQuestionId }
      : {}),
  };
}

export function emptyDraft(type: DraftQuestionType): DraftQuestion {
  const base: DraftQuestion = {
    key: nextKey(),
    type,
    text: "",
    marks: 1,
    options: [],
    correct: [],
    accepted: "",
    explanation: "",
  };
  if (type === "single" || type === "multiple") {
    base.options = [
      { id: "opt1", text: "" },
      { id: "opt2", text: "" },
    ];
  }
  if (type === "true_false") {
    base.options = [
      { id: "true", text: "True" },
      { id: "false", text: "False" },
    ];
    base.correct = ["true"];
  }
  return base;
}

export type QuestionPayload = {
  type: DraftQuestionType;
  text: string;
  marks: number;
  options?: { id: string; text: string }[];
  correctOptionIds?: string[];
  acceptedAnswers?: string[];
  explanation?: string;
  sourceBankQuestionId?: Id<"quizBankQuestions">;
};

/** Maps a draft to the server contract; the server re-validates everything. */
export function toPayload(question: DraftQuestion): QuestionPayload {
  const trimmedOptions = question.options.filter(
    (option) => option.text.trim().length > 0,
  );
  const validIds = new Set(trimmedOptions.map((option) => option.id));
  const payload: QuestionPayload = {
    type: question.type,
    text: question.text,
    marks: question.marks,
  };
  if (question.type === "single" || question.type === "multiple") {
    payload.options = trimmedOptions;
    payload.correctOptionIds = question.correct.filter((id) => validIds.has(id));
  }
  if (question.type === "true_false") {
    payload.options = question.options;
    payload.correctOptionIds = question.correct;
  }
  if (question.type === "fill_blank") {
    payload.acceptedAnswers = question.accepted
      .split("\n")
      .map((entry) => entry.trim())
      .filter((entry) => entry.length > 0);
  }
  if (question.explanation.trim()) payload.explanation = question.explanation;
  if (question.sourceBankQuestionId) {
    payload.sourceBankQuestionId =
      question.sourceBankQuestionId as Id<"quizBankQuestions">;
  }
  return payload;
}

/** Epoch → YYYY-MM-DD in the school timezone. */
export function toDateInput(value: number, timezone: string): string {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date(value));
  } catch {
    return new Date(value).toISOString().slice(0, 10);
  }
}

/** Epoch → HH:MM in the school timezone. */
export function toTimeInput(value: number, timezone: string): string {
  try {
    return new Intl.DateTimeFormat("en-GB", {
      timeZone: timezone,
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).format(new Date(value));
  } catch {
    return new Date(value).toISOString().slice(11, 16);
  }
}

/* -------------------------------------------------------------------------- */
/* Editor                                                                     */
/* -------------------------------------------------------------------------- */

export function QuestionEditor({
  questions,
  onChange,
}: {
  questions: DraftQuestion[];
  onChange: (next: DraftQuestion[]) => void;
}) {
  const [newType, setNewType] = useState<DraftQuestionType>("single");

  function update(key: string, patch: Partial<DraftQuestion>) {
    onChange(
      questions.map((question) =>
        question.key === key ? { ...question, ...patch } : question,
      ),
    );
  }
  function move(index: number, direction: -1 | 1) {
    const target = index + direction;
    if (target < 0 || target >= questions.length) return;
    const next = [...questions];
    [next[index], next[target]] = [next[target], next[index]];
    onChange(next);
  }

  return (
    <div className="stack">
      {questions.map((question, index) => (
        <div
          key={question.key}
          className="record-panel"
          style={{ marginBottom: "0.75rem" }}
        >
          <div className="section-head">
            <h3 className="section-title">Question {index + 1}</h3>
            <span className="chip chip--muted">
              {QUIZ_QUESTION_TYPES.find((entry) => entry.value === question.type)
                ?.label}
            </span>
            <span className="row-actions">
              <button
                type="button"
                className="table-action"
                onClick={() => move(index, -1)}
                disabled={index === 0}
                aria-label="Move question up"
              >
                {"\u2191"}
              </button>
              <button
                type="button"
                className="table-action"
                onClick={() => move(index, 1)}
                disabled={index === questions.length - 1}
                aria-label="Move question down"
              >
                {"\u2193"}
              </button>
              <button
                type="button"
                className="table-action"
                onClick={() =>
                  onChange(questions.filter((entry) => entry.key !== question.key))
                }
              >
                Remove
              </button>
            </span>
          </div>

          <label className="field">
            <span>Question text</span>
            <textarea
              className="setting-input"
              rows={2}
              value={question.text}
              onChange={(event) => update(question.key, { text: event.target.value })}
            />
          </label>

          <div className="form-grid">
            <label className="field">
              <span>Type</span>
              <select
                className="select-input"
                value={question.type}
                onChange={(event) => {
                  const type = event.target.value as DraftQuestionType;
                  onChange(
                    questions.map((entry) =>
                      entry.key === question.key
                        ? {
                            ...emptyDraft(type),
                            key: entry.key,
                            text: entry.text,
                            marks: entry.marks,
                          }
                        : entry,
                    ),
                  );
                }}
              >
                {QUIZ_QUESTION_TYPES.map((entry) => (
                  <option key={entry.value} value={entry.value}>
                    {entry.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Marks</span>
              <input
                className="setting-input"
                type="number"
                min={1}
                max={100}
                value={question.marks}
                onChange={(event) =>
                  update(question.key, { marks: Number(event.target.value) })
                }
              />
            </label>
          </div>

          {(question.type === "single" || question.type === "multiple") && (
            <div className="check-list">
              <p className="muted-small">
                {question.type === "single"
                  ? "Select the single correct option."
                  : "Select every correct option (all-or-nothing scoring)."}
              </p>
              {question.options.map((option, optionIndex) => (
                <div key={option.id} className="check-inline">
                  <input
                    type={question.type === "single" ? "radio" : "checkbox"}
                    name={`correct-${question.key}`}
                    checked={question.correct.includes(option.id)}
                    onChange={(event) => {
                      const checked = event.target.checked;
                      let correct: string[];
                      if (question.type === "single") {
                        correct = checked ? [option.id] : [];
                      } else {
                        correct = checked
                          ? [...question.correct, option.id]
                          : question.correct.filter((id) => id !== option.id);
                      }
                      update(question.key, { correct });
                    }}
                  />
                  <input
                    className="setting-input"
                    placeholder={`Option ${optionIndex + 1}`}
                    value={option.text}
                    onChange={(event) =>
                      update(question.key, {
                        options: question.options.map((entry) =>
                          entry.id === option.id
                            ? { ...entry, text: event.target.value }
                            : entry,
                        ),
                      })
                    }
                  />
                  <button
                    type="button"
                    className="table-action"
                    disabled={question.options.length <= 2}
                    onClick={() =>
                      update(question.key, {
                        options: question.options.filter(
                          (entry) => entry.id !== option.id,
                        ),
                        correct: question.correct.filter((id) => id !== option.id),
                      })
                    }
                  >
                    Remove
                  </button>
                </div>
              ))}
              <button
                type="button"
                className="table-action"
                disabled={question.options.length >= 8}
                onClick={() =>
                  update(question.key, {
                    options: [
                      ...question.options,
                      {
                        id: `opt${Date.now().toString(36)}${question.options.length}`,
                        text: "",
                      },
                    ],
                  })
                }
              >
                + Add option
              </button>
            </div>
          )}

          {question.type === "true_false" && (
            <div className="check-list">
              <label className="check-item">
                <input
                  type="radio"
                  name={`tf-${question.key}`}
                  checked={question.correct[0] === "true"}
                  onChange={() => update(question.key, { correct: ["true"] })}
                />
                <span>True</span>
              </label>
              <label className="check-item">
                <input
                  type="radio"
                  name={`tf-${question.key}`}
                  checked={question.correct[0] === "false"}
                  onChange={() => update(question.key, { correct: ["false"] })}
                />
                <span>False</span>
              </label>
            </div>
          )}

          {question.type === "fill_blank" && (
            <label className="field">
              <span>Accepted answers (one per line)</span>
              <textarea
                className="setting-input"
                rows={3}
                value={question.accepted}
                onChange={(event) =>
                  update(question.key, { accepted: event.target.value })
                }
              />
              <span className="field-hint">
                Compared exactly after trimming, collapsing whitespace and
                lowercasing — no fuzzy matching.
              </span>
            </label>
          )}

          {question.type === "short_answer" && (
            <p className="muted-small">
              Short answers are graded manually from the grading queue; the
              server never auto-scores them.
            </p>
          )}

          <label className="field" style={{ marginTop: "0.5rem" }}>
            <span>Explanation / answer note (optional)</span>
            <input
              className="setting-input"
              value={question.explanation}
              onChange={(event) =>
                update(question.key, { explanation: event.target.value })
              }
            />
          </label>
        </div>
      ))}

      <div className="check-inline">
        <select
          className="select-input"
          value={newType}
          onChange={(event) =>
            setNewType(event.target.value as DraftQuestionType)
          }
        >
          {QUIZ_QUESTION_TYPES.map((entry) => (
            <option key={entry.value} value={entry.value}>
              {entry.label}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="btn btn--sm"
          onClick={() => onChange([...questions, emptyDraft(newType)])}
        >
          + Add question
        </button>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Question bank import                                                       */
/* -------------------------------------------------------------------------- */

export function BankImport({
  organizationId,
  schoolId,
  subjectId,
  onPick,
}: {
  organizationId: Id<"organizations">;
  schoolId: Id<"schools">;
  subjectId: Id<"subjects">;
  onPick: (question: DraftQuestion) => void;
}) {
  const [search, setSearch] = useState("");
  const data = useQuery(api.quizzes.bankList, {
    organizationId,
    schoolId,
    subjectId,
    search: search.trim() || undefined,
    limit: 8,
  });

  if (data === undefined || data.items.length === 0) {
    return (
      <p className="muted-small" style={{ marginTop: "0.75rem" }}>
        No saved question-bank entries for this subject yet. Bank questions you
        use are copied into the quiz as an immutable snapshot, so later bank
        edits never change this quiz.
      </p>
    );
  }

  return (
    <div style={{ marginTop: "1rem" }}>
      <div className="table-tools">
        <input
          className="table-search"
          placeholder="Search this subject's question bank…"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </div>
      <ul className="plain-list">
        {data.items.map((item) => (
          <li key={item.id} className="check-inline">
            <span className="muted-small" style={{ flex: 1 }}>
              {item.text}{" "}
              <span className="chip chip--muted">
                {QUIZ_QUESTION_TYPES.find((entry) => entry.value === item.type)
                  ?.label}
              </span>{" "}
              {item.marks}m
            </span>
            <button
              type="button"
              className="table-action"
              onClick={() =>
                onPick(
                  draftFromRow({
                    id: item.id,
                    type: item.type,
                    text: item.text,
                    options: item.options,
                    correctOptionIds: item.correctOptionIds,
                    acceptedAnswers: item.acceptedAnswers,
                    marks: item.marks,
                    explanation: null,
                    sourceBankQuestionId: item.id,
                  }),
                )
              }
            >
              Use in quiz
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
