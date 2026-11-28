import type { ExamOption } from "./exam-shared";

export default function ExamSelect({
  exams,
  value,
  onChange,
  label = "Examination",
}: {
  exams: ExamOption[];
  value: string;
  onChange: (value: string) => void;
  label?: string;
}) {
  return (
    <div className="field">
      <label htmlFor="exam-select">{label}</label>
      <select
        id="exam-select"
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        <option value="">Select an examination</option>
        {exams.map((exam) => (
          <option key={exam.id} value={exam.id}>
            {exam.name} ({exam.code})
          </option>
        ))}
      </select>
    </div>
  );
}
