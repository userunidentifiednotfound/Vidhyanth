import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useMutation, useQuery } from "convex/react";
import type { CSSProperties } from "react";
import { useState } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import {
  errorText,
  PageLoading,
  PermissionNotice,
  useSchoolContext,
} from "../shared";

type Template = {
  key: string;
  label: string;
  orientation: string;
};

type CardStudent = {
  id: Id<"students">;
  fullName: string;
  admissionNumber: string;
  studentNumber: string;
  className: string | null;
  sectionName: string | null;
  photoUrl: string | null;
  guardianName: string | null;
  guardianPhone: string | null;
  addressLine: string | null;
};

type CardSchool = {
  name: string;
  logoUrl: string | null;
  primaryColor: string;
  secondaryColor: string;
  addressLine: string;
  phone: string | null;
};

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).slice(0, 2);
  return parts.map((part) => part.charAt(0).toUpperCase()).join("") || "V";
}

function CardLogo({ school }: { school: CardSchool }) {
  if (school.logoUrl) {
    return <img className="id-card-logo" src={school.logoUrl} alt="" />;
  }
  return (
    <span className="id-card-logo id-card-logo--mark" aria-hidden="true">
      {initialsOf(school.name)}
    </span>
  );
}

function CardPhoto({ student }: { student: CardStudent }) {
  return (
    <div className="id-card-photo">
      {student.photoUrl ? (
        <img src={student.photoUrl} alt="" />
      ) : (
        <span className="id-card-photo-fallback">
          {initialsOf(student.fullName)}
        </span>
      )}
    </div>
  );
}

function classLine(student: CardStudent): string {
  if (!student.className) return "No class placement";
  return `Class ${student.className}${
    student.sectionName ? ` · ${student.sectionName}` : ""
  }`;
}

function CardFront({
  student,
  school,
}: {
  student: CardStudent;
  school: CardSchool;
}) {
  return (
    <div className="id-card-inner">
      <div className="id-card-head">
        <CardLogo school={school} />
        <div className="id-card-head-text">
          <span className="id-card-school">{school.name}</span>
          <span className="id-card-tagline">Student identity card</span>
        </div>
      </div>
      <div className="id-card-main">
        <CardPhoto student={student} />
        <div className="id-card-info">
          <p className="id-card-name">{student.fullName}</p>
          <span className="id-card-class">{classLine(student)}</span>
          <p className="id-card-id">ID {student.admissionNumber}</p>
        </div>
      </div>
      <span className="id-card-stripe" aria-hidden="true" />
    </div>
  );
}

function CardBack({
  student,
  school,
}: {
  student: CardStudent;
  school: CardSchool;
}) {
  return (
    <div className="id-card-inner id-card-inner--back">
      <div className="id-card-head">
        <span className="id-card-mark">
          vidhyanth
          <span className="id-card-mark-dot">.</span>
        </span>
        <span className="id-card-serial">{student.admissionNumber}</span>
      </div>
      <dl className="id-card-facts">
        <div>
          <dt>Parent / guardian</dt>
          <dd>{student.guardianName ?? "Not recorded"}</dd>
        </div>
        <div>
          <dt>Mobile</dt>
          <dd>{student.guardianPhone ?? "Not recorded"}</dd>
        </div>
        <div>
          <dt>Address</dt>
          <dd>{student.addressLine ?? "Not recorded"}</dd>
        </div>
      </dl>
      <div className="id-card-sign">
        <span className="id-card-sign-line" aria-hidden="true" />
        <span>Principal / authorised signatory</span>
      </div>
      <div className="id-card-foot">
        <span>{school.addressLine || school.name}</span>
        {school.phone ? (
          <>
            <span className="id-card-foot-dot" aria-hidden="true" />
            <span>{school.phone}</span>
          </>
        ) : null}
      </div>
    </div>
  );
}

function IdCard({
  template,
  side,
  student,
  school,
}: {
  template: string;
  side: "front" | "back";
  student: CardStudent;
  school: CardSchool;
}) {
  const orientation = template.startsWith("portrait") ? "portrait" : "landscape";
  const palette = {
    "--card-accent": school.primaryColor,
    "--card-secondary": school.secondaryColor,
  } as CSSProperties;
  return (
    <article
      className={`id-card id-card--${orientation} id-card--${template} id-card--${side}`}
      style={palette}
    >
      {side === "front" ? (
        <CardFront student={student} school={school} />
      ) : (
        <CardBack student={student} school={school} />
      )}
    </article>
  );
}

export default function StudentIdCards() {
  const { organizationId, schoolId, can, href } = useSchoolContext();
  const [yearChoice, setYearChoice] = useState("");
  const [classChoice, setClassChoice] = useState("");
  const [sectionChoice, setSectionChoice] = useState("");
  const [term, setTerm] = useState("");
  const [template, setTemplate] = useState("landscape-classic");
  const [requestOpen, setRequestOpen] = useState(false);
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);

  const data = useQuery(
    api.idCards.batch,
    organizationId && schoolId
      ? {
          organizationId,
          schoolId,
          ...(yearChoice ? { academicYearId: yearChoice as Id<"academicYears"> } : {}),
          ...(classChoice ? { classId: classChoice as Id<"classes"> } : {}),
          ...(sectionChoice ? { sectionId: sectionChoice as Id<"sections"> } : {}),
          search: term.trim() || undefined,
        }
      : "skip",
  );
  const requestPrint = useMutation(api.idCards.requestPrint);

  if (!can("student.read")) {
    return <PermissionNotice action="build student ID cards" />;
  }
  if (data === undefined) {
    return <PageLoading label="Preparing ID cards…" />;
  }

  const activeYearId = yearChoice || data.activeYearId || "";
  const classOptions = data.filters.classes.filter(
    (entry) => !activeYearId || entry.academicYearId === activeYearId,
  );
  const sectionOptions = data.filters.sections.filter(
    (entry) =>
      (!activeYearId || entry.academicYearId === activeYearId) &&
      (!classChoice || entry.classId === classChoice),
  );
  const templates = data.templates as unknown as Template[];
  const activeTemplate =
    templates.find((entry) => entry.key === template) ?? templates[0];

  async function handleRequest() {
    if (busy || !organizationId || !schoolId) return;
    const students = data?.items ?? [];
    if (students.length === 0) {
      toast.error("There are no students in this batch.");
      return;
    }
    setBusy(true);
    try {
      const result = await requestPrint({
        organizationId,
        schoolId,
        template: activeTemplate.key,
        studentIds: students.map((item) => item.id),
        notes: notes.trim() || undefined,
      });
      toast.success(
        `Print request raised for ${result.cards} card${result.cards === 1 ? "" : "s"}.`,
      );
      setNotes("");
      setRequestOpen(false);
    } catch (error) {
      toast.error(errorText(error, "The print request was not raised."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <header className="page-head no-print">
        <div>
          <p className="page-eyebrow">
            <Link className="breadcrumb-link" to={href("/app/school/students")}>
              Students
            </Link>{" "}
            / ID cards
          </p>
          <h1 className="page-title">Student ID cards.</h1>
          <p className="page-lead">
            Build a card batch for a class or section, download it for printing,
            or raise a print request and we will produce and ship the cards to
            your school.
          </p>
        </div>
        <div className="page-head-actions">
          <button
            type="button"
            className="btn btn--primary btn--sm"
            onClick={() => window.print()}
            disabled={data.items.length === 0}
          >
            Download / print
          </button>
          {data.can.requestPrint ? (
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              onClick={() => setRequestOpen((current) => !current)}
              aria-expanded={requestOpen}
            >
              Request printing
            </button>
          ) : null}
        </div>
      </header>

      <section className="panel no-print" aria-label="Card batch">
        <div className="filter-grid">
          <label className="field">
            <span>Academic year</span>
            <select
              value={yearChoice}
              onChange={(event) => {
                setYearChoice(event.target.value);
                setClassChoice("");
                setSectionChoice("");
              }}
            >
              <option value="">Active year</option>
              {data.filters.years.map((year) => (
                <option key={year.id} value={year.id}>
                  {year.name}
                  {year.isActive ? " (active)" : ""}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Class</span>
            <select
              value={classChoice}
              onChange={(event) => {
                setClassChoice(event.target.value);
                setSectionChoice("");
              }}
            >
              <option value="">All classes</option>
              {classOptions.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.name}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Section</span>
            <select
              value={sectionChoice}
              onChange={(event) => setSectionChoice(event.target.value)}
            >
              <option value="">All sections</option>
              {sectionOptions.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.name}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Search</span>
            <input
              value={term}
              onChange={(event) => setTerm(event.target.value)}
              placeholder="Name or admission number"
            />
          </label>
        </div>

        <div className="template-row">
          <span className="meta-label">Template</span>
          <div className="template-grid" role="radiogroup" aria-label="Card template">
            {templates.map((entry) => (
              <button
                key={entry.key}
                type="button"
                role="radio"
                aria-checked={activeTemplate.key === entry.key}
                className={`template-option${activeTemplate.key === entry.key ? " is-active" : ""}`}
                onClick={() => setTemplate(entry.key)}
              >
                <span
                  className={`template-swatch template-swatch--${entry.orientation}`}
                  aria-hidden="true"
                />
                {entry.label}
              </button>
            ))}
          </div>
        </div>

        <div className="card-batch-summary">
          <p className="muted-small">
            {data.matched === 0
              ? "No students match this batch."
              : `${data.matched} student${data.matched === 1 ? "" : "s"} matched · showing ${data.returned} · front and back per student.`}
            {data.matched > 0
              ? " Download opens your browser print dialog — choose “Save as PDF” to keep a copy."
              : ""}
          </p>
          {data.truncated ? (
            <p className="muted-small">
              Only the first {data.returned} cards are included. Narrow the year,
              class or section to cover the rest.
            </p>
          ) : null}
        </div>
      </section>

      {requestOpen ? (
        <section className="panel no-print" aria-label="Print request">
          <div className="panel-head">
            <div>
              <h2 className="panel-title">Request printing</h2>
              <p className="panel-sub">
                We print {activeTemplate.label.toLowerCase()} cards for{" "}
                {data.returned} student{data.returned === 1 ? "" : "s"} and ship
                them to your school. The request appears in the platform console
                for our team.
              </p>
            </div>
          </div>
          <label className="field">
            <span>Notes for the print team (optional)</span>
            <textarea
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              placeholder="Delivery address, lanyard requirement, deadline…"
              rows={3}
            />
          </label>
          <div className="form-actions">
            <button
              type="button"
              className="btn btn--primary btn--sm"
              onClick={handleRequest}
              disabled={busy}
            >
              {busy ? "Sending…" : `Request ${data.returned} cards`}
            </button>
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              onClick={() => setRequestOpen(false)}
              disabled={busy}
            >
              Cancel
            </button>
          </div>
        </section>
      ) : null}

      {data.items.length === 0 ? (
        <div className="empty-state no-print">
          <h2>No students to print</h2>
          <p>
            Pick a different academic year, class or section, or register
            students first.
          </p>
        </div>
      ) : (
        <div
          className={`id-card-sheet id-card-sheet--${
            activeTemplate.orientation === "portrait" ? "portrait" : "landscape"
          }`}
        >
          {data.items.map((student) => (
            <div className="id-card-pair" key={student.id}>
              <IdCard
                template={activeTemplate.key}
                side="front"
                student={student as CardStudent}
                school={data.school}
              />
              <IdCard
                template={activeTemplate.key}
                side="back"
                student={student as CardStudent}
                school={data.school}
              />
            </div>
          ))}
        </div>
      )}
    </>
  );
}
