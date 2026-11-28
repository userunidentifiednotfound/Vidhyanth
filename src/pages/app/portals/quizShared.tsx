import { useEffect, useState } from "react";

/**
 * Shared helpers for the quiz pages (faculty, student and parent workspaces).
 * Quiz times are stored as epoch milliseconds and rendered in the school's
 * configured timezone — never assumed from the browser.
 */

export const QUIZ_CATEGORIES: Record<string, string> = {
  weekly_test: "Weekly test",
  practice: "Practice quiz",
  chapter_test: "Chapter test",
  class_test: "Class test",
};

export const QUIZ_QUESTION_TYPES: { value: string; label: string }[] = [
  { value: "single", label: "Multiple choice (single answer)" },
  { value: "multiple", label: "Multiple choice (multiple answers)" },
  { value: "true_false", label: "True or false" },
  { value: "fill_blank", label: "Fill in the blank" },
  { value: "short_answer", label: "Short answer (manually graded)" },
];

export const QUIZ_STATUS_LABELS: Record<string, string> = {
  draft: "Draft",
  published: "Published",
  closed: "Closed",
  cancelled: "Cancelled",
  upcoming: "Upcoming",
  open: "Open now",
  ended: "Ended",
  not_started: "Not attempted",
  in_progress: "In progress",
  submitted: "Submitted",
  grading_pending: "Grading",
  expired: "Expired",
  pending: "Grading",
  complete: "Graded",
};

export function quizStatusClass(status: string): string {
  if (status === "open") return "status-pill active";
  if (status === "upcoming") return "status-pill scheduled";
  if (status === "ended" || status === "expired") return "status-pill expired";
  if (status === "grading_pending" || status === "pending") return "status-pill awaiting";
  if (status === "not_started") return "status-pill";
  return `status-pill ${status}`;
}

/** School-timezone date + time. Falls back to UTC for an invalid zone. */
export function formatQuizWhen(value: number | null | undefined, timezone: string): string {
  if (!value) return "—";
  try {
    return new Date(value).toLocaleString("en-IN", {
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      timeZone: timezone,
    });
  } catch {
    return new Date(value).toLocaleString("en-IN", {
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      timeZone: "UTC",
    });
  }
}

/** Compact mm:ss / h:mm:ss countdown for an attempt deadline. */
export function formatRemaining(ms: number): string {
  if (ms <= 0) return "0:00";
  const totalSeconds = Math.floor(ms / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const pad = (value: number) => String(value).padStart(2, "0");
  return hours > 0
    ? `${hours}:${pad(minutes)}:${pad(seconds)}`
    : `${minutes}:${pad(seconds)}`;
}

/**
 * Local countdown display only. Every deadline rule (start, end, duration,
 * expiry) is enforced on the server from the database clock; this never gates
 * an action by itself.
 */
export function useCountdown(target: number | null, enabled: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!enabled || target === null) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [enabled, target]);
  return target === null ? null : Math.max(0, target - now);
}
