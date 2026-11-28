import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { toast } from "sonner";
import { looksLikeConvexId } from "@/lib/ids";
import { fieldErrorsOf } from "@/lib/errors";
import {
  errorText,
  FieldError,
  formatDay,
  formatDateTime,
  fromDateInput,
  PageLoading,
  PermissionNotice,
  StatusPill,
  useSchoolContext,
} from "../shared";
import { ActivityTimeline, EnquiryForm } from "./shared";

export default function EnquiryDetail() {
  const { enquiryId } = useParams<{ enquiryId: string }>();
  const id = looksLikeConvexId(enquiryId)
    ? (enquiryId as Id<"admissionEnquiries">)
    : null;
  const { organizationId, schoolId, can, href } = useSchoolContext();
  const navigate = useNavigate();
  const [editing, setEditing] = useState(false);
  const [nextStatus, setNextStatus] = useState("");
  const [statusNote, setStatusNote] = useState("");
  const [note, setNote] = useState("");
  const [nextContact, setNextContact] = useState("");
  const [confirmingConvert, setConfirmingConvert] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});

  const data = useQuery(
    api.admissions.enquiry,
    id && organizationId && schoolId
      ? { organizationId, schoolId, enquiryId: id }
      : "skip",
  );
  const configuration = useQuery(
    api.admissions.admissionsConfiguration,
    organizationId && schoolId ? { organizationId, schoolId } : "skip",
  );
  const setStatus = useMutation(api.admissions.setEnquiryStatus);
  const addNote = useMutation(api.admissions.addEnquiryNote);
  const convert = useMutation(api.admissions.convertEnquiry);

  if (!can("admissions.read")) {
    return <PermissionNotice action="view enquiry details" />;
  }

  if (!id) {
    return (
      <div className="empty-state">
        <h2>Enquiry not found</h2>
        <Link className="btn btn--secondary btn--sm" to={href("/app/school/admissions/enquiries")}>
          Back to enquiries
        </Link>
      </div>
    );
  }

  if (data === undefined || configuration === undefined) {
    return <PageLoading label="Loading enquiry…" />;
  }

  const enquiry = data.enquiry;
  const allowed = data.transitions;

  async function handleStatus(event: React.FormEvent) {
    event.preventDefault();
    if (!id || !nextStatus || busy) return;
    setBusy(true);
    try {
      await setStatus({ organizationId: organizationId!, schoolId: schoolId!, enquiryId: id, status: nextStatus, note: statusNote });
      toast.success("Enquiry status updated");
      setNextStatus("");
      setStatusNote("");
    } catch (error) {
      toast.error(errorText(error, "Could not update the enquiry."));
    } finally {
      setBusy(false);
    }
  }

  async function handleNote(event: React.FormEvent) {
    event.preventDefault();
    if (!id || busy) return;
    setBusy(true);
    setErrors({});
    try {
      await addNote({
        organizationId: organizationId!,
        schoolId: schoolId!,
        enquiryId: id,
        note,
        nextContactAt: nextContact ? fromDateInput(nextContact) : null,
      });
      toast.success("Follow-up recorded");
      setNote("");
    } catch (error) {
      const fields = fieldErrorsOf(error);
      setErrors(fields);
      toast.error(
        Object.keys(fields).length > 0
          ? fields.note ?? "Please review the note."
          : errorText(error, "Could not record the note."),
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleConvert() {
    if (!id || busy) return;
    setBusy(true);
    try {
      const result = await convert({
        organizationId: organizationId!,
        schoolId: schoolId!,
        enquiryId: id,
      });
      toast.success("Enquiry converted to an application");
      navigate(
        href(`/app/school/admissions/applications/${result.applicationId}`),
      );
    } catch (error) {
      toast.error(errorText(error, "Could not convert the enquiry."));
      setConfirmingConvert(false);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">
            <Link className="breadcrumb-link" to={href("/app/school/admissions/enquiries")}>
              Enquiries
            </Link>{" "}
            / {enquiry.reference}
          </p>
          <h1 className="page-title">{enquiry.studentName}</h1>
          <p className="page-lead">
            Guardian {enquiry.guardianName} · {enquiry.phone}
            {enquiry.email ? ` · ${enquiry.email}` : ""}
          </p>
        </div>
        <div className="page-head-actions">
          <StatusPill status={enquiry.status} />
          {data.can.convert && !enquiry.convertedApplicationId ? (
            confirmingConvert ? (
              <span className="confirm-inline">
                <span className="confirm-copy">
                  Create one application from this enquiry?
                </span>
                <button
                  type="button"
                  className="btn btn--primary btn--sm"
                  onClick={handleConvert}
                  disabled={busy}
                >
                  {busy ? "Converting…" : "Confirm conversion"}
                </button>
                <button
                  type="button"
                  className="btn btn--secondary btn--sm"
                  onClick={() => setConfirmingConvert(false)}
                  disabled={busy}
                >
                  Cancel
                </button>
              </span>
            ) : (
              <button
                type="button"
                className="btn btn--primary btn--sm"
                onClick={() => setConfirmingConvert(true)}
              >
                Convert to application
              </button>
            )
          ) : null}
          {data.can.update ? (
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              onClick={() => setEditing((current) => !current)}
              aria-expanded={editing}
            >
              {editing ? "Close editor" : "Edit enquiry"}
            </button>
          ) : null}
        </div>
      </header>

      {editing && data.can.update ? (
        <div style={{ marginBottom: "1.5rem" }}>
          <EnquiryForm
            years={configuration.years}
            classes={configuration.classes}
            staff={configuration.staff}
            defaultYearId={enquiry.academicYearId}
            initial={{
              id: enquiry.id,
              studentFirstName: enquiry.studentFirstName,
              studentLastName: enquiry.studentLastName,
              academicYearId: enquiry.academicYearId,
              classId: enquiry.classId ?? "",
              guardianName: enquiry.guardianName,
              phone: enquiry.phone,
              email: enquiry.email ?? "",
              preferredContact: enquiry.preferredContact,
              source: enquiry.source,
              notes: enquiry.notes ?? "",
              assignedMembershipId: enquiry.assignedMembershipId ?? "",
              nextContactAt: enquiry.nextContactAt,
            }}
            onSaved={() => setEditing(false)}
            onCancel={() => setEditing(false)}
          />
        </div>
      ) : null}

      {enquiry.convertedApplicationId ? (
        <div className="notice notice--accent">
          <strong>Converted.</strong> This enquiry is linked to{" "}
          <Link
            to={href(
              `/app/school/admissions/applications/${enquiry.convertedApplicationId}`,
            )}
          >
            application {data.application?.reference ?? ""}
          </Link>
          {data.student ? (
            <>
              {" "}
              and student{" "}
              <Link to={href(`/app/school/students/${data.student.id}`)}>
                {data.student.admissionNumber}
              </Link>
              .
            </>
          ) : (
            "."
          )}
        </div>
      ) : null}

      <div className="overview-grid">
        <section className="panel">
          <div className="panel-head">
            <div>
              <h2 className="panel-title">Enquiry details</h2>
              <p className="panel-sub">
                Internal admissions information. Contact details are only visible
                to staff with admissions access.
              </p>
            </div>
          </div>
          <dl className="meta-grid">
            <div className="meta-item">
              <dt>Desired academic year</dt>
              <dd>{enquiry.yearName}</dd>
            </div>
            <div className="meta-item">
              <dt>Desired class</dt>
              <dd>{enquiry.className ?? "Not decided"}</dd>
            </div>
            <div className="meta-item">
              <dt>Source</dt>
              <dd>{enquiry.source.replace(/_/g, " ")}</dd>
            </div>
            <div className="meta-item">
              <dt>Preferred contact</dt>
              <dd>{enquiry.preferredContact}</dd>
            </div>
            <div className="meta-item">
              <dt>Assigned to</dt>
              <dd>{enquiry.assignedName ?? "Unassigned"}</dd>
            </div>
            <div className="meta-item">
              <dt>Next contact</dt>
              <dd>{formatDay(enquiry.nextContactAt)}</dd>
            </div>
            <div className="meta-item">
              <dt>Created</dt>
              <dd>{formatDateTime(enquiry.createdAt)}</dd>
            </div>
            <div className="meta-item">
              <dt>Last updated</dt>
              <dd>{formatDateTime(enquiry.updatedAt)}</dd>
            </div>
          </dl>
          <div className="panel" style={{ marginTop: "1rem", background: "#FFFDF8" }}>
            <div className="panel-head">
              <h3 className="panel-title">Internal notes</h3>
            </div>
            <p className="muted-small" style={{ whiteSpace: "pre-wrap" }}>
              {enquiry.notes ?? "No notes recorded yet."}
            </p>
          </div>
        </section>

        <div className="detail-stack">
          {data.can.update && allowed.length > 0 ? (
            <section className="panel">
              <div className="panel-head">
                <div>
                  <h2 className="panel-title">Update status</h2>
                  <p className="panel-sub">
                    Server-side workflow: only the next states below are accepted.
                  </p>
                </div>
              </div>
              <form className="stack-form" onSubmit={handleStatus}>
                <label className="field">
                  <span>Next status</span>
                  <select
                    value={nextStatus}
                    onChange={(event) => setNextStatus(event.target.value)}
                  >
                    <option value="">Choose a status</option>
                    {allowed.map((option) => (
                      <option key={option} value={option}>
                        {option.replace(/_/g, " ")}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span>Note (optional)</span>
                  <textarea
                    rows={2}
                    value={statusNote}
                    onChange={(event) => setStatusNote(event.target.value)}
                  />
                </label>
                <div className="form-actions">
                  <button
                    type="submit"
                    className="btn btn--primary btn--sm"
                    disabled={busy || !nextStatus}
                  >
                    {busy ? "Updating…" : "Update status"}
                  </button>
                </div>
              </form>
            </section>
          ) : null}

          {data.can.update ? (
            <section className="panel">
              <div className="panel-head">
                <div>
                  <h2 className="panel-title">Record a follow-up</h2>
                  <p className="panel-sub">
                    Add what happened and when the family should next be contacted.
                  </p>
                </div>
              </div>
              <form className="stack-form" onSubmit={handleNote}>
                <label className="field">
                  <span>Follow-up note</span>
                  <textarea
                    rows={3}
                    value={note}
                    onChange={(event) => setNote(event.target.value)}
                    placeholder="Called the family; requested a birth certificate…"
                    aria-invalid={Boolean(errors.note)}
                  />
                  <FieldError message={errors.note} />
                </label>
                <label className="field">
                  <span>Next contact date (optional)</span>
                  <input
                    type="date"
                    value={nextContact}
                    onChange={(event) => setNextContact(event.target.value)}
                  />
                </label>
                <div className="form-actions">
                  <button
                    type="submit"
                    className="btn btn--primary btn--sm"
                    disabled={busy || note.trim().length < 2}
                  >
                    {busy ? "Saving…" : "Save follow-up"}
                  </button>
                </div>
              </form>
            </section>
          ) : null}
        </div>
      </div>

      <section className="panel" style={{ marginTop: "1.5rem" }}>
        <div className="panel-head">
          <div>
            <h2 className="panel-title">Activity history</h2>
            <p className="panel-sub">
              Append-only enquiry events. Status changes and notes are audited.
            </p>
          </div>
        </div>
        <ActivityTimeline events={data.events} />
      </section>
    </>
  );
}
