import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useMutation } from "convex/react";
import { useState } from "react";
import { toast } from "sonner";
import { fieldErrorsOf } from "@/lib/errors";
import {
  errorText,
  FieldError,
  formatDateTime,
  fromDateInput,
  toDateInput,
  useSchoolContext,
} from "../shared";

export interface YearOption {
  id: string;
  name: string;
  isActive: boolean;
}

export interface ClassOption {
  id: string;
  name: string;
  academicYearId: string;
}

export interface StaffOption {
  id: string;
  name: string;
}

interface EnquiryDraft {
  studentFirstName: string;
  studentLastName: string;
  academicYearId: string;
  classId: string;
  guardianName: string;
  phone: string;
  email: string;
  preferredContact: string;
  source: string;
  notes: string;
  assignedMembershipId: string;
  nextContactAt: string;
}

export interface EnquiryInitial {
  id: Id<"admissionEnquiries">;
  studentFirstName: string;
  studentLastName: string;
  academicYearId: string;
  classId: string;
  guardianName: string;
  phone: string;
  email: string;
  preferredContact: string;
  source: string;
  notes: string;
  assignedMembershipId: string;
  nextContactAt: number | null;
}

export function EnquiryForm({
  years,
  classes,
  staff,
  defaultYearId,
  initial,
  onSaved,
  onCancel,
}: {
  years: YearOption[];
  classes: ClassOption[];
  staff: StaffOption[];
  defaultYearId?: string;
  initial?: EnquiryInitial;
  onSaved: (enquiryId: Id<"admissionEnquiries">) => void;
  onCancel?: () => void;
}) {
  const { organizationId, schoolId, can } = useSchoolContext();
  const create = useMutation(api.admissions.createEnquiry);
  const update = useMutation(api.admissions.updateEnquiry);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<EnquiryDraft>(() => ({
    studentFirstName: initial?.studentFirstName ?? "",
    studentLastName: initial?.studentLastName ?? "",
    academicYearId:
      initial?.academicYearId ??
      defaultYearId ??
      years.find((year) => year.isActive)?.id ??
      years[0]?.id ??
      "",
    classId: initial?.classId ?? "",
    guardianName: initial?.guardianName ?? "",
    phone: initial?.phone ?? "",
    email: initial?.email ?? "",
    preferredContact: initial?.preferredContact ?? "phone",
    source: initial?.source ?? "phone",
    notes: initial?.notes ?? "",
    assignedMembershipId: initial?.assignedMembershipId ?? "",
    nextContactAt: initial?.nextContactAt ? toDateInput(initial.nextContactAt) : "",
  }));

  function set<K extends keyof EnquiryDraft>(key: K, value: EnquiryDraft[K]) {
    setDraft((current) => ({ ...current, [key]: value }));
  }

  const classOptions = classes.filter(
    (entry) => entry.academicYearId === draft.academicYearId,
  );

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (busy || !organizationId || !schoolId) return;
    if (!draft.academicYearId) {
      setErrors({ academicYearId: "Choose an academic year." });
      return;
    }
    setBusy(true);
    setErrors({});
    try {
      const payload = {
        organizationId,
        schoolId,
        studentFirstName: draft.studentFirstName,
        studentLastName: draft.studentLastName,
        academicYearId: draft.academicYearId as Id<"academicYears">,
        classId: (draft.classId || null) as Id<"classes"> | null,
        guardianName: draft.guardianName,
        phone: draft.phone,
        email: draft.email,
        preferredContact: draft.preferredContact,
        source: draft.source,
        notes: draft.notes,
        assignedMembershipId: (draft.assignedMembershipId || null) as
          | Id<"memberships">
          | null,
        nextContactAt: draft.nextContactAt
          ? fromDateInput(draft.nextContactAt)
          : null,
      };
      const result = initial
        ? await update({ ...payload, enquiryId: initial.id })
        : await create(payload);
      toast.success(initial ? "Enquiry updated" : "Enquiry registered");
      onSaved(
        initial
          ? initial.id
          : (result as { enquiryId: Id<"admissionEnquiries"> }).enquiryId,
      );
    } catch (error) {
      const fields = fieldErrorsOf(error);
      setErrors(fields);
      toast.error(
        Object.keys(fields).length > 0
          ? "Please review the highlighted fields."
          : errorText(error, "Could not save the enquiry."),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="panel stack-form" onSubmit={handleSubmit} noValidate>
      <div className="panel-head">
        <div>
          <h2 className="panel-title">
            {initial ? "Edit enquiry" : "Register an enquiry"}
          </h2>
          <p className="panel-sub">
            Names, contact preference and the desired year are the minimum needed
            to follow up. Internal notes stay inside the school workspace.
          </p>
        </div>
      </div>

      <div className="form-grid">
        <label className="field">
          <span>Student first name</span>
          <input
            value={draft.studentFirstName}
            onChange={(event) => set("studentFirstName", event.target.value)}
            required
            aria-invalid={Boolean(errors.studentFirstName)}
          />
          <FieldError message={errors.studentFirstName} />
        </label>
        <label className="field">
          <span>Student last name</span>
          <input
            value={draft.studentLastName}
            onChange={(event) => set("studentLastName", event.target.value)}
            required
            aria-invalid={Boolean(errors.studentLastName)}
          />
          <FieldError message={errors.studentLastName} />
        </label>
        <label className="field">
          <span>Desired academic year</span>
          <select
            value={draft.academicYearId}
            onChange={(event) => {
              set("academicYearId", event.target.value);
              set("classId", "");
            }}
            aria-invalid={Boolean(errors.academicYearId)}
          >
            <option value="">Choose a year</option>
            {years.map((year) => (
              <option key={year.id} value={year.id}>
                {year.name}
                {year.isActive ? " (active)" : ""}
              </option>
            ))}
          </select>
          <FieldError message={errors.academicYearId} />
        </label>
        <label className="field">
          <span>Desired class</span>
          <select
            value={draft.classId}
            onChange={(event) => set("classId", event.target.value)}
          >
            <option value="">Not decided</option>
            {classOptions.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Parent or guardian</span>
          <input
            value={draft.guardianName}
            onChange={(event) => set("guardianName", event.target.value)}
            required
            aria-invalid={Boolean(errors.guardianName)}
          />
          <FieldError message={errors.guardianName} />
        </label>
        <label className="field">
          <span>Contact phone</span>
          <input
            value={draft.phone}
            onChange={(event) => set("phone", event.target.value)}
            inputMode="tel"
            required
            aria-invalid={Boolean(errors.phone)}
          />
          <FieldError message={errors.phone} />
        </label>
        <label className="field">
          <span>Email (optional)</span>
          <input
            type="email"
            value={draft.email}
            onChange={(event) => set("email", event.target.value)}
            aria-invalid={Boolean(errors.email)}
          />
          <FieldError message={errors.email} />
        </label>
        <label className="field">
          <span>Preferred contact</span>
          <select
            value={draft.preferredContact}
            onChange={(event) => set("preferredContact", event.target.value)}
          >
            <option value="phone">Phone</option>
            <option value="email">Email</option>
            <option value="whatsapp">WhatsApp</option>
            <option value="sms">SMS</option>
          </select>
        </label>
        <label className="field">
          <span>Enquiry source</span>
          <select
            value={draft.source}
            onChange={(event) => set("source", event.target.value)}
          >
            <option value="website">Website</option>
            <option value="phone">Phone</option>
            <option value="referral">Referral</option>
            <option value="walk_in">Walk-in</option>
            <option value="event">Event</option>
            <option value="social">Social media</option>
            <option value="other">Other</option>
          </select>
        </label>
        <label className="field">
          <span>Assigned staff (optional)</span>
          <select
            value={draft.assignedMembershipId}
            onChange={(event) => set("assignedMembershipId", event.target.value)}
          >
            <option value="">Unassigned</option>
            {staff.map((member) => (
              <option key={member.id} value={member.id}>
                {member.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Next contact date (optional)</span>
          <input
            type="date"
            value={draft.nextContactAt}
            onChange={(event) => set("nextContactAt", event.target.value)}
          />
          <FieldError message={errors.nextContactAt} />
        </label>
        <label className="field field--full">
          <span>Internal notes (optional)</span>
          <textarea
            rows={3}
            value={draft.notes}
            onChange={(event) => set("notes", event.target.value)}
            placeholder="Context that helps the next admissions conversation."
          />
          <FieldError message={errors.notes} />
        </label>
      </div>

      <div className="form-actions">
        <button
          type="submit"
          className="btn btn--primary"
          disabled={busy || !can("admissions.create")}
        >
          {busy ? "Saving…" : initial ? "Save changes" : "Register enquiry"}
        </button>
        {onCancel ? (
          <button
            type="button"
            className="btn btn--secondary"
            onClick={onCancel}
            disabled={busy}
          >
            Cancel
          </button>
        ) : null}
      </div>
    </form>
  );
}

/* -------------------------------------------------------------------------- */
/* Application form                                                            */
/* -------------------------------------------------------------------------- */

interface ApplicationDraft {
  studentFirstName: string;
  studentMiddleName: string;
  studentLastName: string;
  preferredName: string;
  dateOfBirth: string;
  gender: string;
  academicYearId: string;
  classId: string;
  guardianName: string;
  guardianRelationship: string;
  guardianPhone: string;
  guardianEmail: string;
  reviewNotes: string;
}

export interface ApplicationInitial {
  id: Id<"admissionApplications">;
  studentFirstName: string;
  studentMiddleName: string;
  studentLastName: string;
  preferredName: string;
  dateOfBirth: number | null;
  gender: string;
  academicYearId: string;
  classId: string;
  guardianName: string;
  guardianRelationship: string;
  guardianPhone: string;
  guardianEmail: string;
  reviewNotes: string;
}

export function ApplicationForm({
  years,
  classes,
  defaultYearId,
  initial,
  onSaved,
  onCancel,
}: {
  years: YearOption[];
  classes: ClassOption[];
  defaultYearId?: string;
  initial?: ApplicationInitial;
  onSaved: (applicationId: Id<"admissionApplications">) => void;
  onCancel?: () => void;
}) {
  const { organizationId, schoolId, can } = useSchoolContext();
  const create = useMutation(api.admissions.createApplication);
  const update = useMutation(api.admissions.updateApplication);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<ApplicationDraft>(() => ({
    studentFirstName: initial?.studentFirstName ?? "",
    studentMiddleName: initial?.studentMiddleName ?? "",
    studentLastName: initial?.studentLastName ?? "",
    preferredName: initial?.preferredName ?? "",
    dateOfBirth: initial?.dateOfBirth ? toDateInput(initial.dateOfBirth) : "",
    gender: initial?.gender ?? "",
    academicYearId:
      initial?.academicYearId ??
      defaultYearId ??
      years.find((year) => year.isActive)?.id ??
      years[0]?.id ??
      "",
    classId: initial?.classId ?? "",
    guardianName: initial?.guardianName ?? "",
    guardianRelationship: initial?.guardianRelationship ?? "",
    guardianPhone: initial?.guardianPhone ?? "",
    guardianEmail: initial?.guardianEmail ?? "",
    reviewNotes: initial?.reviewNotes ?? "",
  }));

  function set<K extends keyof ApplicationDraft>(
    key: K,
    value: ApplicationDraft[K],
  ) {
    setDraft((current) => ({ ...current, [key]: value }));
  }

  const classOptions = classes.filter(
    (entry) => entry.academicYearId === draft.academicYearId,
  );

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (busy || !organizationId || !schoolId) return;
    if (!draft.academicYearId) {
      setErrors({ academicYearId: "Choose an academic year." });
      return;
    }
    setBusy(true);
    setErrors({});
    try {
      const payload = {
        organizationId,
        schoolId,
        studentFirstName: draft.studentFirstName,
        studentMiddleName: draft.studentMiddleName,
        studentLastName: draft.studentLastName,
        preferredName: draft.preferredName,
        dateOfBirth: draft.dateOfBirth
          ? fromDateInput(draft.dateOfBirth)
          : null,
        gender: draft.gender,
        academicYearId: draft.academicYearId as Id<"academicYears">,
        classId: (draft.classId || null) as Id<"classes"> | null,
        guardianName: draft.guardianName,
        guardianPhone: draft.guardianPhone,
        guardianEmail: draft.guardianEmail,
        guardianRelationship: draft.guardianRelationship,
        reviewNotes: draft.reviewNotes,
      };
      const result = initial
        ? await update({ ...payload, applicationId: initial.id })
        : await create(payload);
      toast.success(initial ? "Application updated" : "Application created");
      onSaved(
        initial
          ? initial.id
          : (result as { applicationId: Id<"admissionApplications"> })
              .applicationId,
      );
    } catch (error) {
      const fields = fieldErrorsOf(error);
      setErrors(fields);
      toast.error(
        Object.keys(fields).length > 0
          ? "Please review the highlighted fields."
          : errorText(error, "Could not save the application."),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="panel stack-form" onSubmit={handleSubmit} noValidate>
      <div className="panel-head">
        <div>
          <h2 className="panel-title">
            {initial ? "Edit application" : "Open an application"}
          </h2>
          <p className="panel-sub">
            Applications start as drafts. Submit when the family has provided the
            core details; the document checklist is created automatically.
          </p>
        </div>
      </div>

      <div className="form-grid">
        <label className="field">
          <span>Student first name</span>
          <input
            value={draft.studentFirstName}
            onChange={(event) => set("studentFirstName", event.target.value)}
            required
            aria-invalid={Boolean(errors.studentFirstName)}
          />
          <FieldError message={errors.studentFirstName} />
        </label>
        <label className="field">
          <span>Middle name (optional)</span>
          <input
            value={draft.studentMiddleName}
            onChange={(event) => set("studentMiddleName", event.target.value)}
          />
        </label>
        <label className="field">
          <span>Student last name</span>
          <input
            value={draft.studentLastName}
            onChange={(event) => set("studentLastName", event.target.value)}
            required
            aria-invalid={Boolean(errors.studentLastName)}
          />
          <FieldError message={errors.studentLastName} />
        </label>
        <label className="field">
          <span>Preferred name (optional)</span>
          <input
            value={draft.preferredName}
            onChange={(event) => set("preferredName", event.target.value)}
          />
        </label>
        <label className="field">
          <span>Date of birth (optional)</span>
          <input
            type="date"
            value={draft.dateOfBirth}
            onChange={(event) => set("dateOfBirth", event.target.value)}
            aria-invalid={Boolean(errors.dateOfBirth)}
          />
          <FieldError message={errors.dateOfBirth} />
        </label>
        <label className="field">
          <span>Gender (optional)</span>
          <input
            value={draft.gender}
            onChange={(event) => set("gender", event.target.value)}
          />
        </label>
        <label className="field">
          <span>Academic year</span>
          <select
            value={draft.academicYearId}
            onChange={(event) => {
              set("academicYearId", event.target.value);
              set("classId", "");
            }}
            aria-invalid={Boolean(errors.academicYearId)}
          >
            <option value="">Choose a year</option>
            {years.map((year) => (
              <option key={year.id} value={year.id}>
                {year.name}
                {year.isActive ? " (active)" : ""}
              </option>
            ))}
          </select>
          <FieldError message={errors.academicYearId} />
        </label>
        <label className="field">
          <span>Requested class</span>
          <select
            value={draft.classId}
            onChange={(event) => set("classId", event.target.value)}
          >
            <option value="">Not decided</option>
            {classOptions.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Parent or guardian</span>
          <input
            value={draft.guardianName}
            onChange={(event) => set("guardianName", event.target.value)}
            required
            aria-invalid={Boolean(errors.guardianName)}
          />
          <FieldError message={errors.guardianName} />
        </label>
        <label className="field">
          <span>Relationship</span>
          <input
            value={draft.guardianRelationship}
            onChange={(event) => set("guardianRelationship", event.target.value)}
            placeholder="Mother, father, guardian…"
          />
        </label>
        <label className="field">
          <span>Guardian phone</span>
          <input
            value={draft.guardianPhone}
            onChange={(event) => set("guardianPhone", event.target.value)}
            inputMode="tel"
            required
            aria-invalid={Boolean(errors.guardianPhone)}
          />
          <FieldError message={errors.guardianPhone} />
        </label>
        <label className="field">
          <span>Guardian email (optional)</span>
          <input
            type="email"
            value={draft.guardianEmail}
            onChange={(event) => set("guardianEmail", event.target.value)}
            aria-invalid={Boolean(errors.guardianEmail)}
          />
          <FieldError message={errors.guardianEmail} />
        </label>
        <label className="field field--full">
          <span>Internal review notes (staff only)</span>
          <textarea
            rows={3}
            value={draft.reviewNotes}
            onChange={(event) => set("reviewNotes", event.target.value)}
            placeholder="Never shown to families or public visitors."
          />
        </label>
      </div>

      <div className="form-actions">
        <button
          type="submit"
          className="btn btn--primary"
          disabled={busy || !can("admissions.create")}
        >
          {busy ? "Saving…" : initial ? "Save changes" : "Create application"}
        </button>
        {onCancel ? (
          <button
            type="button"
            className="btn btn--secondary"
            onClick={onCancel}
            disabled={busy}
          >
            Cancel
          </button>
        ) : null}
      </div>
    </form>
  );
}

/* -------------------------------------------------------------------------- */
/* Activity                                                                    */
/* -------------------------------------------------------------------------- */

export interface ActivityEvent {
  id: string;
  type: string;
  fromStatus?: string | null;
  toStatus?: string | null;
  note?: string | null;
  createdAt: number;
  actorName?: string | null;
}

export function ActivityTimeline({
  events,
  emptyLabel = "No activity recorded yet.",
}: {
  events: ActivityEvent[];
  emptyLabel?: string;
}) {
  if (events.length === 0) {
    return <p className="empty-table">{emptyLabel}</p>;
  }
  return (
    <ol className="timeline">
      {events.map((event) => (
        <li key={event.id} className="timeline-item">
          <span className="timeline-dot" aria-hidden="true" />
          <div className="timeline-body">
            <div className="timeline-head">
              <strong>{event.type.replace(/_/g, " ")}</strong>
              <span className="muted-small">{formatDateTime(event.createdAt)}</span>
            </div>
            {event.fromStatus || event.toStatus ? (
              <p className="timeline-status">
                {event.fromStatus ? event.fromStatus.replace(/_/g, " ") : "—"}
                {" → "}
                {event.toStatus ? event.toStatus.replace(/_/g, " ") : "—"}
              </p>
            ) : null}
            {event.note ? <p className="timeline-note">{event.note}</p> : null}
            {event.actorName ? (
              <p className="muted-small">By {event.actorName}</p>
            ) : null}
          </div>
        </li>
      ))}
    </ol>
  );
}
