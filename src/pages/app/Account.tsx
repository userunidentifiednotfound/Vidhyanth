import { api } from "@/convex/_generated/api";
import { useAuth } from "@/hooks/use-auth";
import { workspaceHref } from "@/hooks/use-workspace";
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { toast } from "sonner";

function formatDate(value: number | null | undefined): string {
  if (!value) return "—";
  return new Date(value).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

export default function Account() {
  const profile = useQuery(api.account.profile);
  const memberships = useQuery(api.tenancy.myWorkspaces);
  const updateProfile = useMutation(api.account.updateProfile);
  const signOutEverywhere = useMutation(api.account.signOutEverywhere);
  const { signOut } = useAuth();
  const navigate = useNavigate();

  const [name, setName] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [confirmingRevoke, setConfirmingRevoke] = useState(false);
  const [revoking, setRevoking] = useState(false);

  async function handleProfileSave(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setSaveError(null);
    const nextName = (name ?? profile?.name ?? "").trim();
    if (nextName.length < 2) {
      setSaveError("Enter a name between 2 and 80 characters.");
      return;
    }
    setSaving(true);
    try {
      await updateProfile({ name: nextName });
      toast.success("Profile updated.");
    } catch (error) {
      const data = (error as { data?: { message?: string } })?.data;
      setSaveError(data?.message || "Your profile could not be updated.");
    } finally {
      setSaving(false);
    }
  }

  async function handleSignOutEverywhere() {
    if (revoking) return;
    setRevoking(true);
    try {
      const result = await signOutEverywhere();
      toast.success(
        `Signed out of ${result.revoked} session${result.revoked === 1 ? "" : "s"}.`,
      );
    } catch {
      // The current session may already be gone; continue to sign out locally.
    }
    try {
      await signOut();
    } catch {
      // Ignore — the server-side session was already revoked.
    }
    navigate("/login", { replace: true });
  }

  if (profile === undefined) {
    return (
      <div className="route-loading" role="status" aria-live="polite">
        <span className="route-loading-mark" aria-hidden="true" />
        <span>Loading account…</span>
      </div>
    );
  }

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">Account &amp; Security</p>
          <h1 className="page-title">Your account.</h1>
          <p className="page-lead">
            One identity across every school you belong to. Security changes
            apply immediately and are recorded in the audit trail.
          </p>
        </div>
        <span className={`scope-badge`}>{profile.status}</span>
      </header>

      <div className="grid-2">
        <section className="panel" aria-labelledby="profile-title">
          <div className="panel-head">
            <div>
              <h2 className="panel-title" id="profile-title">
                Profile
              </h2>
              <p className="panel-sub">
                Your name appears to school administrators and colleagues in
                shared workspaces.
              </p>
            </div>
          </div>

          <form className="stack-form" onSubmit={handleProfileSave} noValidate>
            {saveError ? (
              <div className="notice notice--error" role="alert">
                {saveError}
              </div>
            ) : null}

            <div className="field">
              <label htmlFor="account-name">Name</label>
              <input
                id="account-name"
                name="name"
                type="text"
                autoComplete="name"
                value={name ?? profile.name}
                onChange={(event) => setName(event.target.value)}
                maxLength={80}
                required
              />
            </div>

            <div className="field">
              <label htmlFor="account-email">Email</label>
              <input
                id="account-email"
                name="email"
                type="email"
                value={profile.email}
                readOnly
                aria-describedby="account-email-hint"
              />
              <p className="field-hint" id="account-email-hint">
                Email changes are not available in this phase. Ask a platform
                administrator to update the account.
              </p>
            </div>

            <div className="form-actions">
              <button
                className="btn btn--primary btn--sm"
                type="submit"
                disabled={saving || (name ?? profile.name) === profile.name}
                aria-busy={saving}
              >
                {saving ? "Saving" : "Save profile"}
              </button>
            </div>
          </form>
        </section>

        <section className="panel" aria-labelledby="security-title">
          <div className="panel-head">
            <div>
              <h2 className="panel-title" id="security-title">
                Security
              </h2>
              <p className="panel-sub">
                Session and password controls for this account.
              </p>
            </div>
          </div>

          <dl className="meta-grid">
            <div className="meta-item">
              <dt>Password</dt>
              <dd className="meta-subtle">
                {profile.hasPassword ? "Set" : "Not set"}
              </dd>
            </div>
            <div className="meta-item">
              <dt>Email verified</dt>
              <dd className="meta-subtle">
                {profile.emailVerified ? "Yes" : "Not verified"}
              </dd>
            </div>
            <div className="meta-item">
              <dt>Active sessions</dt>
              <dd className="meta-subtle">{profile.activeSessionCount}</dd>
            </div>
            <div className="meta-item">
              <dt>Last sign-in</dt>
              <dd className="meta-subtle">{formatDate(profile.lastLoginAt)}</dd>
            </div>
          </dl>

          <div className="actions-row">
            <Link className="btn btn--secondary btn--sm" to="/forgot-password">
              Reset password by email
            </Link>
            {profile.emailVerified ? null : (
              <span className="chip chip--muted">Verification not available yet</span>
            )}
          </div>

          <div className="notice" style={{ marginTop: "1.25rem" }}>
            <strong>Sign out everywhere.</strong> This revokes every active
            session for your account, including this one. You will need to sign
            in again.
            <div className="form-actions">
              {confirmingRevoke ? (
                <>
                  <button
                    type="button"
                    className="btn btn--danger-outline btn--sm"
                    onClick={handleSignOutEverywhere}
                    disabled={revoking}
                    aria-busy={revoking}
                  >
                    {revoking ? "Revoking sessions" : "Yes, sign out everywhere"}
                  </button>
                  <button
                    type="button"
                    className="btn btn--text btn--sm"
                    onClick={() => setConfirmingRevoke(false)}
                    disabled={revoking}
                  >
                    Cancel
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="btn btn--secondary btn--sm"
                  onClick={() => setConfirmingRevoke(true)}
                >
                  Sign out everywhere
                </button>
              )}
            </div>
          </div>
        </section>
      </div>

      <section
        className="panel"
        aria-labelledby="memberships-title"
        style={{ marginTop: "1.25rem" }}
      >
        <div className="panel-head">
          <div>
            <h2 className="panel-title" id="memberships-title">
              Memberships
            </h2>
            <p className="panel-sub">
              Every workspace this account may enter. Roles are scoped to each
              membership.
            </p>
          </div>
          <Link className="panel-link" to="/app/select-school">
            Switch school
          </Link>
        </div>

        {memberships === undefined ? (
          <div className="notice">Loading memberships…</div>
        ) : memberships.workspaces.length === 0 ? (
          <div className="empty-state">
            <h2>No memberships yet</h2>
            <p>
              Your account is active, but it is not attached to a school. Accept
              an invitation or create a workspace to continue.
            </p>
            <div className="actions-row">
              <Link className="btn btn--primary btn--sm" to="/app/select-school">
                Go to workspace selection
              </Link>
            </div>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">Workspace</th>
                  <th scope="col">Scope</th>
                  <th scope="col">Roles</th>
                  <th scope="col">Open</th>
                </tr>
              </thead>
              <tbody>
                {memberships.workspaces.map((workspace) => (
                  <tr key={workspace.key}>
                    <td>
                      <div className="cell-name">{workspace.label}</div>
                      <div className="cell-sub">
                        {workspace.organizationName ?? "Platform"}
                        {workspace.branchName ? ` · ${workspace.branchName}` : ""}
                      </div>
                    </td>
                    <td className="cell-sub">{workspace.scope}</td>
                    <td>
                      <div className="chip-row">
                        {workspace.roleLabels.map((label) => (
                          <span className="chip" key={label}>
                            {label}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td>
                      <Link
                        className="table-action"
                        to={workspaceHref(workspace)}
                      >
                        Open
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section
        className="panel panel--flat"
        aria-labelledby="session-title"
        style={{ marginTop: "1.25rem" }}
      >
        <h2 className="panel-title" id="session-title">
          Session model
        </h2>
        <p className="panel-sub">
          Vidhyanth uses short-lived access tokens with rotating refresh tokens,
          issued by Convex Auth. Every protected query independently validates
          the session, account status and membership. Account deactivation and
          membership suspension therefore take effect without waiting for the
          browser to notice.
        </p>
        <p className="panel-sub" style={{ marginTop: "0.6rem" }}>
          Known limitation: the Convex Auth browser client stores its refresh
          token in local storage rather than an HttpOnly cookie. This is
          documented in <code>docs/PHASE-2.md</code> and is a deployment-level
          decision for a later phase.
        </p>
      </section>
    </>
  );
}
