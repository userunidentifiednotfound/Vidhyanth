import { api } from "@/convex/_generated/api";
import { useMutation, useQuery } from "convex/react";
import { fieldErrorsOf } from "@/lib/errors";
import { useState } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import {
  errorText,
  FieldError,
  formatDateTime,
  PageLoading,
  StatusPill,
  useSchoolContext,
  useUnsavedWarning,
} from "./shared";

const TIMEZONES = [
  "Asia/Kolkata",
  "Asia/Dubai",
  "Asia/Singapore",
  "Asia/Kathmandu",
  "Asia/Dhaka",
  "Asia/Colombo",
  "Europe/London",
  "Europe/Paris",
  "America/New_York",
  "America/Chicago",
  "America/Denver",
  "America/Los_Angeles",
  "Australia/Sydney",
  "Africa/Nairobi",
  "UTC",
];

interface ProfileFormState {
  name: string;
  displayName: string;
  code: string;
  schoolType: string;
  board: string;
  addressLine1: string;
  addressLine2: string;
  city: string;
  state: string;
  postalCode: string;
  country: string;
  email: string;
  phone: string;
  website: string;
  timezone: string;
  defaultLanguage: string;
  adminContactName: string;
  adminContactEmail: string;
  adminContactPhone: string;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function validate(form: ProfileFormState): Record<string, string> {
  const errors: Record<string, string> = {};
  if (form.name.trim().length < 2) {
    errors.name = "Enter the official school name.";
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,23}$/.test(form.code.trim())) {
    errors.code = "Use letters, numbers, hyphens or underscores (max 24).";
  }
  if (!form.timezone.trim()) errors.timezone = "Choose a time zone.";
  if (form.defaultLanguage.trim().length < 2) {
    errors.defaultLanguage = "Enter the default language.";
  }
  if (form.email.trim() && !EMAIL_RE.test(form.email.trim())) {
    errors.email = "Enter a valid email address.";
  }
  if (
    form.adminContactEmail.trim() &&
    !EMAIL_RE.test(form.adminContactEmail.trim())
  ) {
    errors.adminContactEmail = "Enter a valid email address.";
  }
  if (form.website.trim()) {
    try {
      const parsed = new URL(form.website.trim());
      if (!["http:", "https:"].includes(parsed.protocol)) throw new Error();
    } catch {
      errors.website = "Enter a full URL starting with https://";
    }
  }
  if (form.phone.trim() && !/^[+0-9()\-\s]{6,32}$/.test(form.phone.trim())) {
    errors.phone = "Enter a valid contact number.";
  }
  return errors;
}

export default function SchoolProfile() {
  const { organizationId, schoolId, search } = useSchoolContext();
  const data = useQuery(
    api.school.profile,
    organizationId && schoolId ? { organizationId, schoolId } : "skip",
  );

  if (data === undefined) {
    return <PageLoading label="Loading school profile…" />;
  }

  const initial: ProfileFormState = {
    name: data.school.name,
    displayName: data.school.displayName,
    code: data.school.code,
    schoolType: data.school.schoolType,
    board: data.school.board,
    addressLine1: data.school.addressLine1,
    addressLine2: data.school.addressLine2,
    city: data.school.city,
    state: data.school.state,
    postalCode: data.school.postalCode,
    country: data.school.country,
    email: data.school.email,
    phone: data.school.phone,
    website: data.school.website,
    timezone: data.school.timezone || "Asia/Kolkata",
    defaultLanguage: data.school.defaultLanguage || "English",
    adminContactName: data.school.adminContactName,
    adminContactEmail: data.school.adminContactEmail,
    adminContactPhone: data.school.adminContactPhone,
  };

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">School profile</p>
          <h1 className="page-title">The institution behind the workspace.</h1>
          <p className="page-lead">
            Official identity, location, contacts and regional defaults. These
            details appear on future admissions, fee and examination documents.
          </p>
        </div>
        <div className="school-head-meta">
          <div className="school-head-name">
            <span className="school-head-label">Organization</span>
            <span className="school-head-value">{data.organization.name}</span>
          </div>
          <StatusPill status={data.school.status} />
        </div>
      </header>

      <div className="profile-progress">
        <div>
          <span className="school-strip-label">Profile completion</span>
          <strong>{data.profile.percent}%</strong>
        </div>
        <div
          className="setup-progress"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={data.profile.percent}
          aria-label="School profile completion"
        >
          <span style={{ width: `${data.profile.percent}%` }} />
        </div>
        <p className="muted-small">
          {data.profile.complete
            ? "All required details are on file."
            : `Still needed: ${data.profile.missing.join(", ")}.`}
        </p>
      </div>

      {data.canEdit ? (
        <ProfileForm
          key={data.school.updatedAt}
          organizationId={organizationId!}
          schoolId={schoolId!}
          initial={initial}
          status={data.school.status}
          updatedAt={data.school.updatedAt}
        />
      ) : (
        <>
          <div className="notice" role="status">
            <strong>Read-only profile.</strong> Your roles do not include{" "}
            <code>school.update</code>, so fields cannot be changed. Ask a
            school owner or administrator if something is incorrect.
          </div>
          <section className="panel">
            <div className="panel-head">
              <div>
                <h2 className="panel-title">School details</h2>
                <p className="panel-sub">
                  Last updated {formatDateTime(data.school.updatedAt)}.
                </p>
              </div>
            </div>
            <dl className="meta-grid">
              <div className="meta-item">
                <dt>Official name</dt>
                <dd>{data.school.name}</dd>
              </div>
              <div className="meta-item">
                <dt>Display name</dt>
                <dd>{data.school.displayName || "—"}</dd>
              </div>
              <div className="meta-item">
                <dt>School code</dt>
                <dd className="meta-subtle">{data.school.code || "—"}</dd>
              </div>
              <div className="meta-item">
                <dt>Type</dt>
                <dd>{data.school.schoolType || "—"}</dd>
              </div>
              <div className="meta-item">
                <dt>Board / curriculum</dt>
                <dd>{data.school.board || "—"}</dd>
              </div>
              <div className="meta-item">
                <dt>Location</dt>
                <dd>
                  {[data.school.city, data.school.state, data.school.country]
                    .filter(Boolean)
                    .join(", ") || "—"}
                </dd>
              </div>
              <div className="meta-item">
                <dt>Official email</dt>
                <dd>{data.school.email || "—"}</dd>
              </div>
              <div className="meta-item">
                <dt>Contact number</dt>
                <dd>{data.school.phone || "—"}</dd>
              </div>
              <div className="meta-item">
                <dt>Timezone</dt>
                <dd className="meta-subtle">{data.school.timezone || "—"}</dd>
              </div>
              <div className="meta-item">
                <dt>Default language</dt>
                <dd>{data.school.defaultLanguage || "—"}</dd>
              </div>
              <div className="meta-item">
                <dt>Administrative contact</dt>
                <dd>
                  {data.school.adminContactName || "—"}
                  {data.school.adminContactEmail
                    ? ` · ${data.school.adminContactEmail}`
                    : ""}
                </dd>
              </div>
              <div className="meta-item">
                <dt>Website</dt>
                <dd className="meta-subtle">{data.school.website || "—"}</dd>
              </div>
            </dl>
            <Link
              className="btn btn--secondary btn--sm"
              to={`/app/school/settings${search}`}
            >
              View school settings
            </Link>
          </section>
        </>
      )}
    </>
  );
}

function ProfileForm({
  organizationId,
  schoolId,
  initial,
  status,
  updatedAt,
}: {
  organizationId: NonNullable<
    ReturnType<typeof useSchoolContext>["organizationId"]
  >;
  schoolId: NonNullable<ReturnType<typeof useSchoolContext>["schoolId"]>;
  initial: ProfileFormState;
  status: string;
  updatedAt: number;
}) {
  const updateProfile = useMutation(api.school.updateProfile);
  const [form, setForm] = useState<ProfileFormState>(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const dirty = (Object.keys(initial) as (keyof ProfileFormState)[]).some(
    (key) => form[key] !== initial[key],
  );
  useUnsavedWarning(dirty);

  function set<K extends keyof ProfileFormState>(
    key: K,
    value: ProfileFormState[K],
  ) {
    setForm((current) => ({ ...current, [key]: value }));
    setErrors((current) => {
      if (!current[key]) return current;
      const next = { ...current };
      delete next[key];
      return next;
    });
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;

    const clientErrors = validate(form);
    if (Object.keys(clientErrors).length > 0) {
      setErrors(clientErrors);
      setFormError("Please review the highlighted fields.");
      const first = Object.keys(clientErrors)[0];
      document.getElementById(`profile-${first}`)?.focus();
      return;
    }

    setSaving(true);
    setErrors({});
    setFormError(null);
    try {
      const result = await updateProfile({
        organizationId,
        schoolId,
        ...form,
      });
      toast.success(
        result.changed.length > 0
          ? "School profile updated."
          : "No changes to save.",
      );
    } catch (error) {
      const fields = fieldErrorsOf(error);
      setErrors(fields);
      setFormError(errorText(error, "The profile could not be saved."));
      toast.error("Profile changes were not saved.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="panel stack-form" onSubmit={handleSubmit} noValidate>
      <div className="panel-head">
        <div>
          <h2 className="panel-title">Institution details</h2>
          <p className="panel-sub">
            Codes, contact details and locale. Fields marked with an asterisk
            are required for a complete profile.
          </p>
        </div>
        <span className="chip chip--muted">
          Last saved {formatDateTime(updatedAt)}
        </span>
      </div>

      {formError ? (
        <div className="notice notice--error" role="alert">
          {formError}
        </div>
      ) : null}

      <fieldset className="form-section">
        <legend>Identity</legend>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="profile-name">
              Official school name <span className="required">*</span>
            </label>
            <input
              id="profile-name"
              value={form.name}
              onChange={(event) => set("name", event.target.value)}
              aria-invalid={Boolean(errors.name)}
              autoComplete="organization"
            />
            <FieldError message={errors.name} />
          </div>
          <div className="field">
            <label htmlFor="profile-displayName">Display name</label>
            <input
              id="profile-displayName"
              value={form.displayName}
              onChange={(event) => set("displayName", event.target.value)}
              placeholder="Shorter name used in the workspace"
              aria-invalid={Boolean(errors.displayName)}
            />
            <FieldError message={errors.displayName} />
          </div>
          <div className="field">
            <label htmlFor="profile-code">
              School code <span className="required">*</span>
            </label>
            <input
              id="profile-code"
              value={form.code}
              onChange={(event) => set("code", event.target.value)}
              placeholder="e.g. RPS-001"
              aria-invalid={Boolean(errors.code)}
              autoCapitalize="characters"
            />
            <p className="field-hint">
              Unique within your organization. Used on future records.
            </p>
            <FieldError message={errors.code} />
          </div>
          <div className="field">
            <label htmlFor="profile-schoolType">School type</label>
            <input
              id="profile-schoolType"
              list="school-type-options"
              value={form.schoolType}
              onChange={(event) => set("schoolType", event.target.value)}
              placeholder="K-12, Primary, Higher Secondary…"
            />
            <datalist id="school-type-options">
              <option value="Pre-school" />
              <option value="Primary" />
              <option value="Middle" />
              <option value="Secondary" />
              <option value="Higher Secondary" />
              <option value="K-12" />
              <option value="Vocational" />
            </datalist>
          </div>
          <div className="field field--full">
            <label htmlFor="profile-board">Education board / curriculum</label>
            <input
              id="profile-board"
              list="board-options"
              value={form.board}
              onChange={(event) => set("board", event.target.value)}
              placeholder="CBSE, ICSE, IB, State Board…"
            />
            <datalist id="board-options">
              <option value="CBSE" />
              <option value="CISCE / ICSE" />
              <option value="IB" />
              <option value="Cambridge IGCSE" />
              <option value="State Board" />
            </datalist>
            <p className="field-hint">
              Optional. Leave blank if your school is not board-affiliated.
            </p>
          </div>
        </div>
      </fieldset>

      <fieldset className="form-section">
        <legend>Location</legend>
        <div className="form-grid">
          <div className="field field--full">
            <label htmlFor="profile-addressLine1">Address line 1</label>
            <input
              id="profile-addressLine1"
              value={form.addressLine1}
              onChange={(event) => set("addressLine1", event.target.value)}
              autoComplete="address-line1"
            />
          </div>
          <div className="field field--full">
            <label htmlFor="profile-addressLine2">Address line 2</label>
            <input
              id="profile-addressLine2"
              value={form.addressLine2}
              onChange={(event) => set("addressLine2", event.target.value)}
              autoComplete="address-line2"
            />
          </div>
          <div className="field">
            <label htmlFor="profile-city">City</label>
            <input
              id="profile-city"
              value={form.city}
              onChange={(event) => set("city", event.target.value)}
              autoComplete="address-level2"
            />
          </div>
          <div className="field">
            <label htmlFor="profile-state">State</label>
            <input
              id="profile-state"
              value={form.state}
              onChange={(event) => set("state", event.target.value)}
              autoComplete="address-level1"
            />
          </div>
          <div className="field">
            <label htmlFor="profile-postalCode">Postal code</label>
            <input
              id="profile-postalCode"
              value={form.postalCode}
              onChange={(event) => set("postalCode", event.target.value)}
              autoComplete="postal-code"
            />
          </div>
          <div className="field">
            <label htmlFor="profile-country">Country</label>
            <input
              id="profile-country"
              value={form.country}
              onChange={(event) => set("country", event.target.value)}
              autoComplete="country-name"
            />
          </div>
        </div>
      </fieldset>

      <fieldset className="form-section">
        <legend>Contact</legend>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="profile-email">Official email</label>
            <input
              id="profile-email"
              type="email"
              value={form.email}
              onChange={(event) => set("email", event.target.value)}
              aria-invalid={Boolean(errors.email)}
              autoComplete="email"
            />
            <FieldError message={errors.email} />
          </div>
          <div className="field">
            <label htmlFor="profile-phone">Contact number</label>
            <input
              id="profile-phone"
              value={form.phone}
              onChange={(event) => set("phone", event.target.value)}
              aria-invalid={Boolean(errors.phone)}
              autoComplete="tel"
            />
            <FieldError message={errors.phone} />
          </div>
          <div className="field field--full">
            <label htmlFor="profile-website">Website</label>
            <input
              id="profile-website"
              value={form.website}
              onChange={(event) => set("website", event.target.value)}
              placeholder="https://school.example"
              aria-invalid={Boolean(errors.website)}
            />
            <FieldError message={errors.website} />
          </div>
        </div>
      </fieldset>

      <fieldset className="form-section">
        <legend>Regional defaults</legend>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="profile-timezone">
              Timezone <span className="required">*</span>
            </label>
            <select
              id="profile-timezone"
              value={form.timezone}
              onChange={(event) => set("timezone", event.target.value)}
              aria-invalid={Boolean(errors.timezone)}
            >
              {!TIMEZONES.includes(form.timezone) && form.timezone ? (
                <option value={form.timezone}>{form.timezone}</option>
              ) : null}
              {TIMEZONES.map((zone) => (
                <option key={zone} value={zone}>
                  {zone}
                </option>
              ))}
            </select>
            <FieldError message={errors.timezone} />
          </div>
          <div className="field">
            <label htmlFor="profile-defaultLanguage">
              Default language <span className="required">*</span>
            </label>
            <input
              id="profile-defaultLanguage"
              value={form.defaultLanguage}
              onChange={(event) => set("defaultLanguage", event.target.value)}
              aria-invalid={Boolean(errors.defaultLanguage)}
            />
            <FieldError message={errors.defaultLanguage} />
          </div>
        </div>
      </fieldset>

      <fieldset className="form-section">
        <legend>Administrative contact</legend>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="profile-adminContactName">Contact name</label>
            <input
              id="profile-adminContactName"
              value={form.adminContactName}
              onChange={(event) => set("adminContactName", event.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="profile-adminContactEmail">Contact email</label>
            <input
              id="profile-adminContactEmail"
              type="email"
              value={form.adminContactEmail}
              onChange={(event) => set("adminContactEmail", event.target.value)}
              aria-invalid={Boolean(errors.adminContactEmail)}
            />
            <FieldError message={errors.adminContactEmail} />
          </div>
          <div className="field">
            <label htmlFor="profile-adminContactPhone">Contact phone</label>
            <input
              id="profile-adminContactPhone"
              value={form.adminContactPhone}
              onChange={(event) => set("adminContactPhone", event.target.value)}
            />
          </div>
        </div>
      </fieldset>

      <fieldset className="form-section">
        <legend>Status</legend>
        <div className="status-readonly">
          <div>
            <span className="school-strip-label">School status</span>
            <StatusPill status={status} />
          </div>
          <p className="muted-small">
            Activation and suspension are controlled by Vidhyanth platform
            administrators. School staff cannot change this from the workspace.
          </p>
        </div>
      </fieldset>

      <div className="form-actions form-actions--sticky">
        <button
          type="submit"
          className="btn btn--primary btn--sm"
          disabled={saving || !dirty}
          aria-busy={saving}
        >
          <span className="btn-label">
            {saving ? "Saving profile" : "Save changes"}
          </span>
          <span className="btn-arrow" aria-hidden="true">
            ↗
          </span>
        </button>
        <button
          type="button"
          className="btn btn--secondary btn--sm"
          disabled={!dirty || saving}
          onClick={() => {
            setForm(initial);
            setErrors({});
            setFormError(null);
          }}
        >
          Discard changes
        </button>
        {dirty ? (
          <span className="muted-small">Unsaved changes</span>
        ) : (
          <span className="muted-small">Everything is saved</span>
        )}
      </div>
    </form>
  );
}
