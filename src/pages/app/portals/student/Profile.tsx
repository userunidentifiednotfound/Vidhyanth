import { api } from "@/convex/_generated/api";
import { useQuery } from "convex/react";
import {
  PageLoading,
  formatDay,
  useSchoolContext,
} from "../../school/shared";
import { PortalHead } from "../shared";

function RecordRow({
  label,
  value,
}: {
  label: React.ReactNode;
  value: React.ReactNode;
}) {
  return (
    <div>
      <dt className="record-label">{label}</dt>
      <dd className="record-value">{value}</dd>
    </div>
  );
}

function statusPill(status: string, label?: string) {
  return (
    <span className={`status-pill ${status}`}>
      {label ?? status.replace(/_/g, " ")}
    </span>
  );
}

export default function StudentProfile() {
  const { organizationId, schoolId, href } = useSchoolContext();
  const data = useQuery(
    api.portals.studentOverview,
    organizationId && schoolId ? { organizationId, schoolId } : "skip",
  );
  const account = useQuery(api.account.profile);

  if (!organizationId || !schoolId || data === undefined) {
    return <PageLoading label="Loading your profile…" />;
  }

  const student = data.student;
  const enrollment = data.enrollment;

  return (
    <>
      <PortalHead
        eyebrow="Student workspace"
        title="My profile"
        lead="Your student record as held by the school. Official fields such as admission number, enrollment and school can only be changed by the school office."
      />

      <section className="record-panel">
        <div className="panel-head">
          <div>
            <h2 className="panel-title">Student record</h2>
            <p className="panel-sub">
              The official details the school keeps for you.
            </p>
          </div>
        </div>

        <dl className="record-grid">
          <RecordRow
            label="Full name"
            value={student.name ?? "—"}
          />
          <RecordRow
            label="Preferred name"
            value={student.preferredName ?? <span className="muted-small">Not set</span>}
          />
          <RecordRow
            label="Admission number"
            value={student.admissionNumber ?? "—"}
          />
          <RecordRow
            label="Student number"
            value={student.studentNumber ?? "—"}
          />
          <RecordRow
            label="Date of birth"
            value={formatDay(student.dateOfBirth)}
          />
          <RecordRow
            label="Gender"
            value={student.gender ?? <span className="muted-small">Not recorded</span>}
          />
          <RecordRow
            label="Email on record"
            value={student.email ?? "—"}
          />
          <RecordRow
            label="Account status"
            value={statusPill(student.status)}
          />
          <RecordRow
            label="Current class"
            value={
              enrollment
                ? `${enrollment.className} — ${enrollment.sectionName}
                  <span className="record-sub">${enrollment.academicYearName} · ${enrollment.status}</span>`
                : <span className="muted-small">No active enrollment</span>
            }
          />
        </dl>
      </section>

      {account ? (
        <section className="record-panel">
          <div className="panel-head">
            <div>
              <h2 className="panel-title">Account</h2>
              <p className="panel-sub">
                Your Vidhyanth sign-in details.
              </p>
            </div>
          </div>

          <dl className="record-grid">
            <RecordRow
              label="Sign-in email"
              value={
                <>
                  {account.email}
                  {account.emailVerified
                    ? statusPill("active", "verified")
                    : statusPill("draft", "unverified")}
                </>
              }
            />
            <RecordRow
              label="Account name"
              value={account.name ?? "—"}
            />
          </dl>

          <p className="record-note">
            Password and sessions are managed on the{" "}
            <a href={href("/app/account")}>Account &amp; Security</a> page.
            Changing your account name here does not change your official
            student record.
          </p>
        </section>
      ) : null}
    </>
  );
}
