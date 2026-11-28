import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { Link, useParams } from "react-router";
import { toast } from "sonner";
import { looksLikeConvexId } from "@/lib/ids";
import {
  errorText,
  formatDateTime,
  formatDay,
  PageLoading,
  PermissionNotice,
  StatusPill,
  useSchoolContext,
} from "../shared";

const TABS = [
  ["overview", "Overview"],
  ["personal", "Personal details"],
  ["guardians", "Guardians"],
  ["addresses", "Addresses & emergency"],
  ["enrollment", "Enrollment history"],
  ["admissions", "Admissions history"],
  ["documents", "Documents"],
  ["activity", "Activity"],
] as const;

type TabKey = (typeof TABS)[number][0];

export default function StudentDetail() {
  const { studentId } = useParams<{ studentId: string }>();
  const id = looksLikeConvexId(studentId) ? (studentId as Id<"students">) : null;
  const { organizationId, schoolId, can, href } = useSchoolContext();
  const [tab, setTab] = useState<TabKey>("overview");
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  const data = useQuery(
    api.students.student,
    id && organizationId && schoolId
      ? { organizationId, schoolId, studentId: id }
      : "skip",
  );
  const setStatus = useMutation(api.students.setStudentStatus);
  const generatePhotoUploadUrl = useMutation(
    api.students.generateStudentPhotoUploadUrl,
  );
  const savePhoto = useMutation(api.students.setStudentPhoto);
  const removePhoto = useMutation(api.students.removeStudentPhoto);
  const [photoBusy, setPhotoBusy] = useState(false);

  if (!can("student.read")) {
    return <PermissionNotice action="view student profiles" />;
  }
  if (!id) {
    return (
      <div className="empty-state">
        <h2>Student not found</h2>
        <Link className="btn btn--secondary btn--sm" to={href("/app/school/students")}>
          Back to students
        </Link>
      </div>
    );
  }
  if (data === undefined) {
    return <PageLoading label="Loading student…" />;
  }

  const student = data.student;
  const currentPlacement = data.enrollments.find((entry) => entry.status === "active");
  const primaryGuardian = data.guardians.find((entry) => entry.isPrimary);

  async function handlePhoto(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || !id || !organizationId || !schoolId) return;
    setPhotoBusy(true);
    try {
      const { uploadUrl } = await generatePhotoUploadUrl({
        organizationId,
        schoolId,
        studentId: id,
      });
      const response = await fetch(uploadUrl, {
        method: "POST",
        headers: { "Content-Type": file.type || "application/octet-stream" },
        body: file,
      });
      if (!response.ok) throw new Error("upload failed");
      const { storageId } = (await response.json()) as {
        storageId: Id<"_storage">;
      };
      await savePhoto({ organizationId, schoolId, studentId: id, storageId });
      toast.success("Photo updated.");
    } catch (error) {
      toast.error(errorText(error, "The photo was not saved."));
    } finally {
      setPhotoBusy(false);
    }
  }

  async function handleRemovePhoto() {
    if (!id || !organizationId || !schoolId || photoBusy) return;
    setPhotoBusy(true);
    try {
      await removePhoto({ organizationId, schoolId, studentId: id });
      toast.success("Photo removed.");
    } catch (error) {
      toast.error(errorText(error, "The photo was not removed."));
    } finally {
      setPhotoBusy(false);
    }
  }

  async function handleArchive(next: "archived" | "active") {
    if (!id || busy) return;
    if (next === "archived" && reason.trim().length < 3) {
      toast.error("Record a short reason for archiving.");
      return;
    }
    setBusy(true);
    try {
      await setStatus({
        organizationId: organizationId!,
        schoolId: schoolId!,
        studentId: id,
        status: next,
        reason: next === "archived" ? reason.trim() : undefined,
      });
      toast.success(next === "archived" ? "Student archived" : "Student restored");
      setArchiveOpen(false);
      setReason("");
    } catch (error) {
      toast.error(errorText(error, "Could not change the student status."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">
            <Link className="breadcrumb-link" to={href("/app/school/students")}>
              Students
            </Link>{" "}
            / {student.admissionNumber}
          </p>
          <h1 className="page-title">{student.fullName}</h1>
          <p className="page-lead">
            Student ID {student.studentNumber}
            {currentPlacement
              ? ` · ${currentPlacement.yearName} · ${currentPlacement.className} ${currentPlacement.sectionName}`
              : " · No active placement"}
          </p>
        </div>
        <div className="page-head-actions">
          <StatusPill status={student.status} />
          {data.can.update ? (
            <Link
              className="btn btn--secondary btn--sm"
              to={href(`/app/school/students/${student.id}/edit`)}
            >
              Edit details
            </Link>
          ) : null}
          {data.can.enroll && student.status === "active" ? (
            <Link
              className="btn btn--secondary btn--sm"
              to={href(`/app/school/enrollments?student=${student.id}`)}
            >
              Enrollment
            </Link>
          ) : null}
          {data.can.archive ? (
            student.status === "archived" ? (
              <button
                type="button"
                className="btn btn--primary btn--sm"
                onClick={() => handleArchive("active")}
                disabled={busy}
              >
                {busy ? "Restoring…" : "Restore student"}
              </button>
            ) : (
              <button
                type="button"
                className="btn btn--danger-outline btn--sm"
                onClick={() => setArchiveOpen((current) => !current)}
                aria-expanded={archiveOpen}
              >
                Archive
              </button>
            )
          ) : null}
        </div>
      </header>

      {student.status === "archived" ? (
        <div className="notice notice--error">
          <strong>Archived.</strong>{" "}
          {student.archivedReason ?? "No reason recorded."}{" "}
          {student.archivedAt ? `Archived ${formatDateTime(student.archivedAt)}.` : ""}{" "}
          Historical records are retained; the profile is read-only until restored.
        </div>
      ) : null}

      {archiveOpen && student.status !== "archived" ? (
        <div className="panel stack-form" style={{ marginBottom: "1.5rem" }}>
          <div className="panel-head">
            <div>
              <h2 className="panel-title">Archive this student</h2>
              <p className="panel-sub">
                Archival is soft: the record, guardians and enrollment history stay
                in place and can be restored by an authorized administrator.
              </p>
            </div>
          </div>
          <label className="field">
            <span>Reason</span>
            <input
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder="Family relocated; records retained for transfer."
            />
          </label>
          <div className="form-actions">
            <button
              type="button"
              className="btn btn--danger-outline btn--sm"
              onClick={() => handleArchive("archived")}
              disabled={busy}
            >
              {busy ? "Archiving…" : "Confirm archive"}
            </button>
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              onClick={() => setArchiveOpen(false)}
              disabled={busy}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : null}

      <div className="tab-strip" role="tablist" aria-label="Student profile sections">
        {TABS.map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            className={`tab-btn${tab === key ? " is-active" : ""}`}
            onClick={() => setTab(key)}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "overview" ? (
        <>
          <div className="overview-grid">
            <section className="panel">
              <div className="panel-head">
                <div>
                  <h2 className="panel-title">Student summary</h2>
                  <p className="panel-sub">
                    Stable identifiers and the current academic placement.
                  </p>
                </div>
              </div>
              <dl className="meta-grid">
                <div className="meta-item">
                  <dt>Admission number</dt>
                  <dd>
                    <code className="ticket-ref">{student.admissionNumber}</code>
                  </dd>
                </div>
                <div className="meta-item">
                  <dt>Student ID</dt>
                  <dd>
                    <code className="ticket-ref">{student.studentNumber}</code>
                  </dd>
                </div>
                <div className="meta-item">
                  <dt>Status</dt>
                  <dd>{student.status}</dd>
                </div>
                <div className="meta-item">
                  <dt>Registered</dt>
                  <dd>{formatDay(student.createdAt)}</dd>
                </div>
                <div className="meta-item">
                  <dt>Academic year</dt>
                  <dd>{currentPlacement?.yearName ?? "Not placed"}</dd>
                </div>
                <div className="meta-item">
                  <dt>Class / section</dt>
                  <dd>
                    {currentPlacement
                      ? `${currentPlacement.className} · ${currentPlacement.sectionName}`
                      : "Not placed"}
                  </dd>
                </div>
                <div className="meta-item">
                  <dt>Primary guardian</dt>
                  <dd>
                    {primaryGuardian
                      ? `${primaryGuardian.fullName} · ${primaryGuardian.phone}`
                      : "Not recorded"}
                  </dd>
                </div>
                <div className="meta-item">
                  <dt>Guardians</dt>
                  <dd>{data.guardians.length}</dd>
                </div>
              </dl>
            </section>

            <section className="panel">
              <div className="panel-head">
                <div>
                  <h2 className="panel-title">Admissions</h2>
                  <p className="panel-sub">
                    Applications linked to this student record.
                  </p>
                </div>
              </div>
              {data.admissions.length === 0 ? (
                <p className="empty-table">
                  No admissions application is linked. The student may have been
                  registered directly.
                </p>
              ) : (
                <ul className="attention-list">
                  {data.admissions.map((entry) => (
                    <li key={entry.id}>
                      <Link
                        to={href(
                          `/app/school/admissions/applications/${entry.id}`,
                        )}
                      >
                        {entry.reference} · {entry.yearName} ·{" "}
                        {entry.status.replace(/_/g, " ")}
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="panel">
              <div className="panel-head">
                <div>
                  <h2 className="panel-title">ID card photo</h2>
                  <p className="panel-sub">
                    Printed on the student ID card. A square, front-facing photo
                    at least 600px wide works best.
                  </p>
                </div>
              </div>
              <div className="student-photo">
                {student.photoUrl ? (
                  <img
                    src={student.photoUrl}
                    alt={`${student.fullName} ID photo`}
                  />
                ) : (
                  <span aria-hidden="true">
                    {student.firstName.charAt(0)}
                    {student.lastName.charAt(0)}
                  </span>
                )}
              </div>
              {data.can.update ? (
                <div className="form-actions" style={{ marginTop: "1rem" }}>
                  <label className="btn btn--secondary btn--sm">
                    {photoBusy
                      ? "Uploading…"
                      : student.photoUrl
                        ? "Replace photo"
                        : "Upload photo"}
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      onChange={handlePhoto}
                      disabled={photoBusy}
                      hidden
                    />
                  </label>
                  {student.photoUrl ? (
                    <button
                      type="button"
                      className="btn btn--secondary btn--sm"
                      onClick={handleRemovePhoto}
                      disabled={photoBusy}
                    >
                      Remove
                    </button>
                  ) : null}
                </div>
              ) : null}
            </section>
          </div>

          <section className="panel" style={{ marginTop: "1.5rem" }}>
            <div className="panel-head">
              <div>
                <h2 className="panel-title">Later modules</h2>
                <p className="panel-sub">
                  These are intentionally not implemented in Phase 5. No placeholder
                  records or fabricated results are shown.
                </p>
              </div>
            </div>
            <div className="workspace-grid">
              {["Attendance", "Fees", "Examinations", "Timetable"].map((label) => (
                <div className="workspace-card" key={label}>
                  <strong>{label}</strong>
                  <span>Not enabled yet</span>
                  <small>
                    Data will attach to this stable student profile when the module
                    ships.
                  </small>
                </div>
              ))}
            </div>
          </section>
        </>
      ) : null}

      {tab === "personal" ? (
        <section className="panel">
          <div className="panel-head">
            <div>
              <h2 className="panel-title">Personal details</h2>
              <p className="panel-sub">
                Only fields needed for school administration are collected.
              </p>
            </div>
          </div>
          <dl className="meta-grid">
            <div className="meta-item">
              <dt>First name</dt>
              <dd>{student.firstName}</dd>
            </div>
            <div className="meta-item">
              <dt>Middle name</dt>
              <dd>{student.middleName ?? "—"}</dd>
            </div>
            <div className="meta-item">
              <dt>Last name</dt>
              <dd>{student.lastName}</dd>
            </div>
            <div className="meta-item">
              <dt>Preferred name</dt>
              <dd>{student.preferredName ?? "—"}</dd>
            </div>
            <div className="meta-item">
              <dt>Date of birth</dt>
              <dd>{formatDay(student.dateOfBirth)}</dd>
            </div>
            <div className="meta-item">
              <dt>Gender</dt>
              <dd>{student.gender ?? "Not provided"}</dd>
            </div>
            <div className="meta-item">
              <dt>Primary language</dt>
              <dd>{student.primaryLanguage ?? "—"}</dd>
            </div>
            <div className="meta-item">
              <dt>Student phone</dt>
              <dd>{student.phone ?? "—"}</dd>
            </div>
            <div className="meta-item">
              <dt>Student email</dt>
              <dd>{student.email ?? "—"}</dd>
            </div>
            <div className="meta-item">
              <dt>Last updated</dt>
              <dd>{formatDateTime(student.updatedAt)}</dd>
            </div>
          </dl>
        </section>
      ) : null}

      {tab === "guardians" ? (
        <section className="panel">
          <div className="panel-head">
            <div>
              <h2 className="panel-title">Parents and guardians</h2>
              <p className="panel-sub">
                Visible only to staff with student access.
              </p>
            </div>
          </div>
          {data.guardians.length === 0 ? (
            <div className="empty-state empty-state--compact">
              <h2>No guardians recorded</h2>
              <p>Add a guardian from the edit form.</p>
            </div>
          ) : (
            <div className="overview-grid">
              {data.guardians.map((guardian) => (
                <div className="panel panel--flat" key={guardian.id}>
                  <div className="panel-head">
                    <div>
                      <h3 className="panel-title">{guardian.fullName}</h3>
                      <p className="panel-sub">{guardian.relationship}</p>
                    </div>
                    {guardian.isPrimary ? (
                      <span className="chip chip--accent">Primary</span>
                    ) : null}
                  </div>
                  <dl className="meta-grid">
                    <div className="meta-item">
                      <dt>Phone</dt>
                      <dd>{guardian.phone}</dd>
                    </div>
                    <div className="meta-item">
                      <dt>Email</dt>
                      <dd>{guardian.email ?? "—"}</dd>
                    </div>
                    <div className="meta-item">
                      <dt>Emergency contact</dt>
                      <dd>{guardian.isEmergency ? "Yes" : "No"}</dd>
                    </div>
                    <div className="meta-item">
                      <dt>Authorized pickup</dt>
                      <dd>{guardian.isAuthorizedPickup ? "Yes" : "No"}</dd>
                    </div>
                    <div className="meta-item">
                      <dt>Address</dt>
                      <dd>
                        {[guardian.addressLine1, guardian.city, guardian.state, guardian.postalCode]
                          .filter(Boolean)
                          .join(", ") || "Same as student"}
                      </dd>
                    </div>
                  </dl>
                </div>
              ))}
            </div>
          )}
        </section>
      ) : null}

      {tab === "addresses" ? (
        <section className="panel">
          <div className="panel-head">
            <div>
              <h2 className="panel-title">Addresses and emergency contacts</h2>
              <p className="panel-sub">
                Residential address and the people to contact in an emergency.
              </p>
            </div>
          </div>
          <dl className="meta-grid">
            <div className="meta-item">
              <dt>Address</dt>
              <dd>
                {[student.addressLine1, student.addressLine2, student.city, student.state, student.postalCode, student.country]
                  .filter(Boolean)
                  .join(", ") || "Not recorded"}
              </dd>
            </div>
            <div className="meta-item">
              <dt>Emergency contact</dt>
              <dd>{student.emergencyContactName ?? "Not recorded"}</dd>
            </div>
            <div className="meta-item">
              <dt>Emergency phone</dt>
              <dd>{student.emergencyContactPhone ?? "—"}</dd>
            </div>
            <div className="meta-item">
              <dt>Emergency relationship</dt>
              <dd>{student.emergencyContactRelationship ?? "—"}</dd>
            </div>
          </dl>
        </section>
      ) : null}

      {tab === "enrollment" ? (
        <section className="panel">
          <div className="panel-head">
            <div>
              <h2 className="panel-title">Enrollment history</h2>
              <p className="panel-sub">
                Each academic year keeps its own record; earlier placements are
                never overwritten.
              </p>
            </div>
          </div>
          {data.enrollments.length === 0 ? (
            <div className="empty-state empty-state--compact">
              <h2>No enrollments yet</h2>
              <p>
                A student must be enrolled into a class and section for an academic
                year.
              </p>
            </div>
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th scope="col">Academic year</th>
                    <th scope="col">Class</th>
                    <th scope="col">Section</th>
                    <th scope="col">Enrollment date</th>
                    <th scope="col">Type</th>
                    <th scope="col">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {data.enrollments.map((entry) => (
                    <tr key={entry.id}>
                      <td className="cell-name">{entry.yearName}</td>
                      <td className="cell-sub">{entry.className}</td>
                      <td className="cell-sub">{entry.sectionName}</td>
                      <td className="cell-sub">{formatDay(entry.enrollmentDate)}</td>
                      <td className="cell-sub">
                        {entry.enrollmentType.replace(/_/g, " ")}
                      </td>
                      <td>
                        <StatusPill status={entry.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : null}

      {tab === "admissions" ? (
        <section className="panel">
          <div className="panel-head">
            <div>
              <h2 className="panel-title">Admissions history</h2>
              <p className="panel-sub">
                The application that produced this student record.
              </p>
            </div>
          </div>
          {data.admissions.length === 0 ? (
            <p className="empty-table">
              No application is linked. This student was registered directly.
            </p>
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th scope="col">Reference</th>
                    <th scope="col">Academic year</th>
                    <th scope="col">Submitted</th>
                    <th scope="col">Decision</th>
                    <th scope="col">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {data.admissions.map((entry) => (
                    <tr key={entry.id}>
                      <td>
                        <Link
                          className="cell-name"
                          to={href(
                            `/app/school/admissions/applications/${entry.id}`,
                          )}
                        >
                          {entry.reference}
                        </Link>
                      </td>
                      <td className="cell-sub">{entry.yearName}</td>
                      <td className="cell-sub">
                        {formatDay(entry.submittedAt)}
                      </td>
                      <td className="cell-sub">{formatDay(entry.decisionAt)}</td>
                      <td>
                        <StatusPill status={entry.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : null}

      {tab === "documents" ? (
        <section className="panel">
          <div className="panel-head">
            <div>
              <h2 className="panel-title">Document checklist</h2>
              <p className="panel-sub">
                Requirement status from the linked application. No file contents
                are stored in this phase.
              </p>
            </div>
          </div>
          {data.documents.length === 0 ? (
            <p className="empty-table">
              No checklist is available for this student.
            </p>
          ) : (
            <ul className="check-list">
              {data.documents.map((document) => (
                <li className="check-item" key={document.id}>
                  <div>
                    <span className="cell-name">{document.name}</span>
                    <div className="cell-sub">
                      {document.applicationReference} ·{" "}
                      {document.required ? "Required" : "Optional"}
                    </div>
                  </div>
                  <StatusPill status={document.status} />
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}

      {tab === "activity" ? (
        <section className="panel">
          <div className="panel-head">
            <div>
              <h2 className="panel-title">Activity</h2>
              <p className="panel-sub">
                Recent audited actions on this student record.
              </p>
            </div>
          </div>
          {data.activity.length === 0 ? (
            <p className="empty-table">No activity recorded yet.</p>
          ) : (
            <ul className="audit-entry-list">
              {data.activity.map((entry) => (
                <li className="audit-entry" key={entry.id}>
                  <div className="audit-time">{formatDateTime(entry.createdAt)}</div>
                  <div className="audit-body">
                    <div className="audit-action">{entry.action}</div>
                  </div>
                  <span className={`audit-outcome ${entry.outcome}`}>
                    {entry.outcome}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}
    </>
  );
}
