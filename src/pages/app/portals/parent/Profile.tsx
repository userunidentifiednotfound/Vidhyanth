import { api } from "@/convex/_generated/api";
import { useMutation, useQuery } from "convex/react";
import { FormEvent, useState } from "react";
import {
  FieldError,
  PageLoading,
  errorText,
  useSchoolContext,
} from "../../school/shared";
import { PortalHead } from "../shared";

export default function ParentProfile() {
  const { href } = useSchoolContext();
  const profile = useQuery(api.account.profile);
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
        eyebrow="Parent workspace"
        title="My profile"
        lead="Your account details. Changing your name here does not change your guardian relationship or your children's records — those are managed by the school."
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
            </tbody>
          </table>
        </div>
        <p className="muted-small">
          Password and sessions are managed on the{" "}
          <a href={href("/app/account")}>Account &amp; Security</a> page. Your
          email address is your sign-in identity and verified contact method.
        </p>
      </section>

      <section>
        <h2>Update display name</h2>
        <form onSubmit={handleSave} className="form-grid" noValidate>
          <div className="field">
            <label htmlFor="parent-name">Full name</label>
            <input
              id="parent-name"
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
    </>
  );
}
