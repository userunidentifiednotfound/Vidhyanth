/** Tab links for the per-child pages, preserving workspace URL parameters. */
export function childTabItems(
  href: (path: string) => string,
  studentId: string,
): { to: string; label: string; end?: boolean }[] {
  const base = `/app/parent/children/${studentId}`;
  return [
    { to: href(base), label: "Overview", end: true },
    { to: href(`${base}/results`), label: "Results" },
    { to: href(`${base}/quizzes`), label: "Quizzes" },
    { to: href(`${base}/report-cards`), label: "Report cards" },
    { to: href(`${base}/fees`), label: "Fees" },
    { to: href(`${base}/profile`), label: "Student profile" },
  ];
}
