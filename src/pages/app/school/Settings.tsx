import { api } from "@/convex/_generated/api";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { fieldErrorsOf } from "@/lib/errors";
import { useState } from "react";
import { Link, useLocation } from "react-router";
import { toast } from "sonner";
import {
  errorText,
  FieldError,
  formatDateTime,
  PageLoading,
  PermissionNotice,
  useSchoolContext,
  useUnsavedWarning,
} from "./shared";

const LOCALES = [
  "en-IN",
  "en-GB",
  "en-US",
  "hi-IN",
  "ta-IN",
  "te-IN",
  "kn-IN",
  "ml-IN",
  "mr-IN",
  "bn-IN",
  "gu-IN",
];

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

const TERM_STRUCTURES = [
  { value: "terms", label: "Terms" },
  { value: "semesters", label: "Semesters" },
  { value: "trimesters", label: "Trimesters" },
];

type SettingsData = FunctionReturnType<typeof api.school.settings>;

function SettingsForm({
  organizationId,
  schoolId,
  data,
}: {
  organizationId: NonNullable<
    ReturnType<typeof useSchoolContext>["organizationId"]
  >;
  schoolId: NonNullable<ReturnType<typeof useSchoolContext>["schoolId"]>;
  data: SettingsData;
}) {
  const updateSettings = useMutation(api.school.updateSettings);
  const location = useLocation();
  const initial = {
    defaultLocale: data.settings.defaultLocale,
    timezone: data.settings.timezone || "Asia/Kolkata",
    termStructure: data.settings.termStructure,
    gradeNaming: data.settings.gradeNaming,
    sectionNaming: data.settings.sectionNaming,
    subjectNotes: data.settings.subjectNotes,
    communicationLanguage: data.settings.communicationLanguage,
    notifyInvitations: data.settings.notifyInvitations,
    notifyCalendar: data.settings.notifyCalendar,
  };
  const [form, setForm] = useState(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const dirty =
    form.defaultLocale !== initial.defaultLocale ||
    form.timezone !== initial.timezone ||
    form.termStructure !== initial.termStructure ||
    form.gradeNaming !== initial.gradeNaming ||
    form.sectionNaming !== initial.sectionNaming ||
    form.subjectNotes !== initial.subjectNotes ||
    form.communicationLanguage !== initial.communicationLanguage ||
    form.notifyInvitations !== initial.notifyInvitations ||
    form.notifyCalendar !== initial.notifyCalendar;
  useUnsavedWarning(dirty && data.canManage);

  function set<K extends keyof typeof form>(key: K, value: (typeof form)[K]) {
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
    if (saving || !data.canManage) return;
    if (form.gradeNaming.trim().length < 2 || form.sectionNaming.trim().length < 2) {
      setErrors({
        gradeNaming: form.gradeNaming.trim().length < 2 ? "Enter a grade label." : "",
        sectionNaming:
          form.sectionNaming.trim().length < 2 ? "Enter a section label." : "",
      });
      setFormError("Please review the highlighted fields.");
      return;
    }

    setSaving(true);
    setErrors({});
    setFormError(null);
    try {
      const result = await updateSettings({ organizationId, schoolId, ...form });
      toast.success(
        result.changed.length > 0
          ? "School settings saved."
          : "No changes to save.",
      );
    } catch (error) {
      setErrors(fieldErrorsOf(error));
      setFormError(errorText(error, "The settings could not be saved."));
    } finally {
      setSaving(false);
    }
  }

  const disabled = !data.canManage || saving;

  return (
    <form className="stack-form" onSubmit={handleSubmit} noValidate>
      {formError ? (
        <div className="notice notice--error" role="alert">
          {formError}
        </div>
      ) : null}

      <section className="panel" aria-labelledby="institutional-title">
        <div className="panel-head">
          <div>
            <h2 className="panel-title" id="institutional-title">
              Institutional settings
            </h2>
            <p className="panel-sub">
              Identity and contact fields live on the{" "}
              <Link to={`/app/school/profile${location.search}`}>
                school profile
              </Link>
              . These defaults control how the workspace presents dates and
              language.
            </p>
          </div>
        </div>

        <div className="form-grid">
          <div className="field">
            <label htmlFor="settings-locale">Default locale</label>
            <select
              id="settings-locale"
              value={form.defaultLocale}
              onChange={(event) => set("defaultLocale", event.target.value)}
              disabled={disabled}
              aria-invalid={Boolean(errors.defaultLocale)}
            >
              {!LOCALES.includes(form.defaultLocale) && form.defaultLocale ? (
                <option value={form.defaultLocale}>{form.defaultLocale}</option>
              ) : null}
              {LOCALES.map((locale) => (
                <option key={locale} value={locale}>
                  {locale}
                </option>
              ))}
            </select>
            <FieldError message={errors.defaultLocale} />
          </div>
          <div className="field">
            <label htmlFor="settings-timezone">Timezone</label>
            <select
              id="settings-timezone"
              value={form.timezone}
              onChange={(event) => set("timezone", event.target.value)}
              disabled={disabled}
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
        </div>
      </section>

      <section className="panel" aria-labelledby="academic-defaults-title">
        <div className="panel-head">
          <div>
            <h2 className="panel-title" id="academic-defaults-title">
              Academic defaults
            </h2>
            <p className="panel-sub">
              Labels used across academic pages. Changing them does not rename
              existing records.
            </p>
          </div>
        </div>

        <div className="form-grid">
          <div className="field">
            <label htmlFor="settings-termStructure">Term structure</label>
            <select
              id="settings-termStructure"
              value={form.termStructure}
              onChange={(event) =>
                set(
                  "termStructure",
                  event.target.value as
                    | "terms"
                    | "semesters"
                    | "trimesters",
                )
              }
              disabled={disabled}
              aria-invalid={Boolean(errors.termStructure)}
            >
              {TERM_STRUCTURES.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
            <p className="field-hint">
              Used as a label when creating academic periods.
            </p>
            <FieldError message={errors.termStructure} />
          </div>
          <div className="field">
            <label htmlFor="settings-gradeNaming">Grade naming</label>
            <input
              id="settings-gradeNaming"
              value={form.gradeNaming}
              onChange={(event) => set("gradeNaming", event.target.value)}
              disabled={disabled}
              placeholder="Grade, Class, Standard"
              aria-invalid={Boolean(errors.gradeNaming)}
            />
            <FieldError message={errors.gradeNaming} />
          </div>
          <div className="field">
            <label htmlFor="settings-sectionNaming">Section naming</label>
            <input
              id="settings-sectionNaming"
              value={form.sectionNaming}
              onChange={(event) => set("sectionNaming", event.target.value)}
              disabled={disabled}
              placeholder="Section, Division, House"
              aria-invalid={Boolean(errors.sectionNaming)}
            />
            <FieldError message={errors.sectionNaming} />
          </div>
          <div className="field field--full">
            <label htmlFor="settings-subjectNotes">Subject catalogue notes</label>
            <textarea
              id="settings-subjectNotes"
              rows={3}
              value={form.subjectNotes}
              onChange={(event) => set("subjectNotes", event.target.value)}
              disabled={disabled}
              placeholder="Optional guidance for staff configuring subjects"
            />
            <p className="field-hint">
              Free text only. Do not store credentials or provider secrets here.
            </p>
          </div>
        </div>

        <dl className="meta-grid" style={{ marginTop: "1rem" }}>
          <div className="meta-item">
            <dt>Default academic year</dt>
            <dd>
              {data.activeYear
                ? data.activeYear.name
                : "No active year configured"}
            </dd>
          </div>
          <div className="meta-item">
            <dt>Change it</dt>
            <dd>
              <Link to={`/app/school/academic-years${location.search}`}>
                Manage academic years
              </Link>
            </dd>
          </div>
        </dl>
      </section>

      <section className="panel" aria-labelledby="communication-title">
        <div className="panel-head">
          <div>
            <h2 className="panel-title" id="communication-title">
              Communication preferences
            </h2>
            <p className="panel-sub">
              Preferences are stored; delivery requires a configured mail
              provider. No outbound email is sent from this page.
            </p>
          </div>
        </div>

        <div className="form-grid">
          <div className="field">
            <label htmlFor="settings-language">Preferred language</label>
            <input
              id="settings-language"
              value={form.communicationLanguage}
              onChange={(event) =>
                set("communicationLanguage", event.target.value)
              }
              disabled={disabled}
              aria-invalid={Boolean(errors.communicationLanguage)}
            />
            <FieldError message={errors.communicationLanguage} />
          </div>
          <div className="field checkbox-field">
            <label className="check-inline">
              <input
                type="checkbox"
                checked={form.notifyInvitations}
                onChange={(event) =>
                  set("notifyInvitations", event.target.checked)
                }
                disabled={disabled}
              />
              Email me about invitation activity
            </label>
            <label className="check-inline">
              <input
                type="checkbox"
                checked={form.notifyCalendar}
                onChange={(event) =>
                  set("notifyCalendar", event.target.checked)
                }
                disabled={disabled}
              />
              Include calendar changes in notifications
            </label>
          </div>
        </div>
      </section>

      <div className="form-actions form-actions--sticky">
        <button
          type="submit"
          className="btn btn--primary btn--sm"
          disabled={!data.canManage || saving || !dirty}
          aria-busy={saving}
        >
          {saving ? "Saving settings" : "Save settings"}
        </button>
        <button
          type="button"
          className="btn btn--secondary btn--sm"
          disabled={!data.canManage || saving || !dirty}
          onClick={() => {
            setForm(initial);
            setErrors({});
            setFormError(null);
          }}
        >
          Discard changes
        </button>
        {data.settings.updatedAt ? (
          <span className="muted-small">
            Last saved {formatDateTime(data.settings.updatedAt)}
          </span>
        ) : (
          <span className="muted-small">
            {data.configured
              ? "No changes yet"
              : "These are the workspace defaults"}
          </span>
        )}
      </div>
    </form>
  );
}

export default function SchoolSettings() {
  const { organizationId, schoolId, can, search, access } = useSchoolContext();
  const data = useQuery(
    api.school.settings,
    organizationId && schoolId && can("settings.read")
      ? { organizationId, schoolId }
      : "skip",
  );

  if (!can("settings.read")) {
    return (
      <>
        <header className="page-head">
          <div>
            <p className="page-eyebrow">Settings</p>
            <h1 className="page-title">School settings.</h1>
          </div>
        </header>
        <PermissionNotice action="view school settings" />
      </>
    );
  }

  if (data === undefined) {
    return <PageLoading label="Loading school settings…" />;
  }

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">Settings</p>
          <h1 className="page-title">Defaults for the whole school.</h1>
          <p className="page-lead">
            {data.school.name} · {data.organization.name}. Settings are grouped
            so defaults, access and communication never blur together.
          </p>
        </div>
        <div className="school-head-meta">
          <div className="school-head-name">
            <span className="school-head-label">School code</span>
            <span className="school-head-value">
              {data.school.code || "Not set"}
            </span>
          </div>
        </div>
      </header>

      <SettingsForm
        key={data.settings.updatedAt ?? 0}
        organizationId={organizationId!}
        schoolId={schoolId!}
        data={data}
      />

      <div className="overview-grid">
        <section className="panel" aria-labelledby="access-title">
          <div className="panel-head">
            <div>
              <h2 className="panel-title" id="access-title">
                Access snapshot
              </h2>
              <p className="panel-sub">
                Live counts from memberships and invitations, not cached numbers.
              </p>
            </div>
          </div>
          <dl className="meta-grid">
            <div className="meta-item">
              <dt>Active members</dt>
              <dd>{data.summary.activeMembers}</dd>
            </div>
            <div className="meta-item">
              <dt>Pending invitations</dt>
              <dd>{data.summary.pendingInvitations}</dd>
            </div>
            <div className="meta-item">
              <dt>Your roles</dt>
              <dd className="meta-subtle">
                {access.roleLabels.join(", ") || "None"}
              </dd>
            </div>
            <div className="meta-item">
              <dt>Permissions here</dt>
              <dd className="meta-subtle">{data.summary.permissions.length}</dd>
            </div>
          </dl>

          <div className="chip-row" style={{ marginTop: "1rem" }}>
            {data.summary.roleCounts.length === 0 ? (
              <span className="chip chip--muted">No role grants yet</span>
            ) : (
              data.summary.roleCounts.map((role) => (
                <span className="chip" key={role.key}>
                  {role.label} · {role.count}
                </span>
              ))
            )}
          </div>

          <div className="actions-row" style={{ marginTop: "1.25rem" }}>
            <Link
              className="btn btn--secondary btn--sm"
              to={`/app/school/staff${search}`}
            >
              Manage staff
            </Link>
            <Link
              className="btn btn--secondary btn--sm"
              to={`/app/school/roles${search}`}
            >
              Review roles
            </Link>
          </div>
        </section>

        <section className="panel" aria-labelledby="settings-scope-title">
          <div className="panel-head">
            <div>
              <h2 className="panel-title" id="settings-scope-title">
                What belongs elsewhere
              </h2>
              <p className="panel-sub">
                This page intentionally stops at configuration primitives.
              </p>
            </div>
          </div>
          <ul className="rule-list">
            <li>
              Subscription, activation and suspension live in the Vidhyanth
              platform control plane, not here.
            </li>
            <li>
              Fee policies, attendance rules and examination grading arrive in
              their dedicated phases.
            </li>
            <li>
              API keys, mail credentials and payment secrets are never stored in
              school settings.
            </li>
          </ul>
        </section>
      </div>

      <div className="notice" style={{ marginTop: "1rem" }}>
        <strong>Changes are audited.</strong> Every settings save records which
        fields changed, who made the change and when. The audit view is
        read-only.
      </div>
    </>
  );
}
