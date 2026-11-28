import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useQuery } from "convex/react";

export const EXAM_STATUS_LABELS: Record<string, string> = {
  draft: "Draft",
  published: "Published",
  completed: "Completed",
  cancelled: "Cancelled",
};

export const MARKS_STATUS_LABELS: Record<string, string> = {
  draft: "Marks pending",
  submitted: "Submitted for review",
  approved: "Approved",
  published: "Published",
};

export const RESULT_STATUS_LABELS: Record<string, string> = {
  pass: "Pass",
  fail: "Fail",
  incomplete: "Incomplete",
};

/** Formats a stored timestamp as a UTC calendar date (no timezone drift). */
export function formatDate(ms: number | null | undefined): string {
  if (!ms) return "—";
  return new Date(ms).toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

export function toDateInput(ms: number | null | undefined): string {
  if (!ms) return "";
  return new Date(ms).toISOString().slice(0, 10);
}

export function parseDateInput(value: string): number | null {
  if (!value) return null;
  const [year, month, day] = value.split("-").map(Number);
  if (!year || !month || !day) return null;
  return Date.UTC(year, month - 1, day);
}

export function toTimeInput(minutes: number | null | undefined): string {
  if (minutes === null || minutes === undefined) return "";
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  return `${String(hours).padStart(2, "0")}:${String(mins).padStart(2, "0")}`;
}

export function parseTimeInput(value: string): number | null {
  if (!value) return null;
  const [hours, minutes] = value.split(":").map(Number);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes)) return null;
  return hours * 60 + minutes;
}

export function formatTime(minutes: number | null | undefined): string {
  if (minutes === null || minutes === undefined) return "—";
  return toTimeInput(minutes);
}

/** Basis points → "85.0%" without inventing precision. */
export function percentText(value: number | null | undefined): string {
  if (value === null || value === undefined) return "—";
  return `${(value / 100).toFixed(1)}%`;
}

export interface ExamOption {
  id: Id<"exams">;
  name: string;
  code: string;
  status: string;
  startDate: number;
}

/** Academic years for the current school, newest first. */
export function useAcademicYears(
  organizationId: Id<"organizations"> | null,
  schoolId: Id<"schools"> | null,
) {
  return useQuery(
    api.academics.academicYears,
    organizationId && schoolId ? { organizationId, schoolId } : "skip",
  );
}

/** Exam options for a school and optional academic year. */
export function useExamOptions(
  organizationId: Id<"organizations"> | null,
  schoolId: Id<"schools"> | null,
  academicYearId?: string,
) {
  const data = useQuery(
    api.examinations.exams,
    organizationId && schoolId
      ? {
          organizationId,
          schoolId,
          ...(academicYearId
            ? { academicYearId: academicYearId as Id<"academicYears"> }
            : {}),
          pageSize: 100,
        }
      : "skip",
  );
  const exams: ExamOption[] = (data?.items ?? []).map((row) => ({
    id: row.id,
    name: row.name,
    code: row.code,
    status: row.status,
    startDate: row.startDate,
  }));
  return { data, exams, loading: data === undefined };
}

/** Classes (with sections) for the selected academic year. */
export function useSchoolClasses(
  organizationId: Id<"organizations"> | null,
  schoolId: Id<"schools"> | null,
  academicYearId?: string,
) {
  return useQuery(
    api.academics.classes,
    organizationId && schoolId
      ? {
          organizationId,
          schoolId,
          ...(academicYearId
            ? { academicYearId: academicYearId as Id<"academicYears"> }
            : {}),
          pageSize: 100,
        }
      : "skip",
  );
}
