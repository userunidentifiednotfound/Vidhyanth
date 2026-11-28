import { api } from "@/convex/_generated/api";
import { useQuery } from "convex/react";
import { PageLoading, formatDay, useSchoolContext } from "../../school/shared";
import { PortalEmpty, PortalHead, UnavailableModule } from "../shared";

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

export default function StudentAcademics() {
  const { organizationId, schoolId } = useSchoolContext();
  const data = useQuery(
    api.portals.studentOverview,
    organizationId && schoolId ? { organizationId, schoolId } : "skip",
  );

  if (!organizationId || !schoolId || data === undefined) {
    return <PageLoading label="Loading your academics…" />;
  }

  const enrollment = data.enrollment;

  return (
    <>
      <PortalHead
        eyebrow="Student workspace"
        title="My academics"
        lead="Your enrollment and academic-year information as held by the school."
      />

      {enrollment ? (
        <section className="record-panel">
          <div className="panel-head">
            <div>
              <h2 className="panel-title">Enrollment</h2>
              <p className="panel-sub">
                Your current placement for this academic year.
              </p>
            </div>
          </div>

          <dl className="record-grid">
            <RecordRow
              label="Academic year"
              value={enrollment.academicYearName ?? "—"}
            />
            <RecordRow
              label="Class"
              value={enrollment.className ?? "—"}
            />
            <RecordRow
              label="Section"
              value={enrollment.sectionName ?? <span className="muted-small">Not assigned</span>}
            />
            <RecordRow
              label="Enrolled on"
              value={formatDay(enrollment.enrollmentDate)}
            />
            <RecordRow
              label="Status"
              value={statusPill(enrollment.status)}
            />
          </dl>
        </section>
      ) : (
        <PortalEmpty
          title="No active enrollment"
          body="Your school has not recorded an active enrollment for you in the current academic year."
        />
      )}

      <UnavailableModule name="Timetable" />
      <UnavailableModule name="Attendance" />
    </>
  );
}
