import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useQuery } from "convex/react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { looksLikeConvexId } from "@/lib/ids";
import { PageLoading, PermissionNotice, useSchoolContext } from "../shared";
import { StudentForm, type StudentPrefill } from "./StudentForm";

export default function NewStudent() {
  const { organizationId, schoolId, can, href } = useSchoolContext();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const rawApplicationId = params.get("application");
  const applicationId =
    rawApplicationId && looksLikeConvexId(rawApplicationId)
      ? (rawApplicationId as Id<"admissionApplications">)
      : null;

  const configuration = useQuery(
    api.admissions.admissionsConfiguration,
    organizationId && schoolId ? { organizationId, schoolId } : "skip",
  );
  const applicationData = useQuery(
    api.admissions.application,
    organizationId && schoolId && applicationId
      ? { organizationId, schoolId, applicationId }
      : "skip",
  );

  if (!can("student.create")) {
    return (
      <>
        <header className="page-head">
          <div>
            <p className="page-eyebrow">Students</p>
            <h1 className="page-title">Register a student.</h1>
          </div>
        </header>
        <PermissionNotice action="register students" />
      </>
    );
  }

  if (
    configuration === undefined ||
    (applicationId && applicationData === undefined)
  ) {
    return <PageLoading label="Preparing registration…" />;
  }

  const application = applicationData?.application ?? null;
  const canLinkApplication = Boolean(
    applicationId && application && application.status === "approved",
  );

  const prefill: StudentPrefill | undefined = application
    ? {
        firstName: application.studentFirstName,
        middleName: application.studentMiddleName ?? "",
        lastName: application.studentLastName,
        preferredName: application.preferredName ?? "",
        dateOfBirth: application.dateOfBirth,
        gender: application.gender ?? "",
        guardianName: application.guardianName,
        guardianPhone: application.guardianPhone,
        guardianEmail: application.guardianEmail ?? "",
        guardianRelationship: application.guardianRelationship ?? "",
        academicYearId: application.academicYearId,
        classId: application.classId ?? "",
        ...(canLinkApplication ? { applicationId: application.id } : {}),
      }
    : undefined;

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">Students</p>
          <h1 className="page-title">Register a student.</h1>
          <p className="page-lead">
            Create a stable student record, link the family's guardians and assign
            a concurrency-safe admission number. Admission numbers are issued by the
            server, never calculated in the browser.
          </p>
        </div>
        <div className="page-head-actions">
          <Link className="btn btn--secondary btn--sm" to={href("/app/school/students")}>
            Student directory
          </Link>
        </div>
      </header>

      {application && !canLinkApplication ? (
        <div className="notice notice--error">
          <strong>Application not approved.</strong> Only an approved application
          can be converted to a student record. The form below will create a
          separate registration.{" "}
          <Link
            to={href(
              `/app/school/admissions/applications/${application.id}`,
            )}
          >
            Review the application
          </Link>
          .
        </div>
      ) : null}

      {canLinkApplication && application ? (
        <div className="notice notice--accent">
          <strong>Converting an approved application.</strong> {application.reference}{" "}
          · {application.studentName}. The application will be marked converted when
          this student is saved.
        </div>
      ) : null}

      <StudentForm
        prefill={prefill}
        requireGuardian={configuration.settings.requireGuardian}
        onSaved={(studentId) => {
          // The `application` param is consumed by this conversion: carrying it
          // onto the profile (and every `href()` link rendered there) would
          // keep re-attaching a spent application id across the workspace.
          const query = new URLSearchParams(params);
          query.delete("application");
          const search = query.toString();
          navigate(`/app/school/students/${studentId}${search ? `?${search}` : ""}`);
        }}
      />
    </>
  );
}
