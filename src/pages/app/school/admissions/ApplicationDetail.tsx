import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { Link, useParams } from "react-router";
import { toast } from "sonner";
import { looksLikeConvexId } from "@/lib/ids";
import { fieldErrorsOf } from "@/lib/errors";
import {
  errorText,
  FieldError,
  formatDateTime,
  formatDay,
  PageLoading,
  PermissionNotice,
  StatusPill,
  useSchoolContext,
} from "../shared";
import { ActivityTimeline, ApplicationForm } from "./shared";

const ACTION_LABELS: Record<string, string> = {
  submitted: "Submit application",
  under_review: "Start review",
  documents_required: "Request documents",
  approved: "Approve application",
  waitlisted: "Waitlist application",
  rejected: "Reject application",
  withdrawn: "Withdraw application",
};

const IMPORTANT = new Set(["approved", "waitlisted", "rejected", "withdrawn"]);

export default function ApplicationDetail() {
  const { applicationId } = useParams<{ applicationId: string }>();
  const id = looksLikeConvexId(applicationId)
    ? (applicationId as Id<"admissionApplications">)
    : null;
  const { organizationId, schoolId, can, href } = useSchoolContext();
  const [editing, setEditing] = useState(false);
  const [pendingStatus, setPendingStatus] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [busyDocument, setBusyDocument] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});

  const data = useQuery(
    api.admissions.application,
    id && organizationId && schoolId
      ? { organizationId, schoolId, applicationId: id }
      : "skip",
  );
  const configuration = useQuery(
    api.admissions.admissionsConfiguration,
    organizationId && schoolId ? { organizationId, schoolId } : "skip",
  );
  const transition = useMutation(api.admissions.transitionApplication);
  const setDocument = useMutation(api.admissions.setApplicationDocument);

  if (!can("admissions.read")) {
    return <PermissionNotice action="review admissions applications" />;
  }
  if (!id) {
    return (
      <div className="empty-state">
        <h2>Application not found</h2>
        <Link
          className="btn btn--secondary btn--sm"
          to={href("/app/school/admissions/applications")}
        >
          Back to applications
        </Link>
      </div>
    );
  }
  if (data === undefined || configuration === undefined) {
    return <PageLoading label="Loading application…" />;
  }

  const application = data.application;
  const requiredDocuments = data.documents.filter((entry) => entry.required);
  const completedDocuments = requiredDocuments.filter((entry) =>
    ["verified", "waived"].includes(entry.status),
  ).length;

  async function applyTransition(toStatus: string) {
    if (!id || busy) return;
    setBusy(true);
    setErrors({});
    try {
      await transition({
        organizationId: organizationId!,
        schoolId: schoolId!,
        applicationId: id,
        toStatus,
        reason: reason.trim() || undefined,
      });
      toast.success("Application updated");
      setPendingStatus("");
      setReason("");
    } catch (error) {
      const fields = fieldErrorsOf(error);
      setErrors(fields);
      toast.error(
        Object.keys(fields).length > 0
          ? fields.reason ?? "Please review the decision."
          : errorText(error, "Could not update the application."),
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleDocument(documentId: string, status: string) {
    if (!id || busyDocument) return;
    setBusyDocument(documentId);
    try {
      await setDocument({
        organizationId: organizationId!,
        schoolId: schoolId!,
        applicationId: id,
        documentId: documentId as Id<"applicationDocuments">,
        status,
      });
      toast.success("Checklist updated");
    } catch (error) {
      toast.error(errorText(error, "Could not update the checklist."));
    } finally {
      setBusyDocument("");
    }
  }

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">
            <Link
              className="breadcrumb-link"
              to={href("/app/school/admissions/applications")}
            >
              Applications
            </Link>{" "}
            / {application.reference}
          </p>
          <h1 className="page-title">{application.studentName}</h1>
          <p className="page-lead">
            {application.yearName}
            {application.className ? ` · ${application.className}` : ""} ·
            Guardian {application.guardianName}
          </p>
        </div>
        <div className="page-head-actions">
          <StatusPill status={application.status} />
          {data.can.update &&
          !["rejected", "withdrawn", "converted"].includes(application.status) ? (
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              onClick={() => setEditing((current) => !current)}
              aria-expanded={editing}
            >
              {editing ? "Close editor" : "Edit details"}
            </button>
          ) : null}
        </div>
      </header>

      {editing && data.can.update ? (
        <div style={{ marginBottom: "1.5rem" }}>
          <ApplicationForm
            years={configuration.years}
            classes={configuration.classes}
            defaultYearId={application.academicYearId}
            initial={{
              id: application.id,
              studentFirstName: application.studentFirstName,
              studentMiddleName: application.studentMiddleName ?? "",
              studentLastName: application.studentLastName,
              preferredName: application.preferredName ?? "",
              dateOfBirth: application.dateOfBirth,
              gender: application.gender ?? "",
              academicYearId: application.academicYearId,
              classId: application.classId ?? "",
              guardianName: application.guardianName,
              guardianRelationship: application.guardianRelationship ?? "",
              guardianPhone: application.guardianPhone,
              guardianEmail: application.guardianEmail ?? "",
              reviewNotes: application.reviewNotes ?? "",
            }}
            onSaved={() => setEditing(false)}
            onCancel={() => setEditing(false)}
          />
        </div>
      ) : null}

      {application.status === "approved" ? (
        <div className="notice notice--accent">
          <strong>Approved and ready to register.</strong>{" "}
          {data.can.registerStudent ? (
            <Link
              to={href(
                `/app/school/students/new?application=${application.id}`,
              )}
            >
              Create the student record and enroll them
            </Link>
          ) : (
            "Ask an admissions administrator with student registration permission to create the student record."
          )}
        </div>
      ) : null}

      {data.student ? (
        <div className="notice">
          <strong>Converted.</strong> This application now belongs to{" "}
          <Link to={href(`/app/school/students/${data.student.id}`)}>
            student {data.student.admissionNumber}
          </Link>
          . {data.enquiry ? (
            <>
              Source enquiry:{" "}
              <Link
                to={href(
                  `/app/school/admissions/enquiries/${data.enquiry.id}`,
                )}
              >
                {data.enquiry.reference}
              </Link>
              .
            </>
          ) : null}
        </div>
      ) : data.enquiry ? (
        <div className="notice">
          <strong>Source enquiry:</strong>{" "}
          <Link
            to={href(`/app/school/admissions/enquiries/${data.enquiry.id}`)}
          >
            {data.enquiry.reference}
          </Link>
        </div>
      ) : null}

      <div className="overview-grid">
        <section className="panel">
          <div className="panel-head">
            <div>
              <h2 className="panel-title">Applicant summary</h2>
              <p className="panel-sub">
                Guardian contact is visible only inside the school workspace.
              </p>
            </div>
          </div>
          <dl className="meta-grid">
            <div className="meta-item">
              <dt>Reference</dt>
              <dd>
                <code className="ticket-ref">{application.reference}</code>
              </dd>
            </div>
            <div className="meta-item">
              <dt>Date of birth</dt>
              <dd>{formatDay(application.dateOfBirth)}</dd>
            </div>
            <div className="meta-item">
              <dt>Gender</dt>
              <dd>{application.gender ?? "Not provided"}</dd>
            </div>
            <div className="meta-item">
              <dt>Preferred name</dt>
              <dd>{application.preferredName ?? "—"}</dd>
            </div>
            <div className="meta-item">
              <dt>Guardian</dt>
              <dd>
                {application.guardianName}
                {application.guardianRelationship
                  ? ` · ${application.guardianRelationship}`
                  : ""}
              </dd>
            </div>
            <div className="meta-item">
              <dt>Guardian phone</dt>
              <dd>{application.guardianPhone}</dd>
            </div>
            <div className="meta-item">
              <dt>Guardian email</dt>
              <dd>{application.guardianEmail ?? "—"}</dd>
            </div>
            <div className="meta-item">
              <dt>Assigned reviewer</dt>
              <dd>{application.reviewerName ?? "Not assigned"}</dd>
            </div>
            <div className="meta-item">
              <dt>Submitted</dt>
              <dd>{formatDateTime(application.submittedAt)}</dd>
            </div>
            <div className="meta-item">
              <dt>Decision</dt>
              <dd>
                {application.decisionAt
                  ? formatDateTime(application.decisionAt)
                  : "Pending"}
              </dd>
            </div>
          </dl>
          {application.decisionReason ? (
            <div className="notice" style={{ marginTop: "1rem" }}>
              <strong>Decision reason:</strong> {application.decisionReason}
            </div>
          ) : null}
          <div className="panel" style={{ marginTop: "1rem", background: "#FFFDF8" }}>
            <div className="panel-head">
              <h3 className="panel-title">Internal review notes</h3>
            </div>
            <p className="muted-small" style={{ whiteSpace: "pre-wrap" }}>
              {application.reviewNotes ?? "No internal notes recorded."}
            </p>
          </div>
        </section>

        <div className="detail-stack">
          <section className="panel">
            <div className="panel-head">
              <div>
                <h2 className="panel-title">Document checklist</h2>
                <p className="panel-sub">
                  {completedDocuments}/{requiredDocuments.length} required items
                  verified or waived. Metadata only — no files are stored in this
                  phase.
                </p>
              </div>
            </div>
            {data.documents.length === 0 ? (
              <div className="empty-state empty-state--compact">
                <h2>No requirements configured</h2>
                <p>
                  Add document requirements in admissions settings. New
                  applications receive the checklist automatically.
                </p>
              </div>
            ) : (
              <ul className="check-list">
                {data.documents.map((document) => (
                  <li key={document.id} className="check-item">
                    <div>
                      <span className="cell-name">{document.name}</span>
                      <div className="cell-sub">
                        {document.required ? "Required" : "Optional"}
                        {document.note ? ` · ${document.note}` : ""}
                      </div>
                    </div>
                    {data.can.review ? (
                      <select
                        className="table-filter"
                        aria-label={`Status for ${document.name}`}
                        value={document.status}
                        disabled={busyDocument === document.id}
                        onChange={(event) =>
                          handleDocument(document.id, event.target.value)
                        }
                      >
                        <option value="pending">Pending</option>
                        <option value="received">Received</option>
                        <option value="verified">Verified</option>
                        <option value="waived">Waived</option>
                      </select>
                    ) : (
                      <StatusPill status={document.status} />
                    )}
                  </li>
                ))}
              </ul>
            )}
            <p className="muted-small" style={{ marginTop: "0.75rem" }}>
              File upload is not enabled because no private storage integration is
              configured. The checklist records requirement status only.
            </p>
          </section>

          {data.transitions.length > 0 ? (
            <section className="panel">
              <div className="panel-head">
                <div>
                  <h2 className="panel-title">Decision</h2>
                  <p className="panel-sub">
                    Only transitions your roles allow and the workflow accepts are
                    listed.
                  </p>
                </div>
              </div>
              {pendingStatus ? (
                <div className="stack-form">
                  <p className="muted-small">
                    Confirm{" "}
                    <strong>{ACTION_LABELS[pendingStatus] ?? pendingStatus}</strong>
                    {IMPORTANT.has(pendingStatus)
                      ? ". This decision is recorded in the review history."
                      : "."}
                  </p>
                  <label className="field">
                    <span>
                      Reason{" "}
                      {["rejected", "withdrawn"].includes(pendingStatus)
                        ? "(required)"
                        : "(optional)"}
                    </span>
                    <textarea
                      rows={3}
                      value={reason}
                      onChange={(event) => setReason(event.target.value)}
                      aria-invalid={Boolean(errors.reason)}
                    />
                    <FieldError message={errors.reason} />
                  </label>
                  <div className="actions-row">
                    <button
                      type="button"
                      className="btn btn--primary btn--sm"
                      onClick={() => applyTransition(pendingStatus)}
                      disabled={busy}
                    >
                      {busy ? "Saving…" : "Confirm decision"}
                    </button>
                    <button
                      type="button"
                      className="btn btn--secondary btn--sm"
                      onClick={() => {
                        setPendingStatus("");
                        setReason("");
                        setErrors({});
                      }}
                      disabled={busy}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              ) : (
                <div className="actions-row">
                  {data.transitions.map((option) => (
                    <button
                      key={option}
                      type="button"
                      className={
                        option === "rejected" || option === "withdrawn"
                          ? "btn btn--danger-outline btn--sm"
                          : "btn btn--secondary btn--sm"
                      }
                      onClick={() => {
                        if (IMPORTANT.has(option)) {
                          setPendingStatus(option);
                          setReason("");
                        } else {
                          setReason("");
                          setPendingStatus(option);
                        }
                      }}
                    >
                      {ACTION_LABELS[option] ?? option.replace(/_/g, " ")}
                    </button>
                  ))}
                </div>
              )}
            </section>
          ) : (
            <section className="panel">
              <div className="panel-head">
                <h2 className="panel-title">Decision</h2>
              </div>
              <p className="muted-small">
                {application.status === "converted"
                  ? "This application has been converted to a student record."
                  : "No further transitions are available with your permissions or from this status."}
              </p>
            </section>
          )}
        </div>
      </div>

      <section className="panel" style={{ marginTop: "1.5rem" }}>
        <div className="panel-head">
          <div>
            <h2 className="panel-title">Review history</h2>
            <p className="panel-sub">
              Submission, review, decisions and document updates, in order.
            </p>
          </div>
        </div>
        <ActivityTimeline
          events={data.events}
          emptyLabel="No review activity yet."
        />
      </section>
    </>
  );
}
