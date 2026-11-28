/**
 * Minimal, dependency-free CSV support.
 *
 * Export cells are always sanitized against spreadsheet formula injection:
 * a value beginning with =, +, -, @, tab or carriage return is prefixed with an
 * apostrophe so Excel, Sheets and Numbers treat it as text.
 */

export interface ParsedStudentRow {
  firstName: string;
  middleName: string;
  lastName: string;
  preferredName: string;
  dateOfBirth: string;
  gender: string;
  primaryLanguage: string;
  guardianName: string;
  guardianRelationship: string;
  guardianPhone: string;
  guardianEmail: string;
  addressLine1: string;
  city: string;
  state: string;
  postalCode: string;
  admissionNumber: string;
}

export const STUDENT_CSV_HEADERS = [
  "first_name",
  "middle_name",
  "last_name",
  "preferred_name",
  "date_of_birth",
  "gender",
  "primary_language",
  "guardian_name",
  "guardian_relationship",
  "guardian_phone",
  "guardian_email",
  "address_line1",
  "city",
  "state",
  "postal_code",
  "admission_number",
] as const;

const HEADER_MAP: Record<string, keyof ParsedStudentRow> = {
  first_name: "firstName",
  middle_name: "middleName",
  last_name: "lastName",
  preferred_name: "preferredName",
  date_of_birth: "dateOfBirth",
  gender: "gender",
  primary_language: "primaryLanguage",
  guardian_name: "guardianName",
  guardian_relationship: "guardianRelationship",
  guardian_phone: "guardianPhone",
  guardian_email: "guardianEmail",
  address_line1: "addressLine1",
  city: "city",
  state: "state",
  postal_code: "postalCode",
  admission_number: "admissionNumber",
};

/** RFC-4180-style parser with quoted fields and escaped quotes. */
export function parseCsv(text: string): string[][] {
  const input = text.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;

  for (let index = 0; index < input.length; index += 1) {
    const char = input[index];
    if (quoted) {
      if (char === '"') {
        if (input[index + 1] === '"') {
          cell += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        cell += char;
      }
      continue;
    }
    if (char === '"') {
      quoted = true;
    } else if (char === ",") {
      row.push(cell);
      cell = "";
    } else if (char === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else if (char === "\r") {
      // handled with the following \n
    } else {
      cell += char;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((entry) => entry.some((value) => value.trim().length > 0));
}

export interface StudentCsvParseResult {
  rows: ParsedStudentRow[];
  errors: string[];
}

export function parseStudentCsv(text: string): StudentCsvParseResult {
  const table = parseCsv(text);
  if (table.length === 0) {
    return { rows: [], errors: ["The file is empty."] };
  }
  const header = table[0].map((value) => value.trim().toLowerCase());
  const errors: string[] = [];
  const missing = STUDENT_CSV_HEADERS.filter((key) => !header.includes(key));
  if (missing.length > 0) {
    errors.push(`Missing required columns: ${missing.join(", ")}.`);
  }
  if (errors.length > 0) return { rows: [], errors };

  const rows: ParsedStudentRow[] = [];
  for (const raw of table.slice(1)) {
    const draft: ParsedStudentRow = {
      firstName: "",
      middleName: "",
      lastName: "",
      preferredName: "",
      dateOfBirth: "",
      gender: "",
      primaryLanguage: "",
      guardianName: "",
      guardianRelationship: "",
      guardianPhone: "",
      guardianEmail: "",
      addressLine1: "",
      city: "",
      state: "",
      postalCode: "",
      admissionNumber: "",
    };
    header.forEach((column, index) => {
      const key = HEADER_MAP[column];
      if (!key) return;
      draft[key] = (raw[index] ?? "").trim();
    });
    rows.push(draft);
  }
  if (rows.length === 0) {
    errors.push("The file has a header but no data rows.");
  }
  return { rows, errors };
}

/** Escape one CSV cell and neutralize spreadsheet formulas. */
export function csvCell(value: unknown): string {
  let text = value === null || value === undefined ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(text)) {
    text = `'${text}`;
  }
  if (/[",\n\r]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

export function toCsv(
  headers: readonly string[],
  rows: readonly Record<string, unknown>[],
): string {
  const lines = [headers.map(csvCell).join(",")];
  for (const row of rows) {
    lines.push(headers.map((header) => csvCell(row[header])).join(","));
  }
  return `${lines.join("\r\n")}\r\n`;
}

export function downloadTextFile(
  filename: string,
  content: string,
  mime = "text/csv;charset=utf-8",
): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export const STUDENT_TEMPLATE_ROWS = [
  {
    first_name: "Aarav",
    middle_name: "K",
    last_name: "Sharma",
    preferred_name: "Aarav",
    date_of_birth: "2018-06-14",
    gender: "Male",
    primary_language: "English",
    guardian_name: "Meera Sharma",
    guardian_relationship: "Mother",
    guardian_phone: "+91 98765 43210",
    guardian_email: "meera@example.com",
    address_line1: "12 Rose Lane",
    city: "Pune",
    state: "Maharashtra",
    postal_code: "411001",
    admission_number: "",
  },
];

