import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { toast } from "sonner";
import { fieldErrorsOf } from "@/lib/errors";
import {
  errorText,
  FieldError,
  fromDateInput,
  toDateInput,
  useSchoolContext,
} from "../shared";

export interface GuardianInitial {
  fullName: string;
  relationship: string;
  phone: string;
  email: string;
  addressLine1: string;
  city: string;
  state: string;
  postalCode: string;
  isPrimary: boolean;
  isEmergency: boolean;
  isAuthorizedPickup: boolean;
}

interface GuardianDraft extends GuardianInitial {
  key: string;
}

export interface StudentFormInitial {
  id: Id<"students">;
  admissionNumber: string;
  studentNumber: string;
  firstName: string;
  middleName: string;
  lastName: string;
  preferredName: string;
  dateOfBirth: number | null;
  gender: string;
  primaryLanguage: string;
  phone: string;
  email: string;
  addressLine1: string;
  addressLine2: string;
  city: string;
  state: string;
  postalCode: string;
  country: string;
  emergencyContactName: string;
  emergencyContactPhone: string;
  emergencyContactRelationship: string;
  guardians: GuardianInitial[];
}

export interface StudentPrefill {
  firstName: string;
  middleName: string;
  lastName: string;
  preferredName: string;
  dateOfBirth: number | null;
  gender: string;
  guardianName: string;
  guardianPhone: string;
  guardianEmail: string;
  guardianRelationship: string;
  academicYearId?: string;
  classId?: string;
  applicationId?: Id<"admissionApplications">;
}

function newGuardian(primary: boolean): GuardianDraft {
  return {
    key: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
    fullName: "",
    relationship: "",
    phone: "",
    email: "",
    addressLine1: "",
    city: "",
    state: "",
    postalCode: "",
    isPrimary: primary,
    isEmergency: primary,
    isAuthorizedPickup: false,
  };
}

export function StudentForm({
  initial,
  prefill,
  requireGuardian,
  onSaved,
}: {
  initial?: StudentFormInitial;
  prefill?: StudentPrefill;
  requireGuardian: boolean;
  onSaved: (studentId: Id<"students">) => void;
}) {
  const { organizationId, schoolId, can } = useSchoolContext();
  const register = useMutation(api.students.registerStudent);
  const update = useMutation(api.students.updateStudent);
  const enrollmentOptions = useQuery(
    api.enrollments.enrollmentOptions,
    organizationId && schoolId && can("enrollment.read")
      ? { organizationId, schoolId }
      : "skip",
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [clientRequestId] = useState(() =>
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `req-${Date.now()}-${Math.random().toString(36).slice(2)}`,
  );
  const [draft, setDraft] = useState(() => {
    const source = initial ?? prefill;
    return {
      firstName: source?.firstName ?? "",
      middleName: source?.middleName ?? "",
      lastName: source?.lastName ?? "",
      preferredName: source?.preferredName ?? "",
      dateOfBirth: source?.dateOfBirth ? toDateInput(source.dateOfBirth) : "",
      gender: (source && "gender" in source ? source.gender : "") ?? "",
      primaryLanguage: initial?.primaryLanguage ?? "",
      phone: initial?.phone ?? "",
      email: initial?.email ?? "",
      addressLine1: initial?.addressLine1 ?? "",
      addressLine2: initial?.addressLine2 ?? "",
      city: initial?.city ?? "",
      state: initial?.state ?? "",
      postalCode: initial?.postalCode ?? "",
      country: initial?.country ?? "",
      emergencyContactName: initial?.emergencyContactName ?? "",
      emergencyContactPhone: initial?.emergencyContactPhone ?? "",
      emergencyContactRelationship:
        initial?.emergencyContactRelationship ?? "",
    };
  });
  const [guardians, setGuardians] = useState<GuardianDraft[]>(() => {
    if (initial) {
      return initial.guardians.map((guardian, index) => ({
        ...guardian,
        key: `existing-${index}`,
      }));
    }
    const seeded =
      prefill && (prefill.guardianName || prefill.guardianPhone)
        ? [
            {
              ...newGuardian(true),
              fullName: prefill.guardianName,
              phone: prefill.guardianPhone,
              email: prefill.guardianEmail,
              relationship: prefill.guardianRelationship,
            },
          ]
        : requireGuardian
          ? [newGuardian(true)]
          : [];
    return seeded;
  });
  const [enrollNow, setEnrollNow] = useState(false);
  const [enrollment, setEnrollment] = useState({
    academicYearId:
      prefill?.academicYearId ??
      enrollmentOptions?.years.find((year) => year.isActive)?.id ??
      "",
    classId: prefill?.classId ?? "",
    sectionId: "",
    enrollmentDate: "",
    enrollmentType: "new",
  });

  function set<K extends keyof typeof draft>(key: K, value: string) {
    setDraft((current) => ({ ...current, [key]: value }));
  }

  function updateGuardian(
    key: string,
    patch: Partial<GuardianDraft>,
  ) {
    setGuardians((current) =>
      current.map((guardian) =>
        guardian.key === key ? { ...guardian, ...patch } : guardian,
      ),
    );
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (busy || !organizationId || !schoolId) return;
    setBusy(true);
    setErrors({});
    try {
      const guardianPayload = guardians.map((guardian) => ({
        fullName: guardian.fullName,
        relationship: guardian.relationship,
        phone: guardian.phone,
        email: guardian.email,
        addressLine1: guardian.addressLine1,
        city: guardian.city,
        state: guardian.state,
        postalCode: guardian.postalCode,
        isPrimary: guardian.isPrimary,
        isEmergency: guardian.isEmergency,
        isAuthorizedPickup: guardian.isAuthorizedPickup,
      }));
      const payload = {
        organizationId,
        schoolId,
        firstName: draft.firstName,
        middleName: draft.middleName,
        lastName: draft.lastName,
        preferredName: draft.preferredName,
        dateOfBirth: draft.dateOfBirth ? fromDateInput(draft.dateOfBirth) : null,
        gender: draft.gender,
        primaryLanguage: draft.primaryLanguage,
        phone: draft.phone,
        email: draft.email,
        addressLine1: draft.addressLine1,
        addressLine2: draft.addressLine2,
        city: draft.city,
        state: draft.state,
        postalCode: draft.postalCode,
        country: draft.country,
        emergencyContactName: draft.emergencyContactName,
        emergencyContactPhone: draft.emergencyContactPhone,
        emergencyContactRelationship: draft.emergencyContactRelationship,
        guardians: guardianPayload,
      };

      if (initial) {
        await update({ ...payload, studentId: initial.id });
        toast.success("Student record updated");
        onSaved(initial.id);
        return;
      }

      const result = await register({
        ...payload,
        ...(prefill?.applicationId ? { applicationId: prefill.applicationId } : {}),
        clientRequestId,
        ...(enrollNow && enrollment.academicYearId && enrollment.classId && enrollment.sectionId
          ? {
              enrollment: {
                academicYearId: enrollment.academicYearId as Id<"academicYears">,
                classId: enrollment.classId as Id<"classes">,
                sectionId: enrollment.sectionId as Id<"sections">,
                enrollmentDate: enrollment.enrollmentDate
                  ? fromDateInput(enrollment.enrollmentDate)
                  : null,
                enrollmentType: enrollment.enrollmentType,
              },
            }
          : {}),
      });
      toast.success(
        result.duplicate
          ? "This registration was already saved"
          : `Student registered · ${result.admissionNumber}`,
      );
      onSaved(result.studentId);
    } catch (error) {
      const fields = fieldErrorsOf(error);
      setErrors(fields);
      toast.error(
        Object.keys(fields).length > 0
          ? Object.values(fields)[0]
          : errorText(error, "Could not save the student."),
      );
    } finally {
      setBusy(false);
    }
  }

  const classOptions = (enrollmentOptions?.classes ?? []).filter(
    (entry) => entry.academicYearId === enrollment.academicYearId,
  );
  const sectionOptions = (enrollmentOptions?.sections ?? []).filter(
    (entry) => entry.classId === enrollment.classId,
  );

  return (
    <form className="stack-form" onSubmit={handleSubmit} noValidate>
      {initial ? (
        <div className="panel">
          <dl className="meta-grid">
            <div className="meta-item">
              <dt>Admission number</dt>
              <dd>
                <code className="ticket-ref">{initial.admissionNumber}</code>
              </dd>
            </div>
            <div className="meta-item">
              <dt>Student ID</dt>
              <dd>
                <code className="ticket-ref">{initial.studentNumber}</code>
              </dd>
            </div>
          </dl>
          <p className="muted-small">
            Admission identifiers are permanent and cannot be edited here.
          </p>
        </div>
      ) : null}

      <section className="panel">
        <div className="panel-head">
          <div>
            <h2 className="panel-title">Student details</h2>
            <p className="panel-sub">
              Enter the legal name. Names are accepted in any script; digits and
              markup are rejected.
            </p>
          </div>
        </div>
        <div className="form-grid">
          <label className="field">
            <span>First name</span>
            <input
              value={draft.firstName}
              onChange={(event) => set("firstName", event.target.value)}
              required
              aria-invalid={Boolean(errors.firstName)}
            />
            <FieldError message={errors.firstName} />
          </label>
          <label className="field">
            <span>Middle name (optional)</span>
            <input
              value={draft.middleName}
              onChange={(event) => set("middleName", event.target.value)}
              aria-invalid={Boolean(errors.middleName)}
            />
            <FieldError message={errors.middleName} />
          </label>
          <label className="field">
            <span>Last name</span>
            <input
              value={draft.lastName}
              onChange={(event) => set("lastName", event.target.value)}
              required
              aria-invalid={Boolean(errors.lastName)}
            />
            <FieldError message={errors.lastName} />
          </label>
          <label className="field">
            <span>Preferred name (optional)</span>
            <input
              value={draft.preferredName}
              onChange={(event) => set("preferredName", event.target.value)}
            />
          </label>
          <label className="field">
            <span>Date of birth</span>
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
              placeholder="Configured by school policy"
            />
          </label>
          <label className="field">
            <span>Primary language (optional)</span>
            <input
              value={draft.primaryLanguage}
              onChange={(event) => set("primaryLanguage", event.target.value)}
            />
          </label>
        </div>
      </section>

      <section className="panel">
        <div className="panel-head">
          <div>
            <h2 className="panel-title">Contacts and address</h2>
            <p className="panel-sub">
              Optional where the school does not need it. Avoid entering sensitive
              information that is not used for administration.
            </p>
          </div>
        </div>
        <div className="form-grid">
          <label className="field">
            <span>Student phone (optional)</span>
            <input
              value={draft.phone}
              onChange={(event) => set("phone", event.target.value)}
              inputMode="tel"
              aria-invalid={Boolean(errors.phone)}
            />
            <FieldError message={errors.phone} />
          </label>
          <label className="field">
            <span>Student email (optional)</span>
            <input
              type="email"
              value={draft.email}
              onChange={(event) => set("email", event.target.value)}
              aria-invalid={Boolean(errors.email)}
            />
            <FieldError message={errors.email} />
          </label>
          <label className="field field--full">
            <span>Address line 1 (optional)</span>
            <input
              value={draft.addressLine1}
              onChange={(event) => set("addressLine1", event.target.value)}
            />
          </label>
          <label className="field field--full">
            <span>Address line 2 (optional)</span>
            <input
              value={draft.addressLine2}
              onChange={(event) => set("addressLine2", event.target.value)}
            />
          </label>
          <label className="field">
            <span>City</span>
            <input
              value={draft.city}
              onChange={(event) => set("city", event.target.value)}
            />
          </label>
          <label className="field">
            <span>State</span>
            <input
              value={draft.state}
              onChange={(event) => set("state", event.target.value)}
            />
          </label>
          <label className="field">
            <span>Postal code</span>
            <input
              value={draft.postalCode}
              onChange={(event) => set("postalCode", event.target.value)}
            />
          </label>
          <label className="field">
            <span>Country</span>
            <input
              value={draft.country}
              onChange={(event) => set("country", event.target.value)}
            />
          </label>
          <label className="field">
            <span>Emergency contact name</span>
            <input
              value={draft.emergencyContactName}
              onChange={(event) => set("emergencyContactName", event.target.value)}
            />
          </label>
          <label className="field">
            <span>Emergency contact phone</span>
            <input
              value={draft.emergencyContactPhone}
              onChange={(event) => set("emergencyContactPhone", event.target.value)}
              inputMode="tel"
            />
          </label>
          <label className="field">
            <span>Emergency contact relationship</span>
            <input
              value={draft.emergencyContactRelationship}
              onChange={(event) =>
                set("emergencyContactRelationship", event.target.value)
              }
            />
          </label>
        </div>
      </section>

      <section className="panel">
        <div className="panel-head">
          <div>
            <h2 className="panel-title">Parents and guardians</h2>
            <p className="panel-sub">
              Support any family structure. Mark one primary guardian; emergency
              and pickup flags are independent.
            </p>
          </div>
          <button
            type="button"
            className="btn btn--secondary btn--sm"
            onClick={() =>
              setGuardians((current) => [...current, newGuardian(current.length === 0)])
            }
            disabled={guardians.length >= 5}
          >
            Add guardian
          </button>
        </div>
        <FieldError message={errors.guardians} />
        {guardians.length === 0 ? (
          <p className="empty-table">
            No guardian added. {requireGuardian ? "At least one is required by this school." : ""}
          </p>
        ) : null}
        <div className="guardian-list">
          {guardians.map((guardian, index) => (
            <fieldset className="guardian-card" key={guardian.key}>
              <legend>Guardian {index + 1}</legend>
              <div className="form-grid">
                <label className="field">
                  <span>Full name</span>
                  <input
                    value={guardian.fullName}
                    onChange={(event) =>
                      updateGuardian(guardian.key, { fullName: event.target.value })
                    }
                    required
                    aria-invalid={Boolean(errors[`guardians.${index}`])}
                  />
                </label>
                <label className="field">
                  <span>Relationship</span>
                  <input
                    value={guardian.relationship}
                    onChange={(event) =>
                      updateGuardian(guardian.key, {
                        relationship: event.target.value,
                      })
                    }
                    placeholder="Mother, father, guardian…"
                    required
                  />
                </label>
                <label className="field">
                  <span>Phone</span>
                  <input
                    value={guardian.phone}
                    onChange={(event) =>
                      updateGuardian(guardian.key, { phone: event.target.value })
                    }
                    inputMode="tel"
                    required
                  />
                </label>
                <label className="field">
                  <span>Email (optional)</span>
                  <input
                    type="email"
                    value={guardian.email}
                    onChange={(event) =>
                      updateGuardian(guardian.key, { email: event.target.value })
                    }
                  />
                </label>
                <label className="field field--full">
                  <span>Address, if different (optional)</span>
                  <input
                    value={guardian.addressLine1}
                    onChange={(event) =>
                      updateGuardian(guardian.key, {
                        addressLine1: event.target.value,
                      })
                    }
                  />
                </label>
                <label className="field">
                  <span>City</span>
                  <input
                    value={guardian.city}
                    onChange={(event) =>
                      updateGuardian(guardian.key, { city: event.target.value })
                    }
                  />
                </label>
                <label className="field">
                  <span>State</span>
                  <input
                    value={guardian.state}
                    onChange={(event) =>
                      updateGuardian(guardian.key, { state: event.target.value })
                    }
                  />
                </label>
              </div>
              <div className="chip-row" style={{ marginTop: "0.75rem" }}>
                <label className="check-inline">
                  <input
                    type="radio"
                    name="primary-guardian"
                    checked={guardian.isPrimary}
                    onChange={() =>
                      setGuardians((current) =>
                        current.map((row) => ({
                          ...row,
                          isPrimary: row.key === guardian.key,
                        })),
                      )
                    }
                  />
                  <span>Primary guardian</span>
                </label>
                <label className="check-inline">
                  <input
                    type="checkbox"
                    checked={guardian.isEmergency}
                    onChange={(event) =>
                      updateGuardian(guardian.key, {
                        isEmergency: event.target.checked,
                      })
                    }
                  />
                  <span>Emergency contact</span>
                </label>
                <label className="check-inline">
                  <input
                    type="checkbox"
                    checked={guardian.isAuthorizedPickup}
                    onChange={(event) =>
                      updateGuardian(guardian.key, {
                        isAuthorizedPickup: event.target.checked,
                      })
                    }
                  />
                  <span>Authorized pickup</span>
                </label>
                <button
                  type="button"
                  className="table-action"
                  onClick={() =>
                    setGuardians((current) => {
                      const next = current.filter((row) => row.key !== guardian.key);
                      if (next.length > 0 && !next.some((row) => row.isPrimary)) {
                        next[0] = { ...next[0], isPrimary: true };
                      }
                      return next;
                    })
                  }
                >
                  Remove
                </button>
              </div>
              <FieldError message={errors[`guardians.${index}`]} />
            </fieldset>
          ))}
        </div>
      </section>

      {!initial && can("enrollment.create") ? (
        <section className="panel">
          <div className="panel-head">
            <div>
              <h2 className="panel-title">Academic placement</h2>
              <p className="panel-sub">
                Optionally enroll the student immediately. Capacity is enforced by
                the server, so two simultaneous enrollments cannot overfill a
                section.
              </p>
            </div>
          </div>
          <label className="check-inline">
            <input
              type="checkbox"
              checked={enrollNow}
              onChange={(event) => setEnrollNow(event.target.checked)}
            />
            <span>Enroll in a class now</span>
          </label>
          {enrollNow ? (
            <div className="form-grid" style={{ marginTop: "0.9rem" }}>
              <label className="field">
                <span>Academic year</span>
                <select
                  value={enrollment.academicYearId}
                  onChange={(event) =>
                    setEnrollment((current) => ({
                      ...current,
                      academicYearId: event.target.value,
                      classId: "",
                      sectionId: "",
                    }))
                  }
                >
                  <option value="">Choose a year</option>
                  {(enrollmentOptions?.years ?? []).map((year) => (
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
                  value={enrollment.classId}
                  onChange={(event) =>
                    setEnrollment((current) => ({
                      ...current,
                      classId: event.target.value,
                      sectionId: "",
                    }))
                  }
                >
                  <option value="">Choose a class</option>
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
                  value={enrollment.sectionId}
                  onChange={(event) =>
                    setEnrollment((current) => ({
                      ...current,
                      sectionId: event.target.value,
                    }))
                  }
                >
                  <option value="">Choose a section</option>
                  {sectionOptions.map((entry) => (
                    <option
                      key={entry.id}
                      value={entry.id}
                      disabled={
                        entry.capacity !== null && entry.occupied >= entry.capacity
                      }
                    >
                      {entry.name}
                      {entry.capacity !== null
                        ? ` · ${entry.occupied}/${entry.capacity}`
                        : ""}
                      {entry.capacity !== null && entry.occupied >= entry.capacity
                        ? " (full)"
                        : ""}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Enrollment date (optional)</span>
                <input
                  type="date"
                  value={enrollment.enrollmentDate}
                  onChange={(event) =>
                    setEnrollment((current) => ({
                      ...current,
                      enrollmentDate: event.target.value,
                    }))
                  }
                />
              </label>
              <label className="field">
                <span>Enrollment type</span>
                <select
                  value={enrollment.enrollmentType}
                  onChange={(event) =>
                    setEnrollment((current) => ({
                      ...current,
                      enrollmentType: event.target.value,
                    }))
                  }
                >
                  <option value="new">New admission</option>
                  <option value="transfer">Transfer</option>
                  <option value="promotion">Promotion</option>
                  <option value="repeating">Repeating</option>
                  <option value="other">Other</option>
                </select>
              </label>
            </div>
          ) : null}
        </section>
      ) : null}

      {prefill?.applicationId ? (
        <p className="muted-small">
          This registration is linked to the approved application and will mark it
          as converted when saved.
        </p>
      ) : null}

      <div className="form-actions form-actions--sticky">
        <button
          type="submit"
          className="btn btn--primary"
          disabled={busy || !can(initial ? "student.update" : "student.create")}
        >
          {busy
            ? "Saving…"
            : initial
              ? "Save student details"
              : "Register student"}
        </button>
      </div>
    </form>
  );
}
