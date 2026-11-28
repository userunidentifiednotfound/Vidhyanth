import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useQuery } from "convex/react";
import { Link, useNavigate, useParams } from "react-router";
import { looksLikeConvexId } from "@/lib/ids";
import { PageLoading, PermissionNotice, useSchoolContext } from "../shared";
import { StudentForm, type StudentFormInitial } from "./StudentForm";

export default function EditStudent() {
  const { studentId } = useParams<{ studentId: string }>();
  const id = looksLikeConvexId(studentId) ? (studentId as Id<"students">) : null;
  const { organizationId, schoolId, can, href } = useSchoolContext();
  const navigate = useNavigate();

  const data = useQuery(
    api.students.student,
    id && organizationId && schoolId
      ? { organizationId, schoolId, studentId: id }
      : "skip",
  );
  const configuration = useQuery(
    api.admissions.admissionsConfiguration,
    organizationId && schoolId ? { organizationId, schoolId } : "skip",
  );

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

  if (data === undefined || configuration === undefined) {
    return <PageLoading label="Loading student…" />;
  }

  if (!can("student.update") || data.student.status === "archived") {
    return (
      <>
        <header className="page-head">
          <div>
            <p className="page-eyebrow">Students</p>
            <h1 className="page-title">Edit student.</h1>
          </div>
        </header>
        <PermissionNotice action="edit this student record" />
        <div className="actions-row" style={{ marginTop: "1rem" }}>
          <Link
            className="btn btn--secondary btn--sm"
            to={href(`/app/school/students/${data.student.id}`)}
          >
            Back to profile
          </Link>
        </div>
      </>
    );
  }

  const initial: StudentFormInitial = {
    id: data.student.id,
    admissionNumber: data.student.admissionNumber,
    studentNumber: data.student.studentNumber,
    firstName: data.student.firstName,
    middleName: data.student.middleName ?? "",
    lastName: data.student.lastName,
    preferredName: data.student.preferredName ?? "",
    dateOfBirth: data.student.dateOfBirth,
    gender: data.student.gender ?? "",
    primaryLanguage: data.student.primaryLanguage ?? "",
    phone: data.student.phone ?? "",
    email: data.student.email ?? "",
    addressLine1: data.student.addressLine1 ?? "",
    addressLine2: data.student.addressLine2 ?? "",
    city: data.student.city ?? "",
    state: data.student.state ?? "",
    postalCode: data.student.postalCode ?? "",
    country: data.student.country ?? "",
    emergencyContactName: data.student.emergencyContactName ?? "",
    emergencyContactPhone: data.student.emergencyContactPhone ?? "",
    emergencyContactRelationship:
      data.student.emergencyContactRelationship ?? "",
    guardians: data.guardians.map((guardian) => ({
      fullName: guardian.fullName,
      relationship: guardian.relationship,
      phone: guardian.phone,
      email: guardian.email ?? "",
      addressLine1: guardian.addressLine1 ?? "",
      city: guardian.city ?? "",
      state: guardian.state ?? "",
      postalCode: guardian.postalCode ?? "",
      isPrimary: guardian.isPrimary,
      isEmergency: guardian.isEmergency,
      isAuthorizedPickup: guardian.isAuthorizedPickup,
    })),
  };

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">Students</p>
          <h1 className="page-title">Edit {data.student.fullName}.</h1>
          <p className="page-lead">
            Admission number and student ID are immutable. Historical enrollment and
            admissions records are not changed here.
          </p>
        </div>
        <div className="page-head-actions">
          <Link
            className="btn btn--secondary btn--sm"
            to={href(`/app/school/students/${data.student.id}`)}
          >
            Back to profile
          </Link>
        </div>
      </header>

      <StudentForm
        initial={initial}
        requireGuardian={configuration.settings.requireGuardian}
        onSaved={(studentId) => navigate(href(`/app/school/students/${studentId}`))}
      />
    </>
  );
}
