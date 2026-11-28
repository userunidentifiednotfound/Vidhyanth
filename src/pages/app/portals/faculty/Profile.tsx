import { api } from "@/convex/_generated/api";
import { useMutation, useQuery } from "convex/react";
import { FormEvent, useState } from "react";
import { errorText, FieldError, PageLoading, useSchoolContext } from "../../school/shared";
import { PortalHead } from "../shared";

export default function FacultyProfile() {
  const { organizationId, schoolId, href } = useSchoolContext();
  const profile = useQuery(api.account.profile);
  const classes = useQuery(
    api.portals.facultyClasses,
    organizationId && schoolId ? { organizationId, schoolId } : "skip",
  );
  const updateProfile = useMutation(api.account.updateProfile);

  const [name, setName] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  if (profile === undefined) {
    return <PageLoading label="Loading your profile…" />;
  }

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || !name) return;
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      await updateProfile({ name });
      setSaved(true);
    } catch (saveError) {
      setError(errorText(saveError, "Your profile could not be updated."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <PortalHead
        eyebrow="Faculty workspace"
        title="My profile"
        lead="Your Vidhyanth account. Your email address is verified and managed through account security; contact your administrator to change it."
      />

      <section>
        <h2>Account</h2>
        <div className="table-wrap">
          <table>
            <tbody>
              <tr>
                <th scope="row">Name</th>
                <td>{profile.name || "—"}</td>
              </tr>
              <tr>
                <th scope="row">Email</th>
                <td>
                  {profile.email}{" "}
                  {profile.emailVerified ? (
                    <span className="status-pill active">verified</span>
                  ) : (
                    <span className="status-pill draft">unverified</span>
                  )}
                </td>
              </tr>
              <tr>
                <th scope="row">Account status</th>
                <td>
                  <span className={`status-pill ${profile.status}`}>
                    {profile.status}
                  </span>
                </td>
              </tr>
              <tr>
                <th scope="row">Active sessions</th>
                <td>{profile.activeSessionCount}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p className="muted-small">
          Password and sessions are managed on the{" "}
          <a href={href("/app/account")}>Account &amp; Security</a> page.
        </p>
      </section>

      <section>
        <h2>Update display name</h2>
        <form onSubmit={handleSave} className="form-grid" noValidate>
          <div className="field">
            <label htmlFor="faculty-name">Full name</label>
            <input
              id="faculty-name"
              value={name ?? profile.name}
              onChange={(event) => {
                setName(event.target.value);
                setSaved(false);
              }}
            />
            <FieldError message={error ?? undefined} />
          </div>
          <div className="actions-row">
            <button
              type="submit"
              className="btn btn--primary btn--sm"
              disabled={saving || !name || name.trim() === profile.name}
            >
              {saving ? "Saving…" : "Save name"}
            </button>
            {saved ? (
              <span className="muted-small" role="status">
                Name updated.
              </span>
            ) : null}
          </div>
        </form>
      </section>

      {classes ? (
        <section>
          <h2>Teaching assignments</h2>
          {classes.classes.length === 0 ? (
            <p className="muted-small">
              No class-teacher or subject assignments are recorded for you in
              the current academic year.
            </p>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th scope="col">Class</th>
                    <th scope="col">Sections</th>
                    <th scope="col">Subjects</th>
                  </tr>
                </thead>
                <tbody>
                  {classes.classes.map((entry) => (
                    <tr key={entry.classId}>
                      <td>
                        <a href={href(`/app/faculty/classes/${entry.classId}`)}>
                          {entry.className}
                        </a>
                      </td>
                      <td>
                        {entry.sections
                          .map((section) => section.sectionName)
                          .join(", ") || "—"}
                      </td>
                      <td>{entry.subjects.join(", ") || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : null}
    </>
  );
}
